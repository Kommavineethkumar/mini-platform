// Text another app shares with Schedule (the `share.text` intent, or "Send to…" in Mini's launcher): what the New event form opens
// filled in with. The day and the time are looked for in the words with the reader "Type an event" uses (typeEvent.ts); everything
// the words do not say stays as an empty form starts. Nothing is added until the person presses Save in that form. Pure.
import type { Draft } from "./form";
import { LIMITS, type WeekStart } from "./model";
import { readLine, typedDraft } from "./typeEvent";

export interface SharedText { title: string; text: string; /** The page the words came from. */ url: string }

/** How far into the text a day and a time are looked for: a long note names many days that have nothing to do with it. */
const LINES_READ = 12;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const clean = (v: unknown, max: number): string =>
  typeof v === "string" ? v.slice(0, max).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]|[\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, " ").trim() : "";
const oneLine = (v: unknown): string => clean(v, 4000).replace(/\s+/g, " ").trim();
/** A line without the marks Markdown starts it with. */
const unmarked = (line: string): string => line.replace(/^\s*(?:#{1,6}(?:\s+|$)|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?)+/, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\s+/g, " ").trim();
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** What was shared, or null when the view was opened for something else or there are no words in it. */
export function readShared(params: unknown): SharedText | null {
  if (!isRecord(params) || params.intent !== "share.text" || !isRecord(params.data)) return null;
  const d = params.data, title = oneLine(d.title), text = clean(d.text, 100_000), url = oneLine(d.url);
  if (!unmarked(title) && !text.split("\n").some(unmarked)) return null;
  return { title, text, url: /^https?:\/\/[^\s@]+$/i.test(url) && url.length <= LIMITS.link ? url : "" };
}

/**
 * The form's draft for it. The first line that names a day or a time says when; the title is the sender's, else the first line
 * (without the day and time that were read out of it), and the words go in the notes when they say more than the title does.
 */
export function sharedDraft(s: SharedText, base: Draft, at: { now: number; weekStart: WeekStart }): { draft: Draft; exact: boolean } {
  const lines = s.text.split("\n").map(unmarked).filter(Boolean), first = s.title || lines[0] || "";
  const read = (line: string) => readLine(line.slice(0, 400), { ...at, names: [] });
  const said = [first, ...lines.filter((l) => l !== first)].slice(0, LINES_READ).map((line) => ({ line, typed: read(line) }));
  // A time says when better than a day alone does: "Notes from Monday" above "Friday 7pm at Luigi's".
  const when = said.find((x) => x.typed.start !== null && x.typed.day !== null) ?? said.find((x) => x.typed.day !== null);
  const draft = when ? typedDraft(base, when.typed) : base;
  const title = (when?.line === first && when.typed.title) || first;
  const rest = [lines.length > 1 || (lines[0] ?? "") !== title ? s.text : "", s.url && !s.text.includes(s.url) ? `From ${s.url}` : ""].filter(Boolean).join("\n\n");
  return { draft: { ...draft, title: clip(title, LIMITS.title), notes: clip(rest, LIMITS.notes) }, exact: when !== undefined && when.typed.length !== null };
}
