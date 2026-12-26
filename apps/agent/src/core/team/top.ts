// Shared chats a team keeps at the top of its list, so the one everybody asks for doesn't sink under newer ones. An entry holds who
// put it there and when, and no words of the chat. docs/design/agent-shared-chats.md
import { isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

export const TOP_ROOM = "chat-top";
/** With more than this at the top, nothing is. */
export const MAX_TOP = 5;
const LATEST = 7_258_118_400_000;

/** `id` is the shared chat's id. */
export interface Top { v: 1; id: string; by: Person; at: number }

/** Nothing when `value` keeps the shared chat `id` at the top, otherwise what is wrong (for the SDK, never for the screen). */
export function checkTop(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a place at the top";
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || v.id !== id || !TOKEN.test(id) || !Object.keys(v).every((k) => ["v", "id", "by", "at"].includes(k))) return "not a place at the top";
  return isPerson(v.by) && whole(v.at, 1, LATEST) ? null : "no one put it there";
}

/** What is at the top, by the chat's id, the last one put there first. Only a person's own word counts, and only for a chat on the list. */
export function topOf(rows: readonly Row[], chats: readonly SharedChat[]): Map<string, Top> {
  const listed = new Set(chats.map((c) => c.id));
  const all = rows.flatMap((row) => {
    if (!listed.has(row.id) || checkTop(row.id, row.value) !== null) return [];
    const top = row.value as Top;
    return top.by.id === row.by ? [{ ...top, at: row.at > 0 && !row.pending ? row.at : top.at }] : [];
  });
  return new Map(all.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map((t) => [t.id, t]));
}

/** What one person's device clears: what they kept at the top that is no longer shared. */
export const staleTop = (rows: readonly Row[], chats: readonly SharedChat[], me: string): string[] => {
  const listed = new Set(chats.map((c) => c.id));
  return rows.filter((r) => r.by === me && !listed.has(r.id)).map((r) => r.id);
};
