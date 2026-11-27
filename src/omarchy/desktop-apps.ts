import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  focusOnly,
  selectionId,
  type WindowObservation,
  type WindowProvider,
  type WindowRef,
} from '../domain/omarchy';
import { exec } from '../platform/exec';
import { parse } from '../schemas';
import { desktopConversation } from '../schemas/omarchy';
import { clean } from '../domain/labels';
import { ownedDirectory, type readConfig } from './files';
import { executableId, Procfs, type ClientWindow } from './proc';

const packages = {
  codex: '/usr/lib/chatgpt/ChatGPT',
  claude: '/usr/lib/claude-desktop/claude-desktop',
};
type Config = ReturnType<typeof readConfig>;
type View = ReturnType<typeof parse<'omarchyCodexView'>>;
interface AppWindow {
  window: ClientWindow;
  provider: WindowProvider;
  image: string;
  start: string;
  view?: View;
  inspectChats?: boolean;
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
    private readonly images = packages,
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
      if (this.proc.args(pid).some((arg) => /^--type(?:=|$)/.test(arg))) return;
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
          .args(app.window.pid)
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
  add(result: WindowObservation, apps: AppWindow[], config: Config): void {
    const confirmed = new Map<string, string[]>();
    for (const { provider, window, image, start, view, inspectChats } of apps) {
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
      const chats = view?.chats.length ? view.chats : [undefined];
      for (const conversation of chats) {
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
        result.windows.add(id);
        result.focusable.add(id);
        result.live.add(member);
        result.agents.push({
          id,
          provider,
          ...focusOnly,
          project: conversation ? 'Chat ' + conversation.slice(-5) : 'Desktop',
          nickname: clean(config.names[result.instance + '/' + id]).slice(
            0,
            64,
          ),
          members: [member],
          binding: JSON.stringify([member, image]),
          surface: conversation ? 'chat' : 'app',
        });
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
  ): Promise<void> {
    const before = () => {
      this.check(app);
      if (target.conversation && !ownsDefaultProfile(app))
        throw Error('App profile changed');
      check();
    };
    const physical = { instance: target.instance, stableId: target.stableId };
    if (!target.conversation) return focusWindow(physical, before);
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
