// Who does which part of a shared chat's checklist: a teammate takes one on, so two people don't do the same, and says when it is
// done. An entry holds a person, a time and which line it is, never the line's words. docs/design/agent-shared-chats.md
import { hash32 } from "../skillHints";
import { isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

export const PARTS_ROOM = "chat-parts";
const LATEST = 7_258_118_400_000;
const KEY = /^[a-z0-9]{2,16}$/;

/** `id` is the shared chat's id, a dash and the line's key. */
export interface Part { v: 1; id: string; by: Person; at: number; is: "on" | "done" }
/** The line a part is about. A line that is worded another way after an update is another part. */
export const partId = (chat: string, text: string): string => `${chat}-${hash32(text).toString(36)}${text.length.toString(36)}`;
const chatOf = (id: string) => id.slice(0, id.indexOf("-"));

/** Nothing when `value` says who does a part, otherwise what is wrong (for the SDK, never for the screen). */
export function checkPart(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a part";
  const v = value as Record<string, unknown>, dash = id.indexOf("-");
  if (v.v !== 1 || v.id !== id || dash < 0 || !TOKEN.test(id.slice(0, dash)) || !KEY.test(id.slice(dash + 1)) || !Object.keys(v).every((k) => ["v", "id", "by", "at", "is"].includes(k))) return "not a part";
  if (v.is !== "on" && v.is !== "done") return "neither on it nor done";
  return isPerson(v.by) && whole(v.at, 1, LATEST) ? null : "no one does it";
}

/** Who does what, by the part's id. Only a person's own word counts, and only for a chat a teammate shares: its owner has it already. */
export function partsOf(rows: readonly Row[], chats: readonly SharedChat[]): Map<string, Part> {
  const owners = new Map(chats.map((c) => [c.id, c.by.id])), out = new Map<string, Part>();
  for (const row of rows) {
    if (checkPart(row.id, row.value) !== null) continue;
    const part = row.value as Part, owner = owners.get(chatOf(row.id));
    if (owner === undefined || owner === row.by || part.by.id !== row.by) continue;
    out.set(row.id, { ...part, at: row.at > 0 && !row.pending ? row.at : part.at });
  }
  return out;
}

/** What one person's device clears: the parts they took of chats that are no longer shared. */
export const staleParts = (rows: readonly Row[], chats: readonly SharedChat[], me: string): string[] => {
  const listed = new Set(chats.map((c) => c.id));
  return rows.filter((r) => r.by === me && checkPart(r.id, r.value) === null && !listed.has(chatOf(r.id))).map((r) => r.id);
};
export const partsIn = (rows: readonly { id: string }[], chat: string): string[] => rows.filter((r) => r.id.startsWith(`${chat}-`)).map((r) => r.id);
