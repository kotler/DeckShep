// The whole Mac profile as a web page, on the owner's real apps and agents.
// Only the owner asks for a run. It reads what the installed plugin reads, and
// a click opens a real chat or agent. It never types, answers or changes a
// setting: row three and the microphone stay with the installed plugin.
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApplication } = require('../../src/app/controller');
const { ClaudeChats } = require('../../src/mac/claude-chats');
const { CodexChats } = require('../../src/mac/codex-chats');
const { MacSource } = require('../../src/mac/source');
const { HookStatus } = require('../../src/mac/status');
const {
  bringForward,
  LaunchServices,
  peerInFront,
} = require('../../src/mac/system');
const { serve } = require('./deck-page.cjs');
const { readFace } = require('./mac-desktop/deck.cjs');

const LIMIT_MS = 12 * 60 * 60 * 1000;
const PLUGIN =
  'Library/Application Support/com.elgato.StreamDeck/Plugins/com.kotl3r.deckshep.sdPlugin';
const about =
  'These are your real agents and chats. A click opens one, as on the deck. Row three stays blank here.';

function desktop(installed) {
  const system = new LaunchServices();
  const unavailable = () => {
    throw Error('Use the installed plugin');
  };
  const setup = {
    enabled: () => false,
    preview: unavailable,
    apply: unavailable,
    undo: unavailable,
    clear: unavailable,
  };
  return {
    controls: { claude: setup, codex: setup },
    setup: { claude: setup, codex: setup },
    peerInFront,
    bringForward,
    rexInFront: () => system.rexInFront(),
    source: (settings) =>
      new MacSource(
        settings,
        system,
        { claude: new ClaudeChats(), codex: new CodexChats() },
        new HookStatus(path.join(installed, 'state')),
      ),
  };
}

async function main({ env = process.env, home = os.homedir(), mac } = {}) {
  if (
    env.CI !== undefined ||
    env.ASW_LIVE !== '1' ||
    env.ASW_LIVE_AUTHORIZATION !== 'owner-mac-profile'
  )
    throw Error('Needs the owner. See the top of this file.');
  const theme = env.DECKSHEP_THEME === 'band' ? 'band' : 'quiet';
  const installed = path.join(home, PLUGIN);
  if (!mac && !fs.existsSync(path.join(installed, 'manifest.json')))
    throw Error('DeckShep is not installed.');
  const keys = Array.from({ length: 15 }, () => ({
    image: '',
    lines: [],
    dot: false,
  }));
  const presses = [];
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1,
    // Settings live in memory only, and nothing reaches Stream Deck.
    deliver({ event, context, payload }) {
      if (event !== 'setImage') return;
      const { lines, dot } = readFace(
        Buffer.from(payload.image.split(',')[1], 'base64').toString(),
      );
      keys[Number(context)] = { image: payload.image, lines, dot };
    },
    send() {},
  });
  const app = createApplication({
    experimentalHerdrApp: true,
    mac: mac ?? desktop(installed),
    socket,
  });
  app.receive({
    event: 'didReceiveGlobalSettings',
    payload: {
      settings: {
        version: 3,
        revision: 1,
        shared: {},
        experimental: { herdrApp: true },
        profiles: {
          rex: {},
          herdr: {},
          'herdr-app': {},
          mac: {
            macTheme: theme,
            macShowClaudeChats: true,
            macShowCodexChats: true,
            macShowRexAgents: true,
            macRexVisiblePane: true,
            macShowHerdrAgents: true,
            macHerdrFocusRequestEnabled: true,
          },
        },
      },
    },
  });
  for (let key = 0; key < 15; key++)
    app.receive({
      event: 'willAppear',
      context: String(key),
      payload: {
        settings: { profileScope: 'mac' },
        coordinates: { row: Math.floor(key / 5), column: key % 5 },
      },
    });
  const state = () => ({ keys, presses });
  const send = (event, key) => app.receive({ event, context: String(key) });
  const owners = new Map();
  const page = await serve((client) => {
    client.on('error', () => client.terminate());
    client.on('message', (raw) => {
      let id, error;
      try {
        const message = JSON.parse(raw.toString());
        ({ id } = message);
        const { method, key } = message;
        if (['down', 'up', 'press'].includes(method)) {
          if (!Number.isInteger(key) || key < 0 || key > 14)
            throw Error('There is no such key.');
          if (method !== 'up') {
            presses.unshift({
              text: `${new Date().toLocaleTimeString()}  ${keys[key].lines.join(' ') || 'Blank key'}`,
            });
            presses.length = Math.min(presses.length, 20);
            owners.set(key, client);
            send('keyDown', key);
          }
          if (method !== 'down' && owners.get(key) === client) {
            owners.delete(key);
            send('keyUp', key);
          }
        }
      } catch {
        error = 'Command refused.';
      }
      client.send(JSON.stringify({ id, error, state: state() }));
    });
    client.on('close', () => {
      // A key held by a closed page leaves the deck instead of being tapped.
      for (const [key, owner] of owners)
        if (owner === client) {
          owners.delete(key);
          const settings = { profileScope: 'mac' };
          const coordinates = { row: Math.floor(key / 5), column: key % 5 };
          send('willDisappear', key);
          app.receive({
            event: 'willAppear',
            context: String(key),
            payload: { settings, coordinates },
          });
        }
    });
    client.send(JSON.stringify({ state: state() }));
  }, about);
  let previous;
  const timer = setInterval(() => {
    const next = JSON.stringify({ state: state() });
    if (next !== previous) page.send((previous = next));
  }, 100);
  return {
    origin: page.origin,
    keys,
    async close() {
      clearInterval(timer);
      for (let key = 0; key < 15; key++) send('willDisappear', key);
      await page.close();
    },
  };
}

/** Runs until it is stopped. The bundled page starts it by name. */
async function start() {
  try {
    const deck = await main();
    console.log('DeckShep live deck: ' + deck.origin);
    const stop = () => void deck.close().finally(() => process.exit(0));
    for (const name of ['SIGINT', 'SIGTERM']) process.on(name, stop);
    setTimeout(stop, LIMIT_MS);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
if (require.main === module) void start();
module.exports = { main, start };
