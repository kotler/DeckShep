import type { AgentSnapshot, TargetRef } from '../domain/types';
import { sameTarget } from '../domain/labels';

interface FinishedTurn {
  key: string;
  statusAt?: string;
  selected: boolean;
  cached?: boolean;
  /** Proven by the source, which measures the dwell itself. */
  seen?: boolean;
}
class CompletionDisplay {
  private readonly entries = new Map<
    string,
    { statusAt?: string; since: number | null; acknowledged: boolean }
  >();
  constructor(private readonly dwellMs = 2000) {}
  private key(agent: AgentSnapshot) {
    return JSON.stringify([
      agent.session,
      agent.block,
      agent.app,
      agent.pid,
      agent.nativeIdentity || null,
    ]);
  }
  update(
    agents: AgentSnapshot[],
    selected: Partial<TargetRef> | null | undefined,
    now: number,
  ) {
    this.updateFinished(
      agents
        .filter((agent) => agent.state === 'done')
        .map((agent) => ({
          key: this.key(agent),
          statusAt: agent.statusAt,
          selected: Boolean(sameTarget(agent, selected)),
        })),
      now,
    );
  }
  updateFinished(
    turns: FinishedTurn[],
    now: number,
    presentKeys?: ReadonlySet<string>,
  ) {
    const live = new Set<string>();
    for (const { key, statusAt, selected, cached, seen } of turns) {
      live.add(key);
      let entry = this.entries.get(key);
      if (!entry || entry.statusAt !== statusAt) {
        entry = { statusAt, since: null, acknowledged: false };
        this.entries.set(key, entry);
      }
      if (seen) entry.acknowledged = true;
      if (!entry.acknowledged) {
        if (selected && cached) continue;
        if (selected) {
          entry.since ??= now;
          if (now - entry.since >= this.dwellMs) entry.acknowledged = true;
        } else entry.since = null;
      }
    }
    for (const [key, entry] of this.entries) {
      if (live.has(key)) continue;
      // A window can briefly lose provider evidence for an already seen turn.
      if (entry.acknowledged && presentKeys?.has(key)) continue;
      this.entries.delete(key);
    }
  }
  acknowledged(key: string): boolean {
    return this.entries.get(key)?.acknowledged === true;
  }
  interruptDwell(): void {
    for (const entry of this.entries.values()) entry.since = null;
  }
  agent(agent: AgentSnapshot): AgentSnapshot {
    return agent.state === 'done' && this.acknowledged(this.key(agent))
      ? { ...agent, state: 'idle' }
      : agent;
  }
}
module.exports = { CompletionDisplay };

export { CompletionDisplay };
