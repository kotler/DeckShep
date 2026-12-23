import fs from 'node:fs';
import path from 'node:path';
import { ownedDirectory, runtimeDir } from './files';
import { providerHome } from './providers';

/** Reports when a hook or Claude's session registry writes new activity. The
 * regular poll stays authoritative, so a folder that cannot be watched only
 * makes updates slower. Call `check` with each poll to pick up new folders. */
export class ActivityWatch {
  #watchers = new Map<string, { inode: number; watcher: fs.FSWatcher }>();
  constructor(private readonly changed: () => void) {}
  check(): void {
    const wanted = new Set<string>();
    try {
      const root = runtimeDir();
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      ownedDirectory(root, true);
      wanted.add(root);
      // Each desktop app instance reports in a folder of its own.
      for (const entry of fs.readdirSync(root, { withFileTypes: true }))
        if (entry.isDirectory() && entry.name.startsWith('desktop-'))
          wanted.add(path.join(root, entry.name));
    } catch {
      // The poll reports an unavailable runtime directory.
    }
    wanted.add(path.join(providerHome('claude'), 'sessions'));
    for (const dir of this.#watchers.keys())
      if (!wanted.has(dir)) this.#drop(dir);
    for (const dir of wanted) this.#watch(dir);
  }
  close(): void {
    for (const dir of this.#watchers.keys()) this.#drop(dir);
  }
  #drop(dir: string): void {
    this.#watchers.get(dir)?.watcher.close();
    this.#watchers.delete(dir);
  }
  #watch(dir: string): void {
    try {
      const inode = fs.statSync(dir).ino;
      if (this.#watchers.get(dir)?.inode === inode) return;
      this.#drop(dir);
      const watcher = fs.watch(dir, { persistent: false }, (_event, name) => {
        // Linux names the folder itself when it is removed or moved. Its inode
        // number can be reused at once, so it cannot reveal a replacement.
        const gone = name === path.basename(dir);
        if (gone) this.#drop(dir);
        if (gone || name?.startsWith('desktop-')) this.check();
        this.changed();
      });
      watcher.on('error', () => this.#drop(dir));
      this.#watchers.set(dir, { inode, watcher });
    } catch {
      this.#drop(dir);
    }
  }
}
