import path from 'node:path';
import { clean } from '../domain/labels';
import {
  focusOnly,
  type WindowActivity,
  type WindowObservation,
} from '../domain/window-roster';
import { configFile, readConfig, withSettingsLock, writeOwned } from './files';
import { readRuntimeConfig } from './executables';
import type { Hyprland } from './hyprland';
import { DesktopApps } from './desktop-apps';
import type { OmarchyDictation } from './dictation';
import type { ThemeStyle } from '../render/spec';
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
    groupByApp: config.groupByApp,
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
    apps: Awaited<ReturnType<DesktopApps['observe']>>;
  };

  readonly scope = 'omarchy';
  // As in the Mac profile, for the chats of the desktop apps.
  readonly confirmChatWithin = 3000;
  readonly reopens = 'chats';
  readonly longTitles = true;
  readonly addresses = new Map<string, string>();
  constructor(
    readonly desktop: Hyprland,
    private readonly proc = new Procfs(),
    private readonly desktopApps = new DesktopApps(proc),
    readonly dictation?: OmarchyDictation,
  ) {}
  async snapshot(recheck = true): Promise<WindowObservation> {
    const config = readRuntimeConfig(),
      desktop = await this.desktop.read();
    const [result, apps] = await Promise.all([
      discover(desktop, this.proc.agents(config), config),
      this.desktopApps.observe(desktop.windows, config),
      this.dictation?.look(config.microphone === true),
    ]);
    if (
      this.desktop.revision !== desktop.revision &&
      this.desktop.instance === desktop.instance &&
      recheck
    )
      return this.snapshot(false);
    if (
      this.desktop.revision !== desktop.revision ||
      this.desktop.instance !== desktop.instance ||
      JSON.stringify(readRuntimeConfig()) !== JSON.stringify(config)
    )
      throw Error('Desktop changed');
    this.desktopApps.add(result, apps, config);
    this.dictation?.open(
      new Set(result.agents.flatMap(({ id }) => [id, id.split('/')[0]])),
    );
    this.proof = { config, desktop, result, apps };
    this.addresses.clear();
    for (const w of desktop.windows)
      this.addresses.set(w.address.slice(2), w.stableId);
    return result;
  }
  /** Keep the last validated appearance while an observation is unavailable. */
  get theme(): ThemeStyle {
    return this.proof?.config.theme ?? 'quiet';
  }
  get generation() {
    return this.desktop.generation;
  }
  get revision() {
    return this.desktop.revision;
  }
  toggleGroups(expected: boolean, check: () => void): void {
    withSettingsLock(() => {
      const config = readConfig();
      if (config.groupByApp !== expected) throw Error('Grouping changed');
      check();
      config.groupByApp = !expected;
      writeOwned(configFile(), config);
    });
  }
  focus: Hyprland['focus'] = (target, check) => {
    const proof = this.proof;
    const valid = () => {
      if (
        !proof ||
        proof !== this.proof ||
        target.instance !== proof.desktop.instance ||
        proof.desktop.revision !== this.revision ||
        JSON.stringify(readRuntimeConfig()) !== JSON.stringify(proof.config)
      )
        throw Error('Desktop changed');
      return proof;
    };
    const before = () => {
      const proof = valid();
      const targetAgent = proof.result.agents.find(
        (a) => a.id === target.stableId,
      );
      if (targetAgent && !targetAgent.surface) {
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
    };
    const app = valid().apps.find((a) => a.window.stableId === target.stableId);
    if (app)
      return this.desktopApps.focus(
        app,
        target,
        before,
        (w, check) => this.desktop.focus(w, check),
        valid().config,
      );
    if (target.conversation) throw Error('App changed');
    return this.desktop.focus(target, before);
  };
}
