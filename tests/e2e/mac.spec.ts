import { test, expect, type Page } from '../../tools/e2e';
import { command, labels, open, trace } from './helpers';

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const claude = (n: number) => `claude://code/continue?session=local_${id(n)}`;
const codex = (n: number) => `codex://threads/${id(n)}`;
const key = (page: Page, row: number, col: number) =>
  page.getByTestId(`key-${row}-${col}`);

/** The Mac profile, with chats and their status shown unless told otherwise. */
async function mac(page: Page, scenario: unknown = 'mac-chats', chats = true) {
  await command(page, 'setScenario', scenario);
  await command(page, 'switchProfile', 'mac');
  if (chats) {
    await command(page, 'setPreferences', {
      macShowClaudeChats: true,
      macShowCodexChats: true,
    });
    await command(page, 'showStatus', 'claude');
    await command(page, 'showStatus', 'codex');
  }
  // A changed key ignores presses for 350 ms.
  return command(page, 'advance', 500);
}
/** The first row's text, without the state symbols. Chats that appear later do
 * not move the keys already there, so a Codex chat can sit between Claude's. */
const row = async (page: Page) =>
  (await command(page, 'snapshot')).keys
    .slice(0, 5)
    .map((shown) => shown.labels.filter((label) => !/^[?!]$/.test(label)));
const dots = async (page: Page) =>
  (await command(page, 'snapshot')).keys.flatMap((shown, index) =>
    shown.selected ? [index] : [],
  );

test.beforeEach(async ({ page }) => {
  await open(page);
});

test('a new Mac profile has one key per app, and a press brings that app forward', async ({
  page,
}) => {
  await mac(page, 'mac-chats', false);
  expect((await row(page)).map(([title]) => title)).toEqual([
    'Claude app',
    'Codex app',
    'No agent',
    'No agent',
    'No agent',
  ]);
  await key(page, 0, 1).click();
  await expect.poll(() => trace(page)).toEqual([['open', 'codex']]);
  expect(await dots(page)).toEqual([1]);
});

test('Show chats and Show status are separate for each app', async ({
  page,
}) => {
  await mac(page, 'mac-chats', false);
  await command(page, 'setPreferences', { macShowClaudeChats: true });
  expect(await row(page)).toEqual([
    ['Release', 'notes', 'No status'],
    ['Codex app', 'Desktop', 'Window'],
    ['Fix login', 'tests', 'No status'],
    ['Fix login', 'docs', 'No status'],
    ['No agent'],
  ]);
  await command(page, 'showStatus', 'claude');
  expect((await row(page)).map((lines) => lines.at(-1))).toEqual([
    'Working',
    'Window',
    'Asking',
    'Ready',
    'No agent',
  ]);
  await command(page, 'showStatus', 'claude', false);
  expect((await row(page))[2].at(-1)).toBe('No status');
});

test('the consent button shows chats and status, however often it is clicked', async ({
  page,
}) => {
  await mac(page, 'mac-chats', false);
  const consent = page.getByRole('button', { name: 'Enable fixture consent' });
  await consent.click();
  await expect(key(page, 0, 1)).toHaveAccessibleName(/Approve$/);
  await consent.click();
  await command(page, 'advance', 500);
  expect((await row(page)).map((lines) => lines.at(-1))).toEqual([
    'Working',
    'Approve',
    'Asking',
    'Ready',
    'Done',
  ]);
});

test('clicking a chat opens that chat and moves the dot', async ({ page }) => {
  await mac(page);
  await key(page, 0, 4).click();
  await expect.poll(() => trace(page)).toEqual([['open', codex(5)]]);
  expect(await dots(page)).toEqual([4]);
  // Choosing a chat in the app itself moves it too.
  await command(page, 'changeApps', {
    front: 'claude',
    shown: { claude: 'local_' + id(3) },
  });
  expect(await dots(page)).toEqual([3]);
  expect(await trace(page)).toHaveLength(1);
});

