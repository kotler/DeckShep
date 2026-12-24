import type { WindowPort } from '../app/window-controller';
import {
  activityFor,
  type DesktopReport,
} from '../agents/shared/desktop-status';
import {
  selectionId,
  type WindowActivity,
  type WindowAgent,
  type WindowObservation,
  type WindowProvider,
} from '../domain/window-roster';
import { desktopConversation } from '../schemas/omarchy';
import type { ChatList, ChatReader } from './chats';
import type { MacControls } from './controls';
import type { MacDictation } from './dictation';
import type { StatusReader } from './status';
import type { MacSystem, RunningApp } from './system';

/** A chat without recent activity has no key. */
const RECENT_MS = 24 * 60 * 60 * 1000;
const INSTANCE = 'mac';
/** How long an app has to record the chat that a press brought into view. */
const SETTLE_MS = 1000;
/** Chats recorded this close together came into view together. */
const TOGETHER_MS = 500;
/** An app that comes forward later than this did not do so for the press. */
const PRESS_MS = 4000;
const links: Record<WindowProvider, string> = {
  claude: 'claude://code/continue?session=',
  codex: 'codex://threads/',
};
export interface MacSettings {
  groupByApp: boolean;
  /** Consent to read each app's chat list. */
  showChats: Record<WindowProvider, boolean>;
  /** What Queue sends. Empty until the user writes it. */
  queueMessage?: string;
  /** Consent to press the apps' dictation shortcuts. */
  dictation?: boolean;
}
export interface MacSettingsPort {
  read(): MacSettings;
  setGroupByApp(value: boolean): void;
}
interface AppView {
  app: RunningApp;
  /** Undefined without consent, or when the app's records cannot be read. */
  list?: ChatList;
  /** Empty without consent. */
  reports: DesktopReport[];
  /** Its hooks work and could be read, so a chat that has said nothing is not
   * doing anything. */
  heard: boolean;
}
/** A chat that is busy or waiting keeps its key, however old it is. */
const current = new Set(['working', 'question', 'approval']);
const stamp = (apps: RunningApp[]) =>
  JSON.stringify(apps.map(({ launch, front }) => [launch, front]));

/** Local Claude and Codex chats in their desktop apps, one key per chat. */
export class MacSource implements WindowPort {
  readonly scope = 'mac';
  readonly generation = 1;
  readonly revision = 0;
  readonly addresses = new Map<string, string>();
  readonly confirmWithin = 3000;
  readonly reopens = true;
  readonly keepsDot = true;
  readonly longTitles = true;
  #seen?: { settings: string; views: AppView[] };
  /** The chat keys each running app had when its list last worked. */
  #listed = new Map<string, string[]>();
  /** The chat last opened from the deck in each app. */
  readonly #opened = new Map<
    WindowProvider,
    { id: string; at: number; settled?: boolean; before?: string | null }
  >();
  constructor(
    private readonly settings: MacSettingsPort,
    private readonly system: MacSystem,
    private readonly readers: Record<WindowProvider, ChatReader>,
    private readonly status: StatusReader,
    private readonly now: () => number = Date.now,
    readonly replies?: MacControls,
    readonly dictation?: MacDictation,
  ) {}

