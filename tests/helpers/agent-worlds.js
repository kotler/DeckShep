'use strict';
// One deck per app with two made-up agents: `North`, whose status changes, and
// `South`, which stays quiet. Every world answers the same calls, so one table
// can compare them. Nothing real is read, opened or written.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { harness } = require('./plugin-harness');
const { Bridge } = require('../../src/app/session');
const { matchesAppTarget } = require('../../src/domain/app-navigation');
const { HookStatus, recordDesktopHook } = require('../../src/mac/status');
const { MacSource } = require('../../src/mac/source');

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const START = '1800000000';
const flush = async () => {
  for (let n = 0; n < 40; n++) await new Promise((done) => setImmediate(done));
};

/** What a key says, whichever word a theme or an app uses for it. */
const words = {
  Ready: 'ready',
  Idle: 'ready',
  Working: 'working',
  Approve: 'approval',
  Approval: 'approval',
  Asking: 'question',
  Waiting: 'question',
  Done: 'done',
  Error: 'error',
  Unknown: 'unknown',
};
const reasons = {
  approval: 'waiting',
  question: 'waiting',
  error: 'error',
  done: 'done',
};

/** The parts that every deck shares: its keys, its clock and its routes. */
function deck(scope, h, { poll, front, show }) {
  const context = (k) => `${scope}:${Math.floor(k / 5)},${k % 5}`;
  const svg = (k) => {
    const frame = h.socket.frames.findLast(
      (x) => x.event === 'setImage' && x.context === context(k),
    );
    return Buffer.from(frame.payload.image.split(',')[1], 'base64').toString();
  };
  const text = (k) =>
    [...svg(k).matchAll(/<text[^>]*>([^<]*)</g)].map((match) => match[1]);
  const wait = async (ms) => {
    h.tick(ms);
    await poll();
    await flush();
  };
  const press = async (k) => {
    await wait(400);
    for (const event of ['keyDown', 'keyUp'])
      h.socket.emit('message', JSON.stringify({ event, context: context(k) }));
    await flush();
    await h.api.settled();
    await flush();
  };
  const key = (title) =>
    [0, 1, 2, 3, 4].find((k) => text(k).join(' ').includes(title));
  return {
    h,
    wait,
    /** The state word on North's key, or the key's whole text. */
    state: () => words[text(key('North')).at(-1)] ?? text(key('North')).join(),
    /** Why Attention wants the user, or undefined while it is blank. */
    attention: () =>
      text(9)
        .map((line) => reasons[words[line]])
        .find(Boolean),
    /** Whether the one dot is on North. */
    selected: () =>
      [0, 1, 2, 3, 4]
        .filter((k) => svg(k).includes('id="selected-agent"'))
        .join() === String(key('North')),
    /** Looks at South, then at another app if that is the place. */
    async lookAway(place) {
      show('South');
      front(true);
      await wait(2000);
      front(place !== 'another app');
      await wait(2000);
    },
    openSouth: () => press(key('South')),
    routes: {
      'its own key': () => press(key('North')),
      Next: () => press(5),
      Attention: () => press(9),
      hand: async () => {
        show('North');
        front(true);
        await wait(0);
      },
    },
  };
}

/** Saves a profile's settings as its panel does. */
const save = async (h, scope, preferences) => {
  h.socket.emit(
    'message',
    JSON.stringify({
      event: 'sendToPlugin',
      context: scope + ':0,0',
      payload: { kind: 'preferences', preferences },
    }),
  );
  await flush();
};

/** A deck on the Mac profile, over the given desktop and terminal apps. */
async function macDeck({ world, desktop, dependencies, preferences }) {
  const polls = [];
  const setup = { enabled: () => false };
  const h = harness({
    experimentalHerdrApp: true,
    setInterval: (work, ms) => polls.push([work, ms]),
    mac: {
      rexInFront: async () => world.front,
      peerInFront: async () => world.front,
      bringForward: async () => {
        world.front = true;
      },
      setup: { claude: setup, codex: setup },
      controls: { claude: setup, codex: setup },
      source: (settings) => desktop(settings),
    },
    ...dependencies,
  });
  h.api.keys.clear(); // The harness starts with an unrelated Rex deck.
  await h.appear('mac');
  await save(h, 'mac', preferences);
  return deck('mac', h, {
    poll: () => h.controller('mac').settled(),
    front: (value) => {
      world.front = value;
    },
    show: (title) => world.show(title),
  });
}
const noDesktop = (settings) =>
  new MacSource(settings, { apps: async () => [] }, {}, {}, () => 0);

