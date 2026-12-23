import type { TypedHostPort } from '../app/host-frame';
import { deliver } from '../app/delivery';
import { createPressGestures, type GestureKind } from '../app/press-gesture';
import { GuardPipeline, type GuardContext } from '../guards/pipeline';
import { setTimeout as delay } from 'node:timers/promises';
import {
  WindowRoster,
  windowControls,
  windowRef,
  selectionId,
  type PositionMode,
  type WindowActivity,
  type WindowAgent,
  type WindowRef,
  type WindowObservation,
} from '../domain/omarchy';
import { textWidth } from '../render/metrics';
import { createFrameCache } from '../render/frame';
import { CompletionDisplay } from '../render/completion';
import { attentionFaces, statusColors, type KeySpec } from '../render/spec';
const { svg } = require('../render/visuals');

export interface WindowPort {
  snapshot(): Promise<WindowObservation>;
  togglePositions(expected: PositionMode, check: () => void): void;
  focus(target: WindowRef, beforeWrite: () => void): Promise<void>;
  readonly generation: number;
  readonly revision: number;
  readonly addresses: ReadonlyMap<string, string>;
}
type Face = {
  action: string;
  stamp: string;
  target: WindowRef | null;
  spec: KeySpec;
};
type Display = Face & { armedAt: number; revision: number };
interface Key {
  id: string;
  position: number;
  appearance: number;
  display?: Display;
  down?: GuardContext;
  image?: string;
  feedback?: { text: string; until: number };
}
interface Jump {
  from: string | null;
  to: string;
  window: string;
  via?: string;
  observed: boolean;
  interrupted: boolean;
  passed?: string;
  sent: boolean;
}
const statusLabels: Record<WindowActivity['state'], string> = {
  ready: 'Ready',
  working: 'Working',
  done: 'Done',
  error: 'Error',
  question: 'Waiting',
  approval: 'Waiting',
  unknown: 'Unknown',
};
const icons = {
  attention: 'attention',
  page: 'banknext',
  collapse: 'collapse',
  back: 'previous',
};
// Keep duplicate numbers legible when a long project name is ellipsized.
function keyCaption(value: string): string {
  const match = /^(.*)( [0-9]+)$/.exec(value);
  if (!match || textWidth([...value], 20, false) <= 120) return value;
  const base = [...match[1]],
    suffix = '…' + match[2];
  while (base.length && textWidth([...base, ...suffix], 20, false) > 120)
    base.pop();
  return base.join('') + suffix;
}
export class WindowController {
  readonly roster = new WindowRoster();
  readonly #keys = new Map<string, Key>();
  readonly #frames = createFrameCache(svg);
  readonly #completion = new CompletionDisplay();
  readonly #gestures = createPressGestures({
    setTimeout: (fire, ms) => setTimeout(fire, ms),
    clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  });
  #appearance = 0;
  #generation = -1;
  #online = false;
  #active: string | null = null;
  #jump?: Jump;
  #reading?: Promise<boolean>;
  #queue: Promise<void> = Promise.resolve();
  constructor(
    readonly source: WindowPort,
    private readonly host: TypedHostPort,
    private readonly now = () => performance.now(),
  ) {}
  get visible(): boolean {
    return this.#keys.size > 0;
  }
  appear(id: string, position: number): void {
    if (!Number.isInteger(position) || position < 0 || position > 14) return;
    this.#gestures.cancel(id);
    const key = { id, position, appearance: ++this.#appearance };
    this.#keys.set(id, key);
    this.host.deliver({
      event: 'setTitle',
      context: id,
      payload: { title: '', target: 0 },
    });
    this.draw(key);
  }
  disappear(id: string): void {
    this.#gestures.cancel(id);
    this.#keys.delete(id);
    if (!this.visible) {
      this.#online = false;
      this.#completion.interruptDwell();
      this.roster.origin = null;
      if (this.#jump) this.#jump.interrupted = true;
    }
  }
  private observed(id: string | null): void {
    if (this.#active === id) return;
    this.#completion.interruptDwell();
    const jump = this.#jump;
    if (
      jump?.sent &&
      !jump.interrupted &&
      (id === jump.to ||
        (jump.to === jump.window && id?.split('/')[0] === jump.window))
    )
      jump.observed = true;
    else if (jump?.sent && !jump.observed && id === jump.via) {
      // A deep link may raise the window before its router changes chats.
    } else {
      if (jump) jump.interrupted = true;
      this.roster.origin = null;
    }
    this.#active = id;
  }
  private observeWindows(next: WindowObservation): void {
    this.observed(next.active);
    this.#completion.updateFinished(
      [...next.agents, ...(next.appAlerts ?? [])].flatMap((agent) =>
        (agent.state === 'done' ||
          (agent.surface &&
            (agent.state === 'question' || agent.state === 'approval'))) &&
        agent.attentionId
          ? [
              {
                key: agent.id,
                statusAt: JSON.stringify([
                  next.instance,
                  agent.binding,
                  agent.attentionId,
                ]),
                selected:
                  (agent.surface === 'app'
                    ? next.active?.split('/')[0]
                    : next.active) === agent.id,
              },
            ]
          : [],
      ),
      this.now(),
      next.windows,
    );
    const displayed = (agent: WindowAgent): WindowAgent => {
      if (!this.#completion.acknowledged(agent.id) || !agent.attentionId)
        return agent;
      if (agent.state === 'done')
        return { ...agent, state: 'ready', attentionId: null };
      if (
        agent.surface &&
        (agent.state === 'approval' || agent.state === 'question')
      )
        return { ...agent, attentionId: null };
      return agent;
    };
    this.roster.observe({
      ...next,
      agents: next.agents.map(displayed),
      appAlerts: next.appAlerts?.map(displayed),
    });
  }
  /** Hyprland switches workspaces by focusing the window last used there, then
   * the requested one. Allow one such stop on the way to the target. The read
   * that follows every jump still refuses if focus never leaves it. */
  private passesThrough(window: string | null): boolean {
    const jump = this.#jump;
    if (
      !window ||
      !jump?.sent ||
      jump.observed ||
      jump.interrupted ||
      window === jump.window ||
      window === this.#active?.split('/')[0]
    )
      return false;
    jump.passed ??= window;
    return jump.passed === window;
  }
  desktopEvent(address?: string): void {
    if (this.source.generation !== this.#generation) {
      this.#online = false;
      this.#completion.interruptDwell();
      this.roster.origin = null;
      if (this.#jump) this.#jump.interrupted = true;
    }
    if (address !== undefined) {
      const window =
        this.source.addresses.get(address.replace(/^0x/, '')) ?? null;
      if (this.passesThrough(window)) return;
      if (
        window !== this.#active?.split('/')[0] &&
        !(
          this.#jump?.sent &&
          this.#jump.to !== this.#jump.window &&
          window === this.#jump.window
        )
      )
        this.observed(window);
    }
    this.drawAll();
  }
  async refresh(fresh = false): Promise<boolean> {
    if (this.#reading) {
      const previous = await this.#reading;
      if (!fresh) return previous;
    }
    if (!this.visible) return false;
    if (this.#reading) return this.refresh(fresh);
    this.#reading = this.source
      .snapshot()
      .then((next) => {
        if (!this.visible) return false;
        if (this.#generation !== this.source.generation) {
          this.roster.origin = null;
          this.#generation = this.source.generation;
        }
        this.observeWindows(next);
        this.#online = true;
        return true;
      })
      .catch(() => {
        this.#online = false;
        this.#completion.interruptDwell();
        return false;
      })
      .finally(() => {
        this.#reading = undefined;
        this.drawAll();
      });
    return this.#reading;
  }
  private face(key: Key): Face {
    const r = this.roster,
      s = r.snapshot,
      slot = r.slots[r.page * 5 + key.position];
    const position = key.position,
      control = windowControls[position - 5];
    let action = 'blank',
      id: string | undefined,
      binding = '',
      lines: string[] = [],
      icon = 'blank',
      color = '#283b4a',
      accent = '#81b2c9';
    let state: KeySpec['state'],
      badge: KeySpec['badge'] = '',
      context: unknown = null,
      dim = false;
    if (position < 5) {
      const a = slot?.agent;
      if (a && this.#online) {
        action = 'tile';
        id = a.id;
        binding = a.binding;
        icon = a.provider === 'codex' ? 'codex' : 'claude-code';
        lines = [
          (a.provider === 'codex' ? 'Codex' : 'Claude') +
            (a.surface ? ' app' : ''),
          keyCaption(r.caption(a.id)),
          a.surface && a.state === 'unknown'
            ? a.surface === 'app'
              ? 'Window'
              : 'Focus only'
            : a.surface && (a.state === 'approval' || a.state === 'question')
              ? 'Request'
              : statusLabels[a.state],
        ];
        state = a.state;
        color =
          statusColors[
            a.state === 'question' || a.state === 'approval'
              ? 'blocked'
              : a.state
          ];
        if (this.#active === id) badge = 'selected';
        context = a.attentionId;
      } else if (slot) {
        lines = [
          this.#online ? (slot.gap ? 'Closed' : 'Unmatched') : 'Offline',
        ];
        state = slot.gap ? 'closed' : 'offline';
        dim = true;
      }
    } else if (control === 'page' && !this.#online) {
      icon = icons.page;
      lines = ['Page', 'Offline'];
      dim = true;
    } else if (this.#online && s && control) {
      action = control;
      icon = icons[control];
      if (control === 'attention') {
        const candidate = r.attention(this.#active);
        if (candidate) {
          const { agent, kind } = candidate;
          const face = attentionFaces[kind];
          if (candidate.here) action = 'blank';
          else id = agent.id;
          binding = agent.binding;
          context = [kind, agent.attentionId];
          const reason =
            agent.surface && kind === 'waiting' ? 'Request' : face.heading;
          const name =
            agent.surface === 'app'
              ? keyCaption(
                  agent.nickname ||
                    (agent.provider === 'codex' ? 'Codex app' : 'Claude app'),
                )
              : keyCaption(r.caption(agent.id));
          lines = ['Attention', reason, candidate.here ? 'In focus' : name];
          accent = face.accent;
        } else {
          lines = ['Attention', 'No target'];
          dim = true;
        }
      } else if (control === 'back') {
        id = r.origin ?? undefined;
        binding = r.slots.find((slot) => slot.id === id)?.agent?.binding ?? '';
        lines = ['Back'];
        dim = !id;
      } else if (control === 'page') {
        const count = s.live.size;
        const windows = s.agents.filter(
          (agent) => agent.surface === 'app',
        ).length;
        lines = [
          `Page ${r.page + 1}/${r.pages}`,
          windows
            ? `${count} ${count === 1 ? 'target' : 'targets'}`
            : `${count} ${count === 1 ? 'agent' : 'agents'}`,
        ];
        if (s.unmatched) lines.push(s.unmatched + ' unmatched');
        else if (windows)
          lines.push(windows === 1 ? '1 app window' : windows + ' app windows');
        dim = r.pages === 1;
      } else if (control === 'collapse') {
        const fixed = s.positionMode === 'fixed';
        lines = [
          fixed ? 'Fixed' : 'Dynamic',
          fixed ? 'Hold to unpin' : 'Hold to pin',
        ];
        if (r.hasGaps) lines.unshift('Collapse');
      }
      if (control === 'page' || control === 'collapse')
        context = [s.positionMode, r.slots.map((slot) => [slot.id, slot.gap])];
      if (dim) action = 'blank';
    }
    const target = id && s ? windowRef(s.instance, id) : null;
    const stamp = JSON.stringify([
      this.#online,
      this.#generation,
      r.page,
      position,
      action,
      target,
      binding,
      context,
      target ? this.#active : null,
      target ? lines : null,
    ]);
    if (key.feedback && key.feedback.until > this.now())
      lines = key.feedback.text.split(' ');
    return {
      action,
      target,
      stamp,
      spec: {
        icon,
        lines,
        color,
        accent,
        state,
        pulse: 0,
        badge,
        agent: position < 5,
        style: 'signal',
        textOnly: false,
        dim,
        hold: action === 'collapse',
      },
    };
  }
  private draw(key: Key): void {
    const face = this.face(key);
    key.display = {
      ...face,
      revision:
        (key.display?.revision ?? 0) +
        (key.display?.stamp === face.stamp ? 0 : 1),
      armedAt:
        key.display?.stamp === face.stamp
          ? key.display.armedAt
          : this.now() + 350,
    };
    const image = this.#frames.image(face.spec);
    if (image !== key.image) {
      key.image = image;
      this.host.deliver({
        event: 'setImage',
        context: key.id,
        payload: { image, target: 0 },
      });
    }
  }
  private drawAll(): void {
    for (const key of this.#keys.values()) this.draw(key);
  }
  keyDown(id: string): void {
    const key = this.#keys.get(id),
      face = key?.display;
    if (!key || !face || key.down || face.action === 'blank') return;
    const press: GuardContext = {
      scope: 'omarchy',
      appearance: key.appearance,
      visibility: 0,
      generation: this.#generation,
      backendKey: 'omarchy',
      page: this.roster.page,
      stamp: String(face.revision),
      action: face.action,
      target: face.target,
      armedAt: face.armedAt,
      pressedAt: this.now(),
      setupBusy: false,
      verifyChat: false,
    };
    key.down = press;
    if (press.action === 'collapse')
      this.#gestures.down(id, true, (kind) => this.enqueue(key, press, kind));
  }
  keyUp(id: string): Promise<void> {
    const key = this.#keys.get(id),
      press = key?.down;
    if (!key || !press) return Promise.resolve();
    if (press.action === 'collapse') this.#gestures.up(id);
    else this.enqueue(key, press, 'tap');
    key.down = undefined;
    return this.#queue;
  }
  private enqueue(key: Key, press: GuardContext, kind: GestureKind): void {
    this.#queue = this.#queue
      .then(() => this.act(key, press, kind))
      .catch(() => {
        this.notice(key, 'Press again');
      });
  }
  private notice(key: Key, message: string): void {
    if (this.#keys.get(key.id) !== key) return;
    key.feedback = { text: message, until: this.now() + 1200 };
    this.draw(key);
  }
  private async act(
    key: Key,
    press: GuardContext,
    kind: GestureKind,
  ): Promise<void> {
    const guards = new GuardPipeline(
      () => ({
        visible: this.#online && this.#keys.get(key.id) === key,
        scope: 'omarchy',
        appearance: key.appearance,
        visibility: 0,
        generation: this.source.generation,
        backendKey: 'omarchy',
        page: this.roster.page,
        stamp: String(key.display?.revision),
      }),
      this.now,
    );
    const target =
      press.target && 'stableId' in press.target ? press.target : null;
    const check = () => {
      guards.preflight(press, !!target);
      if (
        !this.#online ||
        this.now() - press.pressedAt! > 2000 ||
        press.pressedAt! < press.armedAt ||
        String(key.display?.revision) !== press.stamp ||
        this.face(key).stamp !== key.display?.stamp
      )
        throw Error('Press changed');
    };
    check();
    if (!(await this.refresh(true))) throw Error('Desktop unavailable');
    check();
    const r = this.roster;
    if (press.action === 'page') {
      r.page = (r.page + 1) % r.pages;
      this.drawAll();
      return;
    }
    if (press.action === 'collapse') {
      if (kind === 'hold' && r.snapshot) {
        this.source.togglePositions(r.snapshot.positionMode, check);
        await this.refresh(true);
      } else if (r.hasGaps) {
        if (!r.collapse()) this.notice(key, 'Check windows');
        this.drawAll();
      }
      return;
    }
    if (!target || !r.snapshot?.focusable.has(selectionId(target))) return;
    const jump: Jump = {
      from: this.#active,
      to: selectionId(target),
      window: target.stableId,
      via:
        target.conversation && this.#active?.split('/')[0] !== target.stableId
          ? (r.snapshot.displayed?.get(target.stableId) ?? target.stableId)
          : undefined,
      sent: false,
      observed: false,
      interrupted: false,
    };
    this.#jump = jump;
    const revision = this.source.revision;
    const binding = target.conversation
      ? r.slots.find((slot) => slot.id === jump.to)?.agent?.binding
      : undefined;
    try {
      if (jump.to !== jump.from) {
        await deliver(guards, press, target, this.source.generation, (permit) =>
          this.source.focus(target, () => {
            check();
            if (jump.interrupted || this.source.revision !== revision)
              throw Error('Desktop changed');
            guards.consume(permit, target, this.source.generation, {
              kind: 'focus',
              verificationKey: press.action,
            });
            jump.sent = true;
          }),
        );
        if (!jump.sent) throw Error('Focus unknown');
      }
      let fresh = await this.refresh(true);
      const deadline = performance.now() + 1000;
      while (
        target.conversation &&
        fresh &&
        jump.sent &&
        !jump.interrupted &&
        !jump.observed &&
        this.#keys.get(key.id) === key &&
        this.source.generation === press.generation &&
        performance.now() < deadline
      ) {
        await delay(60);
        fresh = await this.refresh(true);
      }
      if (
        !fresh ||
        (target.conversation
          ? this.#active !== jump.to
          : this.#active?.split('/')[0] !== jump.window) ||
        (jump.sent && !jump.observed) ||
        (target.conversation &&
          (!binding ||
            r.slots.find((slot) => slot.id === jump.to)?.agent?.binding !==
              binding)) ||
        jump.interrupted ||
        this.#keys.get(key.id) !== key ||
        this.source.generation !== press.generation
      )
        throw Error('Focus unknown');
      if (press.action === 'back') r.origin = null;
      else {
        if (
          jump.from !== jump.to &&
          !r.origin &&
          jump.from &&
          r.snapshot?.focusable.has(jump.from)
        )
          r.origin = jump.from;
        if (press.action === 'attention') {
          r.lastAttention = jump.to;
          const at = r.slots.findIndex(
            (slot) =>
              slot.id === jump.to ||
              (!target.conversation &&
                slot.agent?.surface &&
                slot.id.split('/')[0] === jump.window),
          );
          if (at >= 0) r.page = Math.floor(at / 5);
        }
      }
    } catch {
      this.notice(key, jump.sent ? 'Focus unknown' : 'Press again');
    } finally {
      this.#jump = undefined;
      this.drawAll();
    }
  }
}
