const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  dictationShortcut,
  readShortcut,
} = require('../../src/mac/dictation-shortcut');
const { MacDictation } = require('../../src/mac/dictation');

const apps = (front = 'claude') =>
  ['claude', 'codex'].map((provider, n) => ({
    provider,
    launch: provider + '-1',
    pid: n + 1,
    path: '/Applications/x.app',
    front: provider === front,
  }));

test('only a letter, digit or function key with Command or Control is pressed', () => {
  assert.deepEqual(readShortcut('Command+D'), {
    key: 'D',
    modifiers: 'command',
  });
  assert.deepEqual(readShortcut('Shift+CmdOrCtrl+Alt+f13'), {
    key: 'F13',
    modifiers: 'command+option+shift',
  });
  for (const text of [
    '',
    'D',
    'Shift+D',
    'F5',
    'Command+Return',
    'Command+Enter',
    'Command+Space',
    'Command+Shift',
    'Command+F21',
    'Command+D D',
    'Hyper+D',
    'constructor+D',
    'Command+constructor+D',
    'Command+\nstop',
  ])
    assert.equal(readShortcut(text), undefined, text);
});

test('each app’s own shortcut is found, and doubt never becomes the default', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'asw-dictation-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const claude = path.join(home, 'Library/Application Support/Claude');
  const codex = path.join(home, '.codex');
  const read = (provider) => dictationShortcut(provider, home, codex);
  const d = { key: 'D', modifiers: 'command' };
  const shiftD = { key: 'D', modifiers: 'command+shift' };
  assert.deepEqual(read('claude'), d);
  assert.deepEqual(read('codex'), shiftD);
  fs.mkdirSync(claude, { recursive: true });
  fs.mkdirSync(codex);
  const save = (provider, value) =>
    fs.writeFileSync(
      provider === 'claude'
        ? path.join(claude, 'claude_desktop_config.json')
        : path.join(codex, 'keybindings.json'),
      typeof value === 'string' ? value : JSON.stringify(value),
    );
  for (const [value, expected] of [
    [{ mcpServers: { x: { env: { KEY: 'fixture' } } } }, d],
    [{ preferences: { dictationShortcut: 'default' } }, d],
    [{ preferences: { dictationShortcut: 'off' } }, 'none'],
    [
      { preferences: { dictationShortcut: { accelerator: 'Control+9' } } },
      { key: '9', modifiers: 'control' },
    ],
    [{ preferences: { dictationShortcut: { accelerator: '' } } }, 'none'],
    [{ preferences: { dictationShortcut: { accelerator: 'Cmd+X' } } }, 'none'],
    [
      {
        preferences: {
          epitaxyPrefs: { customShortcuts: { other: ['Cmd+D'] } },
        },
      },
      'none',
    ],
    [{ preferences: { dictationShortcut: 'later' } }, 'unknown'],
    ['{', 'unknown'],
  ]) {
    save('claude', value);
    assert.deepEqual(read('claude'), expected, JSON.stringify(value));
  }
  const dictate = (key) => ({ command: 'composer.toggleDictation', key });
  for (const [value, expected] of [
    [[], shiftD],
    [[dictate(null)], 'none'],
    [[dictate('Command+K Command+D')], 'none'],
    [
      [dictate('Command+K Command+D'), dictate('Ctrl+Shift+M')],
      { key: 'M', modifiers: 'control+shift' },
    ],
    [[{ command: 'other', key: 'CmdOrCtrl+Shift+D' }], 'none'],
    [[{ command: 'other', key: 'Command+Shift+D E' }], 'none'],
    [[{ command: 'globalDictationHold', key: 'Command+Shift+D' }], shiftD],
    [{ not: 'a list' }, 'unknown'],
  ]) {
    save('codex', value);
    assert.deepEqual(read('codex'), expected, JSON.stringify(value));
  }
});