test('Attention goes to each waiting chat, and answering clears it', async ({
  page,
}) => {
  await mac(page);

  // Two chats wait and one has finished.
  expect(await labels(page, 1, 4)).toEqual(['Waiting', '3 agents']);
  await key(page, 1, 4).click();
  await expect.poll(() => trace(page)).toEqual([['open', codex(4)]]);
  await command(page, 'changeApps', { states: { [id(4)]: 'ready' } });
  await command(page, 'advance', 500);
  await key(page, 1, 4).click();
  await expect
    .poll(() => trace(page))
    .toEqual([
      ['open', codex(4)],
      ['open', claude(2)],
    ]);
  await command(page, 'changeApps', {
    states: { ['local_' + id(2)]: 'working' },
  });
  // Only the finished reply is left.
  expect(await labels(page, 1, 4)).toEqual(['Done', '1 agent']);
});

test('Done becomes Ready after its chat is on screen for two seconds', async ({
  page,
}) => {
  await mac(page);
  expect((await row(page))[4].at(-1)).toBe('Done');
  await key(page, 0, 4).click();
  await expect.poll(() => trace(page)).toHaveLength(1);
  await command(page, 'advance', 1500);
  expect((await row(page))[4].at(-1)).toBe('Done');
  await command(page, 'advance', 1500);
  expect((await row(page))[4].at(-1)).toBe('Ready');
});

test('Group by app lists each app, opens one and comes back', async ({
  page,
}) => {
  await mac(page);
  await command(page, 'tap', 1, 3);
  expect((await row(page)).slice(0, 3)).toEqual([
    ['Claude', '3 agents', 'Asking'],
    ['Codex', '2 agents', 'Approve'],
    ['No agent'],
  ]);
  await command(page, 'advance', 500);
  await command(page, 'tap', 0, 1);
  expect((await row(page)).map(([title]) => title)).toEqual([
    'Update',
    'Review API',
    'No agent',
    'No agent',
    'No agent',
  ]);
  await command(page, 'advance', 500);
  await command(page, 'tap', 1, 3);
  expect((await row(page))[0][0]).toBe('Claude');
  expect(await trace(page)).toEqual([]);
});

test('Page, Next and Collapse work across seven chats', async ({ page }) => {
  await mac(page, 'mac-overflow');
  await command(page, 'tap', 1, 1);
  expect((await row(page)).slice(0, 3).map(([title]) => title)).toEqual([
    'Chat 6',
    'Chat 7',
    'No agent',
  ]);
  await command(page, 'advance', 500);
  await command(page, 'tap', 1, 0);
  expect(await trace(page)).toEqual([['open', claude(2)]]);
  // A closed chat leaves a gap until Collapse.
  await command(page, 'setScenario', {
    agents: [],
    focused: '',
    mac: {
      front: 'claude',
      apps: {
        claude: {
          shown: 'local_' + id(2),
          chats: [2, 3].map((n) => ({
            id: 'local_' + id(n),
            title: 'Chat ' + n,
          })),
        },
      },
    },
  });
  expect((await row(page))[0]).toEqual(['Closed']);
  await command(page, 'advance', 500);
  await command(page, 'tap', 1, 2);
  expect((await row(page)).slice(0, 3).map(([title]) => title)).toEqual([
    'Chat 2',
    'Chat 3',
    'No agent',
  ]);
});

test('row 3 is blank and does nothing', async ({ page }) => {
  await mac(page);
  for (let col = 0; col < 5; col++) {
    expect(await labels(page, 2, col)).toEqual([]);
    await command(page, 'press', 2, col);
  }
  expect(await trace(page)).toEqual([]);
});

test('a chat list that cannot be read keeps its keys but refuses a press', async ({
  page,
}) => {
  await mac(page);
  const broken = {
    agents: [],
    focused: '',
    mac: {
      front: null,
      apps: { claude: { shown: null, chats: [], unreadable: true } },
    },
  };
  await command(page, 'setScenario', broken);
  expect((await row(page))[0]).toEqual(['Unmatched']);
  await command(page, 'press', 0, 0);
  expect(await trace(page)).toEqual([]);
});
