import path from 'node:path';
import { clean } from '../../domain/labels';
import type { WindowProvider } from '../../domain/window-roster';
import { activityFor, type DesktopReport } from './desktop-status';

export interface DesktopChat {
  id: string;
  /** The chat's title, or its folder's name. */
  label: string;
  /** The name of the chat's folder, without its path. */
  folder: string;
  activeAt: number;
  /** A validated ChatGPT path, never a local Codex session. */
  workRoute?: string;
  /** When the app last recorded this chat coming into view. */
  shownAt?: number;
}
export interface ChatList {
  chats: DesktopChat[];
  /** The chat the app last reported on screen, null for another of its views,
   * or undefined when the app does not say. */
  shown?: string | null;
  /** The same for any chat, if the app records that. It records nothing for a chat that is on screen already. */
  shownAt?: number;
}
/** One app's unarchived local chats. Rejects when its records cannot be read. */
export interface ChatReader {
  list(work?: WorkVisits): Promise<ChatList>;
}
export interface WorkVisits {
  now: number;
  previous?: ChatList;
}
export const folderName = (folder: string) =>
  clean(path.basename(folder)).slice(0, 64);
export const chatLabel = (title: string | null | undefined, folder: string) =>
  clean(title).trim().slice(0, 64) || folderName(folder);

/** The apps' own links to one chat. */
export const chatLinks: Record<WindowProvider, string> = {
  claude: 'claude://code/continue?session=',
  codex: 'codex://threads/',
};
/** A chat without recent activity has no key. */
const RECENT_MS = 24 * 60 * 60 * 1000;
/** A chat that is busy or waiting keeps its key, however old it is. */
const current = new Set(['working', 'question', 'approval']);
export const chatsWithKeys = (
  { chats }: ChatList,
  reports: DesktopReport[],
  now: number,
): DesktopChat[] =>
  chats.filter(
    ({ id, activeAt }) =>
      now - activeAt < RECENT_MS ||
      current.has(activityFor(reports, id).status.state),
  );

/** How long an app has to record the chat that a press brought into view. */
const SETTLE_MS = 1000;
/** Chats recorded this close together came into view together. */
const TOGETHER_MS = 500;
/** An app that comes forward later than this did not do so for the press. */
const PRESS_MS = 4000;
interface Opened {
  id: string;
  at: number;
  /** The chat that was on screen until then. */
  before?: string | null;
}
/** Which chat each app shows, from its records and the presses on the deck. */
export class ShownChats {
  /** The chat last opened from the deck in each app. */
  readonly #opened = new Map<WindowProvider, Opened & { settled?: boolean }>();
  constructor(private readonly now: () => number) {}

  opened(provider: WindowProvider, chat: Opened): void {
    this.#opened.set(provider, chat);
  }
  /** Claude records a chat when it comes into view, not when it is selected.
   * Chats side by side can be recorded at once, in any order. A chat that is on
   * screen already is not recorded when a press opens it: if Claude came forward
   * and recorded no other chat since, it shows the one that was opened. */
  shown(provider: WindowProvider, front: boolean, list?: ChatList) {
    const opened = this.#opened.get(provider);
    if (!opened || list?.shownAt === undefined) return list?.shown;
    const own = list.chats.find(({ id }) => id === opened.id)?.shownAt ?? 0;
    if (list.shownAt >= opened.at)
      return own >= opened.at && list.shownAt - own < TOGETHER_MS
        ? opened.id
        : list.shown;
    const age = this.now() - opened.at;
    if (front && age >= SETTLE_MS && age <= PRESS_MS) opened.settled = true;
    const known = opened.settled ? opened.id : opened.before;
    return list.chats.some(({ id }) => id === known) ? known : list.shown;
  }
  /** The chat last opened from the deck or sent a message, whichever is newer. */
  lastUsed(provider: WindowProvider, chats: DesktopChat[]): string | undefined {
    const latest = chats.toSorted((a, b) => b.activeAt - a.activeAt).at(0);
    const opened = this.#opened.get(provider);
    return latest &&
      opened &&
      opened.at >= latest.activeAt &&
      chats.some(({ id }) => id === opened.id)
      ? opened.id
      : latest?.id;
  }
}
