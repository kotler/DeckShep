const boundary = require('../schemas');
type AgentSnapshot = import('../domain/types').AgentSnapshot;
type Config = import('../domain/types').Config;
type PressContext = import('../domain/types').PressContext;
('use strict');
let filling = false;
let socket: any,
  registration: any,
  actionContext: any,
  keySettings: Record<string, unknown> = {},
  shared: any = null,
  lastStatus: any;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
const byId: (id: any) => HTMLElement & {
  value: string;
  checked: boolean;
  disabled: boolean;
  add: HTMLSelectElement['add'];
  options: HTMLSelectElement['options'];
} = (
  id: any,
): HTMLElement & {
  value: string;
  checked: boolean;
  disabled: boolean;
  add: HTMLSelectElement['add'];
  options: HTMLSelectElement['options'];
} => document.getElementById(id) as any;
const connectionFields: string[] = [
  'herdrSocketPath',
  'herdrAppHome',
  'herdrAppCoreSocketPath',
];
const booleans: string[] = [
    'allowClipboardFocus',
    'bringToFront',
    'animationEnabled',
    'herdrTitleIdentity',
    'claudeEnabled',
    'herdrAppFocusRequestEnabled',
    'herdrAppReadbackEnabled',
    'herdrAppInputEnabled',
    'macShowClaudeChats',
    'macShowCodexChats',
    'macGroupByApp',
    'macShowRexAgents',
    'macRexVisiblePane',
    'macRexControls',
    'macRexClaudeControls',
    'macShowHerdrAgents',
    'macHerdrFocusRequestEnabled',
    'macDictation',
  ],
  /** The buttons that preview and apply hook changes, by element prefix. */
  macHooks = [
    { id: 'macClaudeStatus', provider: 'claude', setting: 'Status' },
    { id: 'macCodexStatus', provider: 'codex', setting: 'Status' },
    { id: 'macClaudeControls', provider: 'claude', setting: 'Controls' },
    { id: 'macCodexControls', provider: 'codex', setting: 'Controls' },
  ],
  /** The setup of the microphone key, one list per app. */
  dictationSteps = [
    {
      id: 'macClaudeDictation',
      provider: 'claude',
      menu: 'Keep a dictation shortcut in Claude’s settings',
    },
    {
      id: 'macCodexDictation',
      provider: 'codex',
      menu: 'Keep a Dictation shortcut in ChatGPT’s keyboard shortcuts',
    },
  ],
  macTexts: string[] = ['macQueueMessage', 'macHerdrAppHome'],
  promptNames: string[] = ['review', 'tests', 'continue'];
for (const action of [
  'collapse',
  'banknext',
  'next',
  'attention',
  'sessions',
  'groupSessions',
  'model',
  'effort',
  'plan',
  'permissions',
  'interrupt',
  'stopTerminals',
  'steer',
  'queue',
  'review',
  'tests',
  'continue',
  'send',
  'questionPrev',
  'up',
  'questionNext',
  'answer',
  'left',
  'down',
  'right',
  'escape',
  'approvalUp',
  'approvalDown',
  'approvalConfirm',
  'approvalEscape',
  'agent:0',
  'agent:1',
  'agent:2',
  'agent:3',
  'agent:4',
  'none',
])
  byId('action').add(
    new Option(
      {
        effort: 'Effort (cycle supported levels)',
        permissions: 'Permissions',
        interrupt: 'Interrupt',
        stopTerminals: 'Stop background terminals',
        plan: 'Mode',
        banknext: 'Page',
        next: 'Next agent',
        attention: 'Attention (agent needing you)',
        sessions: 'Back to sessions or spaces (grouped row)',
        groupSessions: 'Group agents by session or space (on/off)',
        approvalConfirm: 'Confirm shown approval choice',
      }[action] || action,
      action,
    ),
  );
