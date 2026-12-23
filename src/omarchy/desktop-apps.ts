import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  focusOnly,
  selectionId,
  type WindowActivity,
  type WindowAgent,
  type WindowObservation,
  type WindowProvider,
  type WindowRef,
} from '../domain/window-roster';
import { exec } from '../platform/exec';
import { parse } from '../schemas';
import { desktopConversation } from '../schemas/omarchy';
import { clean } from '../domain/labels';
import { ownedDirectory, type readConfig } from './files';
import { executableId, Procfs, type ClientWindow } from './proc';
import { desktopPackages, desktopReports } from './desktop-worker';
import { attentionCandidates } from '../domain/navigation';

type Config = ReturnType<typeof readConfig>;
type View = ReturnType<typeof parse<'omarchyCodexView'>>;
interface AppWindow {
  window: ClientWindow;
  provider: WindowProvider;
  image: string;
  start: string;
  view?: View;
  inspectChats?: boolean;
  reports?: ReturnType<typeof desktopReports>;
}
function activityFor(
  reports: AppWindow['reports'],
  chat?: string,
  visibleChats: string[] = [],
): { status: WindowActivity; alert?: WindowActivity } {
  const matches = (reports ?? []).filter((r) =>
    chat ? r.chat === chat : !r.chat || !visibleChats.includes(r.chat),
  );
  if (!matches.length || (chat && matches.length !== 1))
    return { status: focusOnly };
  const working = matches.find(({ activity }) => activity.state === 'working');
  const ranked = attentionCandidates(
    matches.map(({ activity }) => ({
      agent: activity,
      state:
        activity.state === 'question' || activity.state === 'approval'
          ? 'blocked'
          : activity.state,
      selected: false,
    })),
  );
  const first = ranked[0];
  if (!first?.agent.attentionId)
    return { status: (working ?? matches[0]).activity };
  const peers = ranked.filter((item) => item.kind === first.kind);
  const alert =
    peers.length === 1
      ? first.agent
      : {
          ...first.agent,
          attentionId: JSON.stringify(
            peers.map(({ agent }) => agent.attentionId),
          ),
        };
  // A window can have a working conversation and another with an unread reply.
  return { status: working?.activity ?? alert, alert };
}
function ownsDefaultProfile(app: AppWindow): boolean {
  const dir = path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    app.provider === 'codex' ? 'Codex' : 'Claude',
  );
  try {
    ownedDirectory(dir, false);
    const lock = path.join(dir, 'SingletonLock');
    const info = fs.lstatSync(lock);
    return (
      info.isSymbolicLink() &&
      info.uid === process.getuid?.() &&
      fs.readlinkSync(lock) === os.hostname() + '-' + app.window.pid
    );
  } catch {
    return false;
  }
}
async function readView(provider: WindowProvider, pid: number): Promise<View> {
  const raw = await exec(
    '/usr/bin/python3',
    [
      '-I',
      '-B',
      path.join(__dirname, 'omarchy-desktop.py'),
      provider,
      String(pid),
    ],
    { timeout: 850, maxBuffer: 16384 },
  );
  return parse(
    provider === 'codex' ? 'omarchyCodexView' : 'omarchyClaudeView',
    raw,
  );
}
export class DesktopApps {
  private previous = new Map<string, string[]>();
  constructor(
    private readonly proc: Procfs,
    private readonly images = desktopPackages,
    private readonly inspect = readView,
    private readonly open = (image: string, uri: string) =>
      exec(image, [uri], { timeout: 1400 }).then(() => {}),
  ) {}

