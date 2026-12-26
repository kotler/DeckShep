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
import { desktopConversation } from '../schemas/omarchy';
import { clean } from '../domain/labels';
import { ownedDirectory, type readConfig } from './files';
import { executableId, Procfs, type ClientWindow } from './proc';
import { providerHome } from './providers';
import {
  desktopPackages,
  desktopReports,
  hooksHeard,
  type DesktopReports,
} from './desktop-worker';
import { ClaudeChats } from '../agents/claude/desktop-chats';
import { CodexChats } from '../agents/codex/desktop-chats';
import {
  chatLinks,
  chatsWithKeys,
  ShownChats,
  type ChatList,
  type ChatReader,
} from '../agents/shared/desktop-chats';
import {
  activityFor,
  type DesktopReport,
} from '../agents/shared/desktop-status';

type Config = ReturnType<typeof readConfig>;
interface AppWindow {
  window: ClientWindow;
  provider: WindowProvider;
  image: string;
  start: string;
  /** The user lets DeckShep read this app's chats, and one window shows them. */
  readsChats?: boolean;
  /** Undefined without consent, or when the app's records cannot be read. */
  list?: ChatList;
  status?: DesktopReports;
  /** Set by `add`: the window has focus. */
  front?: boolean;
  /** Set by `add`: every chat that is not the window key's own business. */
  known?: string[];
}
const profile = (provider: WindowProvider) =>
  path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    provider === 'codex' ? 'Codex' : 'Claude',
  );
