// Runs inside the sandbox. Starts a private desktop and stand-in agents, presses
// keys on the built plugin, and checks each key and Hyprland's focused window.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { openHost, wait } = require('./host.cjs');
const hyprland = require('./hyprland.cjs');

const { HOME, XDG_CONFIG_HOME, XDG_RUNTIME_DIR, SANDBOX_PART } = process.env;
const AGENTS = path.join(XDG_RUNTIME_DIR, 'agents');
const APPS = {
  codex: '/usr/lib/chatgpt/ChatGPT',
  claude: '/usr/lib/claude-desktop/claude-desktop',
};
const PLUGIN = path.join(
  XDG_CONFIG_HOME,
  'opendeck/plugins/com.kotl3r.deckshep.omarchy.sdPlugin',
);
const results = [];
/** Saved after each step, so a run that stops early still says how far it got. */
function record(item, outcome, note) {
  results.push({ item, outcome, note });
  fs.writeFileSync('/out/results.json', JSON.stringify(results));
}
async function until(check, ms) {
  const end = performance.now() + ms;
  do {
    if (await check()) return true;
    await wait(30);
  } while (performance.now() < end);
  return false;
}
async function must(check, ms, what) {
  if (!(await until(check, ms))) throw Error(what);
}
function background(command, args, env = {}, log = 'ignore') {
  const child = spawn(command, args, {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ...env },
  });
  child.on('error', () => {});
  child.unref();
}

async function desktop() {
  // The sandbox has no session bus. These stop Hyprland from looking for one.
  Object.assign(process.env, {
    HYPRLAND_NO_SD_VARS: '1',
    HYPRLAND_NO_SD_NOTIFY: '1',
    HYPRLAND_NO_SD_TARGET: '1',
    HYPRLAND_NO_CRASHREPORTER: '1',
  });
  fs.writeFileSync('/tmp/sway.conf', 'output HEADLESS-1 resolution 1600x900\n');
  fs.writeFileSync(
    '/tmp/hyprland.lua',
    'hl.config({ animations = { enabled = false }, misc = { disable_hyprland_logo = true, disable_splash_rendering = true } })\n',
  );
  background('sway', ['-c', '/tmp/sway.conf'], {
    LD_PRELOAD: '/tools/xdg-shell.so',
    WLR_BACKENDS: 'headless',
    WLR_LIBINPUT_NO_DEVICES: '1',
  });
  const outer = path.join(XDG_RUNTIME_DIR, 'wayland-1');
  await must(() => fs.existsSync(outer), 8000, 'Sway did not start');
  background('Hyprland', ['--config', '/tmp/hyprland.lua'], {
    WAYLAND_DISPLAY: 'wayland-1',
  });
  await must(
    () => {
      try {
        const [first] = JSON.parse(
          execFileSync('hyprctl', ['-j', 'instances'], { stdio: 'pipe' }),
        );
        process.env.HYPRLAND_INSTANCE_SIGNATURE = first.instance;
        process.env.WAYLAND_DISPLAY = first.wl_socket;
        return !!first.wl_socket;
      } catch {
        return false;
      }
    },
    12000,
    'Hyprland did not start',
  );
}
function cli(...args) {
  execFileSync(
    process.execPath,
    [path.join(PLUGIN, 'bin/deckshep.cjs'), ...args],
    { stdio: 'pipe' },
  );
}
/** Installs the plugin the way docs/OMARCHY.md says to. */
function install() {
  for (const dir of ['bin', 'api', 'web', 'docs', '.claude/sessions', '.codex'])
    fs.mkdirSync(path.join(HOME, dir), { recursive: true, mode: 0o700 });
  fs.mkdirSync(AGENTS, { mode: 0o700 });
  for (const name of ['claude', 'codex'])
    fs.copyFileSync('/tools/agent', path.join(HOME, 'bin', name));
  fs.cpSync('/plugin', PLUGIN, { recursive: true });
  const profiles = path.join(XDG_CONFIG_HOME, 'opendeck/profiles/sandbox');
  fs.mkdirSync(profiles, { recursive: true, mode: 0o700 });
  cli('enable', 'claude', path.join(HOME, 'bin/claude'));
  cli('enable', 'codex', path.join(HOME, 'bin/codex'));
  cli('profile');
  return JSON.parse(fs.readFileSync(path.join(profiles, 'Omarchy.json')));
}
/** The exact command DeckShep added for an event. */
function hookCommand(provider) {
  const file =
    provider === 'claude' ? '.claude/settings.json' : '.codex/hooks.json';
  const { hooks } = JSON.parse(fs.readFileSync(path.join(HOME, file)));
  return hooks.Stop[0].hooks[0].command;
}

