import os from 'node:os';
import path from 'node:path';
import type { Socket } from 'node:net';
import type { WindowProvider } from '../domain/window-roster';
import { nativeAppPeerProbe } from '../platform/app-peer';
import { exec } from '../platform/exec';
import { pluginDirectory } from '../platform/paths';
import { pinPeerHelper } from '../platform/peer-helper-integrity';
import { packagedPeerHelperSha256 } from '../platform/peer-helper-pin';
import { parse, validate, type DictationPhase } from '../schemas';
import { listenPrivately } from './control-socket';
import { packagedDictationSha256 } from './dictation-pin';

const MAX_LINE = 1024;
const CONNECT_MS = 10_000;

export interface DictationLink {
  send(command: string): void;
  /** The helper ends dictation by itself once the connection is gone. */
  close(): void;
}
export interface DictationEvents {
  phase(app: WindowProvider, phase: DictationPhase): void;
  closed(): void;
}
export type OpenDictation = (events: DictationEvents) => Promise<DictationLink>;

export const dictationApp = path.join(
  pluginDirectory,
  'bin/DeckShep Dictation.app',
);
const dictationSocketFile = (home = os.homedir()) =>
  path.join(home, 'Library/Application Support/DeckShep/controls', 'mic.sock');

/** Proves that DeckShep's own helper connected, or rejects. */
export function nativeHelperCheck({
  bin = path.join(pluginDirectory, 'bin'),
  program = path.join(dictationApp, 'Contents/MacOS/deckshep-dictation'),
  peerHash = packagedPeerHelperSha256,
  hash = packagedDictationSha256,
} = {}): (socket: Socket) => Promise<void> {
  const probe = path.join(bin, 'herdr-app-peer');
  return async (socket) => {
    const unchanged = [
      pinPeerHelper(probe, peerHash),
      pinPeerHelper(program, hash),
    ];
    const peer = validate(
      'herdrAppPeer',
      await nativeAppPeerProbe(probe)(socket),
    );
    if (peer.executable !== program || peer.uid !== process.getuid?.())
      throw Error('Helper unverified');
    for (const check of unchanged) check();
  };
}
/** macOS opens the helper, so that its permission is its own. A program that the
 * plugin starts would count as Stream Deck. */
const launch = (file: string) =>
  exec('/usr/bin/open', ['-g', '-n', '-a', dictationApp, '--args', file], {
    timeout: 5000,
    message: 'Dictation helper did not open',
  });

/** Opens the helper and waits for it to connect. */
export async function openDictation(
  events: DictationEvents,
  {
    file = dictationSocketFile(),
    check = nativeHelperCheck(),
    start = launch as (file: string) => Promise<unknown>,
    waitMs = CONNECT_MS,
  } = {},
): Promise<DictationLink> {
  let found: (socket: Socket) => void = () => {};
  const connected = new Promise<Socket>((resolve) => (found = resolve));
  let taken = false;
  const server = await listenPrivately(file, (socket) => {
    socket.on('error', () => {});
    if (taken) return void socket.destroy();
    taken = true;
    check(socket).then(
      () => found(socket),
      () => {
        taken = false;
        socket.destroy();
      },
    );
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    await start(file);
    const socket = await Promise.race([
      connected,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Error('Dictation helper did not connect')),
          waitMs,
        );
      }),
    ]);
    read(socket, events);
    socket.once('close', () => {
      void server.close();
      events.closed();
    });
    if (socket.destroyed) throw Error('Dictation helper closed');
    return {
      send: (command) => void socket.write(command + '\n'),
      close: () => socket.destroy(),
    };
  } catch (error) {
    void server.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
function read(socket: Socket, events: DictationEvents): void {
  let rest = '';
  socket.on('data', (chunk: Buffer) => {
    const lines = (rest + chunk.toString('latin1')).split('\n');
    rest = lines.pop()!;
    try {
      if (rest.length > MAX_LINE) throw Error('Line too long');
      for (const line of lines) {
        const { app, phase } = parse('dictationPhase', line);
        events.phase(app, phase);
      }
    } catch {
      socket.destroy();
    }
  });
  // The check hands the socket to a child process, and Node then stops reading.
  socket.resume();
}