/** The key over a made-up helper. */
function key({ enabled = true, shortcut } = {}) {
  const f = {
    sent: [],
    opens: 0,
    closes: 0,
    changes: 0,
    enabled,
    now: 0,
    shortcut: shortcut ?? { key: 'D', modifiers: 'command' },
  };
  f.dictation = new MacDictation(
    {
      enabled: () => f.enabled,
      shortcut: () => f.shortcut,
      open: async (events) => {
        f.opens++;
        f.events = events;
        if (f.broken) throw Error('No helper');
        return {
          send: (command) => f.sent.push(command),
          close: () => {
            f.closes++;
            events.closed();
          },
        };
      },
    },
    () => f.now,
  );
  f.dictation.listen(() => f.changes++);
  f.look = async (front) => {
    f.dictation.look(apps(front));
    await new Promise((resolve) => setImmediate(resolve));
  };
  f.lines = (front = true) => f.dictation.face('claude', front).lines.join(' ');
  f.start = (talk = { at: 0 }) => {
    f.dictation.start('claude', 'claude/a', talk, () => {});
    return talk;
  };
  return f;
}

test('nothing is opened without consent, and turning it off ends dictation', async () => {
  const f = key({ enabled: false });
  await f.look();
  assert.equal(f.opens, 0);
  assert.equal(f.lines(), 'Allow access');
  f.enabled = true;
  await f.look();
  assert.equal(f.opens, 1);
  f.events.phase('claude', 'ready');
  f.start();
  f.enabled = false;
  await f.look();
  assert.equal(f.closes, 1, 'the helper stops when its connection ends');
  assert.equal(f.dictation.active, undefined);
});

test('the key names what blocks it, and starts only in the app in front', async () => {
  const f = key();
  await f.look();
  assert.equal(f.lines(), 'Unavailable');
  for (const [phase, text] of [
    ['noAccess', 'Allow access'],
    ['notOpen', 'App not open'],
    ['micInUse', 'Mic in use'],
    ['noShortcut', 'Set shortcut'],
    ['notInFront', 'Chat not ready'],
  ]) {
    f.events.phase('claude', phase);
    assert.equal(f.lines(), text);
    assert.ok(text.length <= 15);
    assert.throws(() => f.start(), /unavailable/);
  }
  f.events.phase('claude', 'ready');
  assert.equal(f.lines(), 'Dictate');
  assert.equal(f.lines(false), 'Chat not ready');
  await f.look('codex');
  assert.throws(() => f.start(), /unavailable/);
  await f.look('claude');
  f.shortcut = 'none';
  assert.throws(() => f.start(), /unavailable/, 'the shortcut is read again');
  await f.look();
  assert.equal(f.lines(), 'Set shortcut');
  f.shortcut = 'unknown';
  await f.look();
  assert.equal(f.lines(), 'Unavailable');
  assert.deepEqual(f.sent, []);
});

test('a start names the app’s process and shortcut, and a cancelled press sends nothing', async () => {
  const f = key();
  await f.look();
  f.events.phase('claude', 'ready');
  f.start({ at: 0, over: true });
  assert.deepEqual(f.sent, []);
  assert.throws(() =>
    f.dictation.start('claude', 'claude/a', { at: 0 }, () => {
      throw Error('Press changed');
    }),
  );
  assert.deepEqual(f.sent, [], 'the permit comes first');
  assert.equal(f.start().began, true);
  assert.deepEqual(f.sent, ['start claude 1 D command 0']);
  assert.equal(f.lines(), 'Starting');
  assert.throws(() => f.start(), /unavailable/);
  f.events.phase('claude', 'stuck');
  assert.equal(f.lines(), 'Stop in app');
  f.dictation.stop();
  assert.equal(f.sent.at(-1), 'stop claude');
  f.dictation.stop(true);
  assert.equal(f.sent.at(-1), 'retry claude');
  f.events.phase('claude', 'ready');
  f.dictation.stop();
  assert.equal(f.sent.length, 3, 'nothing is left to stop');
});

test('another chat on screen stops it, but a new chat’s own ID does not', async () => {
  const f = key();
  await f.look();
  f.events.phase('claude', 'ready');
  f.start();
  for (const id of ['claude/a', 'claude', null]) f.dictation.shown(id);
  assert.equal(f.sent.length, 1);
  for (let n = 0; n < 3; n++) f.dictation.shown('claude/b');
  assert.deepEqual(f.sent.slice(1), ['stop claude'], 'once per change');
  f.events.phase('claude', 'ready');
  f.dictation.start('claude', 'claude', { at: 0 }, () => {});
  f.dictation.shown('claude/new');
  assert.equal(f.sent.length, 3);
  f.dictation.shown('claude/b');
  assert.equal(f.sent.length, 4);
});

