// The real controller, source and readers behind an in-memory deck that holds
// only the trial chats, plus a check of what each key draws.
const { WindowController } = require('../../../src/app/window-controller');
const { MacControls } = require('../../../src/mac/controls');
const { HookStatus } = require('../../../src/mac/status');
const { LaunchServices } = require('../../../src/mac/system');
const { MacSource } = require('../../../src/mac/source');
const { APPS, ChatGone, Refusal } = require('./machine.cjs');
const { chatReader } = require('./records.cjs');

const TITLES = { A: 'DeckShep trial A', B: 'DeckShep trial B' };
const HOUR = 60 * 60 * 1000;
/** What a key draws for each state, written out so that a change in the
 * renderer does not change the expectation with it. */
const FACES = {
  ready: { word: 'Ready', colour: '#167348' },
  working: { word: 'Working', colour: '#145ba0' },
  done: { word: 'Done', colour: '#1c8b5c' },
  error: { word: 'Error', colour: '#a32f46' },
  question: { word: 'Asking', colour: '#a7660c' },
  approval: { word: 'Approve', colour: '#a7660c' },
  unknown: { word: 'No status', colour: '#42475a' },
};
const HEADINGS = {
  question: 'Waiting',
  approval: 'Waiting',
  error: 'Error',
  done: 'Done',
};
const NEXT = 5,
  PAGE = 6,
  COLLAPSE = 7,
  GROUP = 8,
  ATTENTION = 9;

/** One key's image as someone looking at the deck would describe it. */
function readFace(svg) {
  const symbol = /<g id="state-(\w+)"[^>]*>(.*?)<\/g>/.exec(svg);
  return {
    // A question's symbol is itself a letter. A theme names the app above the title.
    lines: [
      ...svg
        .replace(symbol?.[0] ?? '', '')
        .replace(/<g id="agent-app">.*?<\/g>/, '')
        .matchAll(/<text[^>]*>([^<]*)</g),
    ].map((match) => match[1]),
    symbol: symbol?.[1],
    shape: symbol?.[2],
    colour: /<stop stop-color="([^"]+)"/.exec(svg)?.[1],
    app: /id="(claude-watermark|agent-mark-claude-code)"/.test(svg)
      ? 'claude'
      : /id="agent-(watermark|mark-codex)"/.test(svg)
        ? 'codex'
        : undefined,
    dot: svg.includes('id="selected-agent"'),
    busy: /id="(busy-ring|press-(in|arc))"|>(Checking|Pending)</.test(svg),
  };
}
/** How long the page may take to say that it came in front. */
const PAGE_MS = 1500;
const shows = (face, { provider, title }) =>
  face.app === provider &&
  (face.lines.slice(0, 2).join(' ') === title ||
    (face.lines[0] === title && face.lines[1].endsWith(' app')));

/** The two trial chats of one app, by exact title. Anything else refuses. */
async function trialChats(reader, provider) {
  let list, titles;
  try {
    list = await reader.list();
    titles = reader.titles();
  } catch {
    throw new Refusal(
      `${APPS[provider].name}: the chats could not be read. Run check first.`,
    );
  }
  return Object.entries(TITLES).map(([label, title]) => {
    const found = list.chats.filter(({ id }) => titles.get(id) === title);
    if (found.length !== 1)
      throw new Refusal(
        `${APPS[provider].name}: ${found.length} unarchived chats are named "${title}". It needs exactly one.`,
      );
    return {
      provider,
      label,
      title,
      name: `${APPS[provider].name} ${label}`,
      id: found[0].id,
    };
  });
}

