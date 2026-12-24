import type { TerminalApp, WindowProvider } from '../domain/window-roster';
import { exec } from '../platform/exec';

/** Read on 2026-12-24 from an installed Rex whose signature Apple's chain
 * verifies: Developer ID Application: Superlogical, Inc. */
const REX = { bundle: 'com.superlogical.rex', team: 'AG92C3PT77' };

const APPS: Record<WindowProvider, { bundle: string; team: string }> = {
  claude: { bundle: 'com.anthropic.claudefordesktop', team: 'Q6L2SF6YDW' },
  codex: { bundle: 'com.openai.codex', team: '2DC432GLL2' },
};
const TERMINALS: Record<TerminalApp, string> = {
  rex: REX.bundle,
  herdr: 'dev.herdr.app',
};
const providers: WindowProvider[] = ['claude', 'codex'];

export interface RunningApp {
  provider: WindowProvider;
  /** One launch of the app: a restart changes it. */
  launch: string;
  pid: number;
  path: string;
  front: boolean;
}
export interface MacSystem {
  apps(): Promise<RunningApp[]>;
  /** Brings a running app forward, at a link when one is given. */
  open(app: RunningApp, link?: string): Promise<void>;
}
/** Asks LaunchServices, which needs no privacy permission. */
export class LaunchServices implements MacSystem {
  #signed = new Set<string>();
  constructor(private readonly run = exec) {}

  async rexInFront(): Promise<boolean> {
    try {
      const front = await this.run('/usr/bin/lsappinfo', ['front']);
      const serial = /^ASN:(0x[0-9a-f]+-0x[0-9a-f]+):/.exec(front.trim())?.[1];
      if (!serial) return false;
      const info = await this.run('/usr/bin/lsappinfo', [
        'info',
        '-only',
        'bundleid,bundlepath,pid',
        'ASN:' + serial,
      ]);
      if (info.match(/ ASN:0x/g)?.length !== 1) return false;
      const app = parseLaunch(info, serial);
      return (
        !!app?.front &&
        app.bundle === REX.bundle &&
        app.pid > 0 &&
        (await this.signed(app, REX))
      );
    } catch {
      return false;
    }
  }

  /** True only when LaunchServices answers and lists no such app. */
  async hasQuit(app: TerminalApp): Promise<boolean> {
    const found = await this.run('/usr/bin/lsappinfo', [
      'front',
      'find',
      'bundleid=' + TERMINALS[app],
    ]);
    const [front, ...matches] = found.split('\n');
    // Some app is always in front, so a missing line is a failed answer.
    return /^ASN:0x/.test(front) && !matches.join('').includes('ASN:');
  }

  async apps(): Promise<RunningApp[]> {
    const found = await this.run('/usr/bin/lsappinfo', [
      'front',
      ...providers.flatMap((p) => ['find', 'bundleid=' + APPS[p].bundle]),
    ]);
    // The first line answers `front`. The "(in front)" note that `info` can
    // print is missing for some queries, so it proves nothing.
    const [first, ...matches] = found.split('\n');
    const front = /ASN:(0x[0-9a-f]+-0x[0-9a-f]+)/.exec(first)?.[1];
    const serials = [
      ...new Set(
        [...matches.join('\n').matchAll(/ASN:(0x[0-9a-f]+-0x[0-9a-f]+)/g)].map(
          (m) => m[1],
        ),
      ),
    ];
    if (!serials.length) return [];
    const output = await this.run(
      '/usr/bin/lsappinfo',
      serials.flatMap((serial) => [
        'info',
        '-only',
        'bundleid,bundlepath,pid',
        'ASN:' + serial,
      ]),
    );
    const running = output
      .split(/^(?=\S.* ASN:0x)/m)
      .flatMap((entry) => parseApp(entry, front) ?? []);
    const checked = await Promise.all(
      running.map(async (app) =>
        (await this.signed(app, APPS[app.provider])) ? app : [],
      ),
    );
    // A link cannot choose between two copies of one app.
    return checked
      .flat()
      .filter(
        (app) =>
          running.filter(({ provider }) => provider === app.provider).length ===
          1,
      );
  }
  /** The publisher's own app, checked once per launch. Resource files are not
   * hashed: that takes seconds, and the app only ever receives a chat ID. */
  private async signed(
    app: Pick<RunningApp, 'launch' | 'path'>,
    { bundle, team }: { bundle: string; team: string },
  ): Promise<boolean> {
    const key = JSON.stringify([bundle, team, app.launch, app.path]);
    if (this.#signed.has(key)) return true;
    try {
      await this.run(
        '/usr/bin/codesign',
        [
          '--verify',
          '--strict',
          '--ignore-resources',
          '-R',
          `=anchor apple generic and identifier "${bundle}" and certificate leaf[subject.OU] = "${team}"`,
          app.path,
        ],
        { message: 'App unverified' },
      );
    } catch {
      return false;
    }
    this.#signed.add(key);
    return true;
  }
  async open(app: RunningApp, link?: string): Promise<void> {
    await this.run('/usr/bin/open', ['-a', app.path, ...(link ? [link] : [])], {
      timeout: 5000,
      message: 'App did not open',
    });
  }
}
function parseLaunch(entry: string, front?: string) {
  const [heading] = entry.split('\n', 1);
  const serial = / ASN:(0x[0-9a-f]+-0x[0-9a-f]+):/.exec(heading)?.[1];
  const bundle = /^\s+bundleID="([^"]+)"/m.exec(entry)?.[1];
  const path = /^\s+bundle path="(\/[^"\n]+\.app)"/m.exec(entry)?.[1];
  const pid = /^\s+pid = (\d+)\b/m.exec(entry)?.[1];
  if (!serial || !path || !pid || !bundle) return;
  return {
    bundle,
    launch: `${serial}/${pid}`,
    pid: Number(pid),
    path,
    front: serial === front,
  };
}

function parseApp(entry: string, front?: string): RunningApp | undefined {
  const launch = parseLaunch(entry, front);
  if (!launch) return;
  const { bundle, ...app } = launch;
  const provider = providers.find((p) => APPS[p].bundle === bundle);
  return provider && { ...app, provider };
}

/** Brings a running app forward by its verified path, never by its name. */
export async function bringForward(app: string, run = exec): Promise<void> {
  await run('/usr/bin/open', ['-a', app], {
    timeout: 5000,
    message: 'App did not open',
  });
}

/** Only the process already verified on the App socket can own the dot. */
export async function peerInFront(pid: number, run = exec): Promise<boolean> {
  const front = await run('/usr/bin/lsappinfo', ['front']);
  const serial = /ASN:0x[0-9a-f]+-0x[0-9a-f]+/.exec(front)?.[0];
  if (!serial) return false;
  const info = await run('/usr/bin/lsappinfo', [
    'info',
    '-only',
    'pid',
    serial,
  ]);
  const reported = [...info.matchAll(/^\s+pid = (\d+)\b/gm)];
  return reported.length === 1 && Number(reported[0][1]) === pid;
}
