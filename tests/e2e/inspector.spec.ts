import { test, expect, type Page } from '../../tools/e2e';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Payload = { kind?: string; action?: string; provider?: string };
/** `replies` answers the panel's requests. True uses the built-in answers. */
async function inspector(
  page: Page,
  replies: boolean | ((payload: Payload) => object[]) = true,
  backend = 'herdr-app',
) {
  const { bundle } = await import('../../scripts/bundle.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-inspector-'));
  fs.chmodSync(root, 0o700);
  try {
    await bundle(
      path.resolve('src/inspector/index.ts'),
      path.join(root, 'inspector.js'),
      { browser: true },
    );
    await bundle(
      path.resolve('src/app/preferences.ts'),
      path.join(root, 'preferences.js'),
      { browser: true, name: 'RexPreferences' },
    );
    const assets: Record<string, Buffer> = {
      '/inspector.html': fs.readFileSync(
        'com.kotl3r.deckshep.sdPlugin/inspector.html',
      ),
      '/inspector.js': fs.readFileSync(path.join(root, 'inspector.js')),
      '/preferences.js': fs.readFileSync(path.join(root, 'preferences.js')),
      '/sdpi-components.js': fs.readFileSync('vendor/sdpi/sdpi-components.js'),
    };
    await page.route('http://127.0.0.1:19190/**', async (route) => {
      const url = new URL(route.request().url());
      if (!assets[url.pathname]) return route.abort();
      await route.fulfill({
        body: assets[url.pathname],
        contentType: url.pathname.endsWith('.html')
          ? 'text/html'
          : 'text/javascript',
      });
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  const frames: {
    event: string;
    context?: string;
    payload?: Payload;
  }[] = [];
  let lastMessage = '';
  await page.routeWebSocket('ws://localhost:19191', (socket) => {
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message));
      frames.push(frame);
      if (!replies || frame.event !== 'sendToPlugin') return;
      if (typeof replies === 'function') {
        for (const payload of replies(frame.payload))
          socket.send(
            JSON.stringify({ event: 'sendToPropertyInspector', payload }),
          );
        return;
      }
      if (frame.payload?.kind === 'setupFooter')
        lastMessage = 'This Codex footer shows no session ID.';
      else if (frame.payload?.kind === 'refresh')
        lastMessage = 'App status refreshed';
      const payload =
        frame.payload.kind === 'doctor'
          ? {
              kind: 'doctor',
              sessions: [],
              checks: [{ ok: false, reason: 'Fixture: no native connection' }],
            }
          : {
              kind: 'status',
              backend,
              profileScope: backend,
              profileName: backend === 'rex' ? 'Rex' : 'Herdr App',
              preferences: {
                prompts: { review: '', tests: '', continue: '' },
                herdrAppHome: '/fixture/app',
                allowClipboardFocus: true,
              },
              offline: false,
              agents: 2,
              metadata: 0,
              codex: 1,
              selected:
                backend === 'rex' ? { app: 'codex', state: 'idle' } : null,
              setupBusy: false,
              message: lastMessage,
            };
      socket.send(
        JSON.stringify({ event: 'sendToPropertyInspector', payload }),
      );
    });
  });
  await page.goto('http://127.0.0.1:19190/inspector.html');
  await page.evaluate(
    (scope) =>
      (window as any).connectElgatoStreamDeckSocket(
        '19191',
        'fixture-registration',
        'registerPropertyInspector',
        JSON.stringify({
          application: { language: 'en', platform: 'mac', version: '6.8.0' },
          devices: [{ id: 'fixture-device', type: 0 }],
        }),
        JSON.stringify({
          action: 'com.kotl3r.deckshep.key',
          context: 'fixture-action',
          device: 'fixture-device',
          payload: {
            settings: { profileScope: scope, action: 'model', other: 'keep' },
          },
        }),
      ),
    backend,
  );
  return frames;
}

async function macPanel(page: Page) {
  const reply = { on: false };
  const status = () => ({
    kind: 'status',
    backend: 'mac',
    profileScope: 'mac',
    profileName: 'Mac',
    preferences: {
      macShowClaudeChats: false,
      macShowCodexChats: false,
      macGroupByApp: false,
      macTheme: 'signal',
      macQueueMessage: '',
    },
    running: ['claude'],
    showStatus: { claude: false, codex: reply.on },
    allowControls: { claude: true, codex: false },
    setupBusy: false,
    message: '',
  });
  const frames = await inspector(
    page,
    ({ kind, provider }) =>
      kind === 'desktopStatusPreview' || kind === 'desktopControlsPreview'
        ? [
            { kind, provider, before: '{}', after: '{ "codex-hook": true }' },
            status(),
          ]
        : [status()],
    'mac',
  );
  return { frames, reply };
}

