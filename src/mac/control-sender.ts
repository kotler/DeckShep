import path from 'node:path';
import type { Socket } from 'node:net';
import type { WindowProvider } from '../domain/window-roster';
import { nativeAppPeerProbe } from '../platform/app-peer';
import { pluginDirectory } from '../platform/paths';
import { pinPeerHelper } from '../platform/peer-helper-integrity';
import { packagedPeerHelperSha256 } from '../platform/peer-helper-pin';
import { validate } from '../schemas';
import { packagedControlHookSha256 } from './control-hook-pin';
import {
  desktopWorker,
  processes,
  terminalWorker,
  type HookSender,
} from './workers';

/** Proves who is on the other end of a connection, or rejects. */
export type SenderCheck = (
  socket: Socket,
  provider: WindowProvider,
  terminal?: boolean,
) => Promise<HookSender>;

/**
 * Accepts only DeckShep's own hook, started by the desktop app's agent or by one
 * in a terminal. macOS names the process on the connection, so nothing in the
 * message counts.
 *
 * It cannot tell a hook that the app ran from one that the app's agent ran in a
 * shell. That agent could show a request of its own, but the answer would only
 * reach its own shell, never the app.
 */
export function nativeSenderCheck({
  bin = path.join(pluginDirectory, 'bin'),
  hook = path.join(bin, 'deckshep-mac-control-hook'),
  peerHash = packagedPeerHelperSha256,
  hookHash = packagedControlHookSha256,
  list = processes,
} = {}): SenderCheck {
  const helper = path.join(bin, 'herdr-app-peer');
  return async (socket, provider, terminal) => {
    const unchanged = [
      pinPeerHelper(helper, peerHash),
      pinPeerHelper(hook, hookHash),
    ];
    const peer = validate(
      'herdrAppPeer',
      await nativeAppPeerProbe(helper)(socket),
    );
    const facts = await list();
    const found = (terminal ? terminalWorker : desktopWorker)(
      provider,
      peer.pid,
      facts,
    );
    if (
      peer.executable !== hook ||
      peer.uid !== process.getuid?.() ||
      facts.get(peer.pid)?.start !== peer.startSeconds ||
      !found
    )
      throw Error('Hook unverified');
    for (const check of unchanged) check();
    return found;
  };
}
