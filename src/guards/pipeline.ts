import type { WindowRef } from '../domain/window-roster';
import { isDictation, isWindowReply } from '../domain/chat-replies';
import type { DeliveryPermit, InputAction } from '../domain/backend';
import type { PressContext, TargetRef, ControlId } from '../domain/types';

export interface CurrentPress {
  visible?: boolean;
  scope: string;
  appearance?: number;
  visibility: number;
  generation: number;
  backendKey: string;
  page: number;
  stamp: string;
}
export type GuardTarget = TargetRef | WindowRef;
/** The profiles whose keys may focus a desktop window or chat. */
const windowScopes = ['omarchy', 'mac'] as const;
export type WindowScope = (typeof windowScopes)[number];
export type GuardContext = Omit<PressContext, 'scope' | 'target'> & {
  scope: PressContext['scope'] | WindowScope;
  target: PressContext['target'] | WindowRef;
};
const targetKey = (target: GuardTarget) =>
  'stableId' in target
    ? JSON.stringify([
        'window',
        target.instance,
        target.stableId,
        target.conversation,
      ])
    : JSON.stringify([
        target.window ?? null,
        target.session,
        target.block,
        target.pid,
        target.app,
        target.name,
        target.terminalId ?? null,
        target.chatId ?? null,
        target.nativeIdentity ?? null,
      ]);
const actions = new Set<InputAction['kind']>([
  'keys',
  'paste',
  'focus',
  'selectWindow',
  'zoom',
  'providerMutation',
]);
interface Grant {
  context: GuardContext;
  target: string;
  generation: number;
  used: boolean;
  action: string;
  controlId?: ControlId;
  verificationKey?: string;
}

/** Every mutation consumes an unforgeable, single-use grant immediately before I/O. */
export class GuardPipeline {
  readonly #grants = new WeakMap<DeliveryPermit, Grant>();
  constructor(
    private readonly current: () => CurrentPress,
    private readonly now: () => number = Date.now,
  ) {}

  preflight(context: GuardContext, contextual: boolean): void {
    this.assertVisible(context);
    const current = this.current();
    if (context.backendKey !== current.backendKey)
      throw Error('Controller changed; press again');
    if (context.setupBusy) throw Error('Setup finished; press again');
    if (!contextual) return;
    if (context.page !== current.page || context.stamp !== current.stamp)
      throw Error('Controls changed; press again');
    if ((context.pressedAt ?? this.now()) < context.armedAt)
      throw Error('Controls updating; press again');
    if (!context.target) throw Error('Select an agent first');
  }

  assertVisible(context: GuardContext): void {
    const current = this.current();
    if (
      current.visible === false ||
      context.scope !== current.scope ||
      context.appearance !== current.appearance ||
      context.visibility !== current.visibility ||
      context.generation !== current.generation
    ) {
      throw Error('Profile changed; press again');
    }
  }

  issue(
    context: GuardContext,
    target: GuardTarget,
    generation: number,
  ): DeliveryPermit {
    this.assertVisible(context);
    if (
      context.backendKey !== this.current().backendKey ||
      context.generation !== generation
    )
      throw Error('Controller changed; no input sent');
    if (
      'stableId' in target &&
      (!windowScopes.some((scope) => scope === context.scope) ||
        !context.target ||
        targetKey(context.target) !== targetKey(target) ||
        !(
          ['tile', 'attention', 'next', 'previous'].includes(context.action) ||
          (!target.conversation?.startsWith('work:') &&
            !!context.verificationKey &&
            (isDictation(context.scope, target.stableId, context.action) ||
              (context.scope === 'mac' &&
                isWindowReply(target.stableId, context.action) &&
                'conversation' in target)))
        ))
    )
      throw Error('Window focus target changed');
    const token = Object.freeze({}) as DeliveryPermit;
    this.#grants.set(token, {
      context,
      target: targetKey(target),
      generation,
      used: false,
      action: context.action,
      controlId: context.controlId,
      verificationKey: context.verificationKey,
    });
    return token;
  }

  consume(
    token: DeliveryPermit,
    target: GuardTarget,
    generation: number,
    input: InputAction,
  ): void {
    const grant = this.#grants.get(token);
    if (!grant || grant.used) throw Error('Input permit expired');
    // Consume before any transport call, including an uncertain write/timeout.
    grant.used = true;
    this.assertVisible(grant.context);
    if (
      grant.generation !== generation ||
      grant.target !== targetKey(target) ||
      grant.context.backendKey !== this.current().backendKey
    )
      throw Error('Input target changed');
    if (
      'stableId' in target &&
      (!grant.context.target ||
        targetKey(grant.context.target) !== grant.target ||
        grant.context.action !== grant.action ||
        (isDictation(grant.context.scope, target.stableId, grant.action) ||
        isWindowReply(target.stableId, grant.action)
          ? // It also names the request, turn or app launch that its key showed.
            input.kind !== 'providerMutation' ||
            input.method !== grant.action ||
            input.verificationKey !== grant.verificationKey ||
            grant.context.verificationKey !== grant.verificationKey
          : input.kind !== 'focus' || grant.action !== input.verificationKey))
    )
      throw Error('Window focus permit changed');
    if (!actions.has(input.kind)) throw Error('Unsupported input action');
    if (
      grant.controlId !== undefined &&
      (input.controlId !== grant.controlId ||
        grant.context.controlId !== grant.controlId ||
        input.verificationKey !== grant.verificationKey ||
        grant.context.verificationKey !== grant.verificationKey)
    )
      throw Error('Control input changed');
  }

  postflight(context: GuardContext): void {
    this.assertVisible(context);
  }
}
