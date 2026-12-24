// The built plugin on a page, with this desktop's own windows. A press only
// moves the focus, as on a real deck. It never sends input to an agent.
const { serve } = require('../deck-page.cjs');
const { KEYS, openHost, wait } = require('./host.cjs');
const hyprland = require('./hyprland.cjs');

const LIMIT_MS = 20 * 60 * 1000;
const FRONT_MS = 1500;
const GROUP_KEY = 8;
const REFUSED = /^(Press again|Focus unknown)/;

async function browser({
  plugin,
  say,
  signal,
  env,
  front = hyprland.front,
  limit = LIMIT_MS,
}) {
  let dirty = true;
  const deck = await openHost({ plugin, env, changed: () => (dirty = true) });
  const start = performance.now();
  const presses = [];
  const blank = { image: '', lines: [], dot: false, busy: false };
  let held, page;
  const state = () => ({
    presses,
    keys: Array.from({ length: 15 }, (_, key) =>
      key < KEYS ? deck.face(key) : blank,
    ),
  });
  async function up({ key, label, before, at }) {
    deck.up(key);
    let shown;
    const from = performance.now();
    while (shown === undefined && performance.now() - from < FRONT_MS) {
      const now = await front();
      if (now.id !== before.id) shown = now.name;
      else await wait(40);
    }
    const shownMs = Math.round(performance.now() - from);
    presses.push({
      key,
      atMs: Math.round(at - start),
      label,
      opened: shown ?? null,
      shownMs: shown === undefined ? null : shownMs,
      said: deck.face(key).lines.join(' '),
      // An agent's key should reach its window, unless that is already in front.
      missed:
        shown === undefined &&
        key < 5 &&
        /(?:Ready|Working|Asking|Approve|Done|Error|Unknown|Window|Focus only)$/.test(
          label,
        ) &&
        !/\d agents? /.test(label) &&
        !deck.face(key).dot,
    });
  }
  async function command(client, { method, key }) {
    if (['state', 'focus', 'blur'].includes(method)) return;
    if (!Number.isInteger(key) || key < 0 || key > 14)
      throw new Refusal('There is no such key.');
    if (method === 'down' || method === 'press') {
      if (held) throw new Refusal('Another key is down.');
      const { lines } = deck.face(key);
      if (key === GROUP_KEY && lines.length && lines[0] !== 'Back')
        throw new Refusal('Group by app would change your saved setting.');
      const mine = { client, key, label: lines.join(' ') };
      held = mine;
      if (method === 'press' && key < KEYS) await deck.settled(key);
      try {
        mine.before = await front();
      } catch {
        held = undefined;
        throw new Refusal('Hyprland did not answer.');
      }
      // The page may have closed meanwhile.
      if (held !== mine) return;
      mine.at = performance.now();
      if (key < KEYS) deck.down(key);
      if (method === 'down') return;
      await wait(60);
    } else if (method !== 'up') throw new Refusal('There is no such command.');
    // A quick click can release the key before its press has been sent.
    while (held?.client === client && held.key === key && !held.at)
      await wait(5);
    const mine = held;
    if (mine?.client !== client || mine.key !== key || mine.ending)
      throw new Refusal('That key is not down.');
    mine.ending = true;
    try {
      if (key < KEYS) await up(mine);
    } catch {
      throw new Refusal('Hyprland did not answer.');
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
        // Any other error could carry a path.
        error = cause instanceof Refusal ? cause.message : 'Command refused.';
      }
      if (client.readyState === 1)
        client.send(JSON.stringify({ id, error, state: state() }));
    });
    // A page that closes with a key down must not press it.
    client.on('close', () => {
      if (held?.client !== client || held.ending) return;
      if (held.at && held.key < KEYS) deck.cancel(held.key);
      held = undefined;
    });
    client.send(JSON.stringify({ state: state() }));
  }

  let ended = 'Stopped.';
  try {
    page = await serve(
      connected,
      'These keys focus the real windows on this desktop.',
    );
    say(`DeckShep live deck: ${page.origin}`);
    say(`It ends after ${Math.round(limit / 60000)} minutes, or with Ctrl-C.`);
    while (!signal?.aborted) {
      if (performance.now() - start >= limit) {
        ended = 'The time is up.';
        break;
      }
      if (deck.health().exited) {
        ended = 'The plugin stopped.';
        break;
      }
      if (dirty) {
        dirty = false;
        page.send(JSON.stringify({ state: state() }));
      }
      await wait(50);
    }
  } finally {
    await page?.close();
    await deck.close();
  }
  say(ended);
  // Key labels can name private projects, so only their positions are printed.
  return presses.map(({ key, opened, shownMs, said, atMs, missed }) => ({
    group: 'Presses',
    item: `Row ${Math.floor(key / 5) + 1}, key ${(key % 5) + 1}`,
    outcome: missed || REFUSED.test(said) ? 'unsure' : 'pass',
    note:
      `+${(atMs / 1000).toFixed(1)} s, ` +
      (opened ? `${opened} in front after ${shownMs} ms` : 'same window'),
  }));
}
/** A reason to stop that names nothing private, so it can be printed. */
class Refusal extends Error {}
module.exports = { browser, Refusal };