function send(event: any, payload: any, context: any = registration) {
  if (socket?.readyState === 1)
    socket.send(
      JSON.stringify({
        event,
        context,
        payload,
        ...(event === 'sendToPlugin' || event === 'setSettings'
          ? { action: 'com.kotl3r.deckshep.key' }
          : {}),
      }),
    );
}
function query() {
  send('sendToPlugin', { kind: 'status' }, actionContext);
}
function fillBooleans(busy: boolean) {
  for (const key of booleans) {
    byId(key).disabled = busy;
    if (document.activeElement !== byId(key))
      if (byId(key).tagName === 'SDPI-CHECKBOX')
        (byId(key) as any).value = !!shared[key];
      else byId(key).checked = !!shared[key];
  }
}
/** The Mac profile has its own section, and none of the terminal settings. */
function fillMac(status: any) {
  for (const id of [
    'checklistSetup',
    'terminalSetup',
    'herdrAppSetup',
    'rexSetup',
    'providerSetup',
    'promptShortcuts',
    'keySetup',
    'layoutNote',
  ])
    byId(id).hidden = true;
  byId('macSetup').hidden = false;
  byId('profileName').textContent = 'Mac';
  const running = (status.running as string[]).map((provider) =>
    provider === 'claude' ? 'Claude' : 'ChatGPT',
  );
  byId('connection').textContent = running.length
    ? running.join(' and ') + ' running'
    : 'Open Claude or ChatGPT to see its chats';
  byId('selection').textContent = '';
  byId('message').textContent = status.message;
  for (const { id, provider, setting } of macHooks) {
    const controls = setting === 'Controls';
    const showing = status.showStatus[provider] === true;
    const on = controls ? status.allowControls[provider] === true : showing;
    byId(id + 'State').textContent =
      (controls ? 'Allow controls: ' : 'Show status: ') +
      (on ? 'on' : 'off') +
      (controls && on && !showing ? ', but it needs Show status' : '');
    const change = `${setting.toLowerCase()} ${on ? 'off' : 'on'}`;
    byId(id + 'Preview').textContent = 'Preview turning ' + change;
    byId(id + 'Apply').textContent = 'Turn ' + change;
  }
  for (const { id, provider, menu } of dictationSteps) {
    const { shortcut, allowed } = status.dictation?.[provider] ?? {};
    byId(id).textContent = [
      `${shared.macDictation ? '✓' : '○'} Turn on Allow the microphone key`,
      allowed === undefined && shared.macDictation
        ? '○ Open the app, so DeckShep can check it'
        : `${allowed ? '✓' : '○'} Allow DeckShep Dictation to control the app`,
      shortcut === 'unknown'
        ? '○ DeckShep cannot read the app’s shortcuts'
        : `${shortcut === 'set' ? '✓' : '○'} ${menu}`,
    ].join('\n');
  }
  for (const key of macTexts) {
    byId(key).disabled = status.setupBusy;
    if (document.activeElement !== byId(key))
      byId(key).value = shared[key] || '';
  }
}
function fill(status: any) {
  clearTimeout(refreshTimer);
  filling = true;
  lastStatus = status;
  shared = status.preferences;
  if (status.backend === 'mac') {
    fillMac(status);
    fillBooleans(status.setupBusy);
    filling = false;
    return;
  }
  const herdr: boolean = status.backend === 'herdr',
    app = status.backend === 'herdr-app';
  byId('backend').value = status.backend || 'rex';
  byId('backend').disabled = true;
  byId('profileName').textContent =
    status.profileName || (herdr ? 'Herdr' : 'Rex');
  byId('herdrConnection').hidden = !herdr;
  byId('herdrHelp').hidden = !herdr;
  byId('rexSetup').hidden = herdr || app;
  byId('herdrAppSetup').hidden = !app;
  byId('providerSetup').hidden = app;
  byId('promptShortcuts').hidden = app;
  byId('herdrSessionChoices').hidden = !herdr;
  for (const name of connectionFields) {
    byId(name).disabled = status.setupBusy;
    if (document.activeElement !== byId(name))
      byId(name).value = shared[name] || '';
  }
  byId('connection').textContent = app
    ? status.offline
      ? 'Herdr App unavailable — check the selected instance'
      : `${status.agents} agent${status.agents === 1 ? '' : 's'} · App-reported status${!status.focusRequestAvailable ? ' · deck selection only' : ''}${typeof status.coreCount === 'number' ? ' · Core terminals: ' + status.coreCount : ''}`
    : status.offline
      ? herdr
        ? 'Herdr unavailable — choose its running session socket'
        : 'Rex unavailable — open Rex and enable Remote Control'
      : `${status.agents} agent${status.agents === 1 ? '' : 's'} · ${status.metadata}/${status.codex} Codex${status.claude ? ' · ' + status.claudeIdentified + '/' + status.claude + ' Claude' : ''} chats identified`;
  byId('selection').textContent = app
    ? 'App reports pane selection. Focus requests do not verify keyboard focus. Provider settings are inactive.'
    : status.selectionNotice
      ? 'Selection changed. Select an agent on the deck.'
      : status.selected
        ? `Selected: ${status.selected.app} · ${status.selected.state}${status.selected.mode ? ' · ' + status.selected.mode : ''}${status.selected.identitySource === 'hook' ? ' · hook identity' : ''}`
        : 'Select an agent on the deck to enable controls.';
  byId('message').textContent =
    status.message || status.selected?.identityMessage || '';
  fillBooleans(status.setupBusy);
  for (const name of promptNames) {
    byId(name).disabled = status.setupBusy;
    if (document.activeElement !== byId(name))
      byId(name).value = shared.prompts[name];
  }
  byId('herdrTitleIdentity').disabled = !herdr || status.setupBusy;
  byId('allowClipboardFocus').disabled = herdr || app || status.setupBusy;
  byId('bringToFront').disabled = herdr || app || status.setupBusy;
  byId('claudeEnabled').disabled = app || status.setupBusy;
  byId('herdrAppHome').disabled = !app || status.setupBusy;
  byId('herdrAppFocusRequestEnabled').disabled = !app || status.setupBusy;
  byId('herdrAppCoreSocketPath').disabled = !app || status.setupBusy;
  byId('herdrAppReadbackEnabled').disabled = !app || status.setupBusy;
  byId('herdrAppInputEnabled').disabled = true;
  for (const option of Array.from(byId('action').options))
    option.disabled =
      app &&
      ![
        '',
        'attention',
        'none',
        'collapse',
        'banknext',
        'next',
        'agent:0',
        'agent:1',
        'agent:2',
        'agent:3',
        'agent:4',
      ].includes(option.value);
  byId('setup').disabled =
    herdr ||
    app ||
    status.offline ||
    status.setupBusy ||
    !shared.allowClipboardFocus ||
    status.selected?.app !== 'codex' ||
    !['idle', 'done'].includes(status.selected?.state);
  filling = false;
}
function save(key: string) {
  if (!shared || filling) return;
  const value: Record<string, any> = promptNames.includes(key)
    ? { prompts: { [key]: byId(key).value } }
    : {
        [key]: booleans.includes(key)
          ? byId(key).tagName === 'SDPI-CHECKBOX'
            ? (byId(key) as any).value
            : byId(key).checked
          : byId(key).value,
      };
  try {
    const patch: Record<string, unknown> =
      lastStatus?.backend === 'herdr-app'
        ? boundary.validate('herdrAppPreferencePatch', value)
        : lastStatus?.backend === 'mac'
          ? boundary.validate('macPreferencePatch', value)
          : RexPreferences.normalize(value);
    send(
      'sendToPlugin',
      { kind: 'preferences', preferences: patch },
      actionContext,
    );
    byId('message').textContent = 'Saving preferences…';
  } catch (error: unknown) {
    byId('message').textContent = (
      error as Error & {
        code?: string;
      }
    ).message;
  }
}
for (const key of [
  ...booleans,
  ...promptNames,
  ...connectionFields,
  ...macTexts,
])
  byId(key).addEventListener(
    booleans.includes(key) && byId(key).tagName === 'SDPI-CHECKBOX'
      ? 'valuechange'
      : 'change',
    () => save(key),
  );