const windows = {};
async function open(name, command, args, env) {
  const before = new Set(await hyprland.windows());
  background(command, args, env);
  await must(
    async () => {
      const id = (await hyprland.windows()).find((id) => !before.has(id));
      if (id) windows[name] = id;
      return !!id;
    },
    6000,
    `No window for ${name}`,
  );
}
/** One stand-in agent, and the events it reports. */
class Agent {
  #count = 0;
  session = randomUUID();
  constructor(name, provider, folder) {
    Object.assign(this, { name, provider, folder });
    this.base = path.join(AGENTS, name);
    execFileSync('mkfifo', ['-m', '600', this.base]);
    this.env = { STANDIN: this.base, STANDIN_HOOK: hookCommand(provider) };
  }
  async started() {
    await must(
      () => {
        try {
          this.pid = Number(fs.readFileSync(this.base + '.pid', 'utf8'));
        } catch {
          // Not written yet.
        }
        return !!this.pid;
      },
      4000,
      `${this.name} did not start`,
    );
    return this;
  }
  /** What Claude Code writes about its own session. */
  is(status) {
    const file = path.join(HOME, '.claude/sessions', this.pid + '.json');
    const session = {
      pid: this.pid,
      kind: 'interactive',
      entrypoint: 'cli',
      sessionId: this.session,
      cwd: path.join(HOME, this.folder),
      status,
      statusUpdatedAt: Date.now(),
    };
    fs.writeFileSync(file + '.new', JSON.stringify(session), { mode: 0o600 });
    fs.renameSync(file + '.new', file);
  }
  async report(event, fields = {}) {
    const file = `${this.base}.${++this.#count}`;
    const body = { session_id: this.session, hook_event_name: event };
    fs.writeFileSync(file, JSON.stringify({ ...body, ...fields }));
    fs.appendFileSync(this.base, file + '\n');
    await must(
      () => fs.existsSync(file + '.done'),
      6000,
      `The ${event} hook did not finish`,
    );
  }
  quit() {
    fs.appendFileSync(this.base, 'quit\n');
  }
}
async function terminal(name, provider, folder, shared) {
  const agent = new Agent(name, provider, folder);
  // Foot's server starts a program with its own environment, not the client's.
  const env = shared
    ? ['env', ...Object.entries(agent.env).map((pair) => pair.join('='))]
    : [];
  const run = [
    ...['-D', path.join(HOME, folder)],
    ...env,
    path.join(HOME, 'bin', provider),
  ];
  if (shared)
    await open(
      name,
      process.execPath,
      [path.join(PLUGIN, 'bin/deckshep.cjs'), 'footclient', ...run],
      agent.env,
    );
  else await open(name, 'foot', run, agent.env);
  await agent.started();
  if (provider === 'claude') agent.is('idle');
  return agent;
}
/** Foot in the place of the packaged app, with the app's own kind of worker. */
async function app(name, provider) {
  const image = APPS[provider];
  if (!fs.existsSync(path.dirname(image))) return;
  const agent = new Agent(name, provider, 'web');
  let worker = path.join(HOME, 'bin/claude');
  let args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
  ];
  if (provider === 'codex') {
    worker = path.join(path.dirname(image), 'resources/codex');
    args = ['app-server'];
    fs.mkdirSync(path.dirname(worker));
    fs.copyFileSync('/tools/agent', worker);
  }
  fs.copyFileSync('/usr/bin/foot', image);
  await open(name, image, ['--app-id=' + provider, worker, ...args], {
    ...agent.env,
    ...(provider === 'claude'
      ? {
          CLAUDE_CODE_ENTRYPOINT: 'claude-desktop',
          CLAUDE_CODE_HOST_SESSION_ID: 'local_' + randomUUID(),
        }
      : {}),
  });
  return agent.started();
}