test('a lost helper is opened again, but not in a loop', async () => {
  const f = key();
  await f.look();
  f.events.phase('claude', 'listening');
  f.events.closed();
  assert.equal(f.lines(), 'Unavailable');
  f.broken = true;
  await f.look();
  assert.equal(f.opens, 1, 'too soon');
  f.now = 10_001;
  await f.look();
  assert.equal(f.opens, 2);
  f.now = 20_003;
  f.broken = false;
  await f.look();
  f.events.phase('claude', 'ready');
  assert.equal(f.lines(), 'Dictate');
});

test('a start that seemed to fail can still be stopped, and tried again', async () => {
  const f = key();
  await f.look();
  f.events.phase('claude', 'ready');
  f.start();
  f.events.phase('claude', 'notStarted');
  assert.equal(f.lines(), 'Did not start');
  assert.equal(
    f.dictation.active,
    undefined,
    'the key starts, it does not stop',
  );
  f.dictation.stop();
  assert.equal(f.sent.at(-1), 'stop claude');
  f.dictation.shown('claude/b');
  assert.equal(f.sent.length, 3);
  f.start();
  assert.match(f.sent.at(-1), /^start claude/);
});

test('an app that listened when the helper was lost has to be stopped by hand', async () => {
  const f = key();
  await f.look();
  f.events.phase('claude', 'listening');
  f.events.closed();
  f.now = 10_001;
  await f.look();
  f.events.phase('claude', 'micInUse');
  assert.equal(f.lines(), 'Stop in app');
  f.events.phase('claude', 'ready');
  f.events.phase('claude', 'micInUse');
  assert.equal(f.lines(), 'Mic in use');
});

test('consent is checked at the start and again when the helper has opened', async () => {
  const f = key();
  await f.look();
  f.events.phase('claude', 'ready');
  f.enabled = false;
  assert.throws(() => f.start(), /unavailable/);
  assert.deepEqual(f.sent, []);
  const g = key();
  g.dictation.look(apps());
  g.enabled = false;
  await g.look();
  assert.equal(g.closes, 1, 'it was turned off while the helper opened');
  g.events.phase('claude', 'ready');
  g.enabled = true;
  assert.equal(g.lines(), 'Unavailable', 'an old link says nothing');
});

test('a dictation permit works once, for its own app launch and on the Mac profile', () => {
  const { GuardPipeline } = require('../../src/guards/pipeline');
  const chat = { instance: 'mac', stableId: 'claude', conversation: 'a' };
  const input = {
    kind: 'providerMutation',
    method: 'dictate',
    verificationKey: 'launch',
  };
  const permit = (scope = 'mac', change = {}, target = chat) => {
    const now = {
      visible: true,
      scope,
      appearance: 1,
      visibility: 0,
      generation: 1,
      backendKey: scope,
      page: 0,
      stamp: '1',
    };
    const guards = new GuardPipeline(() => now);
    const context = {
      ...now,
      action: 'dictate',
      target,
      verificationKey: 'launch',
      armedAt: 0,
      setupBusy: false,
      verifyChat: false,
      ...change,
    };
    return [guards, guards.issue(context, target, 1)];
  };
  const [guards, token] = permit();
  guards.consume(token, chat, 1, input);
  assert.throws(() => guards.consume(token, chat, 1, input), /expired/);
  assert.throws(() => permit('omarchy'), /target changed/);
  for (const stableId of ['rex', 'herdr'])
    assert.throws(
      () => permit('mac', {}, { ...chat, stableId }),
      /target changed/,
    );
  assert.throws(
    () => permit('mac', { verificationKey: undefined }),
    /target changed/,
  );
  for (const wrong of [
    { ...input, method: 'approve' },
    { ...input, verificationKey: 'later launch' },
    { ...input, kind: 'focus' },
  ]) {
    const [own, once] = permit();
    assert.throws(() => own.consume(once, chat, 1, wrong), /permit changed/);
  }
  const [other, unused] = permit();
  assert.throws(
    () => other.consume(unused, { ...chat, conversation: 'b' }, 1, input),
    /target changed/,
  );
});