  /** What the hooks stored, corrected by the answers sent from the deck. */
  private async reports(app: RunningApp, fresh?: boolean) {
    const reports = await this.status.reports(app, fresh);
    return reports.map(
      (report) => this.replies?.current(app.provider, report) ?? report,
    );
  }
  async snapshot(): Promise<WindowObservation> {
    const settings = this.settings.read();
    const apps = await this.system.apps();
    this.replies?.look(apps);
    this.dictation?.look(apps);
    const views = await Promise.all(
      apps.map(async (app): Promise<AppView> => {
        const [list, reports] = await Promise.all([
          settings.showChats[app.provider]
            ? this.readers[app.provider].list().catch(() => undefined)
            : undefined,
          this.reports(app).catch(() => undefined),
        ]);
        return {
          app,
          list,
          reports: reports ?? [],
          heard: !!reports && this.heard(app),
        };
      }),
    );
    if (JSON.stringify(this.settings.read()) !== JSON.stringify(settings))
      throw Error('Settings changed');
    this.#seen = { settings: JSON.stringify(settings), views };
    return this.observe(settings, views);
  }
  private heard({ provider }: RunningApp): boolean {
    try {
      return this.status.heard(provider);
    } catch {
      return false;
    }
  }
  private observe(settings: MacSettings, views: AppView[]): WindowObservation {
    const listed = new Map<string, string[]>();
    const uncertain = new Set<string>();
    const displayed = new Map<string, string>();
    const unconfirmed = new Set<string>();
    const used = new Map<string, string>();
    const keys: { agent: WindowAgent; activeAt: number }[] = [];
    let active: string | null = null;
    for (const { app, list, reports, heard } of views) {
      const { provider, launch } = app;
      const activity = (conversation?: string): WindowActivity => {
        const { status } = activityFor(reports, conversation);
        return conversation && heard && status.state === 'unknown'
          ? { state: 'ready', attentionId: null }
          : status;
      };
      const key = (
        id: string,
        project: string,
        conversation?: string,
        folder?: string,
      ) => ({
        id,
        provider,
        project,
        folder,
        ...activity(conversation),
        doneAt: conversation
          ? reports.find((r) => r.chat === conversation)?.doneAt
          : undefined,
        binding: launch,
        members: [id],
        surface: conversation ? ('chat' as const) : ('app' as const),
      });
      const chatKey = (conversation: string) =>
        selectionId({ instance: INSTANCE, stableId: provider, conversation });
      const conversation = this.shown(app, list);
      const shown = conversation ? chatKey(conversation) : undefined;
      if (shown) displayed.set(provider, shown);
      if (app.front) active = shown ?? provider;
      const before = this.#listed.get(launch);
      if (settings.showChats[provider] && !list && before?.length) {
        // Keep the keys, marked unavailable, until the list works again.
        listed.set(launch, before);
        for (const id of before) uncertain.add(id);
        continue;
      }
      const recent = (list?.chats ?? []).filter(
        ({ id, activeAt }) =>
          this.now() - activeAt < RECENT_MS ||
          current.has(activityFor(reports, id).status.state),
      );
      const agents = recent.map(({ id, label, folder, activeAt }) => ({
        agent: key(chatKey(id), label, id, folder),
        activeAt,
      }));
      if (list && list.shown === undefined) {
        unconfirmed.add(provider);
        const latest = this.lastUsed(provider, recent);
        if (latest) used.set(provider, chatKey(latest));
      }
      listed.set(
        launch,
        agents.map(({ agent }) => agent.id),
      );
      keys.push(
        ...(agents.length
          ? agents
          : [{ agent: key(provider, 'Desktop'), activeAt: 0 }]),
      );
    }
    this.#listed = listed;
    // New keys start with the chat used last. The roster keeps older ones put.
    const agents = keys
      .sort((a, b) => b.activeAt - a.activeAt)
      .map(({ agent }) => agent);
    const ids = new Set(agents.map(({ id }) => id));
    return {
      groupByApp: settings.groupByApp,
      instance: INSTANCE,
      windows: ids,
      focusable: ids,
      live: ids,
      active,
      displayed,
      uncertain,
      unconfirmed,
      used,
      agents,
      unmatched: 0,
    };
  }
  /** Claude records a chat when it comes into view, not when it is selected.
   * Chats side by side can be recorded at once, in any order. A chat that is on
   * screen already is not recorded when a press opens it: if Claude came forward
   * and recorded no other chat since, it shows the one that was opened. */
  private shown({ provider, front }: RunningApp, list?: ChatList) {
    const opened = this.#opened.get(provider);
    if (!opened || list?.shownAt === undefined) return list?.shown;
    const own = list.chats.find(({ id }) => id === opened.id)?.shownAt ?? 0;
    if (list.shownAt >= opened.at)
      return own >= opened.at && list.shownAt - own < TOGETHER_MS
        ? opened.id
        : list.shown;
    const age = this.now() - opened.at;
    if (front && age >= SETTLE_MS && age <= PRESS_MS) opened.settled = true;
    const known = opened.settled ? opened.id : opened.before;
    return list.chats.some(({ id }) => id === known) ? known : list.shown;
  }
  /** The chat last opened from the deck or sent a message, whichever is newer. */
  private lastUsed(
    provider: WindowProvider,
    chats: ChatList['chats'],
  ): string | undefined {
    const latest = chats.toSorted((a, b) => b.activeAt - a.activeAt).at(0);
    const opened = this.#opened.get(provider);
    return latest &&
      opened &&
      opened.at >= latest.activeAt &&
      chats.some(({ id }) => id === opened.id)
      ? opened.id
      : latest?.id;
  }
  toggleGroups(expected: boolean, check: () => void): void {
    if (this.settings.read().groupByApp !== expected)
      throw Error('Grouping changed');
    check();
    this.settings.setGroupByApp(!expected);
  }
  focus: WindowPort['focus'] = async (target, beforeWrite) => {
    const seen = this.#seen;
    const view = seen?.views.find(
      ({ app }) => app.provider === target.stableId,
    );
    if (!seen || !view || target.instance !== INSTANCE)
      throw Error('App changed');
    const { provider } = view.app;
    let link: string | undefined;
    let before: string | null | undefined;
    if (target.conversation) {
      const id = desktopConversation[provider].parse(target.conversation);
      // A stale link takes the user away from what they were reading.
      const list = await this.readers[provider].list();
      const present = ({ chats }: ChatList) =>
        chats.some((chat) => chat.id === id);
      if (
        !view.list ||
        !present(view.list) ||
        !present(list) ||
        list.shown !== view.list.shown
      )
        throw Error('Chat changed');
      before = this.shown(view.app, list);
      link = links[provider] + id;
    }
    // The reason for the press, such as an approval, may be over. The key may
    // show what an earlier reading proved, but a press needs proof from now.
    const alert = (reports: DesktopReport[]) =>
      activityFor(reports, target.conversation).alert?.attentionId;
    const waiting = alert(view.reports);
    if (
      waiting &&
      alert(await this.reports(view.app, true).catch(() => [])) !== waiting
    )
      throw Error('Chat status changed');
    // Last, because opening a link would launch an app that has quit.
    const apps = await this.system.apps();
    const app = apps.find(({ launch }) => launch === view.app.launch);
    if (
      !app ||
      stamp(apps) !== stamp(seen.views.map((seen) => seen.app)) ||
      seen !== this.#seen ||
      JSON.stringify(this.settings.read()) !== seen.settings
    )
      throw Error('Desktop changed');
    beforeWrite();
    const at = this.now();
    await this.system.open(app, link);
    if (target.conversation)
      this.#opened.set(provider, {
        id: target.conversation,
        at,
        before,
      });
  };
}
