const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const {
  authorization,
  settingsHashes,
  OwnedProcesses,
} = require('./safety.cjs');
const { isolatedEnvironment } = require('./environment.cjs');
const { discoverRex } = require('../../src/platform/paths');
const { streamLines } = require('../../src/platform/exec');
const { RexEvents } = require('../../src/terminals/rex/events');

/** The report names events and fields. Only these fields keep their value. */
const WORDS = new Set([
  'type',
  'name',
  'creator_name',
  'state',
  'kind',
  'reason',
]);
function shape(value, key) {
  if (Array.isArray(value)) return value.slice(0, 1).map((v) => shape(v));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, shape(v, k)]),
    );
  if (value === null) return null;
  return WORDS.has(key) && /^[\w.-]{1,40}$/.test(value) ? value : typeof value;
}
const nameOf = (event) => {
  const inner = event.payload?.event;
  return inner?.type === 'block_event'
    ? 'terminal.' + inner.payload?.name
    : (inner?.type ?? event.type);
};

test(
  'live Rex: an owned server reports changes, and its end is noticed',
  { skip: authorization('rex') || false, timeout: 120000 },
  async (t) => {
    const { binary: rex } = await discoverRex(process.env.ASW_REX_PATH);
    const home = os.homedir(),
      before = settingsHashes(home);
    const directory = fs.realpathSync(
      fs.mkdtempSync(path.join('/tmp', 'asw-rex-events-')),
    );
    const owned = new OwnedProcesses();
    const env = isolatedEnvironment(directory);
    let recorder, events;
    t.after(async () => {
      events?.stop();
      if (recorder?.exitCode === null) recorder.kill();
      try {
        await owned.shutdown();
      } finally {
        try {
          assert.deepEqual(settingsHashes(home), before);
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      }
    });
    // `streamLines` hands its child this process's environment. From here on
    // it holds nothing of the owner's Rex.
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, env);

    const socket = path.join(directory, 'rex.sock'),
      address = 'unix://' + socket;
    let server;
    async function serve() {
      fs.rmSync(socket, { force: true });
      server = owned.spawn(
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
        { env, cwd: directory },
      );
      for (let i = 0; i < 100 && !fs.existsSync(socket); i++) {
        owned.assert(server.pid);
        await delay(50);
      }
    }
    function listening() {
      owned.assert(server.pid);
      const stat = fs.lstatSync(socket);
      assert(
        stat.isSocket() &&
          stat.uid === process.getuid() &&
          !(stat.mode & 0o077),
      );
      const { stdout } = spawnSync(
        '/usr/sbin/lsof',
        ['-a', '-p', String(server.pid), '-U', '-Fn'],
        { encoding: 'utf8', timeout: 3000 },
      );
      assert(
        stdout.split('\n').includes('n' + socket),
        'Owned Rex server must hold the private socket',
      );
    }
    function command(...args) {
      listening();
      const result = spawnSync(
        rex,
        ['--server', address, '--autostart=false', '--timeout', '2s', ...args],
        { env, cwd: directory, encoding: 'utf8', timeout: 3000 },
      );
      if (result.status !== 0)
        throw Error('Disposable Rex command failed: ' + args[0]);
      return result.stdout.trim();
    }

    // A pane that prints what the test writes to its private pipe.
    const pipe = path.join(directory, 'pane');
    assert.equal(spawnSync('/usr/bin/mkfifo', ['-m', '600', pipe]).status, 0);
    const printer = [
      '--shell',
      'none',
      '--json',
      '--',
      '/bin/sh',
      '-c',
      'exec 3<>"$0"; while IFS= read -r line <&3; do printf "$line"; done',
      pipe,
    ];
    const print = (text) => fs.appendFileSync(pipe, text + '\n');
    const status = (pairs) => print('\\033]7501;' + pairs + '\\033\\\\');

    const report = { steps: {}, shapes: {}, failed: [] };
    let step = 'connect',
      since = Date.now();
    const at = () => Date.now() - since;
    const seen = () => (report.steps[step] ??= { events: [], looks: [] });
    async function during(name, act, settle = 1300) {
      step = name;
      since = Date.now();
      seen();
      try {
        await act();
      } catch (error) {
        report.failed.push(name + ': ' + error.message);
      }
      await delay(settle);
    }

    await serve();
    command('new', 'deckshep-events', '--cwd', directory, ...printer);
    const session = JSON.parse(
      command('session', 'inspect', 'deckshep-events', '--json'),
    );
    const block = session.windows[0].focused_block_id;

    const shellBlock = () => {
      const { windows } = JSON.parse(
        command('session', 'inspect', 'deckshep-events', '--json'),
      );
      return windows
        .flatMap((w) => w.layers.flatMap((l) => l.blocks))
        .find((b) => b.block_id !== block).block_id;
    };

    // The unfiltered stream, next to the one that the plugin follows.
    recorder = spawn(
      rex,
      ['--server', address, '--autostart=false', 'events', '--all', '--json'],
      { env, cwd: directory, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let rest = '';
    recorder.stdout.setEncoding('utf8').on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          report.failed.push(step + ': a line is not JSON');
          continue;
        }
        const name = nameOf(event);
        seen().events.push([at(), name]);
        report.shapes[name] ??= shape(event);
      }
    });
    const ends = [];
    events = new RexEvents(() => void seen().looks.push(at()), {
      discover: async () => ({ binary: rex, application: '' }),
      stream: (file, args, handlers) =>
        streamLines(file, ['--server', address, ...args], {
          ...handlers,
          ended() {
            ends.push(at());
            handlers.ended();
          },
        }),
      now: Date.now,
      setTimeout,
      clearTimeout,
    });
    events.follow('');
    await delay(1500);

    // The commands of one regular check.
    const target = ['block', 'call', '-s', 'deckshep-events', '-b', block];
    await during('own reads', () => {
      command('client', 'ls', '--json');
      command('ls', '--json');
      command('session', 'inspect', 'deckshep-events', '--json');
      for (const method of ['process', 'program_status', 'title'])
        command(...target, method);
    });
    await during('animated title', async () => {
      for (let i = 0; i < 6; i++) {
        print('\\033]2;fixture ' + i + '\\007');
        await delay(100);
      }
    });
    await during('working', () => status('state=working:app=codex'));
    await during('still working', async () => {
      for (let i = 0; i < 4; i++) {
        status('state=working:app=codex');
        await delay(100);
      }
    });
    await during('question', () =>
      status('state=blocked:kind=question:app=codex'),
    );
    await during('done', () => status('state=done:app=codex'));
    report.status = shape(JSON.parse(command(...target, 'program_status')));
    await during('cleared', () => status('state=clear'));
    await during('new window', () =>
      command(
        ...['window', 'new', '-s', 'deckshep-events', '--shell', 'none'],
        ...['shell', '--', '/bin/sh', '-i'],
      ),
    );
    await during('program starts and ends', () =>
      command(
        ...['send', '--submit', '-s', 'deckshep-events'],
        ...['-b', shellBlock(), 'sleep 1'],
      ),
    );
    await during('pane focus', () =>
      command('block', 'focus', '-s', 'deckshep-events', block),
    );
    await during('pane closes', () =>
      command('block', 'close', '-s', 'deckshep-events', shellBlock()),
    );
    await during('session renamed', () =>
      command('session', 'rename', 'deckshep-events', 'deckshep-renamed'),
    );
    await during('new session', () =>
      command(
        ...['new', 'deckshep-second', '--cwd', directory, '--shell', 'none'],
        ...['--json', '--', '/bin/cat'],
      ),
    );
    await during('session ends', () =>
      command('session', 'kill', 'deckshep-second'),
    );

    await during('server stops', async () => {
      const exit = once(recorder, 'exit');
      await owned.shutdown();
      const [code, signal] = await Promise.race([
        exit,
        delay(10000).then(() => ['still running', null]),
      ]);
      report.end = { after: at(), code, signal };
    });
    report.ends = ends;
    // The regular check restarts the stream once a server is back.
    await during('server returns', async () => {
      await serve();
      command('new', 'deckshep-events', '--cwd', directory, ...printer);
      const deadline = Date.now() + 8000;
      while (!seen().looks.length && Date.now() < deadline) {
        events.follow('');
        await delay(500);
        status('state=done:app=codex');
      }
    });

    t.diagnostic('REPORT ' + JSON.stringify(report));
    assert.deepEqual(report.failed, []);
    const looks = Object.fromEntries(
      Object.entries(report.steps).map(([k, v]) => [k, v.looks.length]),
    );
    for (const quiet of ['own reads', 'animated title', 'still working'])
      assert.equal(looks[quiet], 0, quiet);
    for (const change of [
      ...['working', 'question', 'done', 'cleared', 'new window'],
      ...['pane closes', 'new session', 'session ends', 'server returns'],
    ])
      assert(looks[change] > 0, change);
    assert.equal(ends.length, 1);
  },
);
