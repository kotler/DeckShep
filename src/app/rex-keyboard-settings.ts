import { sameNavigationTarget } from '../domain/navigation';
import type { KeyboardView as View } from '../domain/backend';
import type { AgentSnapshot } from '../domain/types';
import {
  cycleCodexSetting,
  hasInterruptHint,
  interruptObstacle,
  streamingSurface,
  outputAdvanced,
  readCodexSettings,
} from '../agents/codex/keyboard-settings';
import { claudeInterruptObstacle } from '../agents/claude/interrupt-cue';
import { setTimeout as pause } from 'node:timers/promises';
const { assertContext } = require('../guards/context');

export function processKey(
  fact: { codex: boolean; pid: number; startedAt: string; image: string },
  pid: number,
) {
  if (!fact.codex || fact.pid !== pid) throw Error('Check Codex process');
  return fact.startedAt + ':' + fact.image;
}
/** Display-only observation; never turn a pane PID into a Codex thread ID. */
export async function observeSettings(b: any, agent: AgentSnapshot) {
  const state: NonNullable<AgentSnapshot['rexSettings']> = {};
  // Which step was running when the read stopped; shown on the key as the
  // reason. It never grants or refuses input.
  let step: 'process' | 'view' | 'parse' = 'process';
  try {
    if (agent.app === 'codex') {
      if (!b.config.controlVerified?.codex) {
        state.why = 'codex-unverified';
        return state;
      }
      state.process = processKey(
        await b.inspectKeyboardProcess(agent.pid),
        agent.pid,
      );
      if (agent.state === 'working') return state;
    } else {
      // Claude keeps no idle key, so its idle screen is never read here.
      if (agent.app === 'claude-code' && b.config.claude?.enabled)
        state.process = await b.inspectClaudeKeyboard(agent);
      return state;
    }
    step = 'view';
    const view = await b.readKeyboardView(agent);
    step = 'parse';
    state.viewHash = view.hash;
    const settings = readCodexSettings(view);
    if ('plan' in settings) state.plan = settings.plan;
  } catch (error) {
    /* A hidden field or unfamiliar view is unknown. */
    if (step === 'view') state.why = 'view-unreadable';
    if (agent.app === 'claude-code')
      state.why =
        (error as Error)?.message === 'Custom Claude keys'
          ? 'custom-keys'
          : 'cli-unverified';
  }
  return state;
}