/** The checks. Every one compares a key or the window that is in front. */
function checks(deck) {
  const text = (key) => deck.face(key).lines.join(' ');
  const row = (from) =>
    [0, 1, 2, 3, 4].map((n) => text(from + n) || 'blank').join(' | ');
  const shows = async (item, key, wanted, ms = 6000) => {
    const right = () => wanted.test(text(key));
    const passed = await until(right, ms);
    record(item, passed ? 'pass' : 'fail', passed ? '' : `showed ${text(key)}`);
  };
  const deckShows = async (item, wanted) => {
    const passed = await until(() => wanted(text), 6000);
    const note = passed ? '' : `showed ${row(0)} and ${row(5)}`;
    record(item, passed ? 'pass' : 'fail', note);
  };
  const press = async (key, hold = 60) => {
    await deck.settled(key);
    deck.down(key);
    await wait(hold);
    deck.up(key);
  };
  const nameOf = (id) =>
    Object.keys(windows).find((name) => windows[name] === id) ?? 'nothing';
  return {
    text,
    shows,
    deckShows,
    press,
    async focuses(item, name, key, hold) {
      await press(key, hold);
      let id;
      const passed = await until(async () => {
        ({ id } = await hyprland.front());
        return id === windows[name];
      }, 3000);
      const note = passed ? '' : `${nameOf(id)} was in front`;
      record(item, passed ? 'pass' : 'fail', note);
      if (passed)
        await until(() => [0, 1, 2, 3, 4].some((n) => deck.face(n).dot), 2000);
    },
    async editor() {
      await hyprland.focus(windows.editor);
      await must(
        async () => (await hyprland.front()).id === windows.editor,
        2000,
        'The editor did not come to the front',
      );
      await wait(150);
    },
  };
}
const NEXT = 5,
  PAGE = 6,
  COLLAPSE = 7,
  GROUP = 8,
  ATTENTION = 9,
  HOLD_MS = 700;
const bash = (id) => ({ tool_name: 'Bash', tool_use_id: id });

