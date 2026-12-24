// The live deck as a page on this Mac, so that a person or an agent can press
// its keys. Only the trial chats are on it, and only they can be opened.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { APPS, ChatGone, Refusal } = require('./machine.cjs');
const { openDeck } = require('./deck.cjs');

const FILES = {
  '/': ['page.html', 'text/html'],
  '/page.js': ['page.js', 'text/javascript'],
};
const FRAME_MS = 250;
const READ_MS = 1500;
const REFUSED = /^(Press again|Focus unknown)/;
const live = {
  now: () => performance.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  limit: 20 * 60 * 1000,
};

/** The page and its socket, on a private port of this Mac. */
async function serve(connected) {
  const server = http.createServer((request, response) => {
    const [file, type] = FILES[request.url] ?? [];
    if (request.method !== 'GET' || !file) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'self'; img-src data:; style-src 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",
    });
    return response.end(fs.readFileSync(path.join(__dirname, file)));
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  // Another website open in the same browser must not reach the keys.
  server.on('upgrade', (request, socket, head) => {
    const { origin, host: asked } = request.headers;
    if (
      request.url !== '/control' ||
      origin !== 'http://' + host ||
      asked !== host
    )
      return socket.destroy();
    return sockets.handleUpgrade(request, socket, head, connected);
  });
  return {
    origin: 'http://' + host,
    send(message) {
      for (const client of sockets.clients)
        if (client.readyState === 1) client.send(message);
    },
    async close() {
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function browser(machine, providers, { say, signal, ports = {} }) {
  const { now, wait, limit, ...rest } = {
    ...live,
    // Trying row three takes longer.
    ...(ports.answers ? { limit: 3 * live.limit } : {}),
    ...ports,
  };
  const deck = await openDeck(machine, providers, { now, ...rest });
  const start = now();
  const presses = [];
  const focused = new Set();
  let held, trouble, sent;
  const state = () => ({
    trouble,
    presses,
    keys: Array.from({ length: 15 }, (_, key) => {
      const { lines, dot, busy } = deck.face(key);
      return { image: deck.image(key), lines, dot, busy };
    }),
  });

  /** Finishes a press, and notes what it opened without naming a private ID. */
  async function up({ key, label }) {
    const press = await deck.up(key);
    const after = (at) =>
      at === undefined ? null : Math.round(at - press.downAt);
    const said = deck.face(key).lines.join(' ');
    // The apps in front while the press was checked, in the order seen.
    const front =
      press.fronts
        .map(({ name, at }) => `${name} ${after(at)} ms`)
        .join(', ') || 'not read';
    const failed = REFUSED.test(said);
    if (failed)
      say(
        `+${((press.downAt - start) / 1000).toFixed(1)} s  ${said} after ${after(press.endedAt)} ms. In front: ${front}`,
      );
    presses.push({
      key,
      atMs: Math.round(press.downAt - start),
      label,
      opened: press.chat?.name ?? null,
      linkMs: after(press.openedAt),
      shownMs: after(press.shownAt),
      said,
      front: failed ? front : undefined,
    });
  }
  async function command(client, { method, key }) {
    if (method === 'state') return;
    if (method === 'focus' || method === 'blur') {
      if (method === 'focus') focused.add(client);
      else focused.delete(client);
      return deck.page(focused.size > 0);
    }
    if (!Number.isInteger(key) || key < 0 || key > 14)
      throw new Refusal('There is no such key.');
    if (method === 'down' || method === 'press') {
      if (held) throw new Refusal('Another key is down.');
      held = { client, key, label: deck.face(key).lines.join(' ') };
      deck.down(key);
      if (method === 'down') return;
    } else if (method !== 'up') throw new Refusal('There is no such command.');
    const mine = held;
    if (mine?.client !== client || mine.key !== key || mine.ending)
      throw new Refusal('That key is not down.');
    mine.ending = true;
    try {
      await up(mine);
    } finally {
      held = undefined;
    }
  }
  function connected(client) {
    client.on('error', () => client.terminate());
    client.on('message', async (raw) => {
      let id, error;
      try {
        const message = JSON.parse(raw.toString());
        id = message.id;
        await command(client, message);
      } catch (cause) {
        // Any other error could carry a path or a record.
        error = cause instanceof Refusal ? cause.message : 'Command refused.';
      }
      if (client.readyState === 1)
        client.send(JSON.stringify({ id, error, state: state() }));
    });
    // A page that closes with a key down must not press it.
    client.on('close', () => {
      focused.delete(client);
      deck.page(focused.size > 0);
      if (held?.client !== client || held.ending) return;
      deck.cancel(held.key);
      held = undefined;
    });
    client.send(JSON.stringify({ state: state() }));
  }

  const page = await serve(connected);
  let read = start,
    ended = 'Stopped.';
  try {
    say(`DeckShep live deck: ${page.origin}`);
    say(
      `Its keys open the trial chats in your real ${providers.map((p) => APPS[p].name).join(' and ')} app. It ends after ${Math.round(limit / 60000)} minutes, or with Ctrl-C.`,
    );
    while (!signal?.aborted) {
      if (now() - start >= limit) {
        ended = 'The time is up.';
        break;
      }
      await wait(FRAME_MS);
      deck.animate();
      // A press does its own reading.
      if (!held && now() - read >= READ_MS) {
        try {
          await deck.refresh();
          trouble = undefined;
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
          if (error instanceof ChatGone) {
            ended = error.message;
            break;
          }
          trouble = error.message;
        }
        read = now();
      }
      const next = JSON.stringify({ state: state() });
      if (next !== sent) page.send((sent = next));
    }
  } finally {
    if (held && !held.ending) deck.cancel(held.key);
    await page.close();
    await deck.close();
  }
  say(ended);
  return presses.map(
    ({ atMs, label, opened, linkMs, shownMs, said, front }) => ({
      group: 'Presses',
      item: label || 'Blank key',
      // The deck ignored the press, as it does with a second click, or the chat
      // was not seen on screen.
      outcome:
        REFUSED.test(said) || (opened && shownMs === null) ? 'unsure' : 'pass',
      note:
        `+${(atMs / 1000).toFixed(1)} s, ` +
        (opened
          ? `opened ${opened}, link ${linkMs} ms, on screen ${shownMs ?? 'not seen'}${shownMs === null ? '' : ' ms'}`
          : `opened nothing, then showed ${said || 'nothing'}`) +
        (front ? `, in front: ${front}` : ''),
    }),
  );
}
module.exports = { browser };
