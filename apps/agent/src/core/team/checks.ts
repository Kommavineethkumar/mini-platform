// What teammates say about an answer in a shared chat: that it is right, or what is wrong with it. An answer is known by a mark of its
// words, so one that reads another way after an update starts unchecked. A correction is a person's words, never an instruction to
// anyone's agent. docs/design/agent-shared-chats.md
import { hash32 } from "../skillHints";
import { cleanText, isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

/** The checks of every shared chat of a team, one entry each: `c<token>`. */
export const CHECKS_ROOM = "chat-checks";
export const WRONG_CHARS = 1000;
/** The most answers one person has checked in one chat. */
export const CHECKS_EACH = 100;
const LATEST = 7_258_118_400_000;
const MARK = /^[a-z0-9]{2,16}$/;

export interface Check { v: 1; id: string; chat: string; /** Which answer, by its words. */ on: string; by: Person; at: number; is: "right" | "wrong"; /** What is wrong. Only with "wrong". */ text?: string; /** The suggestion that took it to the chat's owner. */ tip?: string }
/** The checks of one chat, by the answer's mark, oldest first. */
export type Checks = ReadonlyMap<string, readonly Check[]>;
export const NO_CHECKS: Checks = new Map();
export const answerMark = (text: string): string => `${hash32(text).toString(36)}${text.length.toString(36)}`;

/** Nothing when `value` is a check, otherwise what is wrong (for the SDK, never for the screen). */
export function checkCheck(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a check";
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || v.id !== id || !id.startsWith("c") || !TOKEN.test(id.slice(1)) || !Object.keys(v).every((k) => ["v", "id", "chat", "on", "by", "at", "is", "text", "tip"].includes(k))) return "not a check";
  if (typeof v.chat !== "string" || !TOKEN.test(v.chat) || typeof v.on !== "string" || !MARK.test(v.on)) return "no answer";
  if (!isPerson(v.by) || !whole(v.at, 1, LATEST)) return "no one checked it";
  if (v.is === "right") return v.text === undefined && v.tip === undefined ? null : "text not allowed";
  if (v.is !== "wrong") return "neither right nor wrong";
  if (v.tip !== undefined && (typeof v.tip !== "string" || !v.tip.startsWith("t") || !TOKEN.test(v.tip.slice(1)))) return "not a suggestion";
  return typeof v.text === "string" && v.text !== "" && v.text.length <= WRONG_CHARS && cleanText(v.text) === v.text ? null : "text not allowed";
}

/** What to show for each shared chat, by the chat's id. Only a person's own word counts, and their newest about an answer. */
export function checksOf(rows: readonly Row[], chats: readonly Pick<SharedChat, "id">[]): Map<string, Checks> {
  const listed = new Set(chats.map((c) => c.id)), newest = new Map<string, Check>();
  const all = rows.filter((r) => checkCheck(r.id, r.value) === null && (r.value as Check).by.id === r.by && listed.has((r.value as Check).chat))
    .map((r) => ({ ...(r.value as Check), at: r.at > 0 && !r.pending ? r.at : (r.value as Check).at })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  for (const check of all) newest.set(`${check.chat}\n${check.on}\n${check.by.id}`, check);
  const out = new Map<string, Map<string, Check[]>>();
  for (const check of all) {
    if (newest.get(`${check.chat}\n${check.on}\n${check.by.id}`) !== check) continue;
    const of = out.get(check.chat) ?? new Map<string, Check[]>();
    out.set(check.chat, of.set(check.on, [...(of.get(check.on) ?? []), check]));
  }
  return out;
}

/** The words for a list of names: "Ben", "Ben and Cy", "Ben, Cy and Dee". */
export const namesOf = (names: readonly string[]): string => names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** One line under the answer for an agent that reads the chat, or nothing. */
export function checkWords(checks: readonly Check[] | undefined): string {
  const right = (checks ?? []).filter((c) => c.is === "right").map((c) => c.by.name), wrong = (checks ?? []).filter((c) => c.is === "wrong");
  return [right.length ? `${namesOf(right)} checked this answer and found it right.` : "", ...wrong.map((c) => `${c.by.name} says this answer isn't right: ${(c.text ?? "").replace(/\s+/g, " ")}`)].filter(Boolean).map((line) => `[${line}]`).join("\n");
}

/** How an answer begins, without its marks, to say which one is meant: its first line, and the next one after a very short one. */
export function startOf(answer: string, max = 80): string {
  let flat = "";
  for (const line of answer.split("\n")) {
    const words = line.replace(/^\s*(#+|>|[-*]|\d+[.)]|```.*)\s*(?=\s|$)/, "").replace(/\*+|`+|~~/g, "").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
    if (words) flat = flat ? `${flat} ${words}` : words;
    if (flat.length >= 20) break;
  }
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1), space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\ud800-\udbff]$/, "").replace(/[\s,;:.]+$/, "")}…`;
}
/** What the owner can send their agent about it: which answer, and what is wrong with it. */
export const correction = (answer: string, text: string): string => { const first = startOf(answer); return first ? `Your answer that begins “${first}” isn't right. ${text}` : `One of your answers isn't right. ${text}`; };

/** What one person's device clears: what they said about chats that are no longer shared, and what a newer word of theirs took the place of. */
export function staleChecks(rows: readonly Row[], chats: readonly Pick<SharedChat, "id">[], me: string): string[] {
  const kept = new Set([...checksOf(rows, chats).values()].flatMap((of) => [...of.values()].flat().map((c) => c.id)));
  return rows.filter((r) => r.by === me && checkCheck(r.id, r.value) === null && !kept.has(r.id)).map((r) => r.id);
}
export const checksIn = (rows: readonly { id: string; value: unknown }[], chat: string): string[] => rows.filter((r) => (r.value as { chat?: unknown } | null)?.chat === chat).map((r) => r.id);
