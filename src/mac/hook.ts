import type { WindowProvider } from '../domain/window-roster';
import { parse } from '../schemas';
import { recordDesktopHook } from './status';

const MAX_INPUT = 4e6;
/**
 * Each provider has one installed hook command. It records a desktop chat's
 * status here. Only the Rex integration's own events, from any other agent, go
 * on to `forward`.
 */
export async function runDesktopHook(
  provider: WindowProvider,
  input: AsyncIterable<Uint8Array>,
  rexEvents: readonly string[],
  forward: (input: AsyncIterable<Uint8Array>) => Promise<void>,
  record = recordDesktopHook,
): Promise<void> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of input) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > MAX_INPUT) break;
  }
  const raw = Buffer.concat(chunks);
  try {
    if (await record(provider, raw)) return;
  } catch {
    // Without proof that a desktop app sent it, the event goes on as before.
  }
  let name: string | undefined;
  try {
    name = parse('claudePayload', raw).hook_event_name;
  } catch {
    // The Rex integration decides what an unreadable event means.
  }
  if (name !== undefined && !rexEvents.includes(name)) return;
  await forward(
    (async function* () {
      yield raw;
    })(),
  );
}