test('real pinned inspector library connects and Refresh status sends an App read request with visible results', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) =>
    errors.push(error.name + ': ' + error.message),
  );
  const frames = await inspector(page);
  await expect(page.locator('#connection')).toHaveText(
    '2 agents · App-reported status · deck selection only',
  );
  await page.locator('#refresh').click();
  await expect(page.locator('#message')).toHaveText('App status refreshed');
  await expect(page.locator('#checklist')).toContainText(
    'Fixture: no native connection',
  );
  expect(
    frames.some(
      (frame) =>
        frame.payload?.kind === 'refresh' &&
        frame.context === 'fixture-registration',
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('Refresh status reports a missing plugin reply instead of silently doing nothing', async ({
  page,
}) => {
  await inspector(page, false);
  await page.locator('#refresh').click();
  await expect(page.locator('#message')).toHaveText('Refreshing status…');
  await expect(page.locator('#message')).toContainText('No plugin response', {
    timeout: 6000,
  });
});

test('Rex footer-check result is visible after pressing its setup button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 400 });
  const frames = await inspector(page, true, 'rex');
  await expect(page.locator('#setup')).toBeEnabled();
  await page.locator('#setup').click();
  await expect(page.locator('#message')).toHaveText(
    'This Codex footer shows no session ID.',
  );
  await expect(page.locator('#message')).toBeInViewport();
  expect(frames.some((frame) => frame.payload?.kind === 'setupFooter')).toBe(
    true,
  );
});

test('App key choices preserve scope and other settings when restoring the position default', async ({
  page,
}) => {
  const frames = await inspector(page);
  const action = page.locator('#action');
  await expect(page.locator('#connection')).toContainText('2 agents');
  await expect(action).toHaveValue('model');
  await page.getByText('This key’s action', { exact: true }).click();
  await action.selectOption('attention');
  await action.selectOption('');
  await expect
    .poll(() => frames.filter((f) => f.event === 'setSettings').length)
    .toBe(2);
  expect(
    frames
      .filter((f) => f.event === 'setSettings')
      .map((f) => [f.context, f.payload]),
  ).toEqual(
    ['attention', ''].map((value) => [
      'fixture-registration',
      { profileScope: 'herdr-app', action: value, other: 'keep' },
    ]),
  );
});

test('the Mac panel shows its own settings, and applies hooks only after a preview', async ({
  page,
}) => {
  const { frames, reply } = await macPanel(page);
  await expect(page.locator('#profileName')).toHaveText('Mac');
  await expect(page.locator('#connection')).toHaveText('Claude running');
  for (const id of [
    'terminalSetup',
    'rexSetup',
    'providerSetup',
    'checklistSetup',
    'keySetup',
  ])
    await expect(page.locator('#' + id)).toBeHidden();
  await expect(page.locator('#macClaudeStatusState')).toHaveText(
    'Show status: off',
  );
  const apply = page.locator('#macCodexStatusApply');
  await expect(apply).toHaveAttribute('disabled', '');
  await expect(apply).toHaveText('Turn status on');
  await page.locator('#macCodexStatusPreview').click();
  await expect(page.locator('#macCodexStatusDiff')).toContainText('codex-hook');
  await expect(page.locator('#macClaudeStatusDiff')).toBeEmpty();
  await expect(apply).not.toHaveAttribute('disabled', '');
  await expect(page.locator('#macClaudeStatusApply')).toHaveAttribute(
    'disabled',
    '',
  );
  if (process.env.MAC_PANEL_SHOT)
    await page.screenshot({ path: process.env.MAC_PANEL_SHOT, fullPage: true });
  reply.on = true;
  await apply.click();
  await expect(page.locator('#macCodexStatusState')).toHaveText(
    'Show status: on',
  );
  await expect(apply).toHaveText('Turn status off');
  await expect(page.locator('#macClaudeControlsState')).toHaveText(
    'Allow controls: on, but it needs Show status',
  );
  const controls = page.locator('#macCodexControlsApply');
  await expect(controls).toHaveAttribute('disabled', '');
  await page.locator('#macCodexControlsPreview').click();
  await expect(page.locator('#macCodexControlsDiff')).toContainText('After');
  await expect(controls).toHaveText('Turn controls on');
  await controls.click();
  await page.locator('#macQueueMessage').fill('Run the tests.');
  await page.locator('#macQueueMessage').blur();
  await expect(page.locator('#macTheme')).toHaveValue('signal');
  await page.locator('#macTheme').selectOption('band');
  await page.locator('#macShowClaudeChats').click();
  await expect
    .poll(() => frames.map(({ payload }) => payload))
    .toContainEqual({
      kind: 'preferences',
      preferences: { macShowClaudeChats: true },
    });
  expect(frames.map(({ payload }) => payload)).toContainEqual({
    kind: 'preferences',
    preferences: { macQueueMessage: 'Run the tests.' },
  });
  expect(frames.map(({ payload }) => payload)).toContainEqual({
    kind: 'preferences',
    preferences: { macTheme: 'band' },
  });
  expect(
    frames
      .map(({ payload }) => payload)
      .filter((payload) => payload?.kind?.startsWith('desktop')),
  ).toEqual([
    { kind: 'desktopStatusPreview', provider: 'codex' },
    { kind: 'desktopStatusApply', provider: 'codex' },
    { kind: 'desktopControlsPreview', provider: 'codex' },
    { kind: 'desktopControlsApply', provider: 'codex' },
  ]);
});
