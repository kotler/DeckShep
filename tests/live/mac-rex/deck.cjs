const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('../../../src/schemas');
const { pluginDirectory } = require('../../../src/platform/paths');
const { MacController } = require('../../../src/app/mac-controller');
const { macPreferences } = require('../../../src/app/experimental-preferences');
const { MacControls } = require('../../../src/mac/controls');
const { MacSource } = require('../../../src/mac/source');
const { TerminalRequests } = require('../../../src/mac/terminal-requests');
const { Bridge } = require('../../../src/app/session');
const {
  sameNavigationTarget,
  settledTitle,
} = require('../../../src/domain/navigation');
const { rexAnswers } = require('../../../src/domain/chat-replies');
const { CodexProvider } = require('../../../src/agents/codex/provider');
const { ClaudeProvider } = require('../../../src/agents/claude/provider');
const {
  claudeInterruptObstacle,
} = require('../../../src/agents/claude/interrupt-cue');
const { readFace } = require('../mac-desktop/deck.cjs');
const { hookAnswer, transport } = require('./transport.cjs');
const { records } = require('./records.cjs');
const { foreground } = require('./front.cjs');
const { row } = require('./row.cjs');

// Which structural check failed. Never the screen text.
const obstacles = {
  'no-composer': 'no message box found',
  'composer-text': 'the message box is not empty',
  'unknown-footer': 'an unknown row under the message box',
  'no-activity': 'no spinner or interrupt hint',
  moved: 'the reply was redrawn during the check',
};

function connect(config, wire, provider, log) {
  const bridge = new Bridge(
    config,
    undefined,
    wire.refuse,
    wire.visible,
    provider.footer,
  );
  bridge.setTransport(wire.command, false);
  // The constructor's injected activate runs *after* beforeIO. Pass the
  // kernel's callback to RexTransport instead, so it follows the trial read.
  bridge.activate = () =>
    bridge.delivery.activation(bridge.lastTarget, wire.activate);
  bridge.deliverMutation = async () => wire.refuse();
  provider.install(bridge);
  const focus = bridge.focus.bind(bridge);
  bridge.focus = (target, client) => {
    wire.navigate(target, client);
    return focus(target, client);
  };
  // Unbound Interrupt uses focused() without withContext. In either case
  // take the first verified pane, never the arguments of a later write.
  const focused = bridge.focused.bind(bridge);
  bridge.focused = async (...args) => {
    const agent = await focused(...args);
    const p = log.current();
    if (p?.key >= 10 && p.kind) p.target ??= { ...agent };
    return agent;
  };
  const readKeyboardText = bridge.readKeyboardText.bind(bridge);
  bridge.readKeyboardText = async (agent) => {
    const text = await readKeyboardText(agent);
    const obstacle =
      log.current()?.key === 14 &&
      !log.current().answer &&
      agent.app === 'claude-code' &&
      claudeInterruptObstacle(text, 'verified-busy-registration');
    if (obstacle)
      log.note('Claude screen not recognised: ' + obstacles[obstacle]);
    return text;
  };
  const navigationPane = bridge.navigationPane.bind(bridge);
  bridge.navigationPane = async (old) => {
    const fresh = await navigationPane(old);
    const p = log.current();
    if (p && !p.writes) {
      // Fixed words for a key that changed under a press. Never the values.
      // An agent's own key ignores its status and row three ignores titles.
      // Codex's spinner alone is not a rename.
      if (p.kind !== 'Navigation') {
        if (old.state !== fresh.state) p.change ??= 'the agent status changed';
      } else if (
        settledTitle(old.app, old.chatName) !==
        settledTitle(fresh.app, fresh.chatName)
      )
        p.change ??= 'the chat title changed';
      if (
        old.pid !== fresh.pid ||
        old.app !== fresh.app ||
        old.name !== fresh.name
      )
        log.note('Agent changed');
      else if (p.answer) {
        if (fresh.state !== 'blocked')
          log.note('The request changed or is gone');
      } else if ([11, 14].includes(p.key) && fresh.state !== 'working')
        log.note('Agent no longer working');
    }
    return fresh;
  };
  const displayed = bridge.displayedAgent.bind(bridge);
  bridge.displayedAgent = async (fresh) => {
    const shown = provider.selected;
    provider.selected = undefined;
    const control = log.current()?.key >= 10;
    const agent = await displayed(fresh).catch((error) => {
      if (control && /No selected agent/.test(error?.message))
        log.note('The Rex pane now showing is not a known agent');
      throw error;
    });
    if (control && shown && !sameNavigationTarget(shown, agent))
      log.note('Another Rex pane is showing');
    if (fresh === 'confirm' || bridge.lastClient.session_ids?.length > 1)
      provider.selected = agent;
    return agent;
  };
  const discover = bridge.discover.bind(bridge);
  bridge.discover = (...args) => {
    const p = log.current();
    // The controller itself schedules a passive refresh after row three.
    if (p && (p.writes || ![5, 9].includes(p.key)))
      return log.run(undefined, () => discover(...args));
    return discover(...args);
  };
  for (const name of [
    'focus',
    'focused',
    'withContext',
    'run',
    'activate',
    'navigationPane',
  ]) {
    const original = bridge[name].bind(bridge);
    bridge[name] = async (...args) => {
      try {
        return await original(...args);
      } catch (error) {
        log.observe(error);
        throw error;
      }
    };
  }
  return bridge;
}

