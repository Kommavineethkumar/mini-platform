// Whether the chat behind a share is being worked on now, for owners who chose to show it: working, waiting for its owner, or
// finished, and when. No words, no steps, no tool. One small entry per shared chat, kept by its owner's own device.
// docs/design/agent-shared-chats.md
import { isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

export const NOW_ROOM = "chat-now";
/** A device says again that it is still working this often, and one that has said nothing for longer than `QUIET_MS` is not believed. */
export const AGAIN_MS = 4 * 60 * 1000;
export const QUIET_MS = 10 * 60 * 1000;
/** How long "finished" is worth keeping. */
export const FINISHED_MS = 14 * 24 * 60 * 60 * 1000;
const LATEST = 7_258_118_400_000;

export type DoingState = "working" | "waiting" | "finished";
export interface Doing { v: 1; id: string; by: Person; at: number; is: DoingState }

/** Nothing when `value` says how the shared chat `id` is doing, otherwise what is wrong (for the SDK, never for the screen). */
export function checkDoing(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a state";
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || v.id !== id || !TOKEN.test(id) || !Object.keys(v).every((k) => ["v", "id", "by", "at", "is"].includes(k))) return "not a state";
  if (!isPerson(v.by) || !whole(v.at, 1, LATEST)) return "no one said it";
  return v.is === "working" || v.is === "waiting" || v.is === "finished" ? null : "not a state";
}

const stamp = (r: Row) => r.at > 0 && !r.pending ? r.at : (r.value as Doing).at;
/** How each shared chat is doing, by its id. Only its owner's word counts, and only while it is fresh. */
export function doingOf(rows: readonly Row[], chats: readonly SharedChat[], now = Date.now()): Map<string, { is: DoingState; at: number }> {
  const said = new Map(rows.map((r) => [r.id, r])), out = new Map<string, { is: DoingState; at: number }>();
  for (const chat of chats) {
    const row = said.get(chat.id);
    if (!row || row.by !== chat.by.id || checkDoing(row.id, row.value) !== null) continue;
    const { is, by } = row.value as Doing, at = stamp(row);
    if (by.id !== row.by) continue;
    // Finished before this copy was made says nothing the copy doesn't.
    if (is === "finished" ? at > chat.updatedAt && now - at < FINISHED_MS : now - at < QUIET_MS) out.set(chat.id, { is, at });
  }
  return out;
}

/** What one person's device clears: what it said of chats that are no longer shared, and what is too old to show. */
export const staleDoing = (rows: readonly Row[], chats: readonly SharedChat[], me: string, now = Date.now()): string[] => {
  const listed = new Set(chats.map((c) => c.id));
  return rows.filter((r) => r.by === me && (!listed.has(r.id) || now - stamp(r) >= FINISHED_MS)).map((r) => r.id);
};