const parts = {
  async navigation(deck, c) {
    await c.deckShows('row two is blank with one agent', (text) =>
      [NEXT, PAGE, COLLAPSE, GROUP, ATTENTION].every((key) => !text(key)),
    );
    const web = await terminal('web', 'claude', 'web');
    await terminal('codex api', 'codex', 'api');
    await terminal('codex docs', 'codex', 'docs');
    await terminal('shared 1', 'claude', 'docs', true);
    await terminal('shared 2', 'claude', 'docs', true);
    await c.shows('row one follows the focus to page two', PAGE, /2\/2/);
    await c.press(PAGE);
    await c.shows('Page goes round to page one', PAGE, /1\/2/);
    const order = ['api', 'web', 'codex api', 'codex docs', 'shared 1'];
    for (const [key, name] of order.entries()) {
      await c.focuses(`key ${key + 1} focuses its own window`, name, key);
      await c.deckShows(`key ${key + 1} has the dot`, () =>
        [0, 1, 2, 3, 4].every((n) => deck.face(n).dot === (n === key)),
      );
    }
    await c.editor();
    await c.focuses('Next goes on from the last agent', 'shared 2', NEXT);
    await c.shows('Next turns the page', PAGE, /2\/2/);
    await c.focuses('holding Next goes back', 'shared 1', NEXT, HOLD_MS);
    await c.shows('holding Next turns the page back', PAGE, /1\/2/);
    await c.press(GROUP);
    await c.deckShows(
      'Group by app lists both apps with their agents',
      (text) =>
        /^Claude 4 agents/.test(text(0)) && /^Codex 2 agents/.test(text(1)),
    );
    await c.press(1);
    await c.deckShows(
      'opening Codex shows only its agents',
      (text) =>
        /^api Codex/.test(text(0)) &&
        /^docs Codex/.test(text(1)) &&
        !/Codex|Claude/.test(text(2)),
    );
    await c.press(GROUP);
    await c.shows('Back returns to the apps', 0, /^Claude 4 agents/);
    await c.press(GROUP);
    await c.shows('Show all agents ungroups', 1, /^web Claude/);
    web.quit();
    await c.shows('an ended agent leaves a gap', COLLAPSE, /^Collapse/);
    await c.press(COLLAPSE);
    await c.shows('Collapse closes it', 1, /^api Codex/);
    await c.editor();
    await c.focuses('a moved key focuses its own window', 'codex api', 1);
  },
  async terminals(deck, c, claude) {
    const codex = await terminal('codex api', 'codex', 'api');
    await c.editor();
    await claude.report('UserPromptSubmit');
    claude.is('busy');
    await c.shows('Claude: a prompt shows Working', 0, /Working$/);
    await claude.report('PreToolUse', bash('one'));
    await claude.report('PermissionRequest', { tool_name: 'Bash' });
    claude.is('waiting');
    await c.shows('Claude: a permission request shows Approve', 0, /Approve$/);
    await c.shows('Attention counts the request', ATTENTION, /1 agent/);
    await c.focuses('Attention goes to the request', 'api', ATTENTION);
    await c.editor();
    await claude.report('PostToolUse', bash('one'));
    claude.is('busy');
    await c.shows('Claude: an approved request shows Working', 0, /Working$/);
    await claude.report('PreToolUse', {
      tool_name: 'AskUserQuestion',
      tool_use_id: 'ask',
    });
    claude.is('waiting');
    await c.shows('Claude: a question shows Asking', 0, /Asking$/);
    await claude.report('Stop');
    claude.is('idle');
    await c.shows('Claude: a finished reply shows Done', 0, /Done$/);
    await c.focuses('Attention goes to the finished reply', 'api', ATTENTION);
    await c.shows('Done becomes Ready once it has been seen', 0, /Ready$/);
    await c.shows('Attention is blank again', ATTENTION, /^$/);
    await c.editor();
    await claude.report('UserPromptSubmit');
    await claude.report('StopFailure');
    await c.shows('Claude: a failed turn shows Error', 0, /Error$/);

    await codex.report('SessionStart');
    await c.shows('Codex: a new session shows Ready', 1, /Ready$/);
    await codex.report('UserPromptSubmit', { turn_id: 'a' });
    await c.shows('Codex: a prompt shows Working', 1, /Working$/);
    await codex.report('PreToolUse', { turn_id: 'a', ...bash('two') });
    // As Codex 0.180 sends it: the request does not say which call it is for.
    await codex.report('PermissionRequest', {
      turn_id: 'a',
      tool_name: 'Bash',
    });
    await c.shows('Codex: a permission request shows Approve', 1, /Approve$/);
    await c.focuses(
      'Attention puts a request before an error',
      'codex api',
      ATTENTION,
    );
    await c.editor();
    await codex.report('PostToolUse', { turn_id: 'a', ...bash('two') });
    const cleared = await until(() => /Working$/.test(c.text(1)), 2000);
    record(
      'Codex: an approved request shows Working',
      cleared ? 'pass' : 'known',
      cleared ? '' : 'Approve stays until the turn ends',
    );
    await codex.report('Stop', { turn_id: 'a' });
    await c.shows('Codex: a finished reply shows Done', 1, /Done$/);
    const transcript_path = path.join(HOME, '.codex/rollout.jsonl');
    const payload = { turn_id: 'b', approvals_reviewer: 'auto_review' };
    fs.writeFileSync(
      transcript_path,
      JSON.stringify({ type: 'turn_context', payload }) + '\n',
      { mode: 0o600 },
    );
    await codex.report('UserPromptSubmit', { turn_id: 'b' });
    await c.shows('Codex: the next prompt shows Working', 1, /Working$/);
    await codex.report('PermissionRequest', {
      turn_id: 'b',
      tool_name: 'Bash',
      transcript_path,
    });
    const lit = await until(() => /Approve$/.test(c.text(1)), 2000);
    record(
      'Codex: a request it reviews itself does not show Approve',
      lit ? 'fail' : 'pass',
    );
  },
  async apps(deck, c) {
    let at = 0;
    for (const [name, provider] of [
      ['Codex app', 'codex'],
      ['Claude app', 'claude'],
    ]) {
      const agent = await app(name, provider);
      if (!agent) {
        record(name, 'unsure', 'its package is not installed');
        continue;
      }
      at++;
      await c.editor();
      await c.shows(
        `${name}: its window has a key`,
        at,
        new RegExp('^' + name),
      );
      await c.focuses(`${name}: the key focuses the window`, name, at);
      await c.editor();
      await agent.report('SessionStart');
      await c.shows(`${name}: a new chat shows Ready`, at, /Ready$/);
      await agent.report('UserPromptSubmit', { turn_id: 'a' });
      await c.shows(`${name}: a prompt shows Working`, at, /Working$/);
      await agent.report('PreToolUse', { turn_id: 'a', ...bash('one') });
      await agent.report('PermissionRequest', {
        turn_id: 'a',
        tool_name: 'Bash',
      });
      await c.shows(
        `${name}: a permission request shows Approve`,
        at,
        /Approve$/,
      );
      await c.focuses(
        `${name}: Attention goes to the request`,
        name,
        ATTENTION,
      );
      await c.editor();
      await agent.report('PostToolUse', { turn_id: 'a', ...bash('one') });
      await c.shows(
        `${name}: an approved request shows Working`,
        at,
        /Working$/,
      );
      await agent.report('Stop', { turn_id: 'a' });
      await c.shows(`${name}: a finished reply shows Done`, at, /Done$/);
      await c.focuses(
        `${name}: Attention goes to the finished reply`,
        name,
        ATTENTION,
      );
      await c.shows(
        `${name}: Done becomes Ready once it has been seen`,
        at,
        /Ready$/,
      );
      await c.editor();
    }
  },
};

async function main() {
  await desktop();
  const profile = install();
  background('foot', ['--server']);
  await open('editor', 'foot', ['sleep', 'infinity']);
  const first = await terminal('api', 'claude', 'api');
  const deck = await openHost({ plugin: PLUGIN });
  const c = checks(deck);
  record(
    'the profile puts DeckShep on rows one and two only',
    profile.keys.every(
      (key, n) => (key?.action.uuid === deck.action) === n < 10,
    )
      ? 'pass'
      : 'fail',
  );
  await c.shows('an agent that was already open gets key 1', 0, /^api Claude/);
  await parts[SANDBOX_PART](deck, c, first);
  const { exited, printed, strays } = deck.health();
  record('the plugin kept running', exited ? 'fail' : 'pass');
  record('the plugin printed nothing', printed ? 'fail' : 'pass');
  record('it sent only images and titles', strays.length ? 'fail' : 'pass');
  const code = await deck.close();
  record('it exits when OpenDeck goes away', code === 0 ? 'pass' : 'fail');
}
main().then(
  () => process.exit(0),
  (error) => {
    // Everything in the sandbox is made up, so the reason is safe to show.
    record('the run finished', 'fail', error.message);
    process.exit(1);
  },
);
