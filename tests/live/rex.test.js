const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const {
  authorization,
  settingsHashes,
  OwnedProcesses,
} = require('./safety.cjs');
const {
  isolatedEnvironment,
  signedInCredentials,
} = require('./environment.cjs');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { checkPane } = require('./rex-pane.cjs');
const { readRexApi } = require('../../src/terminals/rex/diagnostics');
const { discoverRex } = require('../../src/platform/paths');
const reason = authorization('rex');

function run(file, args, options) {
  const result = spawnSync(file, args, {
    ...options,
    encoding: 'utf8',
    timeout: 3000,
  });
  if (result.status !== 0)
    throw Error(
      'Disposable ' +
        path.basename(file) +
        ' command failed: ' +
        args.find((arg) =>
          ['new', 'ls', 'inspect', 'call', 'capture', 'send'].includes(arg),
        ),
    );
  return result.stdout;
}

function verifyListener(owned, pid, socket) {
  owned.assert(pid);
  const stat = fs.lstatSync(socket);
  assert(
    stat.isSocket() && stat.uid === process.getuid() && !(stat.mode & 0o077),
  );
  const files = run('/usr/sbin/lsof', ['-a', '-p', String(pid), '-U', '-Fn']);
  assert(
    files.split('\n').includes('n' + socket),
    'Owned Rex server must hold the private socket',
  );
}
test(
  'live Rex: owned foreground server creates and reads a disposable terminal',
  {
    skip: reason || false,
    timeout: process.env.ASW_LIVE_REX_STATES === '1' ? 2400000 : 60000,
  },
  async (t) => {
    // Discovery is inside the authorized callback, never during skipped fixture/CI runs.
    const { binary: rex } = await discoverRex(process.env.ASW_REX_PATH);
    const before = settingsHashes(os.homedir()),
      directory = fs.realpathSync(
        fs.mkdtempSync(path.join('/tmp', 'asw-rex-live-')),
      ),
      owned = new OwnedProcesses();
    t.after(async () => {
      try {
        await owned.shutdown();
      } finally {
        try {
          assert.deepEqual(settingsHashes(os.homedir()), before);
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      }
    });
    const options = { env: isolatedEnvironment(directory), cwd: directory };
    const version = /^rex ([0-9A-Za-z.+-]{1,80})$/m.exec(
      run(rex, ['--autostart=false', 'version'], options),
    );
    assert(version, 'Rex CLI version unavailable');
    t.diagnostic('Rex CLI ' + version[1]);
    const repo = path.join(directory, 'repo');
    fs.mkdirSync(repo, { mode: 0o700 });
    run('/usr/bin/git', ['init', '--quiet', repo], options);
    const providers = process.env.ASW_LIVE_REX_PROVIDERS === '1';
    if (providers)
      fs.copyFileSync(
        path.resolve(
          'dist/com.kotl3r.deckshep.sdPlugin/bin/deckshep-codex-hook-process',
        ),
        path.join(directory, 'codex-hook-process'),
      );
    let hookPlugin;
    const claudeHooks = process.env.ASW_LIVE_REX_CLAUDE_HOOKS === '1';
    const codexHooks = process.env.ASW_LIVE_REX_CODEX_HOOKS === '1';
    if (providers && (claudeHooks || codexHooks)) {
      hookPlugin = path.join(directory, 'com.kotl3r.deckshep.sdPlugin');
      fs.cpSync(path.resolve('dist/com.kotl3r.deckshep.sdPlugin'), hookPlugin, {
        recursive: true,
      });
      for (const [provider, enabled] of [
        ['claude', claudeHooks],
        ['codex', codexHooks],
      ]) {
        if (enabled)
          run(
            process.execPath,
            [path.join(hookPlugin, 'configure-' + provider + '.js'), '--apply'],
            options,
          );
      }
      if (claudeHooks)
        assert.equal(
          require('../../src/agents/claude/state').setupMode(hookPlugin),
          'hooks',
        );
    }
    if (providers && process.env.ASW_LIVE_AUTH === 'signed-in') {
      const verify = signedInCredentials(options.env);
      t.after(verify);
    }
    if (providers) {
      fs.writeFileSync(
        path.join(options.env.CODEX_HOME, 'config.toml'),
        '[projects.' + JSON.stringify(repo) + ']\ntrust_level = "trusted"\n',
        { mode: 0o600 },
      );
      const claudeSetup = JSON.stringify({
        hasCompletedOnboarding: true,
        theme: 'dark',
        projects: { [repo]: { hasTrustDialogAccepted: true } },
      });
      for (const home of [options.env.HOME, options.env.CLAUDE_CONFIG_DIR])
        fs.writeFileSync(path.join(home, '.claude.json'), claudeSetup, {
          mode: 0o600,
        });
    }
    const socket = path.join(directory, 'rex.sock');
    const address = 'unix://' + socket;
    const child = owned.spawn(
      rex,
      [
        'server',
        'run',
        '--listen',
        address,
        '--socket-mode',
        '0600',
        '--restore=false',
        '--state-dir',
        path.join(directory, 'rex-state'),
      ],
      options,
    );
    for (let attempt = 0; attempt < 100 && !fs.existsSync(socket); attempt++) {
      owned.assert(child.pid);
      await delay(50);
    }
    function command(args, input) {
      verifyListener(owned, child.pid, socket);
      return run(
        rex,
        ['--server', address, '--autostart=false', '--timeout', '2s', ...args],
        { ...options, input },
      );
    }
    const label = 'deckshep-test';
    command([
      'new',
      label,
      '--cwd',
      repo,
      '--shell',
      'none',
      '--json',
      '--',
      '/bin/cat',
    ]);
    const session = JSON.parse(
      command(['session', 'inspect', label, '--json']),
    );
    const window = session.windows.find(
      (item) => item.window_id === session.active_window_id,
    );
    assert(window?.focused_block_id);
    const target = ['-s', label, '-b', window.focused_block_id];
    const { foreground } = JSON.parse(
      command(['block', 'call', ...target, 'process']),
    );
    assert.equal(path.basename(foreground.name), 'cat');
    owned.observe(foreground.pid);
    command(['send', ...target, 'DeckShep-test-marker']);
    const screen = command(['capture', ...target, '--trim']);
    assert(
      screen.includes('DeckShep-test-marker'),
      'Disposable pane displays the test input',
    );
    // Check the production read contract on the owned server, never the user's
    // default endpoint. An API revision alone grants no input capability.
    const api = await readRexApi(rex, async (_file, args) => command(args));
    const frame = JSON.parse(
      command([
        'block',
        'call',
        ...target,
        'format',
        JSON.stringify({ format: 'vt', extra_cursor: true, max_bytes: 960000 }),
      ]),
    );
    assert.equal(frame.id, undefined);
    assert.equal(typeof frame.content, 'string');
    assert(frame.content.includes('DeckShep-test-marker'));
    assert.match(frame.content, /\x1b\[\d+;\d+H$/);
    const status = JSON.parse(
      command(['block', 'call', ...target, 'program_status']),
    );
    assert.equal(status.id, undefined);
    assert(Array.isArray(status.records));
    t.diagnostic(
      `Owned Rex API ${api.revision}, minimum ${api.minimum}; process, format/cursor and program status verified`,
    );
    if (providers) {
      const cases = ['interrupt', 'queue', 'choice'];
      if (process.env.ASW_LIVE_REX_BROWSER === '1') cases.push('browser-ready');
      // Only rex-answers.cjs can start this one, because the hook checks it.
      const control = process.env.ASW_LIVE_REX_ANSWERS;
      const casesFor = {
        claude: control ? [...cases, 'answers'] : cases,
        codex: ['plan', ...cases, 'interrupt-stream', 'interrupt-stream-early'],
      };
      const selectedCases = process.env.ASW_LIVE_REX_CASES?.split(',');
      if (selectedCases) {
        const names = Object.entries(casesFor).flatMap(([provider, own]) =>
          own.map((name) => provider + '-' + name),
        );
        assert(
          selectedCases.every((name) => names.includes(name)),
          'Unknown live Rex state case',
        );
      }
      for (const [provider, args] of [
        ['codex', ['--model', 'gpt-6-luna', '--no-daemon']],
        ['claude', ['--model', 'haiku']],
      ]) {
        const release = /\b\d+\.\d+\.\d+[0-9A-Za-z.+-]*/.exec(
          run(provider, ['--version'], options),
        );
        assert(release, 'Provider CLI version unavailable');
        t.diagnostic(provider + ' CLI ' + release[0]);
        if (process.env.ASW_LIVE_REX_STATES === '1') {
          for (const scenario of casesFor[provider]) {
            if (
              selectedCases &&
              !selectedCases.includes(provider + '-' + scenario)
            )
              continue;
            await t.test(provider + ' ' + scenario, async () => {
              if (scenario === 'answers')
                return checkPane({
                  scenario,
                  provider,
                  // Claude can start in auto mode, where it seldom asks.
                  args: [...args, '--permission-mode', 'manual'],
                  command,
                  repo,
                  owned,
                  large: true,
                  hookPlugin: claudeHooks ? hookPlugin : undefined,
                  control,
                  companion: {
                    provider: 'cat',
                    topology: session,
                    block: window.focused_block_id,
                    repo,
                    assertOwnedPane: () => owned.assert(foreground.pid),
                  },
                });
              const companion =
                scenario === 'browser-ready'
                  ? await checkPane({
                      provider: provider === 'codex' ? 'claude' : 'codex',
                      args:
                        provider === 'codex'
                          ? ['--model', 'haiku']
                          : ['--model', 'gpt-6-luna', '--no-daemon'],
                      command,
                      repo,
                      owned,
                      hookPlugin:
                        provider === 'codex' && !claudeHooks
                          ? undefined
                          : hookPlugin,
                      large: true,
                    })
                  : undefined;
              await checkPane({
                companion,
                hookPlugin:
                  provider === 'claude' && !claudeHooks
                    ? undefined
                    : hookPlugin,
                provider,
                args:
                  provider === 'claude' &&
                  ['queue', 'interrupt'].includes(scenario)
                    ? [...args, '--allowedTools', 'Bash(sleep 14)']
                    : args,
                command,
                repo,
                owned,
                large: provider !== 'claude' || scenario !== 'interrupt',
                scenario,
              });
            });
          }
          continue;
        }
        await t.test(provider + ' opens at a readable prompt', async () => {
          await checkPane({
            provider,
            args,
            command,
            repo,
            owned,
            hookPlugin,
          });
        });
      }
    }
  },
);
