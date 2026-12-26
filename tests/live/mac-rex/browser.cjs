const { serve } = require('../deck-page.cjs');
const { Refusal } = require('../mac-desktop/machine.cjs');
const { FRAME_MS } = require('../../../src/app/window-controller');
const { deck } = require('./deck.cjs');
const { report, stats } = require('./report.cjs');

const about =
  'These keys can send your typed message, answer a request or stop a real trial agent. This page substitutes a browser check while it has the keyboard just after Rex. A real deck does not need it.';
/** From the first trial agent, so that starting one does not use up the time. */
const LIMIT_MS = 20 * 60 * 1000;
const OVERALL_MS = 60 * 60 * 1000;

async function browser(
  mac,
  { say, signal, now = () => performance.now(), connector, open },
) {
  let end = now() + OVERALL_MS,
    found = false;
  const log = report(now);
  let closing = false,
    owner,
    ending,
    previous,
    notice;
  const stopped = () => closing || signal?.aborted || now() >= end;
  const app = deck(mac, log, { now, stopped, connector, open });
  function state() {
    if (!found && app.found()) {
      found = true;
      end = Math.min(end, now() + LIMIT_MS);
    }
    const view = app.state();
    if (view.trouble && view.trouble !== notice) say(view.trouble);
    notice = view.trouble;
    return view;
  }
  function release(cancel) {
    ending = app.up(cancel).finally(() => {
      ending = owner = undefined;
    });
    return ending;
  }
  async function command(client, { method, key }) {
    if (stopped()) throw new Refusal('Stopped.');
    if (method === 'state') return;
    if (method === 'focus' || method === 'blur')
      return app.front.page(client, method === 'focus');
    if (!Number.isInteger(key) || key < 0 || key > 14)
      throw new Refusal('There is no such key.');
    if (method === 'down' || method === 'press') {
      if (owner) throw new Refusal('Another key is down.');
      app.down(key);
      owner = client;
      if (method === 'down') return;
    } else if (method !== 'up') throw new Refusal('There is no such command.');
    if (owner !== client || log.active?.key !== key || ending)
      throw new Refusal('That key is not down.');
    await release(false);
  }
  const done = Promise.withResolvers();
  function stop() {
    closing = true;
    done.resolve();
  }
  function fail() {
    closing = true;
    done.reject(Error('Deck failed'));
  }
  function connected(client) {
    client.on('error', () => client.terminate());
    client.on('message', async (raw) => {
      let id, error;
      try {
        const message = JSON.parse(raw.toString());
        if (Number.isSafeInteger(message.id)) id = message.id;
        await command(client, message);
      } catch (cause) {
        error = cause instanceof Refusal ? cause.message : 'Command refused.';
      }
      if (!stopped() && client.readyState === 1)
        client.send(JSON.stringify({ id, error, state: state() }));
    });
    client.on('close', () => {
      app.front.page(client, false);
      if (owner === client && !ending) void release(true).catch(fail);
    });
    client.send(JSON.stringify({ state: state() }));
  }
  const page = await serve(connected, about);
  const timers = [];
  function every(ms, work) {
    timers.push(
      setInterval(() => {
        if (stopped()) return stop();
        try {
          work();
        } catch {
          fail();
        }
      }, ms),
    );
  }
  try {
    signal?.addEventListener('abort', stop);
    say('DeckShep live deck: ' + page.origin);
    say(
      about +
        ' It ends 20 minutes after it finds a trial agent, after one hour, or with Ctrl-C.',
    );
    state();
    every(FRAME_MS, () => {
      app.animate();
      const next = JSON.stringify({ state: state() });
      if (next !== previous) page.send((previous = next));
    });
    every(500, () => {
      void app.front.sample().catch(fail);
    });
    every(2000, () => {
      if (!owner) app.poll();
    });
    if (stopped()) stop();
    await done.promise;
  } finally {
    closing = true;
    signal?.removeEventListener('abort', stop);
    timers.forEach(clearInterval);
    if (owner && !ending) release(true);
    await Promise.all([ending, page.close(), app.close()]);
    say(now() >= end ? 'The time is up.' : 'Stopped.');
    log.print(say);
    app.print(say, stats);
  }
}
module.exports = { browser };
