import type { ControlSetup } from './control-setup';
import type { DesktopStatusSetup } from './mac-inspector';

/** Show status, which turns on Allow controls with it. One preview covers both,
 * and Codex asks for trust once. The user can turn controls off on their own,
 * but controls never outlast the status they rely on. */
export function statusWithControls(
  status: DesktopStatusSetup,
  controls: Pick<ControlSetup, 'enabled' | 'preview' | 'apply' | 'over'>,
): DesktopStatusSetup {
  let pending: { enable: boolean; before: string; after: string } | undefined;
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
      pending = { enable, before, after: controls.over(after, enable) };
      return { before, after: pending.after };
    },
    apply() {
      const wanted = pending;
      pending = undefined;
      if (!wanted) throw Error('Preview the hook changes first');
      const { enable, before, after } = wanted;
      if (enable) {
        status.apply();
        return change(true, after);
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
      try {
        status.undo();
      } catch (error) {
        // Controls that came with the status are not in its saved change.
        if (!controls.enabled()) throw error;
        change(false);
        try {
          status.undo();
        } finally {
          if (status.enabled()) change(true);
        }
      }
      if (!status.enabled() && controls.enabled()) change(false);
    },
  };
}
