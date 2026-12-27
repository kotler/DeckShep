import streamDeck, {
  SingletonAction,
  type WillAppearEvent,
  type WillDisappearEvent,
  type KeyDownEvent,
  type KeyUpEvent,
  type KeyAction,
} from '@elgato/streamdeck';
import { Hyprland } from '../omarchy/hyprland.ts';
import { ActivityWatch } from '../omarchy/activity-watch.ts';
import { OmarchyDictation } from '../omarchy/dictation.ts';
import { WindowSource } from '../omarchy/discovery.ts';
import { FRAME_MS, WindowController } from '../app/window-controller.ts';
import type { HostFrame } from '../app/host-frame.ts';

const keys = new Map<
  string,
  KeyAction<WillAppearEvent['payload']['settings']>
>();
let timer: NodeJS.Timeout | undefined;
function schedule() {
  if (timer || !app.visible) return;
  timer = setTimeout(() => {
    timer = undefined;
    // A read already under way may have missed what this one is for.
    void app.refresh(true);
  }, 60);
}
const desktop = new Hyprland((address) => {
  app.desktopEvent(address);
  schedule();
});
const source = new WindowSource(
  desktop,
  undefined,
  undefined,
  new OmarchyDictation(),
);
const app = new WindowController(
  source,
  {
    deliver(frame: HostFrame) {
      if (!('context' in frame) || !frame.context) return;
      const key = keys.get(frame.context);
      const update =
        frame.event === 'setImage'
          ? key?.setImage(frame.payload.image)
          : frame.event === 'setTitle'
            ? key?.setTitle(frame.payload.title)
            : undefined;
      void update?.catch(() => {});
    },
  },
  undefined,
  undefined,
  () => source.theme,
);
class WindowKey extends SingletonAction {
  override readonly manifestId = 'com.kotl3r.deckshep.omarchy.key';
  override onWillAppear(ev: WillAppearEvent) {
    if (!ev.action.isKey() || !ev.action.coordinates) return;
    const { row, column } = ev.action.coordinates;
    keys.set(ev.action.id, ev.action);
    app.appear(ev.action.id, row * 5 + column);
    schedule();
  }
  override onWillDisappear(ev: WillDisappearEvent) {
    app.disappear(ev.action.id);
    keys.delete(ev.action.id);
  }
  override onKeyDown(ev: KeyDownEvent) {
    app.keyDown(ev.action.id);
  }
  override onKeyUp(ev: KeyUpEvent) {
    void app.keyUp(ev.action.id);
  }
}
const activity = new ActivityWatch(schedule);
activity.check();
const poll = setInterval(() => {
  activity.check();
  schedule();
}, 1500);
const frames = setInterval(() => app.animate(), FRAME_MS);
function close(code: number) {
  clearTimeout(timer);
  clearInterval(poll);
  clearInterval(frames);
  for (const id of keys.keys()) app.disappear(id);
  activity.close();
  desktop.close();
  process.exit(code);
}
process.once('asw:host:close', () => close(0));
process.once('asw:host:error', () => close(1));
streamDeck.settings.useLegacySettingsBehavior = true;
streamDeck.actions.registerAction(new WindowKey());
void streamDeck.connect().catch(() => close(1));