function installation(mac) {
  if (!fs.existsSync(path.join(mac.plugin, 'manifest.json')))
    return 'DeckShep is not installed. Install a Mac profile build for its records and helpers.';
  const missing = ['visible-pane', 'deckshep-codex-hook-process'].filter(
    (name) => {
      try {
        const file = path.join(mac.plugin, 'bin', name);
        fs.accessSync(file, fs.constants.X_OK);
        return !fs.statSync(file).isFile();
      } catch {
        return true;
      }
    },
  );
  return missing.length
    ? 'Missing helper: ' + missing.join(', ') + '. Reinstall DeckShep.'
    : '';
}

/** Claude's requests, with this page's own check of each answer. */
function claudeRequests(requests, log, stopped, found) {
  const find = requests.find.bind(requests);
  requests.find = (waiting) => {
    const held = find(waiting);
    if (!held) return undefined;
    found();
    return {
      ...held,
      answer(output) {
        const p = log.current();
        if (
          stopped() ||
          !p?.answer ||
          p.cancelled ||
          p.writes ||
          !p.target ||
          !hookAnswer(output, p.answer, held.ask)
        ) {
          log.note('Write not allowed');
          throw Error('Trial check refused');
        }
        log.write();
        return log.step(null, async () => {
          const said = await held.answer(output);
          if (said === 'printed') p.acknowledged++;
          return said;
        });
      },
    };
  };
  return requests;
}

