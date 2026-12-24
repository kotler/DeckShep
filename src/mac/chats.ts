import path from 'node:path';
import { clean } from '../domain/labels';

export interface DesktopChat {
  id: string;
  /** The chat's title, or its folder's name. */
  label: string;
  /** The name of the chat's folder, without its path. */
  folder: string;
  activeAt: number;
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
  list(): Promise<ChatList>;
}
export const folderName = (folder: string) =>
  clean(path.basename(folder)).slice(0, 64);
export const chatLabel = (title: string | null | undefined, folder: string) =>
  clean(title).trim().slice(0, 64) || folderName(folder);
