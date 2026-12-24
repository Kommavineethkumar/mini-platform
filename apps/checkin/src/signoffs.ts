// The release checklist a shared project keeps together: its lines, and what each person says about a line. Both live in the
// project's shared room "signoffs" (this app's own, one for each project). Pure: useSignoffs.ts keeps the room, SignoffList.tsx
// draws it, and the worker reads this device's copy for the widget.
//
// A line and each person's word on it are separate entries, so two people who add or sign at once never write over each other.
// Whose word it is comes from the user id the Portal recorded (`by`), and it has to be the one its own id names: nobody's page
// takes a sign-off that somebody else wrote. A word is given for the line as it then read. Once the line reads otherwise it no
// longer counts, and the page says so.
import type { Signoff } from "./core";
import { dayWords, localDay } from "./days";

export const ROOM = "signoffs";
export const LINE_MAX = 300, WHY_MAX = 200;
const NAME_MAX = 80, ON_MAX = 100;

/** `on`: the milestone. `gone`: taken off the list. It stays a while, so everyone can see who did it and put it back. */
export interface LineValue { kind: "line"; on: string; title: string; name: string; gone?: true }
/** One person's word on a line. `words`: how the line read when they gave it. */
export interface SaidValue { kind: "said"; on: string; line: string; words: string; name: string; say: "signed" | "not_ready"; why?: string }
export type SignValue = LineValue | SaidValue;
export interface SignEntry { id: string; value: SignValue; seq: number; by: string; at: number; pending?: true }

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
/** One line of plain words, never ending in half a character. */
export const oneLine = (s: string, max = LINE_MAX): string => s.replace(/\s+/g, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();

/** The milestone is in the ids, so one milestone's entries can be found without reading the others. */
export const linePrefix = (on: string): string => `l:${on}:`;
/** The time comes first, so lines keep the order they were added in, whatever is changed in them later. */
export const newLineKey = (on: string, now: number, uuid: string = crypto.randomUUID()): string => `${linePrefix(on)}${Math.floor(now).toString(36).padStart(9, "0")}-${uuid}`;
/** One entry for each person and line: two windows of one person meet in it, two people never do. */
export const saidKey = (line: string, by: string): string => `s:${line}~${by}`;

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function signProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.on, ON_MAX) || !text(v.name, NAME_MAX, 0)) return "not part of a checklist";
  if (v.kind === "line") return id.startsWith(linePrefix(v.on)) && text(v.title, LINE_MAX) && (v.gone === undefined || v.gone === true) ? null : "a line needs its words";
  if (v.kind !== "said" || typeof v.line !== "string" || !v.line.startsWith(linePrefix(v.on)) || !id.startsWith(`s:${v.line}~`) || !text(v.words, LINE_MAX)) return "a sign-off needs its line";
  return (v.say === "signed" && v.why === undefined) || (v.say === "not_ready" && (v.why === undefined || text(v.why, WHY_MAX))) ? null : "a sign-off needs what was said";
}

export interface Said {
  key: string; by: string; name: string; mine: boolean; say: "signed" | "not_ready"; why?: string; words: string; at: number;
  /** Given for the line as it reads now. */
  counts: boolean;
  /** Not with the Portal yet, so nobody else can see it. */
  waiting: boolean;
}
export interface Line { id: string; title: string; seq: number; waiting: boolean; said: Said[]; state: "signed" | "not_ready" | "open" }
export interface Removed { id: string; title: string; seq: number; by: string; name: string; mine: boolean; at: number }
export interface Checklist { lines: Line[]; removed: Removed[] }

/** How long a removed line can be put back. */
export const REMOVED_MS = 7 * 86_400_000;