function deck(mac, log, { now, stopped, connector, open }) {
  const base = parse(
    'config',
    fs.readFileSync(path.join(pluginDirectory, 'config.json')),
  );
  const settings = {
    ...macPreferences({}),
    animationEnabled: base.animation?.enabled !== false,
    macShowRexAgents: true,
    macRexVisiblePane: true,
    macRexControls: true,
    macRexClaudeControls: true,
    macRexAnswers: true,
  };
  const front = foreground(mac.run, log, now);
  const three = row(now, !!open);
  const provider = records(mac, log, connector);
  const keys = [];
  const terminal = new TerminalRequests(() => !!open);
  const requests = claudeRequests(
    terminal.profile(),
    log,
    stopped,
    three.found,
  );
  const replies = new MacControls({
    enabled: () => false,
    message: () => '',
    open,
    settle() {},
    terminal,
  });
  let bridge;
  const wire = transport(mac, () => bridge.config, log, stopped, now);
  const app = new MacController({
    base,
    clock: now,
    preferences: () => settings,
    save: (patch) => Object.assign(settings, patch),
    rex(config) {
      bridge = connect(config, wire, provider, log);
      three.connect(bridge);
      return bridge;
    },
    controls: {
      // Only here, in memory. The plugin shows only the proven ones.
      answers: {
        codex: new Set(rexAnswers),
        'claude-code': new Set(rexAnswers),
      },
      providers: [new CodexProvider(), new ClaudeProvider()],
      metadataFactory(b) {
        const reader = provider.metadataFactory(b);
        const refresh = reader.refresh.bind(reader);
        reader.refresh = (agents, force) =>
          three.metadata(agents, () => refresh(agents, force));
        return reader;
      },
      refused(error) {
        const reason = obstacles[error?.obstacle];
        if (reason)
          log.note(
            (provider.selected?.app === 'claude-code' ? 'Claude' : 'Codex') +
              ' screen not recognised: ' +
              reason,
          );
        log.observe(error);
      },
    },
    backend: wire.refuse,
    desktop: {
      source: (settings) =>
        new MacSource(
          settings,
          { apps: async () => [], open: async () => wire.refuse() },
          undefined,
          undefined,
          undefined,
          replies,
        ),
      claudeRequests: { mac: requests },
      async rexInFront() {
        const result = await front.rexInFront();
        three.front(result);
        return result;
      },
    },
    emit(event, context, { image }) {
      if (event !== 'setImage') return;
      const key = Number(context);
      const face = readFace(
        Buffer.from(image.split(',')[1], 'base64').toString(),
      );
      keys[key] = { image, ...face };
      const p = log.current();
      if (
        p?.key === key &&
        ['Press again', 'Focus unknown', 'Check Rex'].includes(
          face.lines.join(' '),
        )
      ) {
        if (p.writes) p.failed = true;
        p.changed = face.lines.join(' ') === 'Press again';
      }
    },
  });
  function attach(key) {
    app.attach(String(key), {
      coordinates: { row: Math.floor(key / 5), column: key % 5 },
    });
  }
  for (let i = 0; i < 15; i++) attach(i);
  const warning = installation(mac);
  const blankRow = () => keys.slice(10).every((k) => !k.lines.length);
  function guidance() {
    const tiles = keys.slice(0, 5);
    if (!bridge?.agents) return 'Waiting for Rex. Open it if it is closed.';
    if (three.sessions()) return three.sessions() + '.';
    if (!bridge.agents.length)
      return 'No trial agent yet. Start Codex or Claude inside Rex in ~/deckshep-rex-trial.';
    const reason = blankRow() && three.why();
    if (reason) return 'Row three is blank. ' + reason + '.';
    const key = tiles.findIndex((k) => k.dot);
    const a = provider.observed;
    if (
      !sameNavigationTarget(provider.selected, a) ||
      key < 0 ||
      !tiles[key].lines.includes('Working')
    )
      return '';
    const codex = tiles[key].app === 'codex';
    if (codex !== (a.app === 'codex')) return '';
    const name = (codex ? 'Codex' : 'Claude') + ' on key ' + (key + 1);
    if (!a.chatId) {
      const hint = codex
        ? provider.codexHint(a)
        : ' has no verified provider record. Check the Claude hooks.';
      return name + hint + (keys[11].lines.length ? '' : ' Queue stays blank.');
    }
    if (!a.runId || (!codex && !a.claudeControlsEnabled))
      return (
        name + ' has no verified working turn for Queue. Queue stays blank.'
      );
    if (codex && !a.codexHookEpoch)
      return (
        name + ' uses the footer session ID without a verified hook record.'
      );
    return '';
  }
  return {
    front,
    found: () => !!bridge?.agents?.length,
    animate: () => app.render(),
    close: () => replies.close(),
    poll() {
      three.tally(blankRow());
      app.refreshTerminals('rex');
    },
    print: three.print,
    state: () => ({
      keys: keys.map(({ image, lines, dot, busy }) => ({
        image,
        lines,
        dot,
        busy,
      })),
      presses: log.presses,
      trouble:
        [warning, guidance(), three.note()].filter(Boolean).join(' ') ||
        undefined,
    }),
    down(key) {
      const { app: agent, lines } = keys[key];
      const blank =
        key < 5 ? !agent : !lines.length || lines.includes('In focus');
      const p = log.begin(key, blank, lines.join(' '));
      const icon = key < 5 ? agent : keys.slice(0, 5).find((k) => k.dot)?.app;
      if (p.kind && icon) p.provider = icon === 'codex' ? 'Codex' : 'Claude';
      if (
        blank &&
        key === 11 &&
        !three.waiting() &&
        sameNavigationTarget(provider.selected, provider.observed) &&
        !provider.observed.chatId
      )
        p.reason = 'Provider record missing';
      if (blank && key >= 10 && blankRow()) p.reason = three.why() || p.reason;
      log.run(p, () => app.keyDown(String(key)));
    },
    async up(cancel = false) {
      const p = log.active;
      p.held = now() - p.down;
      const context = String(p.key);
      if (cancel) {
        p.cancelled = true;
        p.reason = 'Stopped';
        app.detach(context);
      }
      // Even after detach, keyUp returns the controller's queue. A tap
      // may already be running from down, or a hold from its own timer.
      await log.run(p, () => app.keyUp(context));
      log.end(p);
      if (cancel && !stopped()) attach(p.key);
    },
  };
}
module.exports = { deck };
