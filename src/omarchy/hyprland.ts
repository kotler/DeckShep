import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { parse } from '../schemas';
import { instanceId, stableId, threadReference } from '../schemas/omarchy';
import type { WindowRef } from '../domain/window-roster';
import { exec } from '../platform/exec';
import { ownedDirectory } from './files';

export function command(
  socket: string,
  request: string,
  beforeWrite?: () => void,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const stream = net.createConnection(socket),
      parts: Buffer[] = [];
    let size = 0;
    const fail = () => {
      stream.destroy();
      reject(Error('Desktop unavailable'));
    };
    const deadline = setTimeout(fail, 1200);
    stream.on('close', () => {
      clearTimeout(deadline);
      reject(Error('Desktop disconnected'));
    });
    stream.on('error', fail);
    stream.on('connect', () => {
      try {
        beforeWrite?.();
        stream.write(request);
      } catch {
        fail();
      }
    });
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 2_000_000) fail();
      else parts.push(chunk);
    });
    stream.on('end', () => {
      resolve(Buffer.concat(parts));
      stream.destroy();
    });
  });
}
export class Hyprland {
  instance = '';
  revision = 0;
  generation = 0;
  private events?: net.Socket;
  private pending?: Promise<void>;
  private stopped = false;
  private failedInstance = '';
  private titleRefs = new Map<string, string>();
  constructor(
    private readonly changed: (focusAddress?: string) => void,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly instances = () =>
      exec('/usr/bin/hyprctl', ['-j', 'instances'], { maxBuffer: 32768 }),
  ) {}
  private socket(id: string, name: string): string {
    const base = this.env.XDG_RUNTIME_DIR;
    if (!base || !path.isAbsolute(base) || !instanceId.safeParse(id).success)
      throw Error('Desktop unavailable');
    ownedDirectory(base, true);
    const dir = path.join(base, 'hypr', id);
    ownedDirectory(dir, false);
    const file = path.join(dir, name),
      stat = fs.lstatSync(file);
    if (!stat.isSocket() || stat.uid !== process.getuid?.())
      throw Error('Desktop unavailable');
    return file;
  }
  private async select(): Promise<string> {
    const initial = this.env.HYPRLAND_INSTANCE_SIGNATURE ?? '';
    try {
      if (initial === this.failedInstance) throw Error('Reconnect');
      this.socket(initial, '.socket2.sock');
      return initial;
    } catch {}
    const candidates = parse('omarchyInstances', await this.instances()).filter(
      (row) => row.wl_socket === this.env.WAYLAND_DISPLAY,
    );
    if (candidates.length !== 1) throw Error('Desktop unavailable');
    return candidates[0].instance;
  }
  private async connect(): Promise<void> {
    const instance = await this.select();
    if (this.stopped) throw Error('Desktop disconnected');
    const stream = net.createConnection(this.socket(instance, '.socket2.sock'));
    this.events = stream;
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 131072) {
        stream.destroy();
        return;
      }
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        const at = line.indexOf('>>'),
          name = line.slice(0, at);
        if (
          /^(?:activewindowv2|openwindow|closewindow|movewindowv2?|workspacev2?|focusedmonv2?|monitoraddedv2?|monitorremovedv2?|changegroupactive|windowtitlev2|activespecialv2?|configreloaded)$/.test(
            name,
          )
        ) {
          if (name === 'windowtitlev2') {
            const arg = line.slice(at + 2),
              comma = arg.indexOf(',');
            const address = arg.slice(0, comma).replace(/^0x/, '');
            const title = threadReference(arg.slice(comma + 1));
            if ((this.titleRefs.get(address) ?? '') === title) continue;
            this.titleRefs.set(address, title);
          }
          this.revision++;
          this.changed(
            name === 'activewindowv2' ? line.slice(at + 2) : undefined,
          );
        }
      }
    });
    stream.on('error', () => stream.destroy());
    stream.on('close', () => {
      if (this.events !== stream) return;
      this.events = undefined;
      this.failedInstance = instance;
      this.instance = '';
      this.generation++;
      this.revision++;
      this.changed('');
    });
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => stream.destroy(), 1200);
      stream.once('connect', () => {
        clearTimeout(deadline);
        resolve();
      });
      stream.once('close', () => {
        clearTimeout(deadline);
        reject(Error('Desktop disconnected'));
      });
    });
    if (this.events !== stream || this.stopped)
      throw Error('Desktop disconnected');
    this.failedInstance = '';
    this.instance = instance;
    this.generation++;
  }
  async ready(): Promise<void> {
    if (this.stopped) throw Error('Desktop disconnected');
    if (this.instance && this.events && !this.events.destroyed) return;
    this.pending ??= this.connect().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
  async read(recheck = true): Promise<{
    instance: string;
    revision: number;
    windows: ReturnType<typeof parse<'omarchyClients'>>;
    active: string | null;
  }> {
    await this.ready();
    const instance = this.instance,
      revision = this.revision;
    const socket = this.socket(instance, '.socket.sock');
    const [clients, active] = await Promise.all([
      command(socket, 'j/clients'),
      command(socket, 'j/activewindow'),
    ]);
    const windows = parse('omarchyClients', clients),
      focused = parse('omarchyActive', active);
    if (this.revision !== revision && this.instance === instance && recheck)
      return this.read(false);
    const ids = new Set(windows.map((w) => w.stableId));
    if (
      ids.size !== windows.length ||
      ('stableId' in focused && !ids.has(focused.stableId)) ||
      this.revision !== revision ||
      this.instance !== instance
    )
      throw Error('Desktop changed');
    this.titleRefs = new Map(
      windows.map((w) => [w.address.slice(2), w.title ?? '']),
    );
    return {
      instance,
      revision,
      windows,
      active: 'stableId' in focused ? focused.stableId : null,
    };
  }
  async focus(target: WindowRef, beforeWrite: () => void): Promise<void> {
    if (
      this.instance !== target.instance ||
      target.conversation !== undefined ||
      !stableId.safeParse(target.stableId).success
    )
      throw Error('Window changed');
    const reply = await command(
      this.socket(target.instance, '.socket.sock'),
      '/dispatch hl.dsp.focus({ window = "stableid:' + target.stableId + '" })',
      () => {
        if (
          !this.events ||
          this.events.destroyed ||
          this.instance !== target.instance
        )
          throw Error('Desktop disconnected');
        beforeWrite();
      },
    );
    if (reply.toString().trim() !== 'ok') throw Error('Focus unknown');
  }
  close(): void {
    this.stopped = true;
    this.events?.destroy();
  }
}
