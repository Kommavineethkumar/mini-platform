// Who wants to hear when a shared chat is updated. An entry holds a person, a time and which chat, and none of its words. The
// owner's Mini tells these people once an update is saved. docs/design/agent-shared-chats.md
import { hash32 } from "../skillHints";
import { isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

export const WATCH_ROOM = "chat-watch";
/** So many are told of one update, those who asked first. */
export const MAX_TOLD = 20;
const LATEST = 7_258_118_400_000;

/** `id` is the shared chat's id, a dash and a mark of the person. */
export interface Watch { v: 1; id: string; by: Person; at: number }
export const watchId = (chat: string, who: string): string => `${chat}-${hash32(who).toString(36)}${who.length.toString(36)}`;
const chatOf = (id: string) => id.slice(0, id.indexOf("-"));

/** Nothing when `value` says who follows a chat, otherwise what is wrong (for the SDK, never for the screen). */
export function checkWatch(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "nobody follows";
  const v = value as Record<string, unknown>, chat = id.slice(0, Math.max(id.indexOf("-"), 0));
  if (v.v !== 1 || v.id !== id || !TOKEN.test(chat) || !Object.keys(v).every((k) => ["v", "id", "by", "at"].includes(k))) return "nobody follows";
  return isPerson(v.by) && whole(v.at, 1, LATEST) && watchId(chat, v.by.id) === id ? null : "no one asked for it";
}

/** Who follows which chat, by the chat's id, those who asked first in front. Only a person's own word counts, and never the owner's. */
export function watchersOf(rows: readonly Row[], chats: readonly SharedChat[]): Map<string, Watch[]> {
  const owners = new Map(chats.map((c) => [c.id, c.by.id])), out = new Map<string, Watch[]>();
  for (const row of rows) {
    if (checkWatch(row.id, row.value) !== null) continue;
    const watch = row.value as Watch, chat = chatOf(row.id), owner = owners.get(chat);
    if (owner === undefined || owner === row.by || watch.by.id !== row.by) continue;
    out.set(chat, [...out.get(chat) ?? [], { ...watch, at: row.at > 0 && !row.pending ? row.at : watch.at }]);
  }
  for (const all of out.values()) all.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return out;
}

/** What one person's device clears: what they followed that is no longer shared, or is their own by now. */
export const staleWatches = (rows: readonly Row[], chats: readonly SharedChat[], me: string): string[] => {
  const others = new Set(chats.flatMap((c) => c.by.id === me ? [] : [c.id]));
  return rows.filter((r) => r.by === me && checkWatch(r.id, r.value) === null && !others.has(chatOf(r.id))).map((r) => r.id);
};
export const watchesIn = (rows: readonly { id: string }[], chat: string): string[] => rows.filter((r) => r.id.startsWith(`${chat}-`)).map((r) => r.id);
