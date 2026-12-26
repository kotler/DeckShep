const { modeOf } = require('../../../src/domain/layout');
const { sameNavigationTarget } = require('../../../src/domain/navigation');
const { codexRequest } = require('../../../src/agents/codex/request-screen');
const { rexDisplayAgent } = require('../../../src/app/rex-provider-metadata');

/** The shipped row shows nothing when one of its conditions fails. This
 * follows the same conditions in the same order and names the first that
 * failed. It returns fixed text and counts only, and never permits a press. */
function row(now, hooked = true) {
  const seen = new Map();
  const blanks = new Map();
  const reads = [];
  let bridge, sample, last, read, request;
  let polls = 0,
    compared = 0,
    changed = 0;

  // A sample counts once its last step is known, so that a page update in the
  // middle of a poll cannot report a step that has not run yet.
  const finish = () => (last = sample);
  const live = (agent) =>
    bridge.agents?.find((a) => sameNavigationTarget(a, agent));

  function connect(next) {
    bridge = next;
    sample = last = read = request = undefined;
    const displayed = bridge.displayedAgent.bind(bridge);
    bridge.displayedAgent = async (fresh) => {
      const confirm = fresh === 'confirm';
      if (!confirm) sample = {};
      const mine = sample;
      try {
        const agent = await displayed(fresh);
        if (mine) mine[confirm ? 'confirmed' : 'shown'] = agent;
        if (confirm && mine === sample) finish();
        return agent;
      } catch (error) {
        if (mine === sample) finish();
        throw error;
      }
    };
    const discover = bridge.discover.bind(bridge);
    bridge.discover = async (...args) => {
      const agents = await discover(...args);
      for (const a of agents) {
        const id = [a.session, a.block, a.pid].join('|');
        const before = seen.get(id);
        if (before?.state === 'working' && a.state === 'working') {
          compared++;
          if (before.at !== a.statusAt) changed++;
        }
        seen.set(id, { state: a.state, at: a.statusAt });
      }
      return agents;
    };
    // Keeps only whether the request was recognised, never its text.
    const readKeyboardText = bridge.readKeyboardText.bind(bridge);
    bridge.readKeyboardText = async (agent) => {
      if (!waits(agent) || agent.app !== 'codex')
        return readKeyboardText(agent);
      const mine = (request = { raw: agent });
      try {
        const text = await readKeyboardText(agent);
        mine.result = codexRequest(text) ? 'known' : 'unknown';
        return text;
      } catch (error) {
        mine.result = 'failed';
        throw error;
      }
    };
    const inspectClaudeWait = bridge.inspectClaudeWait.bind(bridge);
    bridge.inspectClaudeWait = async (agent) => {
      const mine = (request = { raw: agent });
      try {
        const waiting = await inspectClaudeWait(agent);
        mine.result = 'none';
        return waiting;
      } catch (error) {
        mine.result = 'failed';
        throw error;
      }
    };
    // The first and last steps of one passive or pressed read of row three.
    const prune = bridge.claude.prune.bind(bridge.claude);
    bridge.claude.prune = (agents) => {
      read = { raw: agents[0], start: now(), step: 'Claude record' };
      return prune(agents);
    };
    for (const name of ['inspectKeyboardProcess', 'inspectClaudeKeyboard']) {
      const inspect = bridge[name].bind(bridge);
      bridge[name] = async (...args) => {
        const mine = read;
        try {
          return await inspect(...args);
        } finally {
          end(mine);
        }
      };
    }
  }
  function end(mine) {
    if (!mine || mine.end !== undefined) return;
    mine.end = now();
    reads.push(mine.end - mine.start);
  }
  async function metadata(agents, work) {
    const mine = read;
    if (mine) mine.step = 'chat record';
    try {
      const result = await work();
      if (mine) {
        mine.agent = agents[0];
        mine.step = 'process check';
        if (!usable(mine.agent)) end(mine);
      }
      return result;
    } catch (error) {
      if (mine) mine.failed = true;
      end(mine);
      throw error;
    }
  }
  const waits = (a) =>
    a.state === 'blocked' && ['permission', 'question'].includes(a.kind);
  const waiting = () => !!last?.shown && waits(live(last.shown) ?? {});
  const usable = (a) =>
    rexDisplayAgent(a).state === 'working' && !a.backgroundOnly;

  function sessions() {
    const attached = bridge?.lastClient?.session_ids;
    if (!bridge?.lastClient || attached?.length) return '';
    return attached
      ? 'Rex has no attached session, so row three stays blank'
      : 'Rex did not list its attached sessions, so row three stays blank';
  }
  function note() {
    const count = bridge?.lastClient?.session_ids?.length;
    return count > 1
      ? 'Rex has ' +
          count +
          " sessions attached. If the dot does not follow a window switch, press the agent's key first."
      : '';
  }
  function why() {
    if (!bridge?.agents?.some((a) => a.state === 'working' || waits(a)))
      return '';
    if (sessions()) return sessions();
    if (!last) return 'The first check of the Rex pane has not finished';
    if (!last.shown) return 'Rex is not clearly showing a trial agent';
    if (last.front === false)
      return 'Rex did not count as in front. Click in Rex, then come straight to this page';
    if (
      !bridge.lastClient.session_ids.includes(last.shown.session) ||
      (bridge.lastClient.session_ids.length === 1 &&
        !sameNavigationTarget(last.shown, last.confirmed))
    )
      return 'The Rex pane changed during the check';
    const raw = live(last.shown);
    if (raw?.state !== 'working' && !waits(raw ?? {})) return '';
    if (!raw.statusAt) return 'Rex gave no status time for this agent';
    if (raw.app === 'codex' && !bridge.config.controlVerified?.codex)
      return 'Codex controls are off in the config';
    if (waits(raw)) return answer(raw);
    if (!read || !sameNavigationTarget(read.raw, raw))
      return 'The agent has not been read yet';
    if (read.failed) return 'Reading the agent failed at its ' + read.step;
    if (read.end === undefined)
      return raw.app === 'claude-code' || read.raw.statusAt === raw.statusAt
        ? 'Still reading the agent, at its ' + read.step
        : 'Rex changed the status time before the read finished';
    const a = read.agent;
    if (!usable(a)) return 'The provider record shows no working turn';
    if (
      a.app === 'claude-code' &&
      a.chatId &&
      (!a.nativeVerified || !a.claudeControlsEnabled)
    )
      return 'The Claude record is not verified';
    if (!a.rexSettings?.process) return 'The process check failed';
    if (a.chatId && !a.runId) return 'The chat has no verified turn';
    if (modeOf(a) !== 'working') return 'The agent has no working controls';
    return 'No known condition explains it';
  }
  function answer(raw) {
    if (raw.app !== 'codex' && !hooked)
      return 'The Claude hook is off. Turn it on with hooks-on';
    if (!request || !sameNavigationTarget(request.raw, raw))
      return 'The request has not been read yet';
    if (!request.result) return 'Still reading the request';
    if (request.result === 'failed') return 'Reading the request failed';
    if (request.result === 'none')
      return 'The Claude hook brought no request for this. Answer it in Rex';
    if (request.result === 'held')
      return 'Rex may cut this request off, or it needs more than one key. Answer it in Rex';
    if (request.result === 'unknown')
      return 'DeckShep does not know this request layout. Answer it in Rex';
    return 'The process check failed, or an answer was just sent';
  }
  return {
    connect,
    waiting,
    metadata,
    /** The hook had a request for the last look at Claude. */
    found() {
      if (request?.result === 'none') request.result = 'held';
    },
    sessions,
    note,
    why,
    front(result) {
      if (!sample || sample === last) return;
      sample.front = result;
      if (!result || bridge.lastClient.session_ids?.length !== 1) finish();
    },
    /** Once a poll, while an agent works or waits for an answer. */
    tally(blank) {
      if (!bridge?.agents?.some((a) => a.state === 'working' || waits(a)))
        return;
      polls++;
      const reason = blank && why();
      if (reason) blanks.set(reason, (blanks.get(reason) ?? 0) + 1);
    },
    print(say, stats) {
      say(
        'Row three — ' +
          polls +
          ' checks while an agent worked or waited. The status time changed in ' +
          changed +
          ' of ' +
          compared +
          ' comparisons. ' +
          reads.length +
          ' agent reads, ' +
          stats(reads) +
          '.',
      );
      for (const [reason, count] of blanks)
        say('Row three was blank in ' + count + ' checks: ' + reason + '.');
    },
  };
}
module.exports = { row };
