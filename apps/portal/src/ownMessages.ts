// What a person keeps for themselves about messages (docs/PORTAL_API.md, "Send later", "Save a message"): ones that go out at a time,
// and ones they saved, with a reminder or without. How each reads, and which times are offered. Pure.
import { itemsWords, previewText, splitItems, type Names } from "@mini/sdk/conversations";
import { parseMessage, type Message } from "@mini/types";
import { atText, fieldTime } from "./polls";

/** A message that waits for its time. It is no message yet: nobody else knows of it. */
export interface Later { id: string; conversation: string; body: string; subject?: string; replyTo?: string; sendAt: number; /** Why it did not go. It waits for its writer then. */ failed?: string }
/** A message this person saved. Without `message` it was taken back, or they can no longer read it. */
export interface Saved { id: string; conversation: string; savedAt: number; remindAt?: number; remindedAt?: number; message?: Message }

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
const text = (x: unknown): string | undefined => (typeof x === "string" && x ? x : undefined);
export function parseLater(raw: unknown): Later | null {
  const r = raw as Record<string, unknown> | null, id = text(r?.id), conversation = text(r?.conversation), body = text(r?.body), sendAt = num(r?.sendAt);
  if (!r || !id || !conversation || !body || sendAt === undefined) return null;
  const subject = text(r.subject), replyTo = text(r.replyTo), failed = text(r.failed);
  return { id, conversation, body, sendAt, ...(subject ? { subject } : {}), ...(replyTo ? { replyTo } : {}), ...(failed ? { failed } : {}) };
}
export function parseSaved(raw: unknown): Saved | null {
  const r = raw as Record<string, unknown> | null, id = text(r?.id), conversation = text(r?.conversation), savedAt = num(r?.savedAt);
  if (!r || !id || !conversation || savedAt === undefined) return null;
  const remindAt = num(r.remindAt), remindedAt = num(r.remindedAt), message = parseMessage(r.message);
  return { id, conversation, savedAt, ...(remindAt !== undefined ? { remindAt } : {}), ...(remindedAt !== undefined ? { remindedAt } : {}), ...(message ? { message } : {}) };
}

/** Those that did not go first, since they need their writer; then the next to go. */
export const inOrder = (list: readonly Later[]): Later[] => [...list].sort((a, b) => Number(!!b.failed) - Number(!!a.failed) || a.sendAt - b.sendAt);

export interface TimeOption { id: string; label: string; at: number }
const MINUTE = 60_000, FIVE = 5 * MINUTE, YEAR = 365 * 86_400_000;
/** The times worth one press, from now: soon, this evening, the next morning, and the start of the week. */
export function timesFrom(now: number): TimeOption[] {
  const d = new Date(now), at = (days: number, hour: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime();
  const monday = (8 - d.getDay()) % 7 || 7;
  return [
    { id: "hour", label: "In an hour", at: Math.ceil((now + 60 * MINUTE) / FIVE) * FIVE },
    ...(d.getHours() < 8 ? [{ id: "morning", label: "This morning", at: at(0, 9) }] : []),
    ...(d.getHours() >= 8 && d.getHours() < 17 ? [{ id: "evening", label: "This evening", at: at(0, 18) }] : []),
    { id: "tomorrow", label: "Tomorrow morning", at: at(1, 9) },
    ...(monday > 1 ? [{ id: "monday", label: "Monday morning", at: at(monday, 9) }] : []),
  ];
}
/** The time in a "Day and time" field, or what is wrong with it. */
export function timeOf(field: string, now: number): { at: number } | { wrong: string } {
  const at = field ? new Date(field).getTime() : NaN;
  if (!Number.isFinite(at)) return { wrong: "Choose a day and a time." };
  if (at < now + MINUTE) return { wrong: "Choose a time that is still to come." };
  return at > now + YEAR ? { wrong: "Choose a time within a year." } : { at };
}
/** What a "Day and time" field starts at: tomorrow at nine, a time the person then moves. */
export const firstPick = (now: number): string => fieldTime(timesFrom(now).find((t) => t.id === "tomorrow")!.at);

/** A body in one line, as its writer reads it. */
export function lineOf(body: string, names: Names, chars = 160): string {
  const { text: words, items } = splitItems(body);
  return previewText(words || itemsWords(items), names, chars);
}

/** The line over the message box for what waits in this conversation. */
export function waitingLine(list: readonly Later[], names: Names, now: number): { failed: boolean; lead: string; words: string } | null {
  const [first, ...rest] = inOrder(list);
  if (!first) return null;
  if (first.failed) return { failed: true, lead: list.filter((x) => x.failed).length > 1 ? "Some messages were not sent." : "A message was not sent.", words: lineOf(first.body, names) };
  return rest.length
    ? { failed: false, lead: `${rest.length + 1} messages go out later, the next ${atText(first.sendAt, now)}`, words: "" }
    : { failed: false, lead: `Goes out ${atText(first.sendAt, now)}`, words: lineOf(first.body, names) };
}

/** "Comes back tomorrow at 9:00 AM"; empty without a reminder. */
export const remindText = (s: Pick<Saved, "remindAt" | "remindedAt">, now: number): string =>
  s.remindAt !== undefined ? `Reminds you ${atText(s.remindAt, now)}` : s.remindedAt !== undefined ? `Reminded you ${atText(s.remindedAt, now)}` : "";
