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
    'macShowClaudeChats',
    'macShowCodexChats',
    'macShowWorkChats',
    'macShowRexAgents',
    'macShowHerdrAgents',
    'macHerdrFocusRequestEnabled',
    'macDictation',
    'macShep',
  ],
  /** One switch for the saved settings that Rex row three needs. A new one leaves
   * the switch partly on after an update, until the user turns it on again. */
  rexControls: string[] = [
    'macRexVisiblePane',
    'macRexControls',
    'macRexClaudeControls',
    'macRexAnswers',
  ],
  /** The buttons that preview and apply hook changes, by element prefix. */
  macHooks = [
    { id: 'macClaudeStatus', provider: 'claude', setting: 'Status' },
    { id: 'macCodexStatus', provider: 'codex', setting: 'Status' },
    { id: 'macClaudeControls', provider: 'claude', setting: 'Controls' },
    { id: 'macCodexControls', provider: 'codex', setting: 'Controls' },
  ],
  /** The Rex profile offers the Claude hook of the Mac controls by itself. */
  hookChanges = [
    ...macHooks,
    { id: 'claudeAnswers', provider: 'claude', setting: 'Answers' },
  ],
  dictationApps = [
    { provider: 'claude', name: 'Claude' },
    { provider: 'codex', name: 'ChatGPT' },
  ],
  macTexts: string[] = ['macQueueMessage', 'macHerdrAppHome'],
  macChoices: string[] = ['macTheme'],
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
        plan: 'Mode (Codex only)',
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
function check(id: string, on: boolean, busy: boolean) {
  byId(id).disabled = busy;
  if (document.activeElement === byId(id)) return;
  if (byId(id).tagName === 'SDPI-CHECKBOX') (byId(id) as any).value = on;
  else byId(id).checked = on;
}
function checked(id: string): boolean {
  return byId(id).tagName === 'SDPI-CHECKBOX'
    ? (byId(id) as any).value
    : byId(id).checked;
}
function fillBooleans(busy: boolean) {
  for (const key of booleans) check(key, !!shared[key], busy);
}
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
/** One line for each app: what the deck shows, and what is on. */
function fillApps(status: any) {
  const { counts, running, showStatus, allowControls } = status;
  for (const { id, provider, shown } of [
    { id: 'macClaudeState', provider: 'claude', shown: 'macShowClaudeChats' },
    { id: 'macCodexState', provider: 'codex', shown: 'macShowCodexChats' },
  ]) {
    const chats = !running.includes(provider)
      ? 'Not open.'
      : !shared[shown]
        ? 'Open, with one key. Its chats are hidden.'
        : counts[provider]
          ? count(counts[provider], 'chat') + '.'
          : 'No chats in the last 24 hours.';
    const [on, answers] = [showStatus[provider], allowControls[provider]];
    byId(id).textContent =
      chats +
      (on === answers
        ? ` Status and controls are ${on ? 'on' : 'off'}.`
        : on
          ? ' Status is on, controls are off.'
          : ' Controls are on, but they need status.');
  }
  const work = shared.macShowWorkChats && shared.macShowCodexChats;
  if (work) {
    const n = status.workCount ?? 0;
    const local = byId('macCodexState');
    local.textContent = 'Local Codex • ' + local.textContent;
    byId('macWorkState').textContent = n
      ? count(n, 'Work chat') + '. Navigation only.'
      : 'Visit a Work Mode chat in ChatGPT to show it here.';
  }
  byId('macWorkState').hidden = !work;
  byId('macCodexTrust').hidden =
    !showStatus.codex || status.codexReports || (work && !counts.codex);
  const on = rexControls.filter((key) => shared[key]).length;
  const all = on === rexControls.length;
  check('macRexAll', all, status.setupBusy || !shared.macShowRexAgents);
  byId('macRexState').textContent = !shared.macShowRexAgents
    ? 'Hidden. Turn on Show Rex agents under Advanced.'
    : (counts.rex ? count(counts.rex, 'agent') + '.' : 'No agents found.') +
      (all
        ? ' Controls are on.' +
          (allowControls.claude
            ? ''
            : ' To answer Claude, also turn on its status and controls.')
        : on
          ? ' Controls are partly on, from an earlier version.'
          : ' Controls are off.');
  byId('macHerdrState').textContent = !shared.macShowHerdrAgents
    ? 'Hidden. Turn on Show Herdr App agents under Advanced.'
    : (counts.herdr ? count(counts.herdr, 'agent') + '.' : 'No agents found.') +
      (shared.macHerdrFocusRequestEnabled
        ? ''
        : ' Keys say Deck only until you allow opening them under Advanced.');
}
/** Only what is still missing before the microphone key works. */
function fillDictation(dictation: any) {
  let missing = false;
  byId('macDictationState').textContent = !shared.macDictation
    ? 'Off. Turn on Microphone key under Advanced.'
    : dictationApps
        .map(({ provider, name }) => {
          const { shortcut, allowed } = dictation?.[provider] ?? {};
          if (allowed === false) missing = true;
          return allowed === undefined
            ? `○ Open ${name}, so DeckShep can check it`
            : !allowed
              ? `○ Allow DeckShep Dictation to control ${name}`
              : shortcut === 'unknown'
                ? `○ DeckShep cannot read ${name}’s shortcuts`
                : shortcut !== 'set'
                  ? `○ Set a dictation shortcut in ${name}’s settings`
                  : `✓ ${name} is ready`;
        })
        .join('\n');
  byId('macDictationHelp').hidden = !missing;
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
    'animationEnabled',
    'refresh',
  ])
    byId(id).hidden = true;
  byId('macSetup').hidden = false;
  byId('profileName').textContent = 'Mac';
  byId('connection').textContent = '';
  byId('selection').textContent = '';
  byId('message').textContent = status.message;
  byId('macRecommended').hidden = !status.openChoices;
  fillApps(status);
  fillDictation(status.dictation);
  for (const { id, provider, setting } of macHooks) {
    const controls = setting === 'Controls';
    const on = (controls ? status.allowControls : status.showStatus)[provider];
    byId(id + 'Preview').textContent =
      `Turn ${on ? 'off' : 'on'} ${controls ? '' : 'status and '}controls`;
    // Controls alone would do nothing.
    byId(id + 'Preview').hidden =
      controls && !on && !status.showStatus[provider];
    if (controls)
      byId(id + 'State').textContent =
        `${provider === 'claude' ? 'Claude' : 'ChatGPT'} controls: ${on ? 'on' : 'off'}`;
  }
  check('macAnimationEnabled', !!shared.animationEnabled, status.setupBusy);
  // Shep needs the animations, and keeps the choice while they are off.
  byId('macShep').disabled = status.setupBusy || !shared.animationEnabled;
  for (const key of [...macTexts, ...macChoices]) {
    byId(key).disabled = status.setupBusy;
    if (document.activeElement !== byId(key))
      byId(key).value = shared[key] || '';
  }
}
/** A prompt's text shows only on a key that sends it. */
function fillPrompt() {
  const action = String(keySettings.action || '');
  byId('promptShortcuts').hidden =
    !promptNames.includes(action) || lastStatus?.backend === 'herdr-app';
  for (const name of promptNames)
    byId(name + 'Prompt').hidden = name !== action;
}
function fill(status: any) {
  clearTimeout(refreshTimer);
  filling = true;
  lastStatus = status;
  shared = status.preferences;
  if (status.backend === 'mac') {
    fillBooleans(status.setupBusy);
    fillMac(status);
    filling = false;
    return;
  }
  const herdr: boolean = status.backend === 'herdr',
    app = status.backend === 'herdr-app';
  byId('profileName').textContent =
    status.profileName || (herdr ? 'Herdr' : 'Rex');
  byId('herdrConnection').hidden = !herdr;
  byId('herdrHelp').hidden = !herdr;
  byId('rexSetup').hidden = herdr || app;
  byId('herdrAppSetup').hidden = !app;
  byId('providerSetup').hidden = app;
  const { claudeAnswers } = status;
  byId('claudeAnswers').hidden = typeof claudeAnswers !== 'boolean';
  byId('claudeAnswersState').textContent =
    `Claude answers: ${claudeAnswers ? 'on' : 'off'}`;
  byId('claudeAnswersPreview').textContent =
    `Turn ${claudeAnswers ? 'off' : 'on'} Claude answers`;
  byId('footerCheck').hidden = herdr || app;
  // Both are no longer offered, but whoever uses one can still change it.
  byId('bringToFront').hidden = shared.bringToFront !== false;
  byId('herdrAppCore').hidden =
    !shared.herdrAppCoreSocketPath && !shared.herdrAppReadbackEnabled;
  fillPrompt();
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
  for (const option of Array.from(byId('action').options))
    option.disabled = app
      ? ![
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
        ].includes(option.value)
      : // The Rex profile leaves a key saved with one of these blank (ADR 0012).
        !herdr && ['model', 'effort', 'permissions'].includes(option.value);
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
  store(
    promptNames.includes(key)
      ? { prompts: { [key]: byId(key).value } }
      : { [key]: booleans.includes(key) ? checked(key) : byId(key).value },
  );
}
function store(value: Record<string, unknown>) {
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
/** Runs when the user changes the element. */
function changed(id: string, work: () => void) {
  byId(id).addEventListener(
    byId(id).tagName === 'SDPI-CHECKBOX' ? 'valuechange' : 'change',
    () => {
      if (shared && !filling) work();
    },
  );
}
for (const key of [
  ...booleans,
  ...promptNames,
  ...connectionFields,
  ...macTexts,
  ...macChoices,
])
  changed(key, () => save(key));
changed('macRexAll', () => {
  const on = checked('macRexAll');
  // Filling the switch in is not a choice, so partly on stays as it is.
  if (on !== rexControls.every((key) => shared[key]))
    store(Object.fromEntries(rexControls.map((key) => [key, on])));
});
changed('macAnimationEnabled', () =>
  store({ animationEnabled: checked('macAnimationEnabled') }),
);
byId('macUseRecommended').addEventListener('click', () =>
  send('sendToPlugin', { kind: 'macRecommended' }, actionContext),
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
for (const { id, provider, setting } of hookChanges)
  for (const step of setting === 'Status'
    ? ['Preview', 'Apply', 'Undo']
    : ['Preview', 'Apply'])
    byId(id + step).addEventListener('click', () => {
      send(
        'sendToPlugin',
        { kind: 'desktop' + setting + step, provider },
        actionContext,
      );
      byId(id + 'Apply').hidden = true;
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
byId('action').addEventListener('change', () => {
  keySettings = { ...keySettings, action: byId('action').value };
  send('setSettings', keySettings, actionContext);
  if (lastStatus && lastStatus.backend !== 'mac') fillPrompt();
});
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
          const failed = payload.checks.filter((c: any) => !c.ok).length;
          byId('checklistSummary').textContent =
            'Troubleshooting' + (failed ? ` (${failed} to check)` : '');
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
        const previewed = hookChanges.find(
          ({ provider, setting }) =>
            payload?.kind === 'desktop' + setting + 'Preview' &&
            payload.provider === provider,
        );
        if (previewed) {
          const { id } = previewed;
          byId(id + 'Diff').textContent =
            'Before\n' + payload.before + '\nAfter\n' + payload.after;
          byId(id + 'Apply').hidden = false;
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
