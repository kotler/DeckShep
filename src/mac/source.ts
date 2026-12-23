import type { WindowPort } from '../app/window-controller';
import {
  focusOnly,
  selectionId,
  type WindowAgent,
  type WindowObservation,
  type WindowProvider,
} from '../domain/window-roster';
import { desktopConversation } from '../schemas/omarchy';
import type { ChatList, ChatReader } from './chats';
import type { MacSystem, RunningApp } from './system';

/** A chat without recent activity has no key. */
const RECENT_MS = 24 * 60 * 60 * 1000;
const INSTANCE = 'mac';
const links: Record<WindowProvider, string> = {
  claude: 'claude://code/continue?session=',
  codex: 'codex://threads/',
};
export interface MacSettings {
  groupByApp: boolean;
  /** Consent to read each app's chat list. */
  showChats: Record<WindowProvider, boolean>;
}
export interface MacSettingsPort {
  read(): MacSettings;
  setGroupByApp(value: boolean): void;
}
interface AppView {
  app: RunningApp;
  /** Undefined without consent, or when the app's records cannot be read. */
  list?: ChatList;
}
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
  #seen?: { settings: string; views: AppView[] };
  /** The chat keys each running app had when its list last worked. */
  #listed = new Map<string, string[]>();
  constructor(
    private readonly settings: MacSettingsPort,
    private readonly system: MacSystem,
    private readonly readers: Record<WindowProvider, ChatReader>,
    private readonly now: () => number = Date.now,
  ) {}

  async snapshot(): Promise<WindowObservation> {
    const settings = this.settings.read();
    const views = await Promise.all(
      (await this.system.apps()).map(async (app): Promise<AppView> => ({
        app,
        list: settings.showChats[app.provider]
          ? await this.readers[app.provider].list().catch(() => undefined)
          : undefined,
      })),
    );
    if (JSON.stringify(this.settings.read()) !== JSON.stringify(settings))
      throw Error('Settings changed');
    this.#seen = { settings: JSON.stringify(settings), views };
    return this.observe(settings, views);
  }
  private observe(settings: MacSettings, views: AppView[]): WindowObservation {
    const listed = new Map<string, string[]>();
    const uncertain = new Set<string>();
    const displayed = new Map<string, string>();
    const keys: { agent: WindowAgent; activeAt: number }[] = [];
    let active: string | null = null;
    for (const { app, list } of views) {
      const { provider, launch } = app;
      const key = (id: string, project: string, conversation?: string) => ({
        id,
        provider,
        project,
        ...focusOnly,
        binding: launch,
        members: [id],
        surface: conversation ? ('chat' as const) : ('app' as const),
      });
      const shown = list?.shown
        ? selectionId({
            instance: INSTANCE,
            stableId: provider,
            conversation: list.shown,
          })
        : undefined;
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
        ({ activeAt }) => this.now() - activeAt < RECENT_MS,
      );
      const agents = recent.map(({ id, label, activeAt }) => ({
        agent: key(
          selectionId({
            instance: INSTANCE,
            stableId: provider,
            conversation: id,
          }),
          label,
          id,
        ),
        activeAt,
      }));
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
      unconfirmed: new Set(['codex']),
      agents,
      unmatched: 0,
    };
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
      link = links[provider] + id;
    }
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
    await this.system.open(app, link);
  };
}
