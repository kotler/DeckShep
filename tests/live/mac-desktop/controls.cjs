// Row three on the live deck. It uses the plugin's own code with a hook built
// here, because the shipped hook only believes a plugin that Stream Deck started.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { ControlSetup } = require('../../../src/app/control-setup');
const { nativeSenderCheck } = require('../../../src/mac/control-sender');
const { openControlSocket } = require('../../../src/mac/control-socket');
const {
  desktopStatusEnabled,
  settleDesktopTurn,
} = require('../../../src/mac/status');
const {
  buildHooks,
  nodeArguments,
  root,
  underBash,
} = require('../../helpers/control-hook.cjs');
const { APPS, Refusal } = require('./machine.cjs');

/** What Queue sends on the live deck. */
const MESSAGE = 'Reply with exactly these words: queued message received';
const at = (machine) => {
  const folder = machine.controls;
  return {
    folder,
    bin: path.join(folder, 'bin'),
    hook: path.join(folder, 'bin/mac-control-hook'),
    script: path.join(folder, 'bin/plugin.js'),
    socket: path.join(folder, 'hook.sock'),
  };
};
const setup = (machine, provider) =>
  new ControlSetup(provider, {
    settings: machine.hookFiles[provider],
    state: machine.controls,
    hook: at(machine).hook,
    socket: at(machine).socket,
  });
const turnedOn = (machine) =>
  Object.keys(APPS).filter((provider) => setup(machine, provider).enabled());

/** Builds the hook and its helper into the live deck's own folder. */
async function build(machine) {
  const { folder, bin, hook, script } = at(machine);
  fs.mkdirSync(bin, { recursive: true, mode: 0o700 });
  const temporary = fs.mkdtempSync(path.join(folder, 'build-'));
  try {
    await buildHooks(temporary, ['trusting', 'peer']);
    fs.renameSync(path.join(temporary, 'trusting'), hook);
    fs.renameSync(
      path.join(temporary, 'peer'),
      path.join(bin, 'herdr-app-peer'),
    );
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  const main = path.join(root, machine.main ?? 'tests/live/mac-desktop.cjs');
  fs.writeFileSync(
    script,
    `require(${JSON.stringify(main)}).start(process.argv.slice(2));\n`,
    { mode: 0o600 },
  );
}
/** `controls on` or `controls off`: changes both apps' hooks, or one app's. */
async function controls(machine, providers, { say, ports = {} }, on) {
  if (on) {
    for (const provider of providers)
      if (!desktopStatusEnabled(provider, machine.state))
        throw new Refusal(`${APPS[provider].name}: turn on Show status first.`);
    say('Building the hook. This takes about 20 seconds.');
    await (ports.build ?? build)(machine);
  }
  for (const provider of providers) {
    const target = setup(machine, provider);
    if (!on && !target.enabled()) continue;
    try {
      target.preview(on);
      target.apply();
    } catch {
      throw new Refusal(
        `${APPS[provider].name}: its hooks could not be changed. Nothing else was tried.`,
      );
    }
    say(`${APPS[provider].name}: live deck controls are ${on ? 'on' : 'off'}.`);
  }
  if (on && providers.includes('codex'))
    say(
      'Trust the new entries with /hooks in the Codex CLI, then restart ChatGPT.',
    );
  if (!on && !turnedOn(machine).length)
    // The backups of the hook files stay.
    fs.rmSync(at(machine).bin, { recursive: true, force: true });
  return [];
}
/** The live deck's ports for row three, or nothing while its hooks are off.
 * Requests from other chats go straight to the app. */
function controlPorts(machine, providers) {
  const on = turnedOn(machine).filter((name) => providers.includes(name));
  if (!on.length) return undefined;
  const { socket } = at(machine);
  const check = senderCheck(machine);
  return {
    enabled: (provider) =>
      on.includes(provider) &&
      setup(machine, provider).enabled() &&
      desktopStatusEnabled(provider, machine.state),
    message: () => MESSAGE,
    open: (ports) => openControlSocket(socket, { ...ports, check }),
    settle: (provider, session) =>
      settleDesktopTurn(provider, session, machine.state),
  };
}
/** Accepts the hook built here, and no other. */
function senderCheck(machine) {
  const { bin, hook } = at(machine);
  const hash = (name) =>
    createHash('sha256')
      .update(fs.readFileSync(path.join(bin, name)))
      .digest('hex');
  return nativeSenderCheck({
    bin: fs.realpathSync(bin),
    hook: fs.realpathSync(hook),
    peerHash: hash('herdr-app-peer'),
    hookHash: hash('mac-control-hook'),
  });
}
/** Starts the deck again from bash, which is what its hook checks. */
async function underTrustedShell(machine, args, signal) {
  const child = spawn(
    '/bin/bash',
    underBash(process.execPath, [
      ...nodeArguments(at(machine).script),
      ...args,
    ]),
    { cwd: root, stdio: ['pipe', 'inherit', 'inherit'] },
  );
  // The deck ends properly when its input closes, even if this program dies.
  const end = () => child.stdin.end();
  signal?.addEventListener('abort', end);
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code ?? 1));
  });
}
const startedByShell = (machine) =>
  path.resolve(process.argv[1] ?? '') === at(machine).script;

module.exports = {
  MESSAGE,
  at,
  build,
  controlPorts,
  controls,
  senderCheck,
  setup,
  startedByShell,
  turnedOn,
  underTrustedShell,
};