const app = {
  claude: {
    main: '/Applications/Claude.app/Contents/MacOS/Claude',
    worker: '/data/Claude/claude.app/Contents/MacOS/claude',
    chat: (n) => 'local_' + uuid(n),
    link: 'claude://code/continue?session=',
  },
  codex: {
    main: '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT',
    worker:
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    chat: uuid,
    link: 'codex://threads/',
  },
};
/** The hook events that lead to a state from any other one. */
const hooks = (state, from) => {
  const bash = { tool_name: 'Bash', tool_use_id: 'one' };
  const ask = (provider) => ({
    tool_name: provider === 'claude' ? 'AskUserQuestion' : 'request_user_input',
    tool_use_id: 'two',
  });
  const prompt = ['UserPromptSubmit'];
  switch (state) {
    case 'ready':
      return () => [prompt, ['Interrupt']];
    case 'working':
      // An answer goes on with the same turn. Anything else starts a new one.
      return (provider) =>
        from === 'approval'
          ? [['PostToolUse', bash]]
          : from === 'question'
            ? [['PostToolUse', ask(provider)]]
            : [prompt];
    case 'approval':
      return () => [
        prompt,
        ['PreToolUse', bash],
        ['PermissionRequest', { tool_name: 'Bash' }],
      ];
    case 'question':
      return (provider) => [prompt, ['PreToolUse', ask(provider)]];
    case 'done':
      return () => [prompt, ['Stop']];
    case 'error':
      return () => [prompt, ['StopFailure']];
  }
};
/** Chats of a desktop app, whose status comes from its real hook recorder. */
const desktopChats = (provider) => async (t) => {
  const { main, worker, chat, link } = app[provider];
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-worlds-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(state, provider + '-setup.json'),
    JSON.stringify({ schema: 1, active: false, desktop: { epoch: uuid(9) } }),
    { mode: 0o600 },
  );
  const processes = new Map(
    [main, worker, '/bin/sh'].map((command, n) => [
      (n + 1) * 10,
      { pid: (n + 1) * 10, parent: n * 10, start: START, command },
    ]),
  );
  const list = async () => processes;
  const send = (n, name, fields) =>
    recordDesktopHook(
      provider,
      Buffer.from(
        JSON.stringify({
          session_id: uuid(n),
          hook_event_name: name,
          ...fields,
        }),
      ),
      {
        state,
        parent: 30,
        environment: {
          CLAUDE_CODE_ENTRYPOINT: 'claude-desktop',
          CLAUDE_CODE_HOST_SESSION_ID: 'local_' + uuid(n),
        },
        processes: list,
      },
    );
  await send(2, 'SessionStart');
  const world = {
    front: false,
    shown: chat(2),
    show: (title) => (world.shown = chat(title === 'North' ? 1 : 2)),
  };
  const now = 1.8e12;
  const system = {
    apps: async () => [
      {
        provider,
        launch: 'first',
        pid: 10,
        path: '/sample/Desktop.app',
        front: world.front,
      },
    ],
    open: async (_app, to) => {
      world.front = true;
      world.shown = to.slice(link.length);
    },
  };
  const reader = {
    list: async () => ({
      chats: [
        { id: chat(1), label: 'North', activeAt: now - 1 },
        { id: chat(2), label: 'South', activeAt: now - 2 },
      ],
      shown: world.shown,
    }),
  };
  const d = await macDeck({
    world,
    desktop: (settings) =>
      new MacSource(
        settings,
        system,
        { [provider]: reader },
        new HookStatus(state, list),
        () => now,
      ),
    preferences: { macShowClaudeChats: true, macShowCodexChats: true },
  });
  let last = 'ready';
  d.become = async (next) => {
    for (const [name, fields] of hooks(next, last)(provider))
      await send(1, name, fields);
    last = next;
    await d.wait(1500);
  };
  return d;
};

const blocked = (state) =>
  ({
    ready: { state: 'idle' },
    approval: { state: 'blocked', kind: 'permission' },
    question: { state: 'blocked', kind: 'question' },
  })[state] ?? { state };

/** Rex agents on the Mac profile, through the production Rex bridge. */
const rexOnMac =
  (name, sessions = ['s/1']) =>
  async () => {
    const provider = name === 'claude' ? 'claude-code' : 'codex';
    const panes = ['North', 'South'].map((title, n) => ({
      block: 'ab'[n],
      title,
      pid: 101 + n,
      session: sessions[n] ?? sessions[0],
      status: { state: 'idle', kind: null },
      at: Date.now() - 60_000,
    }));
    const world = {
      front: false,
      shown: 'b',
      show: (title) => (world.shown = title === 'North' ? 'a' : 'b'),
    };
    /** Rex reports the focused pane of each session, not the one in view. */
    const focused = (session) =>
      sessions.length === 1
        ? world.shown
        : panes.find((pane) => pane.session === session).block;
    const run = async (args) => {
      const [command] = args;
      if (command === '-C') return;
      if (command === 'focus') return void (world.next = args[3]);
      if (command === 'client')
        return {
          clients: [
            {
              client_id: 'local',
              session_ids: [...sessions],
              connection_state: 'connected',
              info: { kind: 'app', platform: 'macos', name: 'Rex' },
            },
          ],
        };
      if (command === 'ls')
        return { sessions: sessions.map((session_id) => ({ session_id })) };
      if (command === 'session')
        return {
          active_window_id: 'w',
          windows: [
            {
              window_id: 'w',
              focused_block_id: focused(args[2]),
              layers: [
                {
                  blocks: panes
                    .filter(({ session }) => session === args[2])
                    .map(({ block }) => ({
                      creator_name: 'com.superlogical.terminal',
                      block_id: block,
                    })),
                },
              ],
            },
          ],
        };
      const pane = panes.find(({ block }) => block === args[5]);
      const owner = { pid: pane.pid, name };
      switch (args[6]) {
        case 'title':
          return { title: pane.title };
        case 'program_status':
          return {
            records: [
              {
                owner,
                app: provider,
                updated_at: new Date(pane.at).toISOString(),
                ...pane.status,
              },
            ],
          };
        case 'process':
          return {
            foreground: {
              ...owner,
              user_id: process.getuid(),
              path: '/bin/' + name,
              cwd: '/sample',
            },
          };
      }
      throw Error('Unexpected Rex command');
    };
    const d = await macDeck({
      world,
      desktop: noDesktop,
      dependencies: {
        backendFactory: (config) =>
          new Bridge(
            config,
            run,
            async () => {
              world.front = true;
              world.shown = world.next;
            },
            async () => world.shown,
          ),
      },
      preferences: { macShowRexAgents: true, macRexVisiblePane: true },
    });
    d.become = async (next) => {
      panes[0].status = { kind: null, ...blocked(next) };
      panes[0].at += 1000;
      await d.wait(2000);
    };
    return d;
  };