/** One milestone's checklist. `nameOf`: what the project calls a user id, when it knows them. */
export function checklistOf(entries: readonly SignEntry[], on: string, me: string, nameOf: (id: string) => string | undefined, now: number): Checklist {
  const called = (e: SignEntry) => nameOf(e.by) || e.value.name || "Someone";
  const words = new Map<string, Said[]>(), lines: Line[] = [], removed: Removed[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.kind !== "said" || v.on !== on || e.id !== saidKey(v.line, e.by)) continue;
    const list = words.get(v.line) ?? [];
    list.push({ key: e.id, by: e.by, name: called(e), mine: e.by === me, say: v.say, ...(v.why ? { why: v.why } : {}), words: v.words, at: e.at, counts: true, waiting: e.pending === true });
    words.set(v.line, list);
  }
  for (const e of entries) {
    const v = e.value;
    if (v.kind !== "line" || v.on !== on) continue;
    if (v.gone) { if (now - e.at < REMOVED_MS) removed.push({ id: e.id, title: v.title, seq: e.seq, by: e.by, name: called(e), mine: e.by === me, at: e.at }); continue; }
    const said = (words.get(e.id) ?? []).map(s => ({ ...s, counts: oneLine(s.words) === oneLine(v.title) })).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
    const now1 = said.filter(s => s.counts);
    lines.push({ id: e.id, title: v.title, seq: e.seq, waiting: e.pending === true, said,
      state: now1.some(s => s.say === "not_ready") ? "not_ready" : now1.some(s => s.say === "signed" && !s.waiting) ? "signed" : "open" });
  }
  lines.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  removed.sort((a, b) => b.at - a.at);
  return { lines, removed };
}

const listed = (names: string[]): string => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** The checklist as readiness, the list of what is in the way and the release snapshot read it: with names, never "You". */
export function asSignoffs(lines: readonly Line[]): Signoff[] {
  return lines.map(l => {
    const signed = l.said.filter(s => s.counts && s.say === "signed" && !s.waiting), against = l.said.filter(s => s.counts && s.say === "not_ready");
    if (l.state === "signed") return { id: l.id, title: l.title, reviewedAt: Math.max(...signed.map(s => s.at)), reviewer: listed(signed.map(s => s.name)) };
    const waits = against.length ? against.map(s => `${s.name} says it is not ready${s.why ? `: ${s.why}` : ""}`).join("; ")
      : l.said.some(s => !s.counts) ? "Its words changed, so it needs a new sign-off" : undefined;
    return { id: l.id, title: l.title, reviewedAt: null, ...(waits ? { waits } : {}) };
  });
}

/** When something was said: the time today, the day and the time this week, then the date. */
export function signedWhen(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), ago = localDay(now) - localDay(at);
  return ago === 0 ? time : ago > 0 && ago < 7 ? `${dayWords(at, now)} ${time}` : dayWords(at, now);
}
/** "Asha signed", "You said it is not ready: crashes on start", "Ben signed when it read “QA”". */
export function saidWords(s: Said): string {
  const who = s.mine ? "You" : s.name, what = s.say === "signed" ? "signed" : "said it is not ready";
  return `${who} ${what}${s.counts ? "" : ` when it read “${s.words}”`}${s.why ? `: ${s.why}` : ""}`;
}

/** What someone kept on this computer that the shared list does not have, by its words. */
export function notShared(own: readonly { title?: unknown }[], lines: readonly Pick<Line, "title">[]): string[] {
  const have = new Set(lines.map(l => oneLine(l.title).toLowerCase())), out: string[] = [];
  for (const s of own) {
    const title = typeof s?.title === "string" ? oneLine(s.title) : "", k = title.toLowerCase();
    if (title && !have.has(k)) { have.add(k); out.push(title); }
  }
  return out;
}

// ------------------------------------------------------------------ keeping the room from filling up

const DAY = 86_400_000, NEARLY_FULL = 0.9;
/**
 * My own entries that no page shows any more, never anyone else's: my word on a line that is gone for good, and a line I took off
 * once it can no longer be put back. Near the room's limit also what I wrote for milestones that are closed (`open`: those that are not).
 */
export function outdated(entries: readonly SignEntry[], me: string, open: readonly string[] | null, now: number, limit: number): { id: string; seq: number }[] {
  const lines = new Set(entries.filter(e => e.value.kind === "line").map(e => e.id)), full = entries.length >= limit * NEARLY_FULL;
  return entries.filter(e => {
    if (e.by !== me || e.pending) return false;
    const v = e.value, age = now - e.at;
    if (full && open && !open.includes(v.on) && age > 30 * DAY) return true;
    return v.kind === "said" ? !lines.has(v.line) && age > DAY : v.gone === true && age > (full ? DAY : REMOVED_MS);
  }).map(e => ({ id: e.id, seq: e.seq }));
}