/** The records that each app keeps of its own chats, as in the Mac profile. */
const chatReaders = (): Record<WindowProvider, ChatReader> => ({
  claude: new ClaudeChats(path.join(profile('claude'), 'claude-code-sessions')),
  codex: new CodexChats(providerHome('codex')),
});
function ownsDefaultProfile(app: AppWindow): boolean {
  const dir = profile(app.provider);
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
/** What a chat's key or its window's key says. Beside chat keys, the window stands
 * for the chats without one: a request must not be missed, but the finished reply
 * of a known chat is no news there, because that chat is archived or left out. */
function says(
  reports: DesktopReport[],
  conversation: string | undefined,
  known: string[],
) {
  const unnamed = !conversation && known.length > 0;
  return activityFor(
    unnamed
      ? reports.filter((r) => !r.chat || r.activity.state !== 'done')
      : reports,
    conversation,
    known,
  );
}
export class DesktopApps {
  /** The chat keys each app window had when its list last worked. */
  private previous = new Map<string, string[]>();
  private readonly screen: ShownChats;
  constructor(
    private readonly proc: Procfs,
    private readonly images = desktopPackages,
    private readonly readers = chatReaders(),
    private readonly open = (image: string, uri: string) =>
      exec(image, [uri], { timeout: 3000 }).then(() => {}),
    private readonly now: () => number = Date.now,
  ) {
    this.screen = new ShownChats(now);
  }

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
  private async list(app: AppWindow): Promise<ChatList | undefined> {
    try {
      // The records and the app's links belong to its default profile.
      if (
        !ownsDefaultProfile(app) ||
        this.proc
          .args(app.window.pid, this.images[app.provider])
          .some((arg) =>
            /^--(?:profile-directory|user-data-dir)(?:=|$)/.test(arg),
          )
      )
        return;
      return await this.readers[app.provider].list();
    } catch {
      /* The window key does not need the records. */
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
            app.status = this.status(app, config);
          if (
            config.desktopChats?.[app.provider] &&
            apps.filter((a) => a.provider === app.provider).length === 1
          ) {
            app.readsChats = true;
            app.list = await this.list(app);
          }
          return app;
        }),
    );
  }
  private status(app: AppWindow, config: Config) {
    return desktopReports(
      app.provider,
      { pid: app.window.pid, start: app.start },
      config,
      this.proc,
      this.images,
    );
  }
  /** A chat that never reported does nothing, once its app's hooks work. Without a
   * chat, the same for all of the app's chats. */
  private quiet(
    { provider, status }: AppWindow,
    conversation: string | undefined,
    config: Config,
  ): boolean {
    const epoch = config[provider]?.epoch;
    if (!epoch || !status) return false;
    const { doubted, reports } = status;
    return (
      // A report that names no chat may be about any of them.
      reports.every(({ chat }) => chat) &&
      doubted !== true &&
      !(conversation ? doubted.has(conversation) : doubted.size) &&
      (reports.length > 0 || hooksHeard(provider, epoch))
    );
  }
  /** What the app is doing for the user who looks at it: in the chat on screen, or
   * in any chat when that one is not known. */
  private activity(
    app: AppWindow,
    conversation: string | undefined,
    config: Config,
  ): WindowActivity {
    const { reports = [], doubted } = app.status ?? {};
    const ready = { state: 'ready', attentionId: null } as const;
    if (conversation) {
      const { status } = says(reports, conversation, [conversation]);
      return status.state === 'unknown' && this.quiet(app, conversation, config)
        ? ready
        : status;
    }
    const asks = reports.find(
      ({ activity: { state } }) => state === 'question' || state === 'approval',
    );
    if (asks) return asks.activity;
    const known = doubted !== true && !doubted?.size && reports.length > 0;
    return known || this.quiet(app, undefined, config) ? ready : focusOnly;
  }
  add(result: WindowObservation, apps: AppWindow[], config: Config): void {
    const confirmed = new Map<string, string[]>();
    const keys: { agent: WindowAgent; activeAt: number }[] = [];
    for (const app of apps) {
      const { provider, window, image, start, list, status } = app;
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
      if (app.readsChats && !list && last?.length) {
        // Keep the keys, marked unavailable, until the list works again.
        confirmed.set(identity, last);
        for (const id of last)
          (result.uncertain ??= new Set()).add(stableId + '/' + id);
        continue;
      }
      const reports = status?.reports ?? [];
      const recent = list ? chatsWithKeys(list, reports, this.now()) : [];
      app.front = result.active === stableId;
      app.known = recent.length ? list!.chats.map(({ id }) => id) : [];
      confirmed.set(
        identity,
        recent.map(({ id }) => id),
      );
      for (const chat of [...recent, undefined]) {
        const conversation = chat?.id;
        const { status: reported, alert } = says(
          reports,
          conversation,
          app.known,
        );
        const windowAlert = !conversation && !!recent.length;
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
          ...(reported.state === 'unknown' &&
          this.quiet(app, conversation, config)
            ? { state: 'ready', attentionId: null }
            : reported),
          project: chat?.label ?? 'Desktop',
          folder: chat?.folder,
          nickname: clean(config.names[result.instance + '/' + id]).slice(
            0,
            64,
          ),
          members: [member],
          binding: JSON.stringify([member, image]),
          surface: conversation ? 'chat' : 'app',
        };
        if (alert && (windowAlert || !agent.attentionId))
          (result.appAlerts ??= []).push({ ...agent, ...alert });
        if (!windowAlert) {
          result.windows.add(id);
          result.focusable.add(id);
          result.live.add(member);
          keys.push({ agent, activeAt: chat?.activeAt ?? 0 });
        }
      }
      if (!list) continue;
      const shown = this.screen.shown(provider, app.front, list);
      if (app.front && !recent.some(({ id }) => id === shown)) {
        const member = [provider, window.pid, start, stableId, 'window'].join(
          '/',
        );
        result.front = {
          id: stableId,
          provider,
          ...this.activity(app, shown ?? undefined, config),
          project: 'Desktop',
          members: [member],
          binding: JSON.stringify([member, image]),
          surface: 'app',
        };
      }
      if (shown) {
        const selected = stableId + '/' + shown;
        (result.displayed ??= new Map()).set(stableId, selected);
        if (app.front) result.active = selected;
      }
      if (list.shown === undefined) {
        (result.unconfirmed ??= new Set()).add(stableId);
        const latest = this.screen.lastUsed(provider, recent);
        if (latest)
          (result.used ??= new Map()).set(stableId, stableId + '/' + latest);
      }
    }
    // New keys start with the chat used last. The roster keeps older ones put.
    result.agents.push(
      ...keys.sort((a, b) => b.activeAt - a.activeAt).map(({ agent }) => agent),
    );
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
    let known = app.known ?? [];
    const alert = (reports = app.status?.reports ?? []) =>
      says(reports, target.conversation, known).alert;
    const waiting = alert();
    const physical = { instance: target.instance, stableId: target.stableId };
    const before = () => {
      this.check(app);
      if (waiting) {
        const actual = alert(this.status(app, config).reports);
        if (
          actual?.state !== waiting.state ||
          actual.attentionId !== waiting.attentionId
        )
          throw Error('App activity changed');
      }
      if (target.conversation && !ownsDefaultProfile(app))
        throw Error('App profile changed');
      check();
    };
    if (!target.conversation) {
      if (waiting && known.length) {
        const list = await this.list(app);
        if (!list) throw Error('Conversation changed');
        known = list.chats.map(({ id }) => id);
      }
      return focusWindow(physical, before);
    }
    const id = desktopConversation[app.provider].parse(target.conversation);
    // A stale link takes the user away from what they were reading.
    const list = await this.list(app);
    const present = (chats?: ChatList) =>
      chats?.chats.some((chat) => chat.id === id);
    if (
      !list ||
      !present(app.list) ||
      !present(list) ||
      list.shown !== app.list?.shown
    )
      throw Error('Conversation changed');
    // ChatGPT names the view on screen, so this chat only needs its window.
    if (app.provider === 'codex' && list.shown === id)
      return focusWindow(physical, before);
    const shown = this.screen.shown(app.provider, !!app.front, list);
    before();
    const at = this.now();
    // The link also raises the window. Another view may cover the chat that Claude
    // last showed, so that one is opened again.
    await this.open(this.images[app.provider], chatLinks[app.provider] + id);
    this.screen.opened(app.provider, { id, at, before: shown });
  }
}