/** Two panes of a Herdr App whose publisher counts as verified. */
function herdr() {
  const panes = ['North', 'South'].map((name, n) => ({
    target: {
      space: 's1',
      tab: 'a',
      pane: 'p' + (n + 1),
      terminal: 't' + (n + 1),
    },
    name,
    reportedApp: 'codex',
    reportedStatus: 'idle',
  }));
  const world = {
    front: false,
    selected: panes[1].target,
    show: (title) => (world.selected = panes[title === 'North' ? 0 : 1].target),
    become: (state) =>
      (panes[0].reportedStatus =
        { ready: 'idle', question: 'blocked' }[state] ?? state),
  };
  const view = () =>
    structuredClone({
      provenance: 'app-model',
      endpointGeneration: 1,
      panes,
      selected: world.selected,
      verifiedFocus: false,
    });
  world.backend = {
    recordCount: 1,
    helperAvailable: () => true,
    create: (_config, authority) => ({
      generation: 1,
      peerPid: 42,
      peerApp: '/sample/Herdr.app',
      peerKey: 'verified',
      recordKey: 'signed',
      dispose() {},
      observe: async () => view(),
      async deliver(_input, permit) {
        const lease = authority.begin(permit);
        const { target, conditions, slotOrder, viewed } = lease.context;
        // The real sender makes the same check before its one request.
        if (!matchesAppTarget(view(), target, conditions, slotOrder, viewed))
          throw Error('Changed');
        const preflight = view();
        lease.consume(this.peerKey, this.recordKey, this.generation);
        world.selected = panes.find(
          ({ target: { pane } }) => pane === target.pane,
        ).target;
        lease.postflight();
        return { status: 'requested', verifiedFocus: false, preflight };
      },
    }),
  };
  return world;
}
const herdrOnMac = async () => {
  const world = herdr();
  const d = await macDeck({
    world,
    desktop: noDesktop,
    dependencies: { appFocusBackend: world.backend },
    preferences: {
      macShowHerdrAgents: true,
      macHerdrAppHome: '/sample/mac',
      macHerdrFocusRequestEnabled: true,
    },
  });
  d.become = async (next) => {
    world.become(next);
    await d.wait(750);
  };
  return d;
};
const herdrProfile = async () => {
  const world = herdr();
  const h = harness({
    experimentalHerdrApp: true,
    appFocusBackend: world.backend,
  });
  h.api.keys.clear();
  await h.appear('herdr-app');
  await save(h, 'herdr-app', {
    herdrAppHome: '/sample/app',
    herdrAppFocusRequestEnabled: true,
  });
  const d = deck('herdr-app', h, {
    poll: () => h.controller('herdr-app').refresh(),
    front: () => {},
    show: world.show,
  });
  d.become = async (next) => {
    world.become(next);
    await d.wait(750);
  };
  return d;
};

const rexProfile = (name) => async () => {
  const h = harness({ fixtureConsent: true });
  const agents = ['North', 'South'].map((title, n) => ({
    session: 's',
    window: 'w' + n,
    block: 'ab'[n],
    pid: 42 + n,
    name,
    app: name === 'claude' ? 'claude-code' : 'codex',
    cwd: '/project',
    state: 'idle',
    statusAt: 'v0',
    chatName: title,
    terminalTitle: title,
    project: 'project',
  }));
  h.setLive(agents);
  h.api.keys.clear();
  await h.appear('rex');
  const d = deck('rex', h, {
    poll: () => h.controller('rex').refresh(),
    front: () => {},
    show: (title) => h.native(title === 'North' ? 'a' : 'b'),
  });
  let version = 0;
  d.become = async (next) => {
    h.change('a', { kind: null, ...blocked(next), statusAt: 'v' + ++version });
    await d.wait(2000);
  };
  return d;
};

module.exports = {
  desktopChats,
  herdrOnMac,
  herdrProfile,
  reasons,
  rexOnMac,
  rexProfile,
};
