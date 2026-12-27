import { sameNavigationTarget } from '../domain/navigation';
import type { TargetRef } from '../domain/types';
import { GuardPipeline, type GuardContext } from '../guards/pipeline';
import {
  sameBoundRequest,
  type BoundClaudeRequest,
  type OmarchyClaudeAnswerPermits,
} from './claude-answer-candidate';
import { deliver } from '../app/delivery';

/** Test-only adapter for a future Foot answer hook; no production caller exists. */
export async function deliverOmarchyClaudeAnswer<T>(input: {
  guards: GuardPipeline;
  context: GuardContext;
  target: TargetRef;
  generation: number;
  permits: OmarchyClaudeAnswerPermits;
  captured: BoundClaudeRequest;
  recheck: () => Promise<BoundClaudeRequest | undefined>;
  send: (answer: ClaudePermissionAnswer) => Promise<T>;
}): Promise<T> {
  const {
    guards,
    context,
    target,
    generation,
    permits,
    captured,
    recheck,
    send,
  } = input;
  if (
    context.scope !== 'omarchy' ||
    !['approve', 'deny', 'denyAndStop'].includes(context.action) ||
    context.verificationKey !== captured.id ||
    !context.target ||
    !('session' in context.target) ||
    !sameNavigationTarget(context.target, target) ||
    target.app !== 'claude-code' ||
    target.session !== captured.session ||
    target.pid !== captured.pid ||
    context.generation !== generation
  )
    throw Error('Request changed');
  guards.preflight(context, true);
  const current = await recheck();
  const answer: ClaudePermissionAnswer = {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: {
        behavior: context.action === 'approve' ? 'allow' : 'deny',
        ...(context.action === 'denyAndStop' ? { interrupt: true } : {}),
      },
    },
  };
  return permits.deliverOnce(captured, current, (bound) =>
    deliver(guards, context, target, generation, async (permit) => {
      const latest = await recheck();
      if (!sameBoundRequest(bound, latest)) throw Error('Request changed');
      guards.consume(permit, target, generation, {
        kind: 'providerMutation',
        method: 'claude.permission.answer',
        verificationKey: captured.id,
      });
      const result = await send(answer);
      guards.postflight(context);
      return result;
    }),
  );
}

export interface ClaudePermissionAnswer {
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest';
    decision: { behavior: 'allow' | 'deny'; interrupt?: true };
  };
}
