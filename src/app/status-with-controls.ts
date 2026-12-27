import type { ControlSetup } from './control-setup';
import type { DesktopStatusSetup } from './mac-inspector';

/** Show status, which turns on Allow controls with it. One preview covers both,
 * and Codex asks for trust once. The user can turn controls off on their own.
 * The Rex profile can turn on Claude's without the status. */
export function statusWithControls(
  status: DesktopStatusSetup,
  controls: Pick<ControlSetup, 'enabled' | 'preview' | 'apply' | 'over'>,
): DesktopStatusSetup {
  let pending:
    | { enable: boolean; had: boolean; before: string; after: string }
    | undefined;
  const change = (enable: boolean, expected?: string) => {
    if (expected !== undefined && controls.preview(enable).after !== expected)
      throw Error('Settings changed; preview again');
    if (expected === undefined) controls.preview(enable);
    controls.apply();
  };
  return {
    enabled: () => status.enabled(),
    clear: () => status.clear(),
    preview(enable) {
      pending = undefined;
      const { before, after } = status.preview(enable);
      // Controls that are on already stay as they are, so that an undo still
      // finds the file as the status left it.
      const had = enable && controls.enabled();
      pending = {
        enable,
        had,
        before,
        after: had ? after : controls.over(after, enable),
      };
      return { before, after: pending.after };
    },
    apply() {
      const wanted = pending;
      pending = undefined;
      if (!wanted) throw Error('Preview the hook changes first');
      const { enable, had, before, after } = wanted;
      if (enable) {
        if (had !== controls.enabled())
          throw Error('Settings changed; preview again');
        status.apply();
        return had ? undefined : change(true, after);
      }
      // Controls end first: they need the status.
      if (controls.preview(false).before !== before)
        throw Error('Settings changed; preview again');
      controls.apply();
      if (status.preview(false).after !== after)
        throw Error('Settings changed; preview again');
      status.apply();
    },
    undo() {
      const had = status.enabled();
      try {
        status.undo();
      } catch (error) {
        // Controls that came with the status are not in its saved change. Those
        // of the Rex profile alone have nothing to do with it.
        if (!had || !controls.enabled()) throw error;
        change(false);
        try {
          status.undo();
        } finally {
          if (status.enabled()) change(true);
        }
      }
    },
  };
}
