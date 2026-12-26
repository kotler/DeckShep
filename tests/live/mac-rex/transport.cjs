const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { isDeepStrictEqual } = require('node:util');
const { RexTransport } = require('../../../src/terminals/rex/transport');
const { discoverRex } = require('../../../src/platform/paths');
const {
  trial,
  read,
  processArgs,
  sameAgent,
  inWindow,
  id,
} = require('./trial.cjs');

const flags = ['--autostart=false', '--timeout', '2s'];
const open = '/usr/bin/open';
/** The plugin reads the process before each group of reads. Checking again for
 * every read would double its commands and change the time being measured. */
const PROOF_MS = 1000;
const equal = (a, b) =>
  a.length === b.length && a.every((part, i) => part === b[i]);

/** Written out here on purpose, so that a wrong key from the plugin is refused. */
const codexKeys = { approve: 'y', deny: 'd', denyAndStop: 'escape' };
for (const n of [1, 2, 3, 4]) codexKeys['option' + n] = String(n);
/** Claude gets no key at all, only its hook's answer. */
function hookAnswer(output, answer, ask) {
  const { hookEventName, decision, ...rest } = output.hookSpecificOutput ?? {};
  const { behavior, message, interrupt, updatedInput, ...more } =
    decision ?? {};
  if (
    hookEventName !== 'PermissionRequest' ||
    Object.keys(output).length !== 1 ||
    Object.keys(rest).length ||
    Object.keys(more).length
  )
    return false;
  const option = /^option([1-4])$/.exec(answer)?.[1];
  const said = [behavior, !!message, interrupt, !!updatedInput].join();
  if (!option)
    return (
      said ===
      {
        approve: 'allow,false,,false',
        deny: 'deny,true,,false',
        denyAndStop: 'deny,true,true,false',
      }[answer]
    );
  if (ask.kind !== 'question') return false;
  const [asked] = ask.input.questions;
  const chosen = asked.options[option - 1];
  return (
    !!chosen &&
    said === 'allow,false,,true' &&
    isDeepStrictEqual(updatedInput, {
      ...ask.input,
      answers: { [asked.question]: chosen.label },
    })
  );
}

function expected(p, app) {
  const t = p.target;
  if (!t || !id(t.session) || !id(t.block) || !id(t.window)) return;
  if ([0, 1, 2, 3, 4, 5, 9].includes(p.key) && id(p.client))
    return [
      [
        '-C',
        p.client,
        'do',
        'session.select',
        'session_id=' + t.session,
        'window_id=' + t.window,
      ],
      ['focus', '-s', t.session, t.block],
      ['-a', app],
    ][p.writes];
  if (p.writes || !['codex', 'claude-code'].includes(t.app)) return;
  const keys = p.answer
    ? t.app === 'codex' && [codexKeys[p.answer]]
    : p.key === 14
      ? ['escape']
      : p.key === 11
        ? t.app === 'codex'
          ? ['tab']
          : ['ctrl+x', 'enter']
        : undefined;
  if (keys?.[0]) return ['send-key', '-s', t.session, '-b', t.block, ...keys];
}

