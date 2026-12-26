import fs from 'node:fs';
import net, { type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { WindowProvider } from '../domain/window-roster';
import { ownedDirectory } from '../platform/owned-files';
import { parse } from '../schemas';
import type { SenderCheck } from './control-sender';
import { fromClaudeDesktop } from './status';
import type { HookSender } from './workers';

const MAX_HEADER = 4096;
const MAX_EVENT = 4_000_000;
const MAX_ANSWER = 65_536;
const MAX_CONNECTIONS = 64;
const RECEIVE_MS = 1000;
const PRINT_MS = 2000;
/** The hook waits slightly longer, so this side always ends a request. */
const HOLD_MS = 30_000;
/** Claude in a terminal shows its request while the hook waits, so nobody waits
 * for this. */
const TERMINAL_HOLD_MS = 600_000;
/** What fits in a macOS socket address, with its final zero. */
const MAX_PATH = 103;

/** Outside the plugin folder, whose path is too long for a socket. */
export const controlSocketFile = (home = os.homedir()) =>
  path.join(home, 'Library/Application Support/DeckShep/controls', 'hook.sock');

/** One event as the hook sent it. Nothing in it is proven. */
export interface ControlEvent {
  provider: WindowProvider;
  name: string;
  session: string;
  /** Claude's own chat ID. Codex uses the session as the chat. */
  chat?: string;
  /** Only for Claude in a terminal: when the event came, and whether a helper
   * agent of that session sent it. */
  terminal?: { at: number; helper: boolean };
  /** The whole event. It holds private text, so never log or store it. */
  raw: Buffer;
}
/** An event from a proven sender. The app waits until it is answered. */
export interface ControlRequest extends ControlEvent {
  sender: HookSender;
  /** Aborted once an answer cannot count: the app stopped waiting, the hold
   * ended or the request was answered. */
  ended: AbortSignal;
  /** Gives the app its answer, once. Without one the app decides as usual.
   * `unknown` means the hook may not have printed it. Never answer again. */
  answer(output?: object): Promise<'printed' | 'passed' | 'ended' | 'unknown'>;
}
export interface ControlPorts {
  /** Whether an event matters now. Anything else is let go at once, unchecked,
   * so an ordinary tool call does not wait for the sender check. */
  wants(event: ControlEvent): boolean;
  request(request: ControlRequest): void;
  check: SenderCheck;
  holdMs?: number;
}
export interface ControlSocket {
  close(): Promise<void>;
}

/** Listens for DeckShep's control hooks on a socket only this user can reach. */
export async function openControlSocket(
  file: string,
  ports: ControlPorts,
): Promise<ControlSocket> {
  const open = new Set<Socket>();
  return listenPrivately(file, (socket) => {
    if (open.size >= MAX_CONNECTIONS) return void socket.destroy();
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    receive(socket, ports);
  });
}
/** A socket in a folder that only this user can open. Closing it ends every
 * connection. */
export async function listenPrivately(
  file: string,
  connected: (socket: Socket) => void,
): Promise<ControlSocket> {
  if (Buffer.byteLength(file) > MAX_PATH)
    throw Error('Control socket path too long');
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  ownedDirectory(directory, true);
  await removeStale(file);
  const open = new Set<Socket>();
  const server = net.createServer((socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    connected(socket);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(file, () => {
      server.off('error', reject);
      resolve();
    });
  });
  // A later failure to accept leaves the hook without an answer, which is safe.
  server.on('error', () => {});
  return {
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of open) socket.destroy();
      }),
  };
}
/** A crash leaves its socket behind. One that still answers is in use. */
async function removeStale(file: string): Promise<void> {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isSocket()) throw Error('Control socket unavailable');
  const used = await new Promise<boolean>((resolve) => {
    const probe = net.connect(file);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
  if (used) throw Error('Control socket in use');
  fs.rmSync(file, { force: true });
}

const readHeader = (line: Buffer) => parse('macControlHeader', line);
/** The app decides as usual. */
function letGo(socket: Socket): void {
  socket.end('none\n', () => socket.destroy());
}
/** Reads one event, then waits for the hook to confirm what it printed. */
function receive(socket: Socket, ports: ControlPorts): void {
  const timer = setTimeout(() => socket.destroy(), RECEIVE_MS);
  let chunks: Buffer[] = [];
  let size = 0;
  let header: ReturnType<typeof readHeader> | undefined;
  let done = false;
  let confirmed = () => {};
  socket.on('error', () => {});
  socket.on('close', () => clearTimeout(timer));
  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
    size += chunk.length;
    try {
      if (done) {
        const text = Buffer.concat(chunks).toString('latin1');
        if (text === 'printed\n') return confirmed();
        if (!'printed\n'.startsWith(text)) throw Error('Unexpected data');
        return;
      }
      if (!header) {
        const received = Buffer.concat(chunks);
        const end = received.indexOf(10);
        if (end < 0 ? size > MAX_HEADER : end > MAX_HEADER)
          throw Error('Header too long');
        if (end < 0) return;
        header = readHeader(received.subarray(0, end));
        chunks = [received.subarray(end + 1)];
        size -= end + 1;
      }
      if (size < header.bytes) return;
      if (size > header.bytes) throw Error('Unexpected data');
      const raw = Buffer.concat(chunks);
      done = true;
      chunks = [];
      clearTimeout(timer);
      const { provider, entry, chat } = header;
      const terminal = provider === 'claude' && entry === 'cli';
      if (provider === 'claude' && !terminal && !fromClaudeDesktop(entry))
        return letGo(socket);
      const { agent_id: helper, ...input } = terminal
        ? parse('macTerminalHook', raw)
        : parse('macHook', raw);
      const event: ControlEvent = {
        provider,
        name: input.hook_event_name,
        session: input.session_id,
        chat: provider === 'claude' && !terminal ? chat : undefined,
        ...(terminal && { terminal: { at: Date.now(), helper: !!helper } }),
        raw,
      };
      if (!ports.wants(event)) return letGo(socket);
      void hold(socket, event, ports, (listener) => {
        confirmed = listener;
      });
    } catch {
      // The hook prints nothing when the connection ends.
      socket.destroy();
    }
  });
}
async function hold(
  socket: Socket,
  event: ControlEvent,
  ports: ControlPorts,
  onPrinted: (listener: () => void) => void,
): Promise<void> {
  const ended = new AbortController();
  socket.once('close', () => ended.abort());
  // The hook gives up a little later than each of these holds.
  socket.write(event.terminal ? 'wait\n' : 'hold\n');
  let sender: HookSender;
  try {
    sender = await ports.check(socket, event.provider, !!event.terminal);
  } catch {
    return letGo(socket);
  }
  if (ended.signal.aborted) return;
  const answer: ControlRequest['answer'] = async (output) => {
    if (ended.signal.aborted) return 'ended';
    const text = output && `print ${JSON.stringify(output)}\n`;
    if (text && Buffer.byteLength(text) > MAX_ANSWER)
      throw Error('Answer too long');
    clearTimeout(timer);
    ended.abort();
    if (!text) {
      letGo(socket);
      return 'passed';
    }
    return new Promise((resolve) => {
      const finish = (result: 'printed' | 'unknown') => {
        clearTimeout(limit);
        resolve(result);
        socket.destroy();
      };
      const limit = setTimeout(() => finish('unknown'), PRINT_MS);
      onPrinted(() => finish('printed'));
      socket.once('close', () => finish('unknown'));
      socket.write(text);
    });
  };
  const timer = setTimeout(
    () => void answer(),
    ports.holdMs ?? (event.terminal ? TERMINAL_HOLD_MS : HOLD_MS),
  );
  socket.once('close', () => clearTimeout(timer));
  try {
    ports.request({ ...event, sender, ended: ended.signal, answer });
  } catch {
    void answer();
  }
}
