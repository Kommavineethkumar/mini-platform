// What teammates shared that this person has not looked at, for the page a new chat starts on. It goes by this device's own notes:
// nobody is told what someone has or hasn't read. docs/design/agent-shared-chats.md
import type { SharedChat } from "./shared";

/** Older ones are no news, so someone who just joined isn't met by everything the team ever shared. */
export const NEWS_MS = 14 * 86_400_000;
/** So many are named. More than this are a number and the way to the list. */
export const NEWS_SHOWN = 3;

export type Versions = Readonly<Record<string, number>>;

/** Whether a chat is new to `me`, going by the versions they saw. Their own chats never are. */
export function markOf(chat: SharedChat, seen: Versions, me: string | undefined): "New" | "Updated" | undefined {
  if (chat.by.id === me) return undefined;
  const last = seen[chat.id];
  return last === undefined ? "New" : last < chat.version ? "Updated" : undefined;
}

export interface Fresh { chat: SharedChat; mark: "New" | "Updated" }

/** The new ones in the order of `rows`, without those this version of which was put away. */
export const freshChats = (rows: readonly SharedChat[], seen: Versions, away: Versions, me: string | undefined, now: number): Fresh[] =>
  rows.flatMap((chat) => {
    const mark = markOf(chat, seen, me);
    return !mark || now - chat.updatedAt > NEWS_MS || (away[chat.id] ?? 0) >= chat.version ? [] : [{ chat, mark }];
  });
