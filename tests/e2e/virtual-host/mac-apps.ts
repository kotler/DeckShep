import type { DesktopReport } from '../../../src/agents/shared/desktop-status';
import type { MacDesktop } from '../../../src/app/mac-controller';
import type {
  WindowActivity,
  WindowProvider,
} from '../../../src/domain/window-roster';
import type { ControlPorts } from '../../../src/mac/control-socket';
import { MacControls } from '../../../src/mac/controls';
import { MacSource } from '../../../src/mac/source';

export interface VirtualChat {
  id: string;
  title: string;
  /** Orders the chats: keys start with the one used last. */
  minutesAgo?: number;
  state?: Exclude<WindowActivity['state'], 'unknown'>;
}
export interface VirtualApp {
  chats: VirtualChat[];
  /** The chat on screen, or null for another view of the app. */
  shown: string | null;
  /** The app's chat records cannot be read. */
  unreadable?: boolean;
}
export interface MacScenario {
  front: WindowProvider | null;
  /** The running apps. */
  apps: Partial<Record<WindowProvider, VirtualApp>>;
}
/** What the user, or an agent, does in the apps rather than on the deck. */
export interface AppChange {
  front?: WindowProvider | null;
  shown?: Partial<Record<WindowProvider, string | null>>;
  states?: Record<string, VirtualChat['state']>;
  /** One event of a chat's control hook. What it answers is traced. */
  hook?: { chat: string; name: string; tool?: string; input?: unknown };
}
const providers: WindowProvider[] = ['claude', 'codex'];
const isProvider = (value: string): value is WindowProvider =>
  value === 'claude' || value === 'codex';

/** Applies a change, and refuses one that names an app or chat not there. */
export function changeApps(mac: MacScenario, change: AppChange): void {
  const { front, shown = {}, states = {} } = change;
  const app = (provider: string) => {
    const found = isProvider(provider) ? mac.apps[provider] : undefined;
    if (!found) throw Error('Unknown fixture app');
    return found;
  };
  const chats = providers.flatMap((p) => mac.apps[p]?.chats ?? []);
  const chat = (id: string, among: VirtualChat[]) => {
    const found = among.find((c) => c.id === id);
    if (!found) throw Error('Unknown fixture chat');
    return found;
  };
  if (front) app(front);
  for (const [provider, id] of Object.entries(shown)) {
    const { chats } = app(provider);
    if (id) chat(id, chats);
  }
  for (const id of Object.keys(states)) chat(id, chats);
  if (front !== undefined) mac.front = front;
  for (const [provider, id] of Object.entries(shown)) app(provider).shown = id;
  for (const [id, state] of Object.entries(states))
    chat(id, chats).state = state;
}

const session = '00000000-0000-4000-8000-000000000009';
/** The Mac profile's real source and rules over made-up apps. No app, chat
 * record or hook on this computer is read, opened or changed. */
export function virtualMac(
  current: () => MacScenario | undefined,
  clock: () => number,
  opened: (args: string[]) => void,
): MacDesktop & { hook(event: NonNullable<AppChange['hook']>): void } {
  const enabled = { claude: false, codex: false };
  const allowed = { claude: false, codex: false };
  let ports: Pick<ControlPorts, 'wants' | 'request'> | undefined;
  const started = clock();
  const allowedAt: Partial<Record<WindowProvider, number>> = {};
  const reader = (provider: WindowProvider) => ({
    list: async () => {
      const app = current()?.apps[provider];
      if (!app || app.unreadable) throw Error('Fixture chats unavailable');
      return {
        chats: app.chats.map(({ id, title, minutesAgo = 0 }) => ({
          id,
          label: title,
          folder: 'sample',
          activeAt: started - minutesAgo * 60000,
        })),
        shown: app.shown,
      };
    },
  });
  const report = ({ id, state }: VirtualChat): DesktopReport[] => {
    if (!state) return [];
    return [
      {
        chat: id,
        appStartedAt: started,
        activity:
          state === 'ready' || state === 'working'
            ? { state, attentionId: null }
            : { state, attentionId: id + '/' + state },
      },
    ];
  };
  const setup = (provider: WindowProvider) => ({
    enabled: () => enabled[provider],
    preview: () => ({ before: '{}', after: '{"hooks":{}}' }),
    apply: () => {
      enabled[provider] = !enabled[provider];
    },
    undo: () => {
      enabled[provider] = !enabled[provider];
    },
    clear: () => {},
  });
  const controls = (provider: WindowProvider) => ({
    enabled: () => allowed[provider],
    preview: () => ({ before: '{}', after: '{"hooks":{}}' }),
    apply: () => {
      allowed[provider] = !allowed[provider];
      allowedAt[provider] = clock();
    },
  });
  return {
    controls: { claude: controls('claude'), codex: controls('codex') },
    hook({ chat, name, tool = 'Bash', input = {} }) {
      const provider = chat.startsWith('local_') ? 'claude' : 'codex';
      const event = {
        provider,
        name,
        session: provider === 'claude' ? session : chat,
        chat: provider === 'claude' ? chat : undefined,
        raw: Buffer.from(
          JSON.stringify({ tool_name: tool, tool_input: input }),
        ),
      } as const;
      if (!ports?.wants(event)) return;
      const ended = new AbortController();
      const process = (pid: number) => ({ pid, start: '1' });
      ports.request({
        ...event,
        sender: {
          worker: process(3),
          app: process(provider === 'claude' ? 1 : 2),
        },
        ended: ended.signal,
        answer: async (output) => {
          if (ended.signal.aborted) return 'ended';
          ended.abort();
          if (!output) return 'passed';
          opened(['answer', JSON.stringify(output)]);
          return 'printed';
        },
      });
    },
    source: (settings) =>
      new MacSource(
        settings,
        {
          apps: async () => {
            const mac = current();
            return providers
              .filter((provider) => mac?.apps[provider])
              .map((provider) => ({
                provider,
                launch: provider + '-1',
                pid: provider === 'claude' ? 1 : 2,
                path: `/Applications/${provider}.app`,
                front: mac?.front === provider,
              }));
          },
          open: async ({ provider }, link) => {
            const mac = current();
            const app = mac?.apps[provider];
            if (!app) throw Error('Fixture app unavailable');
            opened(['open', link ?? provider]);
            mac.front = provider;
            if (link)
              app.shown = link.split(/session=|threads\//).at(-1) ?? null;
          },
        },
        { claude: reader('claude'), codex: reader('codex') },
        {
          reports: async ({ provider }) =>
            enabled[provider]
              ? (current()?.apps[provider]?.chats ?? []).flatMap(report)
              : [],
          heard: (provider) => enabled[provider],
        },
        clock,
        new MacControls(
          {
            enabled: (provider) => allowed[provider] && enabled[provider],
            since: (provider) => allowedAt[provider],
            message: () => settings.read().queueMessage,
            open: async (given) => {
              ports = given;
              return { close: async () => {} };
            },
            settle: () => {},
          },
          clock,
        ),
      ),
    setup: { claude: setup('claude'), codex: setup('codex') },
  };
}
