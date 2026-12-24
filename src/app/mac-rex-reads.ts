import type { AgentSnapshot } from '../domain/types';
import { decodeSnapshot } from '../terminals/rex/viewport';
import { footerId } from '../agents/codex/daemon';
import { composerSnapshot } from '../agents/codex/native-input';
import type { Bridge } from './session';

// A failed branch must not leave native reads running into the next look.
export async function together<T extends readonly unknown[]>(...reads: T) {
  await Promise.allSettled(reads);
  return Promise.all(reads);
}

export class MacRexReads {
  #running = 0;
  #waiting: (() => void)[] = [];
  readonly together = together;
  #copying: Promise<unknown> = Promise.resolve();

  /** The clipboard helper refuses a second copy while one is running. */
  copy<T>(read: () => Promise<T>): Promise<T> {
    const next = this.#copying.then(() => {
      this.bridge.checkSource?.();
      return read();
    });
    this.#copying = next.catch(() => {});
    return next;
  }

  constructor(private readonly bridge: Bridge) {}

  async run<T>(read: () => Promise<T>) {
    if (this.#running < 3) this.#running++;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    try {
      this.bridge.checkSource?.();
      return await read();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running--;
    }
  }

  async topology(client: string) {
    const inspect = async () => {
      const { sessions } = await this.bridge.run(['ls', '--json']);
      if (!Array.isArray(sessions)) throw Error('Incomplete Rex session list');
      return together(
        ...sessions.map(async ({ session_id: id }) => {
          if (typeof id !== 'string' || !id) throw Error('Invalid Rex session');
          const view = await this.bridge.run([
            'session',
            'inspect',
            id,
            '--json',
          ]);
          if (!Array.isArray(view?.windows))
            throw Error('Incomplete Rex window list');
          return { session_id: id, view };
        }),
      );
    };
    const [block, sessions] = await together(
      this.bridge.readVisible(client),
      inspect(),
    );
    return { block, sessions };
  }

  async #frame(agent: AgentSnapshot) {
    // One reply holds the screen and the cursor, so they cannot be torn. A
    // resize between the two reads moves the rows, and the checks below refuse.
    const [reply, size] = await together(
      this.bridge.run([
        'block',
        'call',
        '-s',
        agent.session,
        '-b',
        agent.block,
        'format',
        JSON.stringify({ format: 'vt', extra_cursor: true, max_bytes: 960000 }),
      ]),
      this.bridge.method(agent, 'size'),
    );
    const frame =
      !reply?.id &&
      typeof reply?.content === 'string' &&
      Number.isInteger(size?.rows) &&
      decodeSnapshot(reply.content, size.rows);
    if (!frame) throw Error('Composer cursor unavailable');
    const { text, cursor } = frame;
    const id = footerId(text, cursor.row);
    const lines = text.split('\n');
    let starts = 0;
    for (let row = cursor.row - 1; row >= 0; row--) {
      if (!lines[row].trim()) break;
      if (/^\s{0,4}› /.test(lines[row]) && cursor.row - row <= 16) starts++;
    }
    if (starts !== 1) throw Error('Native composer not visible');
    return { text, cursor, id };
  }

  /** The chat ID alone. Any draft may be in the message box. */
  async identity(agent: AgentSnapshot) {
    return (await this.#frame(agent)).id;
  }

  async composer(agent: AgentSnapshot) {
    const { text, cursor, id } = await this.#frame(agent);
    return composerSnapshot(text, cursor, id);
  }
}