  private identify(window: ClientWindow): AppWindow | undefined {
    const provider = window.initialClass ?? window.class;
    if (!provider || (window.class && window.class !== provider)) return;
    try {
      const pid = window.pid;
      const start = this.proc.stat(pid).start;
      const image = executableId(this.proc.file(pid, 'exe'));
      if (image !== executableId(this.images[provider])) return;
      if (
        this.proc
          .args(pid, this.images[provider])
          .some((arg) => /^--type(?:=|$)/.test(arg))
      )
        return;
      if (this.proc.stat(pid).start === start)
        return { window, provider, image, start };
    } catch {
      /* Other applications and exiting windows have no desktop binding. */
    }
  }
  private async view(app: AppWindow): Promise<View | undefined> {
    try {
      // A package's deep link targets its default profile.
      if (
        !ownsDefaultProfile(app) ||
        this.proc
          .args(app.window.pid, this.images[app.provider])
          .some((arg) =>
            /^--(?:profile-directory|user-data-dir)(?:=|$)/.test(arg),
          )
      )
        return;
      const view = await this.inspect(app.provider, app.window.pid);
      if (
        new Set(view.chats).size !== view.chats.length ||
        (view.selected !== null && !view.chats.includes(view.selected))
      )
        return;
      return view;
    } catch {
      /* Plain window focus survives a missing accessibility service. */
    }
  }
  async observe(windows: ClientWindow[], config: Config): Promise<AppWindow[]> {
    const apps = windows.flatMap((window) => this.identify(window) ?? []);
    return Promise.all(
      apps
        .filter((a) => a.window.mapped && !a.window.hidden)
        .map(async (app) => {
          if (
            config[app.provider] &&
            windows.filter((w) => w.pid === app.window.pid).length === 1
          )
            app.reports = this.reports(app, config);
          if (
            config.desktopChats?.[app.provider] &&
            apps.filter((a) => a.provider === app.provider).length === 1
          ) {
            app.inspectChats = true;
            app.view = await this.view(app);
          }
          return app;
        }),
    );
  }
  private reports(app: AppWindow, config: Config) {
    return desktopReports(
      app.provider,
      { pid: app.window.pid, start: app.start },
      config,
      this.proc,
      this.images,
    );
  }
  add(result: WindowObservation, apps: AppWindow[], config: Config): void {
    const confirmed = new Map<string, string[]>();
    for (const {
      provider,
      window,
      image,
      start,
      view,
      inspectChats,
      reports,
    } of apps) {
      const stableId = window.stableId;
      const identity = JSON.stringify([
        result.instance,
        stableId,
        window.pid,
        start,
        provider,
        image,
      ]);
      const last = this.previous.get(identity);
      if (inspectChats && !view && last?.length) {
        confirmed.set(identity, last);
        for (const id of last)
          (result.uncertain ??= new Set()).add(stableId + '/' + id);
        continue;
      }
      if (view) confirmed.set(identity, view.chats);
      const chats = [...(view?.chats ?? []), undefined];
      for (const conversation of chats) {
        const { status, alert } = activityFor(
          reports,
          conversation,
          view?.chats,
        );
        const windowAlert = !conversation && !!view?.chats.length;
        if (windowAlert && !alert) continue;
        const id = selectionId({
          instance: result.instance,
          stableId,
          conversation,
        });
        const member = [
          provider,
          window.pid,
          start,
          stableId,
          conversation ?? 'window',
        ].join('/');
        const agent: WindowAgent = {
          id,
          provider,
          ...status,
          project: conversation ? 'Chat ' + conversation.slice(-5) : 'Desktop',
          nickname: clean(config.names[result.instance + '/' + id]).slice(
            0,
            64,
          ),
          members: [member],
          binding: JSON.stringify([member, image]),
          surface: conversation ? 'chat' : 'app',
        };
        if (alert && (windowAlert || !status.attentionId)) {
          (result.appAlerts ??= []).push({ ...agent, ...alert });
        }
        if (!windowAlert) {
          result.windows.add(id);
          result.focusable.add(id);
          result.live.add(member);
          result.agents.push(agent);
        }
      }
      if (view?.selected) {
        const selected = stableId + '/' + view.selected;
        (result.displayed ??= new Map()).set(stableId, selected);
        if (result.active === stableId) result.active = selected;
      }
    }
    this.previous = confirmed;
  }
  private check(app: AppWindow): void {
    const current = this.identify(app.window);
    if (
      !current ||
      current.start !== app.start ||
      current.image !== app.image ||
      current.provider !== app.provider
    )
      throw Error('App changed');
  }
  async focus(
    app: AppWindow,
    target: WindowRef,
    check: () => void,
    focusWindow: (target: WindowRef, check: () => void) => Promise<void>,
    config: Config,
  ): Promise<void> {
    const shown = activityFor(
      app.reports,
      target.conversation,
      app.view?.chats,
    ).alert;
    let chats = app.view?.chats;
    const before = () => {
      this.check(app);
      if (shown) {
        const actual = activityFor(
          this.reports(app, config),
          target.conversation,
          chats,
        ).alert;
        if (
          actual?.state !== shown.state ||
          actual.attentionId !== shown.attentionId
        )
          throw Error('App activity changed');
      }
      if (target.conversation && !ownsDefaultProfile(app))
        throw Error('App profile changed');
      check();
    };
    const physical = { instance: target.instance, stableId: target.stableId };
    if (!target.conversation) {
      if (shown && chats?.length) {
        const view = await this.view(app);
        if (!view || !view.chats.length) throw Error('Conversation changed');
        chats = view.chats;
      }
      return focusWindow(physical, before);
    }
    const id = desktopConversation[app.provider].parse(target.conversation);
    if (!app.view?.chats.includes(id)) throw Error('Conversation changed');
    const current = await this.view(app);
    if (
      !current ||
      current.selected !== app.view.selected ||
      !current.chats.includes(id)
    )
      throw Error('Conversation changed');
    if (current.selected === id) return focusWindow(physical, before);
    const uri =
      app.provider === 'codex'
        ? 'codex://threads/' + id
        : 'claude://code/continue?session=' + id;
    before();
    await this.open(this.images[app.provider], uri);
  }
}