function transport(mac, config, log, stopped, now) {
  const inside = trial(mac.home);
  const helper = path.join(mac.plugin, 'bin/visible-pane');
  const calls = new AsyncLocalStorage();
  const proven = new Map();
  let installation;
  async function discover(key) {
    const found = await discoverRex(key, {
      home: mac.home,
      exists: (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile(),
      spotlight: async () =>
        (
          await log.step('panes', () =>
            mac.run(
              '/usr/bin/mdfind',
              ['kMDItemCFBundleIdentifier == "com.superlogical.rex"'],
              { message: 'Rex discovery unavailable' },
            ),
          )
        )
          .trim()
          .split('\n')
          .filter(Boolean),
    });
    installation = found;
    return found;
  }
  function refuse(reason = 'Write not allowed') {
    log.note(reason);
    throw Error('Trial check refused');
  }
  function live() {
    if (stopped()) refuse('Stopped');
    const p = log.current();
    if (!p || p.cancelled) refuse();
    return p;
  }

  // This is the last synchronous boundary. Even a direct call to execute
  // needs the matching invocation, including the binary and fixed flags.
  function execute(file, argv, options) {
    const call = calls.getStore();
    if (!call || call.used || options?.input !== undefined) refuse();
    call.used = true;
    const { binary, application } = installation;
    if (call.visible) {
      if (file !== helper || !equal(argv, [binary, call.visible])) refuse();
      return log.step('clipboard', () => mac.run(file, argv, options));
    }
    if (call.read) {
      if (
        file !== binary ||
        !equal(argv, [...flags, ...call.read]) ||
        !read(call.read)
      )
        refuse();
      if (call.key && !inside(proven.get(call.key)?.cwd))
        refuse('Not a trial agent');
      const method = call.read[6];
      const kind = call.added
        ? 'added'
        : method === 'process'
          ? 'process'
          : ['format', 'size'].includes(method)
            ? 'box'
            : 'panes';
      return log.step(kind, () => mac.run(file, argv, options), true);
    }
    const p = live();
    const args = expected(p, application);
    if (
      !call.armed ||
      call.owner !== p ||
      !args ||
      !equal(call.grant, argv) ||
      file !== call.file ||
      !equal(argv, file === open ? args : [...flags, ...args])
    )
      refuse();
    if (!inside(call.cwd)) refuse('Not a trial agent');
    if (stopped()) refuse('Stopped');
    log.write();
    // Earlier navigation acknowledgements count as waiting.
    return log.step(null, () => mac.run(file, argv, options), file === binary);
  }
  const native = new RexTransport(config, {
    directory: mac.plugin,
    discover,
    execute,
    now,
  });
  const raw = (args, extra = {}, beforeIO) =>
    calls.run({ read: [...args], ...extra }, () =>
      native.command(args, undefined, beforeIO),
    );

  // The latest process reply decides, whoever asked for it.
  async function prove(session, block, extra, beforeIO) {
    let answer;
    try {
      answer = await raw(processArgs(session, block), extra, beforeIO);
      return answer;
    } finally {
      const key = JSON.stringify([session, block]);
      const cwd = answer?.foreground?.cwd;
      if (inside(cwd)) proven.set(key, { cwd, at: now() });
      else proven.delete(key);
    }
  }
  // A process reply admits the pane to discovery. Do not keep reading a
  // previously admitted pane after its process or working folder changes.
  async function reading(args, beforeIO) {
    if (args[0] !== 'block') return raw(args, {}, beforeIO);
    const session = args[3],
      block = args[5],
      key = JSON.stringify([session, block]);
    if (args[6] !== 'process') {
      const proof = proven.get(key);
      if (!proof) refuse('Not a trial agent');
      if (now() - proof.at > PROOF_MS)
        await prove(session, block, { added: true });
      return raw(args, { key }, beforeIO);
    }
    const answer = await prove(session, block, {}, beforeIO);
    if (proven.has(key)) return answer;
    if (log.current()?.key !== 5 && log.current()?.key !== 9)
      log.note('Not a trial agent');
    return { foreground: null };
  }

  // Independent of discovery, including its cache. Reserve the next step
  // before awaiting anything. A failed or uncertain attempt cannot retry.
  async function write(args, beforeIO) {
    const p = live();
    const activate = !args;
    const wanted = expected(p, installation?.application);
    if (
      !wanted ||
      p.pending ||
      p.acknowledged !== p.writes ||
      typeof beforeIO !== 'function' ||
      (activate
        ? wanted[0] !== '-a'
        : wanted[0] === '-a' || !equal(args, wanted))
    )
      refuse();
    p.pending = true;
    const t = p.target;
    if (p.kind === 'Navigation') {
      const view = await raw(['session', 'inspect', t.session, '--json'], {
        added: true,
      });
      if (!inWindow(view, t)) refuse('Agent changed');
    }
    const answer = await raw(processArgs(t.session, t.block), { added: true });
    const cwd = answer?.foreground?.cwd;
    if (!inside(cwd)) {
      proven.delete(JSON.stringify([t.session, t.block]));
      refuse('Not a trial agent');
    }
    if (!sameAgent(answer, t)) refuse('Agent changed');
    const { binary, application } = installation;
    const grant = {
      owner: p,
      cwd,
      file: activate ? open : binary,
      grant: activate ? ['-a', application] : [...flags, ...wanted],
    };
    const guard = () => {
      beforeIO();
      grant.armed = true;
    };
    const result = await calls.run(grant, () =>
      activate
        ? native.activate(guard)
        : native.command(args, undefined, guard),
    );
    p.acknowledged++;
    if (activate) p.activated = now() - p.down;
    p.pending = false;
    return result;
  }
  return {
    command: async (args, input, beforeIO) => {
      if (input !== undefined) refuse();
      return read(args)
        ? reading([...args], beforeIO)
        : write([...args], beforeIO);
    },
    visible: (client) => {
      if (!id(client)) refuse();
      return calls.run({ visible: client }, () => native.visible(client));
    },
    activate: (beforeIO) => write(null, beforeIO),
    navigate(target, client) {
      const p = live();
      if (p.kind !== 'Navigation' || p.target) refuse();
      p.target = { ...target };
      p.client = client;
    },
    refuse,
  };
}
module.exports = { hookAnswer, transport };