byId('refresh').addEventListener('click', () => {
  byId('message').textContent = 'Refreshing status…';
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    byId('message').textContent =
      'No plugin response. Select an active DeckShep key and reopen its setup.';
  }, 3000);
  const app =
    lastStatus?.backend === 'herdr-app' ||
    (keySettings as Record<string, unknown>).profileScope === 'herdr-app';
  if (app) send('sendToPlugin', { kind: 'refresh' }, actionContext);
  else query();
  send('sendToPlugin', { kind: 'doctor' }, actionContext);
});
for (const kind of [
  'claudePreview',
  'claudeApply',
  'claudeUndo',
  'removeIntegrations',
  'claudeRestoreStatusLine',
])
  byId(kind).addEventListener('click', () => {
    send('sendToPlugin', { kind }, actionContext);
    if (kind === 'claudeApply') {
      byId(kind).disabled = true;
      byId('claudeDiff').textContent = '';
    }
  });
for (const { id, provider, setting } of macHooks)
  for (const step of setting === 'Status'
    ? ['Preview', 'Apply', 'Undo']
    : ['Preview', 'Apply'])
    byId(id + step).addEventListener('click', () => {
      send(
        'sendToPlugin',
        { kind: 'desktop' + setting + step, provider },
        actionContext,
      );
      byId(id + 'Apply').disabled = true;
      byId(id + 'Diff').textContent = '';
    });
