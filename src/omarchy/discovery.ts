import path from 'node:path';
import { clean } from '../domain/labels';
import {
  focusOnly,
  type PositionMode,
  type WindowActivity,
  type WindowObservation,
} from '../domain/omarchy';
import { configFile, readConfig, withSettingsLock, writeOwned } from './files';
import type { Hyprland } from './hyprland';
import {
  Procfs,
  matchWindow,
  type ClientWindow,
  type ProcessAgent,
} from './proc';
import {
  claudeActivity,
  codexActivity,
  activityStillCurrent,
} from './providers';

type Config = ReturnType<typeof readConfig>;
type Desktop = Awaited<ReturnType<Hyprland['read']>>;
const activityFor = async (
  agent: ProcessAgent,
  window: ClientWindow,
  cfg: Config,
) =>
  agent.provider === 'claude'
    ? claudeActivity(agent, cfg)
    : codexActivity(agent, window, cfg);
export async function discover(
  desktop: Desktop,
  processes: ProcessAgent[],
  config: Config,
  readActivity = activityFor,
): Promise<WindowObservation> {
  const live = new Set(processes.map((p) => p.key));
  const windows = new Set(desktop.windows.map((w) => w.stableId));
  const focusable = new Set(
    desktop.windows.filter((w) => w.mapped && !w.hidden).map((w) => w.stableId),
  );
  const groups = new Map<
    string,
    { window: ClientWindow; members: ProcessAgent[]; reachable: boolean }
  >();
  let unmatched = 0;
  for (const agent of processes) {
    const matched = matchWindow(agent, desktop.windows);
    if (!matched) {
      unmatched++;
      continue;
    }
    const { window, reachable } = matched;
    const group = groups.get(window.stableId) ?? {
      window,
      members: [],
      reachable,
    };
    group.members.push(agent);
    groups.set(window.stableId, group);
  }
  const agents = await Promise.all(
    [...groups.values()].map(async ({ members, window, reachable }) => {
      members.sort((a, b) => a.pid - b.pid);
      const [first] = members;
      const names = config.names[desktop.instance + '/' + window.stableId];
      let activity: WindowActivity = focusOnly;
      if (reachable && members.length === 1) {
        try {
          activity = await readActivity(first, window, config);
        } catch {
          /* Focus remains available. */
        }
      }
      return {
        id: window.stableId,
        provider: first.provider,
        project: clean(path.basename(first.cwd)).slice(0, 64),
        nickname: clean(names).slice(0, 64),
        binding: JSON.stringify(
          members.map((a) => [
            a.key,
            a.terminal!.start,
            config[a.provider]?.epoch,
            window.title || null,
          ]),
        ),
        members: members.map((a) => a.key),
        ...activity,
      };
    }),
  );
  return {
    positionMode: config.positionMode,
    instance: desktop.instance,
    active: desktop.active,
    windows,
    focusable,
    agents,
    live,
    unmatched,
  };
}
export class WindowSource {
  private proof?: {
    config: Config;
    desktop: Desktop;
    result: WindowObservation;
  };

  readonly addresses = new Map<string, string>();
  constructor(
    readonly desktop: Hyprland,
    private readonly proc = new Procfs(),
  ) {}
  async snapshot(recheck = true): Promise<WindowObservation> {
    const config = readConfig(),
      desktop = await this.desktop.read();
    const result = await discover(desktop, this.proc.agents(config), config);
    if (
      this.desktop.revision !== desktop.revision &&
      this.desktop.instance === desktop.instance &&
      recheck
    )
      return this.snapshot(false);
    if (
      this.desktop.revision !== desktop.revision ||
      this.desktop.instance !== desktop.instance ||
      JSON.stringify(readConfig()) !== JSON.stringify(config)
    )
      throw Error('Desktop changed');
    this.proof = { config, desktop, result };
    this.addresses.clear();
    for (const w of desktop.windows)
      this.addresses.set(w.address.slice(2), w.stableId);
    return result;
  }
  get generation() {
    return this.desktop.generation;
  }
  get revision() {
    return this.desktop.revision;
  }
  togglePositions(expected: PositionMode, check: () => void): void {
    withSettingsLock(() => {
      const config = readConfig();
      if (config.positionMode !== expected) throw Error('Positions changed');
      check();
      config.positionMode = expected === 'fixed' ? 'dynamic' : 'fixed';
      writeOwned(configFile(), config);
    });
  }
  focus: Hyprland['focus'] = (target, check) => {
    const proof = this.proof;
    return this.desktop.focus(target, () => {
      if (
        !proof ||
        proof !== this.proof ||
        target.instance !== proof.desktop.instance ||
        proof.desktop.revision !== this.revision ||
        JSON.stringify(readConfig()) !== JSON.stringify(proof.config)
      )
        throw Error('Desktop changed');
      const targetAgent = proof.result.agents.find(
        (a) => a.id === target.stableId,
      );
      if (targetAgent) {
        const current = this.proc
          .agents(proof.config)
          .filter(
            (a) =>
              matchWindow(a, proof.desktop.windows)?.window.stableId ===
              target.stableId,
          )
          .sort((a, b) => a.pid - b.pid);
        if (
          JSON.stringify(current.map((a) => a.key)) !==
            JSON.stringify(targetAgent.members) ||
          (targetAgent.attentionId &&
            !activityStillCurrent(
              current[0],
              proof.config,
              targetAgent,
              this.proc,
            ))
        )
          throw Error('Agent changed');
      }
      check();
    });
  };
}
