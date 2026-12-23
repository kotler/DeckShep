import path from 'node:path';
import { clean } from '../domain/labels';

export interface DesktopChat {
  id: string;
  /** The chat's title, or its folder's name. */
  label: string;
  activeAt: number;
}
export interface ChatList {
  chats: DesktopChat[];
  /** The chat the app reported on screen most recently, if it reports one. */
  shown: string | null;
}
/** One app's unarchived local chats. Rejects when its records cannot be read. */
export interface ChatReader {
  list(): Promise<ChatList>;
}
export const chatLabel = (title: string | null | undefined, folder: string) =>
  (clean(title).trim() || clean(path.basename(folder))).slice(0, 64);
