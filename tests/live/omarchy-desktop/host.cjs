// OpenDeck's side of the plugin connection, for one built Omarchy plugin.
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { WebSocketServer } = require('ws');

const DEVICE = 'live-deck';
/** Rows one and two. The plugin's profile leaves row three to the user. */
const KEYS = 10;
const START_MS = 10_000;
const ARMED_MS = 420;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a person reads on a key, taken from the image the plugin sent. */
function read(image = '') {
  const svg = image
    ? Buffer.from(image.split(',')[1], 'base64').toString()
    : '';
  const lines = [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map(([, text]) =>
    text.replace(/&(lt|gt|quot|#39|amp);/g, (_, name) => {
      return { lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' }[name];
    }),
  );
  return {
    image,
    lines,
    // The same marks that src/render draws.
    dot: svg.includes('id="selected-agent"'),
    busy: svg.includes('id="busy-ring"'),
  };
}
/** Starts the plugin as OpenDeck does. The keys then draw by themselves. */
async function openHost({ plugin, env = process.env, node, changed }) {
  const uuid = path.basename(plugin);
  const action = uuid.replace(/\.sdPlugin$/, '') + '.key';
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const info = {
    application: {
      font: 'sans-serif',
      language: 'en',
      // What OpenDeck reports on Linux.
      platform: 'windows',
      platformVersion: '2.14.3',
      version: '2.14.3',
    },
    plugin: { uuid, version: '0.1.0.0' },
    devices: [
      { id: DEVICE, name: 'MK.2', size: { rows: 3, columns: 5 }, type: 0 },
    ],
    devicePixelRatio: 1,
    colors: {},
  };
  const child = spawn(
    node ?? process.execPath,
    [
      path.join(plugin, 'bin/plugin.cjs'),
      ...['-port', String(server.address().port)],
      ...['-pluginUUID', uuid, '-registerEvent', 'registerPlugin'],
      ...['-info', JSON.stringify(info)],
    ],
    { cwd: plugin, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let printed = 0;
  child.stdout.on('data', (data) => (printed += data.length));
  child.stderr.on('data', (data) => (printed += data.length));
  const exit = new Promise((resolve) => {
    child.once('error', () => resolve(null));
    child.once('exit', (code) => resolve(code));
  });
  let exited = false;
  void exit.then(() => (exited = true));
  const images = Array(KEYS);
  const changedAt = Array(KEYS).fill(0);
  const strays = new Set();
  async function close() {
    for (const client of server.clients) client.close();
    const code = await Promise.race([exit, wait(3000)]);
    child.kill();
    server.close();
    return code;
  }
  const socket = await Promise.race([
    once(server, 'connection').then(([client]) => client),
    exit.then(() => null),
    wait(START_MS).then(() => null),
  ]);
  if (!socket) {
    await close();
    throw Error('The plugin did not start');
  }
  socket.on('error', () => {});
  socket.on('message', (raw) => {
    const { event, context, payload } = JSON.parse(raw);
    const key = Number(context);
    if (event === 'setImage' && key >= 0 && key < KEYS) {
      const label = (image) => read(image).lines.join('\n');
      if (label(images[key]) !== label(payload.image))
        changedAt[key] = performance.now();
      images[key] = payload.image;
      changed?.();
    } else if (event !== 'registerPlugin' && event !== 'setTitle')
      strays.add(event);
  });
  const send = (event, key) => {
    if (socket.readyState !== 1) return;
    socket.send(
      JSON.stringify({
        event,
        action,
        context: String(key),
        device: DEVICE,
        payload: {
          controller: 'Keypad',
          coordinates: { column: key % 5, row: Math.floor(key / 5) },
          settings: {},
          state: 0,
          isInMultiAction: false,
        },
      }),
    );
  };
  for (let key = 0; key < KEYS; key++) send('willAppear', key);
  return {
    action,
    face: (key) => read(images[key]),
    /** Waits, as a person would, until the plugin accepts a press. It refuses a
     * key for 350 ms after a change, which its label may not show. */
    async settled(key) {
      const start = performance.now();
      while (
        performance.now() - start < 3000 &&
        performance.now() - Math.max(start, changedAt[key]) < ARMED_MS
      )
        await wait(20);
    },
    down: (key) => send('keyDown', key),
    up: (key) => send('keyUp', key),
    /** Drops a key that is down, without the press that its release would be. */
    cancel(key) {
      send('willDisappear', key);
      send('willAppear', key);
    },
    /** Whether the plugin is running, and what it sent that it should not. */
    health: () => ({ exited, printed, strays: [...strays] }),
    /** Disconnects like OpenDeck, and returns the plugin's exit code. */
    close,
  };
}
module.exports = { KEYS, openHost, wait };
