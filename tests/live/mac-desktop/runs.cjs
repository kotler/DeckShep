// The two runs that use the deck: jump presses keys, watch only looks.
const { APPS, ChatGone, Refusal } = require('./machine.cjs');
const { openDeck } = require('./deck.cjs');

const live = {
  now: () => performance.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
const ms = (value) =>
  value === undefined ? 'never' : Math.round(value) + ' ms';
const seconds = (value) => (value / 1000).toFixed(1) + ' s';

/** Every press goes to a chat that its app is not showing yet. */
function order(deck, providers) {
  const pairs = providers.map((provider) => {
    const pair = deck.chats.filter((chat) => chat.provider === provider);
    return pair[0].id === deck.shown(provider) ? pair.reverse() : pair;
  });
  return [...pairs.flat(), ...pairs.map(([first]) => first)];
}
/** Presses one chat's key, and lists everything that did not look right. */
async function jumpTo(deck, chat, { wait }) {
  await deck.refresh();
  // A key accepts a press 350 ms after its face last changed.
  await wait(400);
  const already = deck.onScreen(chat);
  const ticking = setInterval(() => deck.animate(), 100);
  let press;
  try {
    press = await deck.press(chat);
  } finally {
    clearInterval(ticking);
  }
  const wrong = [];
  const said = press.face.lines.slice(0, 2).join(' ');
  if (['Press again', 'Focus unknown'].includes(said))
    wrong.push(`the key said ${said}`);
  if (already) wrong.push('it was on screen before the press');
  await deck.refresh();
  const shown = deck.shown(chat.provider);
  if (shown === undefined) wrong.push('the chat on screen could not be read');
  else if (shown !== chat.id) wrong.push('another chat or view is on screen');
  else if (!deck.onScreen(chat)) wrong.push('its app is not in front');
  if (!wrong.length) wrong.push(...deck.problems(chat));
  // The ring appears after 200 ms, on the pressed key only.
  if (press.endedAt - press.downAt > 600 && !press.rings.has(chat.key))
    wrong.push('the busy ring never appeared');
  if ([...press.rings].some((key) => key !== chat.key))
    wrong.push('another key had the busy ring');
  if (!wrong.length) {
    await wait(1000);
    await deck.refresh();
    if (!deck.onScreen(chat)) wrong.push('it did not stay on screen');
    wrong.push(...deck.problems(chat));
  } else await wait(1300); // Until the key stops showing its message.
  const after = (at) => ms(at === undefined ? undefined : at - press.downAt);
  return {
    outcome: wrong.length ? 'fail' : 'pass',
    note: [
      `link ${after(press.openedAt)}, on screen ${after(press.shownAt)}, dot ${after(press.dotAt)}`,
      ...wrong,
    ].join('; '),
  };
}
async function jump(machine, providers, { say, ports = {} }) {
  const all = { ...live, ...ports };
  const deck = await openDeck(machine, providers, all);
  const results = [];
  for (const chat of order(deck, providers)) {
    const row = { group: 'Jumps', item: chat.name };
    say(`Pressing ${chat.name}`);
    try {
      results.push({ ...row, ...(await jumpTo(deck, chat, all)) });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      results.push({
        ...row,
        outcome: 'fail',
        note: `stopped here. ${error.message}`,
      });
      break;
    }
  }
  return results;
}

const STEPS = ['Working', 'Done', 'Done, then Ready', 'Approve', 'Asking'];
async function watch(machine, providers, { say, signal, ports = {} }) {
  const all = { ...live, every: 500, limit: 20 * 60 * 1000, ...ports };
  const { now, wait, every, limit } = all;
  const deck = await openDeck(machine, providers, all);
  say(
    `Watching for up to ${Math.round(limit / 60000)} minutes. Nothing more prints until a status changes, so now send the prompts from tests/live/README.md in chat B of each app. Ctrl-C ends it with a summary.`,
  );
  const start = now();
  const seen = new Set(),
    wrong = new Set();
  const last = new Map();
  let attention = false,
    readings = 0,
    missed = 0,
    gone,
    trouble;
  const complete = () =>
    attention && seen.size === providers.length * STEPS.length;
  while (!signal?.aborted && !complete() && now() - start < limit) {
    readings++;
    try {
      await deck.refresh();
      // Ctrl-C also stops the commands that were reading, so that reading may
      // have lost a status.
      if (signal?.aborted) break;
      trouble = undefined;
    } catch (error) {
      if (signal?.aborted) break;
      if (!(error instanceof Refusal)) throw error;
      if (error instanceof ChatGone) {
        say((gone = error.message));
        break;
      }
      // One slow reading should not end a long watch.
      missed++;
      if (trouble !== error.message) say((trouble = error.message));
      await wait(every);
      continue;
    }
    for (const problem of deck.problems())
      if (!wrong.has(problem)) {
        wrong.add(problem);
        say(`wrong  ${seconds(now() - start)}  ${problem}`);
      }
    attention ||= !!deck.attention();
    for (const chat of deck.chats) {
      const state = deck.state(chat);
      const before = last.get(chat);
      if (!state || before?.state === state) continue;
      last.set(chat, { state, at: now() });
      const word = deck.word(state);
      if (!before) {
        say(`start  ${chat.name}: ${word}`);
        continue;
      }
      say(
        `+${seconds(now() - start)}  ${chat.name}: ${deck.word(before.state)} → ${word}, after ${seconds(now() - before.at)}`,
      );
      for (const step of [
        word,
        ...(before.state === 'done' && state === 'ready'
          ? ['Done, then Ready']
          : []),
      ])
        if (STEPS.includes(step)) seen.add(`${chat.provider}/${step}`);
      const left = STEPS.filter(
        (step) => !seen.has(`${chat.provider}/${step}`),
      );
      say(
        `       ${APPS[chat.provider].name} still to see: ${left.join('; ') || 'nothing'}`,
      );
    }
    await wait(every);
  }
  const row = (group, item, found) => ({
    group,
    item,
    outcome: found ? 'pass' : 'unsure',
    note: found ? 'seen' : 'not seen',
  });
  return [
    ...providers.flatMap((provider) =>
      STEPS.map((step) =>
        row(APPS[provider].name, step, seen.has(`${provider}/${step}`)),
      ),
    ),
    row('Deck', 'Attention', attention),
    ...(gone
      ? [
          {
            group: 'Deck',
            item: 'Stopped early',
            outcome: 'unsure',
            note: gone,
          },
        ]
      : []),
    ...(missed
      ? [
          {
            group: 'Deck',
            item: 'Readings',
            outcome: 'unsure',
            note: `${missed} of ${readings} failed`,
          },
        ]
      : []),
    ...[...wrong].map((note) => ({
      group: 'Deck',
      item: 'Wrong key',
      outcome: 'fail',
      note,
    })),
  ];
}
module.exports = { jump, watch };
