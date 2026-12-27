import fs from 'node:fs';
import path from 'node:path';
import type { WindowProvider } from '../domain/window-roster';
import type { readConfig } from './files';
import { parse } from '../schemas';

export const footTag = /^deckshep-[0-9a-f]{32}$/;
export function firstBytes(file: string, max: number): Buffer {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(max + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = fs.readSync(fd, buffer, size, buffer.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size > max) throw Error('Process data exceeds limits');
    return buffer.subarray(0, size);
  } finally {
    fs.closeSync(fd);
  }
}
export function executableId(file: string): string {
  const fact = fs.statSync(file, { bigint: true });
  if (!fact.isFile()) throw Error('Executable unavailable');
  return fact.dev + '/' + fact.ino;
}
// Package upgrades can temporarily remove a CLI. An unavailable installation
// cannot identify a process, but the other provider can still be scanned.
export function providerImage(file: string): string | undefined {
  try {
    return executableId(file);
  } catch {
    return;
  }
}
export function processStat(raw: string) {
  const end = raw.lastIndexOf(') ');
  const fields = raw
    .slice(end + 2)
    .trim()
    .split(/\s+/);
  if (
    end < 2 ||
    fields.length < 20 ||
    !/^\d+$/.test(fields[19]) ||
    !fields.slice(1, 6).every((v) => /^-?\d+$/.test(v))
  )
    throw Error('Process unavailable');
  return {
    state: fields[0],
    parent: Number(fields[1]),
    group: Number(fields[2]),
    session: Number(fields[3]),
    tty: Number(fields[4]),
    foreground: Number(fields[5]),
    start: fields[19],
  };
}
export interface ProcessAgent {
  provider: WindowProvider;
  pid: number;
  start: string;
  /** Linux session ID, used to bind a native hook peer to its terminal tree. */
  session?: number;
  key: string;
  cwd: string;
  terminal?: {
    pid: number;
    start: string;
    type: string;
    tag: string;
    masters: number;
    single: boolean;
  };
}
export interface ClientWindow {
  stableId: string;
  pid: number;
  mapped: boolean;
  hidden: boolean;
  address: string;
  initialClass?: WindowProvider;
  class?: WindowProvider;
  xdgTag?: string;
  title?: string;
}
const emulators = ['foot', 'ghostty', 'alacritty', 'kitty'];
const noninteractiveCodex = new Set([
  'exec',
  'e',
  'review',
  'app-server',
  'exec-server',
  'agents',
  'debug',
  'mcp',
  'doctor',
  'login',
  'logout',
  'features',
  'completion',
  'sandbox',
  'remote-control',
  'update',
  'queue',
  'plugin',
  'archive',
  'delete',
  'cloud',
]);
export function interactiveArgs(
  args: string[],
  provider: WindowProvider = 'codex',
): boolean {
  if (args.some((arg) => ['--help', '-h', '--version', '-V'].includes(arg)))
    return false;
  if (provider === 'claude')
    return !args.some(
      (arg) =>
        [
          '--print',
          '-p',
          '--headless',
          '--background',
          '--bare',
          '--tmux',
        ].includes(arg) ||
        /^--(?:print|sdk-url|input-format|output-format)(?:=|$)/.test(arg),
    );
  return !args.some((arg) => noninteractiveCodex.has(arg));
}
export class Procfs {
  private known = new Map<number, string>();
  constructor(
    readonly root = '/proc',
    readonly terminalBin = '/usr/bin',
  ) {}
  file(pid: number, name: string): string {
    return path.join(this.root, String(pid), name);
  }
  stat(pid: number) {
    if (
      pid < 2 ||
      !Number.isSafeInteger(pid) ||
      fs.statSync(this.file(pid, '.')).uid !== process.getuid?.()
    )
      throw Error('Process unavailable');
    return processStat(firstBytes(this.file(pid, 'stat'), 4096).toString());
  }
  args(pid: number, electronImage?: string): string[] {
    const argv = firstBytes(this.file(pid, 'cmdline'), 256 * 1024)
      .toString()
      .split('\0');
    if (argv.at(-1) === '') argv.pop();
    // Electron can rewrite argv as one space-separated process title. Only its
    // verified package callers use this form, to check role and profile flags.
    if (
      electronImage &&
      argv[0]?.startsWith(electronImage + ' ') &&
      argv.slice(1).every((arg) => !arg)
    ) {
      const flags = argv[0]
        .slice(electronImage.length + 1)
        .trim()
        .split(/\s+/);
      // Chromium puts the role first. A role inside a flattened option value
      // cannot establish that this process is an allowed utility or zygote.
      if (flags.slice(1).some((flag) => /^--type(?:=|$)/.test(flag)))
        throw Error('Desktop role unavailable');
      return flags;
    }
    return argv.slice(1);
  }
  /** One named variable. The rest of the environment is private. */
  private variable(pid: number, name: string): string {
    const entry = firstBytes(this.file(pid, 'environ'), 256 * 1024)
      .toString()
      .split('\0')
      .find((v) => v.startsWith(name + '='));
    return entry?.slice(name.length + 1) ?? '';
  }
  /** The Claude app hands its worker the command line in the environment. */
  packedArgs(pid: number): string[] {
    return parse(
      'omarchyPackedArgs',
      Buffer.from(this.variable(pid, 'CLAUDE_CODE_ARGS_FROM_ENV')),
    );
  }
  private tag(pid: number): string {
    const tag = this.variable(pid, 'DECKSHEP_FOOT_TAG');
    return footTag.test(tag) ? tag : '';
  }
  fds(pid: number): string[] {
    const fds = fs.readdirSync(this.file(pid, 'fd'));
    if (fds.length > 8192) throw Error('Descriptor limit');
    return fds;
  }
  private terminal(
    pid: number,
    stat: ReturnType<typeof processStat>,
    images: Map<string, string>,
  ): ProcessAgent['terminal'] {
    const device = fs.readlinkSync(this.file(pid, 'fd/0'));
    const pty = /^\/dev\/pts\/(\d+)$/.exec(device);
    if (
      !pty ||
      fs.readlinkSync(this.file(pid, 'fd/1')) !== device ||
      fs.statSync(this.file(pid, 'fd/0')).rdev !== stat.tty
    )
      return;
    let child = pid,
      parent = stat.parent;
    for (let depth = 0; parent > 1 && depth < 32; depth++) {
      const fact = this.stat(parent);
      const type = images.get(executableId(this.file(parent, 'exe')));
      if (type) {
        const masters = new Set<string>();
        for (const fd of this.fds(parent)) {
          try {
            const link = fs.readlinkSync(this.file(parent, 'fd/' + fd));
            if (link !== '/dev/pts/ptmx' && link !== '/dev/ptmx') continue;
            const index = /^tty-index:\s*(\d+)$/m.exec(
              firstBytes(this.file(parent, 'fdinfo/' + fd), 8192).toString(),
            );
            if (!index) return;
            masters.add(index[1]);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
          }
        }
        if (!masters.has(pty[1]) || this.stat(parent).start !== fact.start)
          return;
        const single =
          type === 'foot' &&
          !this.args(parent).some(
            (arg) =>
              arg === '-s' ||
              arg.startsWith('--server') ||
              /^-[^-]*s/.test(arg),
          );
        return {
          pid: parent,
          start: fact.start,
          type,
          masters: masters.size,
          single,
          tag: type === 'foot' && !single ? this.tag(child) : '',
        };
      }
      if (fact.tty !== stat.tty || fact.session !== stat.session) return;
      child = parent;
      parent = fact.parent;
    }
  }
  agents(config: ReturnType<typeof readConfig>): ProcessAgent[] {
    const providers = new Map<string, WindowProvider>(),
      terminals = new Map<string, string>();
    for (const provider of ['codex', 'claude'] as const) {
      const cfg = config[provider];
      const image = cfg && providerImage(cfg.executable);
      if (image) providers.set(image, provider);
    }
    if (!providers.size) {
      this.known.clear();
      return [];
    }
    for (const type of emulators) {
      try {
        terminals.set(executableId(path.join(this.terminalBin, type)), type);
      } catch {}
    }
    const pids = fs.readdirSync(this.root).filter((n) => /^\d+$/.test(n));
    if (pids.length > 32768) throw Error('Process limit');
    const result: ProcessAgent[] = [];
    for (const n of pids) {
      const pid = Number(n);
      let provider: WindowProvider | undefined;
      try {
        provider = providers.get(executableId(this.file(pid, 'exe')));
      } catch {
        if (this.known.has(pid)) {
          try {
            const fact = this.stat(pid);
            if (fact.start === this.known.get(pid) && fact.state !== 'Z')
              throw Error('Process inventory incomplete');
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
          }
        }
        continue;
      }
      if (!provider) continue;
      try {
        const fact = this.stat(pid);
        if (
          !fact.tty ||
          fact.foreground < 1 ||
          !interactiveArgs(this.args(pid), provider)
        )
          continue;
        const agent: ProcessAgent = {
          provider,
          pid,
          start: fact.start,
          session: fact.session,
          key: [provider, pid, fact.start].join('/'),
          cwd: '',
        };
        result.push(agent);
        if (fact.group !== fact.foreground) continue;
        agent.cwd = fs.readlinkSync(this.file(pid, 'cwd'));
        const terminal = this.terminal(pid, fact, terminals);
        const after = this.stat(pid);
        if (
          after.start === fact.start &&
          after.foreground === fact.group &&
          after.tty === fact.tty &&
          providers.get(executableId(this.file(pid, 'exe'))) === provider
        )
          agent.terminal = terminal;
      } catch (e) {
        if (
          (e as NodeJS.ErrnoException).code !== 'ENOENT' &&
          !result.some((a) => a.pid === pid)
        )
          throw e;
      }
    }
    this.known = new Map(result.map((a) => [a.pid, a.start]));
    return result;
  }
}
export function matchWindow(agent: ProcessAgent, windows: ClientWindow[]) {
  const terminal = agent.terminal;
  if (!terminal) return;
  const all = windows.filter((w) => w.pid === terminal.pid);
  const candidates = terminal.tag
    ? all.filter((w) => w.xdgTag === terminal.tag)
    : all;
  const [window] = candidates;
  if (candidates.length !== 1 || !window.mapped || window.hidden) return;
  // A server PTY may have been created before its surface maps. A lone
  // visible surface is insufficient evidence when other PTYs exist.
  if (!terminal.tag && !(terminal.single || terminal.masters === 1)) return;
  return {
    window,
    // Ghostty matches only while its process holds one PTY, so no other tab or
    // split can hide this agent. kitty has not been verified.
    reachable: terminal.type !== 'kitty',
  };
}
