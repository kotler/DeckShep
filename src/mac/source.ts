import { workLink } from '../agents/codex/work-chats';
import type { WindowPort } from '../app/window-controller';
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
import {
  focusOnly,
  namesAgent,
  selectionId,
  type WindowActivity,
  type WindowAgent,
  type WindowObservation,
  type WindowProvider,
} from '../domain/window-roster';
import { desktopConversation } from '../schemas/omarchy';
import type { MacControls } from './controls';
import type { MacDictation } from './dictation';
import type { StatusReader } from './status';
import type { MacSystem, RunningApp } from './system';

const INSTANCE = 'mac';
export interface MacSettings {
  groupByApp: boolean;
  /** Consent to read each app's chat list. */
  showChats: Record<WindowProvider, boolean>;
  showWorkChats?: boolean;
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
const stamp = (apps: RunningApp[]) =>
  JSON.stringify(apps.map(({ launch, front }) => [launch, front]));
const chatKey = (provider: WindowProvider, conversation: string) =>
  selectionId({ instance: INSTANCE, stableId: provider, conversation });
/** Both readings list the chat, and the app shows the same one in both. */
function sameChat(
  before: ChatList | undefined,
  now: ChatList | undefined,
  id: string,
) {
  if (!before || !now || before.shown !== now.shown) return;
  const old = before.chats.find((chat) => chat.id === id);
  const chat = now.chats.find((chat) => chat.id === id);
  if (old && chat && old.workRoute === chat.workRoute) return chat;
}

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
  readonly #screen: ShownChats;
  constructor(
    private readonly settings: MacSettingsPort,
    private readonly system: MacSystem,
    private readonly readers: Record<WindowProvider, ChatReader>,
    private readonly status: StatusReader,
    private readonly now: () => number = Date.now,
    readonly replies?: MacControls,
    readonly dictation?: MacDictation,
  ) {
    this.#screen = new ShownChats(now);
  }

  /** What the hooks stored, corrected by the answers sent from the deck. */
  private async reports(app: RunningApp, fresh?: boolean) {
    const reports = await this.status.reports(app, fresh);
    return reports.map(
      (report) => this.replies?.current(app.provider, report) ?? report,
    );
  }
  private list(app: RunningApp, settings: MacSettings) {
    const previous = this.#seen?.views.find(
      (v) => v.app.launch === app.launch && v.app.provider === app.provider,
    )?.list;
    return this.readers[app.provider].list(
      app.provider === 'codex' &&
        settings.showWorkChats &&
        settings.showChats.codex
        ? { previous, now: this.now() }
        : undefined,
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
            ? this.list(app, settings).catch(() => undefined)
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
      const conversation = this.#screen.shown(provider, app.front, list);
      const shown = conversation ? chatKey(provider, conversation) : undefined;
      if (shown) displayed.set(provider, shown);
      if (app.front) active = shown ?? provider;
      const before = this.#listed.get(launch);
      if (settings.showChats[provider] && !list && before?.length) {
        // Keep the keys, marked unavailable, until the list works again.
        listed.set(launch, before);
        for (const id of before) uncertain.add(id);
        continue;
      }
      const recent = list ? chatsWithKeys(list, reports, this.now()) : [];
      const agents = recent.map(
        ({ id, label, folder, activeAt, workRoute }) => ({
          agent: workRoute
            ? {
                id: chatKey(provider, id),
                provider,
                project: label,
                folder,
                ...focusOnly,
                binding: launch,
                members: [chatKey(provider, id)],
                surface: 'work' as const,
              }
            : key(chatKey(provider, id), label, id, folder),
          activeAt,
        }),
      );
      if (list && list.shown === undefined) {
        unconfirmed.add(provider);
        const latest = this.#screen.lastUsed(provider, recent);
        if (latest) used.set(provider, chatKey(provider, latest));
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
      .map(({ agent }) => ({
        ...agent,
        // Its own app's alone, so a failed look at the other one changes nothing.
        viewStamp: JSON.stringify([displayed.get(agent.provider)]),
      }));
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
  /** What is in front, with the chats of the last reading. */
  private active(apps: RunningApp[]): string | null {
    const front = apps.find((app) => app.front);
    if (!front) return null;
    const { provider, launch } = front;
    const view = this.#seen?.views.find(({ app }) => app.launch === launch);
    const chat = this.#screen.shown(provider, true, view?.list);
    return chat ? chatKey(provider, chat) : provider;
  }
  toggleGroups(expected: boolean, check: () => void): void {
    if (this.settings.read().groupByApp !== expected)
      throw Error('Grouping changed');
    check();
    this.settings.setGroupByApp(!expected);
  }
  focus: WindowPort['focus'] = async (target, beforeWrite, press) => {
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
      const id = target.conversation;
      const settings = this.settings.read();
      if (
        !settings.showChats[provider] ||
        JSON.stringify(settings) !== seen.settings
      )
        throw Error('Settings changed');
      // A fresh read must still name this account, binding and exact path.
      const list = await this.list(view.app, settings);
      const chat = sameChat(view.list, list, id);
      if (!chat) throw Error('Chat changed');
      before = this.#screen.shown(provider, view.app.front, list);
      if (chat.workRoute) {
        if (
          provider !== 'codex' ||
          !settings.showWorkChats ||
          !id.startsWith('work:')
        )
          throw Error('Chat changed');
        link = workLink(chat.workRoute);
      } else {
        if (!desktopConversation[provider].safeParse(id).success)
          throw Error('Chat changed');
        link = chatLinks[provider] + id;
      }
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
      (!namesAgent(press.action) &&
        stamp(apps) !== stamp(seen.views.map((seen) => seen.app))) ||
      JSON.stringify(this.settings.read()) !== seen.settings
    )
      throw Error('Desktop changed');
    // A routine reading may have ended meanwhile. It must agree.
    const latest = this.#seen?.views.find(
      ({ app }) => app.launch === view.app.launch,
    );
    if (
      !latest ||
      (target.conversation &&
        !sameChat(view.list, latest.list, target.conversation)) ||
      (waiting && alert(latest.reports) !== waiting)
    )
      throw Error('Desktop changed');
    beforeWrite(this.active(apps));
    const at = this.now();
    await this.system.open(app, link);
    if (target.conversation?.startsWith('work:')) return 'requested';
    if (target.conversation)
      this.#screen.opened(provider, {
        id: target.conversation,
        at,
        before,
      });
  };
}