/** Codex's Mode key and the foreground working turn's Escape. */
export async function performRexKeyboard(
  b: any,
  display: any,
  observed?: AgentSnapshot,
) {
  const { target, action } = display;
  const claude = target?.app === 'claude-code';
  const interrupt =
    action === 'interrupt' &&
    target?.state === 'working' &&
    !target.chatId &&
    !!target.statusAt;
  if (
    (!interrupt && (action !== 'plan' || claude)) ||
    display.scope !== 'rex' ||
    (!claude && target?.app !== 'codex') ||
    (claude && b.claude?.picker) ||
    b.draft ||
    b.picker
  )
    throw Error('Check focused pane');
  // Revoking consent also clears the passive process observation.
  if (!b.config.allowClipboardFocus)
    throw Error('Enable visible-pane checks first');
  if (!target.rexSettings?.process) throw Error('Check focused pane');
  async function check(visible = false) {
    b.assertDeliveryVisible();
    if (
      b.config.backend !== 'rex' ||
      !b.config.allowClipboardFocus ||
      (claude ? !b.config.claude?.enabled : !b.config.controlVerified?.codex)
    )
      throw Error('Enable pane checks');
    // Reads address the captured pane and independently recheck its foreground
    // process. Only a write needs the Mac client's visible-pane proof; never
    // reuse it across keys or substitute server focus for that proof.
    const a = visible
      ? await b.focused(true, true)
      : await b.agent(
          {
            session: target.session,
            window: target.window,
            block: target.block,
          },
          true,
        );
    if (!a) throw Error('Agent pane changed');
    if (!claude) assertContext(display, a);
    if (
      a.app !== target.app ||
      !sameNavigationTarget(target, a) ||
      a.cwd !== target.cwd ||
      a.window !== target.window ||
      (interrupt
        ? a.state !== 'working' ||
          !a.statusAt ||
          (!claude && a.statusAt !== target.statusAt)
        : !['idle', 'done', 'error'].includes(a.state)) ||
      (claude
        ? await b.inspectClaudeKeyboard(a)
        : processKey(await b.inspectKeyboardProcess(a.pid), a.pid)) !==
        target.rexSettings.process
    )
      throw Error('Agent pane changed');
    return a;
  }
  const read = async (visible = false): Promise<View> =>
    b.readKeyboardView(await check(visible), interrupt);
  if (interrupt) {
    const a = observed ?? (await check(true));
    if (claude) {
      const key = 'rex-interrupt:' + target.rexSettings.process;
      if (b.claude.submissions.has(key))
        throw Error('Interrupt already requested');
      // Bracket both composer reads with the same working pane and busy CLI
      // registration. Streaming can hide the spinner while the mode stays visible.
      for (const pane of [() => a, observed ? () => check(true) : check]) {
        const obstacle = claudeInterruptObstacle(
          await b.readKeyboardText(await pane()),
          'verified-busy-registration',
        );
        if (obstacle)
          throw Object.assign(Error('Check Claude activity'), { obstacle });
      }
      if (!observed) await check(true);
      b.claude.submissions.set(key, Date.now());
    } else {
      // A running timer can repaint between frames. Retry only the observation.
      for (let attempt = 0; ; attempt++) {
        try {
          let view = await read();
          // A visible shortcut can disappear between paint and press. Confirm
          // the current surface in a second self-contained snapshot.
          if (hasInterruptHint(view)) view = await read();
          if (!hasInterruptHint(view)) {
            const before = streamingSurface(view);
            if (!before)
              throw Object.assign(Error('No Esc hint in Codex'), {
                obstacle: interruptObstacle(view),
              });
            // The CLI flushes chunks in bursts. A stationary sample is
            // inconclusive; an altered composer, footer or turn is a refusal.
            for (let sample = 0; sample < 4; sample++) {
              await pause(150);
              const next = await read();
              if (hasInterruptHint(next)) break;
              const after = streamingSurface(next);
              if (!after || after.footer !== before.footer)
                throw Object.assign(
                  Error('Check composer; Codex prompt or footer changed'),
                  { obstacle: after ? 'moved' : interruptObstacle(next) },
                );
              if (outputAdvanced(before, after)) break;
              if (before.output !== after.output)
                throw Object.assign(
                  Error('View redrawn; Codex reply overlap was lost'),
                  { obstacle: 'moved' },
                );
              if (sample === 3)
                throw Object.assign(
                  Error('Output paused; Codex reply stayed unchanged'),
                  { obstacle: 'no-activity' },
                );
            }
          }
          break;
        } catch (error) {
          if (attempt >= 2 || (error as Error).message !== 'Rex view changed')
            throw error;
        }
      }
      await check(true);
    }
    await b.run(
      ['send-key', '-s', a.session, '-b', a.block, 'escape'],
      undefined,
      target,
    );
    return;
  }
  async function change(view: View, key: string, paste = false) {
    const a = await check();
    if (
      paste &&
      !(await b.method(a, 'modes')).modes?.some(
        (m: any) => m.number === 2004 && m.set,
      )
    )
      throw Error('Paste unavailable');
    if ((await read(true)).hash !== view.hash)
      throw Error('Agent view changed');
    await b.run(
      [
        paste ? 'send' : 'send-key',
        '-s',
        a.session,
        '-b',
        a.block,
        ...(paste ? [] : [key]),
      ],
      paste ? '\x1b[200~' + key + '\x1b[201~' : undefined,
      target,
    );
    // Poll for a repaint, never retry the write.
    for (let i = 0; i < 5; i++) {
      const next = await read();
      if (next.hash !== view.hash) return next;
      if (i < 4) await pause(45);
    }
    throw Error('Check native UI');
  }
  const initial = await read();
  if (initial.hash !== target.rexSettings.viewHash)
    throw Error('Agent view changed');
  return cycleCodexSetting(
    {
      read: async () => initial,
      key: change,
      paste: (view, cmd) => change(view, cmd, true),
    },
    action,
  );
}
