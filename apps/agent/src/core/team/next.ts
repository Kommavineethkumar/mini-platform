// Where a shared chat went: a teammate went on with it in a chat of their own, shared that one too, and chose to say so. One small
// entry per shared chat that follows another, kept by the one who shared it. No words of either chat. docs/design/agent-shared-chats.md
import type { ConvItem } from "../types";
import { isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

export const NEXT_ROOM = "chat-next";
const LATEST = 7_258_118_400_000;
/** What marks the chip of a teammate's shared chat (carry.ts). */
export const SHARED_REF = "shared:";

/** `id` is the shared chat that goes on from the shared chat `after`. */
export interface Next { v: 1; id: string; after: string; by: Person; at: number }

/** Nothing when `value` says what the shared chat `id` goes on from, otherwise what is wrong (for the SDK, never for the screen). */
export function checkNext(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a link";
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || v.id !== id || !TOKEN.test(id) || !Object.keys(v).every((k) => ["v", "id", "after", "by", "at"].includes(k))) return "not a link";
  if (typeof v.after !== "string" || !TOKEN.test(v.after) || v.after === id) return "no chat before it";
  return isPerson(v.by) && whole(v.at, 1, LATEST) ? null : "no one said it";
}

export interface Trail { /** The shared chat each one goes on from, by its id. */ from: Map<string, SharedChat>; /** The shared chats that go on from each one, newest first. */ on: Map<string, { chat: SharedChat; at: number }[]> }
export const NO_TRAIL: Trail = { from: new Map(), on: new Map() };

/** Only the word of the one who shared the later chat counts, and only while both chats are on the list. */
export function trailOf(rows: readonly Row[], chats: readonly SharedChat[]): Trail {
  const byId = new Map(chats.map((c) => [c.id, c])), from: Trail["from"] = new Map(), on: Trail["on"] = new Map();
  for (const row of rows) {
    const chat = byId.get(row.id);
    if (!chat || row.by !== chat.by.id || checkNext(row.id, row.value) !== null) continue;
    const { after, by, at } = row.value as Next, before = byId.get(after);
    if (!before || by.id !== row.by) continue;
    from.set(chat.id, before);
    on.set(after, [...(on.get(after) ?? []), { chat, at: row.at > 0 && !row.pending ? row.at : at }]);
  }
  for (const all of on.values()) all.sort((a, b) => b.at - a.at || (a.chat.id < b.chat.id ? -1 : 1));
  return { from, on };
}

/** The shared chat one of the person's own chats was started from: the chip its first message carried. One about several goes on from none. */
export function startedFrom(items: readonly ConvItem[] | undefined): string | undefined {
  const first = items?.find((i): i is Extract<ConvItem, { kind: "user" }> => i.kind === "user");
  const chips = first?.attachments?.filter((a) => a.kind === "chat" && a.refId?.startsWith(SHARED_REF)) ?? [];
  const id = chips.length === 1 ? chips[0]?.refId?.slice(SHARED_REF.length) : undefined;
  return id && TOKEN.test(id) ? id : undefined;
}

/** What one person's device clears: what it said of chats that are no longer shared, or that went on from one that is gone. */
export const staleNext = (rows: readonly Row[], chats: readonly SharedChat[], me: string): string[] => {
  const listed = new Set(chats.map((c) => c.id));
  return rows.filter((r) => r.by === me && (!listed.has(r.id) || !listed.has((r.value as Partial<Next> | null)?.after ?? ""))).map((r) => r.id);
};