async function openDeck(
  machine,
  providers,
  { now = () => performance.now(), confirmWithin, answers } = {},
) {
  const readers = {},
    chats = [];
  for (const provider of providers) {
    readers[provider] = chatReader(machine, provider);
    chats.push(...(await trialChats(readers[provider], provider)));
  }
  // What the last reading said, to compare with what the keys then show.
  const seen = { apps: [], listed: {}, shown: {}, reports: {}, heard: {} };
  const frames = new Map(),
    images = new Map();
  /** Group by app, kept only while this deck is open. */
  let grouped = false;
  let press;
  /** A real deck never comes in front of an app, but this deck's page does. */
  let pageInFront = false;
  let last;
  function behindThePage(apps) {
    const front = apps.find((app) => app.front);
    if (front) last = { provider: front.provider, at: now() };
    else if (!pageInFront && now() - (last?.at ?? 0) > PAGE_MS)
      last = undefined;
    // While a press waits for its chat, only the app itself counts.
    if (front || !answers || !pageInFront || press?.openedAt !== undefined)
      return apps;
    return apps.map((app) => ({
      ...app,
      front: app.provider === last?.provider,
    }));
  }
  // A trial chat keeps its key however long ago it was used.
  const oldest = Date.now() - 23 * HOUR;
  // Other chats' requests go to the app at once, and never reach row three.
  const trial = (event) =>
    chats.some(
      ({ provider, id }) =>
        provider === event.provider &&
        id === (provider === 'claude' ? event.chat : event.session),
    );
  const replies =
    answers &&
    new MacControls({
      since: () => undefined,
      ...answers,
      open: (given) =>
        answers.open({
          ...given,
          wants: (event) => trial(event) && given.wants(event),
        }),
    });
  const system = new LaunchServices(machine.run);
  const status = new HookStatus(machine.state, machine.processes);
  const source = new MacSource(
    {
      read: () => ({
        groupByApp: grouped,
        showChats: { claude: true, codex: true },
      }),
      setGroupByApp(value) {
        grouped = value;
      },
    },
    {
      apps: async () => {
        const apps = await system.apps();
        const front = apps.find((app) => app.front);
        const name = front ? APPS[front.provider].name : 'another app';
        if (press && press.fronts.at(-1)?.name !== name)
          press.fronts.push({ name, at: now() });
        return (seen.apps = behindThePage(apps).filter(({ provider }) =>
          providers.includes(provider),
        ));
      },
      // The last gate before a real app: one press, one link, one trial chat.
      open: async (app, link) => {
        const chat = chats.find(
          ({ provider, id }) =>
            provider === app.provider && link === APPS[provider].link(id),
        );
        if (
          !press ||
          press.openedAt !== undefined ||
          !chat ||
          (press.chat && press.chat !== chat)
        )
          throw new Refusal('Refused to open anything but the trial chat.');
        press.chat = chat;
        press.openedAt = now();
        await system.open(app, link);
      },
    },
    Object.fromEntries(
      providers.map((provider) => [
        provider,
        {
          list: async () => {
            seen.shown[provider] = undefined;
            seen.listed[provider] = false;
            const list = await readers[provider].list();
            seen.listed[provider] = true;
            seen.shown[provider] = list.shown;
            for (const chat of chats)
              if (chat.provider === provider)
                chat.gone = !list.chats.some(
                  ({ id, label }) => id === chat.id && label === chat.title,
                );
            if (
              press?.openedAt !== undefined &&
              press.chat?.provider === provider &&
              press.chat.id === list.shown
            )
              press.shownAt ??= now();
            return {
              shown: list.shown,
              shownAt: list.shownAt,
              chats: list.chats
                .filter(({ id, label }) =>
                  chats.some((chat) => chat.id === id && chat.title === label),
                )
                .map((chat) => ({
                  ...chat,
                  activeAt: Math.max(chat.activeAt, oldest),
                })),
            };
          },
        },
      ]),
    ),
    {
      reports: async (app, fresh) => {
        seen.reports[app.provider] = undefined;
        return (seen.reports[app.provider] = await status.reports(app, fresh));
      },
      heard: (provider) => (seen.heard[provider] = status.heard(provider)),
    },
    Date.now,
    replies,
  );
  if (confirmWithin !== undefined)
    Object.defineProperty(source, 'confirmWithin', { value: confirmWithin });
  const app = new WindowController(
    source,
    {
      deliver({ event, context, payload }) {
        if (event !== 'setImage') return;
        const key = Number(context);
        const face = readFace(
          Buffer.from(payload.image.split(',')[1], 'base64').toString(),
        );
        images.set(key, payload.image);
        frames.set(key, face);
        if (!press) return;
        if (face.busy) press.rings.add(key);
        if (face.dot && key === press.chat?.key && press.openedAt !== undefined)
          press.dotAt ??= now();
      },
    },
    now,
  );
  for (let key = 0; key < 15; key++) app.appear(String(key), key);

  const onScreen = ({ provider, id }) =>
    seen.shown[provider] === id &&
    seen.apps.some((app) => app.provider === provider && app.front);
  /** Follows how long each reply was on screen, from what one reading said. */
  function follow() {
    for (const chat of chats) {
      const reports = (seen.reports[chat.provider] ?? []).filter(
        (report) => report.chat === chat.id,
      );
      const activity = reports.length === 1 ? reports[0].activity : undefined;
      const stamp = JSON.stringify(activity);
      if (chat.stamp !== stamp)
        Object.assign(chat, { stamp, since: null, read: 0, visited: false });
      chat.activity = activity;
      if (onScreen(chat)) {
        chat.visited = true;
        chat.since ??= now();
        chat.read = Math.max(chat.read, now() - chat.since);
      } else chat.since = null;
    }
  }
  const interrupted = () => {
    for (const chat of chats) chat.since = null;
  };
  // A press reads the apps several times, and the keys follow each reading.
  const snapshot = source.snapshot.bind(source);
  source.snapshot = async () => {
    try {
      const observation = await snapshot();
      follow();
      return observation;
    } catch (error) {
      interrupted();
      throw error;
    }
  };
  /** Reads the apps again. Refuses when that says nothing about them. */
  async function refresh() {
    const unread = (message) => {
      interrupted();
      throw new Refusal(message);
    };
    if (!(await app.refresh(true))) unread('The apps could not be read.');
    for (const provider of providers) {
      const { name } = APPS[provider];
      if (!seen.apps.some((app) => app.provider === provider))
        unread(
          `${name} is not running, or could not be verified. Nothing was launched.`,
        );
      if (!seen.listed[provider])
        unread(`${name}: the chats could not be read.`);
    }
    const gone = chats.find((chat) => chat.gone);
    if (gone)
      throw new ChatGone(
        `${gone.name} was archived, renamed or deleted during the run. Start again with the chats you want to use.`,
      );
  }
  /** The states a key may show, from what the hooks reported. */
  function allowed(chat) {
    const { activity, provider } = chat;
    if (!activity)
      return [
        seen.reports[provider] && seen.heard[provider] ? 'ready' : 'unknown',
      ];
    if (activity.state !== 'done') return [activity.state];
    if (seen.shown[provider] === undefined) return ['done', 'ready'];
    // Done turns to Ready once its chat was on screen for two seconds without
    // a break. It stays Ready after that.
    const near = Math.abs(chat.read - 2000) < 100;
    return near ? ['done', 'ready'] : chat.read < 2000 ? ['done'] : ['ready'];
  }
  /** What is wrong with one trial chat's key. Empty when nothing is. */
  function keyProblems(chat, dot) {
    const face = frames.get(chat.key);
    if (/^(Press again|Focus unknown)/.test(face.lines.join(' ')))
      return [`says ${face.lines.slice(0, 2).join(' ')}`];
    if (!shows(face, chat)) return ['does not show its title and app'];
    const states = allowed(chat);
    const state = states.find((name) => FACES[name].word === face.lines[2]);
    if (!state)
      return [
        `does not say ${states.map((s) => FACES[s].word).join(' or ')}` +
          (FACES[face.symbol] ? `, but ${FACES[face.symbol].word}` : ''),
      ];
    return [
      ...(face.symbol === state && face.shape ? [] : ['has the wrong symbol']),
      ...(face.colour === FACES[state].colour ? [] : ['has the wrong colour']),
      ...(face.busy ? ['still has the busy ring'] : []),
      ...(dot === undefined || dot === face.dot
        ? []
        : [dot ? 'has no dot' : 'has the dot']),
    ];
  }
  /** Every key against the last reading. `dot` names the chat that has it. */
  function problems(dot = chats.find(onScreen)) {
    const found = chats.flatMap((chat) =>
      keyProblems(chat, dot && chat === dot).map(
        (text) => `${chat.name} ${text}`,
      ),
    );
    const dots = [...frames.values()].filter((face) => face.dot).length;
    if (dots > 1) found.push(`${dots} keys have the dot`);
    const text = (key) => frames.get(key).lines.join(' ');
    const expected = {
      [NEXT]: ['Next key', 'Next agent'],
      [PAGE]: ['Page key', ''],
      [COLLAPSE]: ['Collapse key', ''],
      [GROUP]: ['Group key', providers.length > 1 ? 'Group by app' : ''],
    };
    for (const [key, [name, caption]] of Object.entries(expected))
      if (text(Number(key)) !== caption) found.push(`${name} is wrong`);
    const heading = frames.get(ATTENTION).lines[0];
    const waiting = chats.filter(({ activity }) => HEADINGS[activity?.state]);
    if (
      heading &&
      !waiting.some(({ activity }) => HEADINGS[activity.state] === heading)
    )
      found.push('Attention names something that no chat reports');
    if (!heading && waiting.some((chat) => !chat.visited))
      found.push('Attention is blank while a chat waits');
    return found;
  }
  await refresh();
  for (const chat of chats) {
    const keys = [0, 1, 2, 3, 4].filter((key) => shows(frames.get(key), chat));
    if (keys.length !== 1)
      throw new Refusal(`${chat.name} has ${keys.length} keys. It needs one.`);
    chat.key = keys[0];
  }
  return {
    chats,
    refresh,
    problems,
    onScreen,
    shown: (provider) => seen.shown[provider],
    /** Lets every waiting request go, so the apps ask as usual. */
    close: async () => replies?.close(),
    /** Whether this deck's own page has the keyboard. */
    page(inFront) {
      pageInFront = inFront;
    },
    animate: () => app.animate(),
    face: (key) => frames.get(key),
    image: (key) => images.get(key),
    /** The state a key shows, or undefined if it shows none correctly. */
    state: (chat) => {
      const face = frames.get(chat.key);
      if (!shows(face, chat)) return undefined;
      return Object.keys(FACES).find(
        (name) => name === face.symbol && FACES[name].word === face.lines[2],
      );
    },
    word: (state) => FACES[state].word,
    attention: () => frames.get(ATTENTION).lines[0],
    /** One press of a chat's key, without a retry. */
    async press(chat) {
      press = { chat, rings: new Set(), fronts: [], downAt: now() };
      try {
        app.keyDown(String(chat.key));
        await app.keyUp(String(chat.key));
        return { ...press, endedAt: now(), face: frames.get(chat.key) };
      } finally {
        press = undefined;
      }
    },
    /** Any key, held until `up`. It may open one trial chat, or none. */
    down(key) {
      if (press) throw new Refusal('Another key is down.');
      press = { rings: new Set(), fronts: [], downAt: now() };
      app.keyDown(String(key));
    },
    async up(key) {
      try {
        await app.keyUp(String(key));
        return { ...press, endedAt: now() };
      } finally {
        press = undefined;
      }
    },
    /** Lets go of a key without its tap, as when it leaves the deck. */
    cancel(key) {
      app.disappear(String(key));
      app.appear(String(key), key);
      press = undefined;
    },
  };
}
module.exports = { TITLES, openDeck, readFace };
