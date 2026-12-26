// Who does which part of a shared chat's checklist: a teammate takes one on, so two people don't do the same, and says when it is
// done. An entry holds a person, a time and which line it is, never the line's words. docs/design/agent-shared-chats.md
import { hash32 } from "../skillHints";
import { isPerson, type Person, type Row, type SharedChat, standText, TOKEN, whole } from "./shared";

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

/** A teammate who does or did a line of the person's own checklist, was asked for it, or can't do it. `chat` is the shared chat it is about. */
export interface Helper { name: string; is: Part["is"] | "asked" | "no"; chat: string }
/** What is said of a line, the first of these when several shared chats have it. */
const FIRST = ["on", "done", "asked", "no"] as const;
/** Who does which line of the person's own checklist, by the line as it stands there. A line that is done needs nobody. */
export function helpersOf(todo: readonly { text: string; status: string }[], chats: readonly string[], who: (chat: string, text: string) => Omit<Helper, "chat"> | undefined): Map<string, Helper> {
  const out = new Map<string, Helper>();
  for (const { text, status } of todo) {
    if (status === "done") continue;
    const words = standText(text), found = words ? chats.flatMap((chat) => { const at = who(chat, words); return at ? [{ ...at, chat }] : []; }) : [];
    const at = found.sort((a, b) => FIRST.indexOf(a.is) - FIRST.indexOf(b.is))[0];
    if (at) out.set(text, at);
  }
  return out;
}
/** What the person can send their agent about it. For a plan that waits for its start it must not read as a go-ahead. */
export const leaveIt = (text: string, name: string, where: "list" | "plan" | "draft" = "list"): string => where === "draft"
  ? `${name} is doing “${standText(text)}”. Take that step out of the plan and show me the plan again. Don't start it yet.`
  : `${name} is doing “${standText(text)}” ${where === "plan" ? "in the plan" : "on the checklist"}. Leave that part to ${name} and go on with the rest.`;

/** What one person's device clears: the parts they took of chats that are no longer shared. */
export const staleParts = (rows: readonly Row[], chats: readonly SharedChat[], me: string): string[] => {
  const listed = new Set(chats.map((c) => c.id));
  return rows.filter((r) => r.by === me && checkPart(r.id, r.value) === null && !listed.has(chatOf(r.id))).map((r) => r.id);
};
export const partsIn = (rows: readonly { id: string }[], chat: string): string[] => rows.filter((r) => r.id.startsWith(`${chat}-`)).map((r) => r.id);
