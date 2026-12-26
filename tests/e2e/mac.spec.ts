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
/** The first line of each title. An agent's app stands above it. */
const titles = async (page: Page) =>
  (await row(page)).map((lines) => lines[lines.length > 2 ? 1 : 0]);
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
  expect(await titles(page)).toEqual([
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
    ['sample', 'Release', 'notes', 'No status'],
    ['Desktop', 'Codex app', 'Window'],
    ['sample', 'Fix login', 'tests', 'No status'],
    ['sample', 'Fix login', 'docs', 'No status'],
    ['No agent'],
  ]);
  await command(page, 'showStatus', 'claude');
  expect((await row(page)).map((lines) => lines.at(-1))).toEqual([
    'Working',
    'Window',
    'Asking',
    'Idle',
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
  await expect(key(page, 0, 1)).toHaveAccessibleName(/Approval$/);
  await consent.click();
  await command(page, 'advance', 500);
  expect((await row(page)).map((lines) => lines.at(-1))).toEqual([
    'Working',
    'Approval',
    'Asking',
    'Idle',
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
  expect(await labels(page, 1, 4)).toEqual([
    'Go to',
    'Update pa…',
    'Waiting',
    '3 total',
  ]);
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
  expect((await labels(page, 1, 4)).slice(2)).toEqual(['Done', '1 total']);
});

test('Done becomes Idle after its chat is on screen for two seconds', async ({
  page,
}) => {
  await mac(page);
  expect((await row(page))[4].at(-1)).toBe('Done');
  await key(page, 0, 4).click();
  await expect.poll(() => trace(page)).toHaveLength(1);
  await command(page, 'advance', 1500);
  expect((await row(page))[4].at(-1)).toBe('Done');
  await command(page, 'advance', 1500);
  expect((await row(page))[4].at(-1)).toBe('Idle');
});

test('Group by app lists each app, opens one and comes back', async ({
  page,
}) => {
  await mac(page);
  await command(page, 'tap', 1, 3);
  expect((await row(page)).slice(0, 3)).toEqual([
    ['Claude', '3 agents', 'Asking'],
    ['Codex', '2 agents', 'Approval'],
    ['No agent'],
  ]);
  await command(page, 'advance', 500);
  await command(page, 'tap', 0, 1);
  expect(await titles(page)).toEqual([
    'Update',
    'Review API',
    'No agent',
    'No agent',
    'No agent',
  ]);
  await command(page, 'advance', 500);
  expect(await labels(page, 1, 0)).toEqual(['Back', 'Codex']);
  await command(page, 'tap', 1, 0);
  expect((await row(page))[0][0]).toBe('Claude');
  expect(await trace(page)).toEqual([]);
});

test('Sort by orders the chats once for each press', async ({ page }) => {
  await mac(page);
  const status = async () =>
    (await row(page)).map((lines) => lines.at(-1)?.replace('Approval', 'Asks'));
  expect(await labels(page, 1, 2)).toEqual(['Sort by', 'App']);
  await key(page, 1, 2).click();
  await expect.poll(() => labels(page, 1, 2)).toEqual(['Sort by', 'Status']);
  await command(page, 'advance', 500);
  await key(page, 1, 2).click();
  await expect.poll(() => labels(page, 1, 2)).toEqual(['Sort by', 'Oldest']);
  expect(await status()).toEqual(['Asking', 'Asks', 'Done', 'Working', 'Idle']);
  await command(page, 'changeApps', {
    states: { ['local_' + id(3)]: 'approval' },
  });
  // The new request stays where it is. Attention leads to it.
  expect((await status()).at(-1)).toBe('Asks');
  expect(await trace(page)).toEqual([]);
});

test('Page, Next and Collapse work across seven chats', async ({ page }) => {
  await mac(page, 'mac-overflow');
  await command(page, 'tap', 1, 1);
  expect((await titles(page)).slice(0, 3)).toEqual([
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
  expect((await titles(page)).slice(0, 3)).toEqual([
    'Chat 2',
    'Chat 3',
    'No agent',
  ]);
});

/** What the apps were told, in order. */
const told = async (page: Page) =>
  ((await trace(page)) as string[][])
    .filter(([kind]) => kind === 'answer')
    .map(([, answer]) => JSON.parse(answer));
/** Row three's text. */
const answers = async (page: Page) =>
  (await command(page, 'snapshot')).keys
    .slice(10)
    .map((shown) => shown.labels.join(' '));
const blank = ['', '', '', '', ''];

test('row 3 answers a request only for the chat in front', async ({ page }) => {
  await mac(page);
  await command(page, 'allowControls', 'claude');
  await command(page, 'changeApps', {
    front: 'claude',
    states: { ['local_' + id(1)]: 'approval' },
    hook: { chat: 'local_' + id(1), name: 'PermissionRequest' },
  });
  const shown = ['Approve', 'Deny', '', '', 'Deny and stop'];
  expect(await answers(page)).toEqual(shown);
  // A key that just changed ignores a press.
  await command(page, 'press', 2, 0);
  expect(await trace(page)).toEqual([]);
  await command(page, 'changeApps', { front: null });
  await command(page, 'advance', 1500);
  expect(await answers(page)).toEqual(blank);
  await command(page, 'changeApps', { front: 'claude' });
  await command(page, 'advance', 1500);
  expect(await answers(page)).toEqual(shown);
  await key(page, 2, 0).click();
  await expect.poll(() => trace(page)).toHaveLength(1);
  expect((await told(page))[0]).toEqual({
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow' },
    },
  });
  expect(await answers(page)).toEqual(['', '', '', '', 'Stop next step']);
  expect((await row(page))[0].at(-1)).toBe('Working');
});

test('row 3 chooses an option', async ({ page }) => {
  await mac(page);
  await command(page, 'allowControls', 'claude');
  const input = {
    questions: [
      { question: 'Which?', options: [{ label: 'Red' }, { label: 'Blue' }] },
    ],
  };
  await command(page, 'changeApps', {
    front: 'claude',
    shown: { claude: 'local_' + id(2) },
    hook: {
      chat: 'local_' + id(2),
      name: 'PermissionRequest',
      tool: 'AskUserQuestion',
      input,
    },
  });
  expect(await answers(page)).toEqual(['Option 1', 'Option 2', '', '', '']);
  await command(page, 'advance', 1500);
  await key(page, 2, 1).click();
  await expect.poll(() => trace(page)).toHaveLength(1);
  expect(
    (await told(page))[0].hookSpecificOutput.decision.updatedInput,
  ).toEqual({ ...input, answers: { 'Which?': 'Blue' } });
});

test('Queue and Stop next step work in a ChatGPT chat', async ({ page }) => {
  await mac(page);
  await command(page, 'allowControls', 'codex');
  const change = (state: string, name: string) =>
    command(page, 'changeApps', {
      front: 'codex',
      states: { [id(4)]: state },
      hook: { chat: id(4), name },
    });
  await change('working', 'UserPromptSubmit');
  await command(page, 'advance', 1500);
  expect(await answers(page)).toEqual([
    '',
    'Queue No message',
    '',
    '',
    'Stop next step',
  ]);
  await command(page, 'setPreferences', { macQueueMessage: 'Run the tests.' });
  await command(page, 'advance', 1500);
  await key(page, 2, 1).click();
  await expect.poll(() => answers(page)).toContain('Queue On');
  await change('done', 'Stop');
  expect(await trace(page)).toEqual([
    ['answer', '{"decision":"block","reason":"Run the tests."}'],
  ]);
  expect((await row(page))[1].at(-1)).toBe('Working');
  await command(page, 'advance', 1500);
  await key(page, 2, 4).click();
  await expect.poll(() => answers(page)).toContain('Stopping');
  await change('working', 'PreToolUse');
  await expect.poll(() => trace(page)).toHaveLength(2);
  expect((await told(page))[1]).toMatchObject({
    hookSpecificOutput: { permissionDecision: 'deny' },
  });
});

test('a chat whose app has not loaded the control hooks says why it cannot be stopped', async ({
  page,
}) => {
  await mac(page);
  const working = (provider: 'claude' | 'codex', chat: string) =>
    command(page, 'changeApps', {
      front: provider,
      shown: { [provider]: chat },
      states: { [chat]: 'working' },
    });
  await command(page, 'allowControls', 'codex');
  await command(page, 'allowControls', 'claude');
  await working('codex', id(4));
  await command(page, 'advance', 1500);
  const both = (reason: string) => [
    '',
    'Queue ' + reason,
    '',
    '',
    'Stop ' + reason,
  ];
  expect(await answers(page)).toEqual(both('Restart ChatGPT'));
  await command(page, 'press', 2, 4);
  expect(await trace(page)).toEqual([]);
  await working('claude', 'local_' + id(1));
  await command(page, 'advance', 1500);
  expect(await answers(page)).toEqual(both('No signal yet'));
});

test('row 3 is blank and does nothing until controls are allowed', async ({
  page,
}) => {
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