for (const kind of ['dictationHelper', 'dictationSettings'])
  byId(kind).addEventListener('click', () =>
    send('sendToPlugin', { kind }, actionContext),
  );
byId('useSession').addEventListener('click', () => {
  byId('herdrSocketPath').value = byId('sessions').value;
  save('herdrSocketPath');
});
byId('setup').addEventListener('click', function checkSelectedFooter() {
  byId('setup').disabled = true;
  byId('message').textContent = 'Checking the selected Codex identity…';
  // The setup button is below the status area in the short native inspector.
  // Bring its progress/result into view so the response is not hidden above it.
  byId('message').scrollIntoView({ block: 'nearest' });
  send('sendToPlugin', { kind: 'setupFooter' }, actionContext);
});
byId('action').addEventListener('change', () =>
  send(
    'setSettings',
    { ...keySettings, action: byId('action').value },
    actionContext,
  ),
);
// sdpi-components chains this callback and opens the single inspector socket.
(window as any).connectElgatoStreamDeckSocket = (
  _port: string,
  uuid: string,
  _event: string,
  info: string,
  actionInfo: string,
) => {
  registration = uuid;
  const initial: any = boundary.parse('registry', actionInfo);
  actionContext = uuid;
  keySettings = initial.payload.settings || {};
  byId('action').value = (keySettings as any).action || '';
  const client = (window as any).SDPIComponents?.streamDeckClient;
  if (!client) {
    byId('message').textContent = 'Inspector library unavailable';
    return;
  }
  socket = {
    readyState: 1,
    send: (raw: string) => {
      const frame = boundary.parse('hostEvent', raw);
      void client.send(frame.event, frame.payload).catch(() => {});
    },
  };
  client.message.subscribe((input: unknown) => {
    try {
      const message: any = boundary.validate('hostEvent', input);
      if (message.event === 'sendToPropertyInspector') {
        const payload = message.payload;
        if (payload?.kind === 'status') fill(payload);
        if (payload?.kind === 'doctor') {
          byId('checklist').textContent = payload.checks
            .map((c: any) => `${c.ok ? '✓' : '⚠'} ${c.reason}`)
            .join('\n');
          // Restore is offered only to setups that still have the wrapper.
          byId('claudeRestoreStatusLine').hidden = !payload.checks.some(
            (c: any) => c.id === 'legacyStatusLine',
          );
          const list = byId('sessions') as any;
          list.textContent = '';
          for (const session of payload.sessions) {
            const option = new Option(session.label, session.path);
            option.disabled = session.verified === false;
            list.add(option);
          }
        }
        const previewed = macHooks.find(
          ({ provider, setting }) =>
            payload?.kind === 'desktop' + setting + 'Preview' &&
            payload.provider === provider,
        );
        if (previewed) {
          const { id } = previewed;
          byId(id + 'Diff').textContent =
            'Before\n' + payload.before + '\nAfter\n' + payload.after;
          byId(id + 'Apply').disabled = false;
        }
        if (payload?.kind === 'claudePreview') {
          byId('claudeDiff').textContent =
            'Before\n' + payload.before + '\nAfter\n' + payload.after;
          byId('claudeApply').disabled = false;
        }
      }
      if (message.event === 'didReceiveSettings' && message.payload?.settings) {
        keySettings = message.payload.settings;
        byId('action').value = String(keySettings.action || '');
      }
      if (message.event === 'didReceiveGlobalSettings') query();
    } catch {
      byId('message').textContent = 'Could not read plugin status';
    }
  });
  query();
  const connection: any = boundary.parse('registry', info);
  const model = connection.devices?.find(
    (device: any) => device.id === initial.device,
  )?.type;
  send('sendToPlugin', { kind: 'doctor', model }, actionContext);
};
setInterval(query, 3000);

export {};
