// What somebody wants to keep from a book, a series or a podcast while they are at it: a thought, or a line in its own words, with the
// page or episode it belongs to. Kept beside the title, not in it, so that a long list stays quick to read. Pure.
import { isDay } from "./days";
import { fold, over, problem, unreadable } from "./title";

export interface Thought { id: string; text: string; /** The day it was written down. */ on: string; /** Where in it: "Page 143". */ at?: string; /** The words are its own, not the person's. */ quote?: true }
/** So many with so much text stay under what one record may hold. */
export const THOUGHTS_MAX = 150, THOUGHT_MAX = 2000, AT_MAX = 60;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** What is stored, with anything odd left out. */
export function readThoughts(v: unknown): Thought[] {
  return isObj(v) && Array.isArray(v.items) ? v.items.flatMap((x: unknown): Thought[] => (isObj(x) && typeof x.id === "string" && typeof x.text === "string" && x.text.trim() ? [{ id: x.id, text: x.text, on: isDay(x.on) ? x.on : "2000-01-01", ...(typeof x.at === "string" && x.at ? { at: x.at } : {}), ...(x.quote === true ? { quote: true as const } : {}) }] : [])) : [];
}

/** What to store for a title's thoughts: one that cannot be read stays beside them, and what is not known here stays in its own. */
export function thoughtsOver(stored: unknown, now: readonly Thought[]): unknown[] {
  if (stored === undefined || stored === null) return [...now];
  if (!isObj(stored) || !Array.isArray(stored.items)) throw unreadable("What you kept from this title");
  const raw = stored.items.map((x: unknown) => ({ x, was: readThoughts({ items: [x] })[0] }));
  return [...raw.filter((r) => !r.was).map((r) => r.x), ...now.map((t) => { const there = raw.find((r) => r.was?.id === t.id); return over(there?.x, there?.was, t); })];
}

export interface ThoughtFields { text?: unknown; at?: unknown; quote?: unknown }
/** With what was given: a field left out stays. */
export function withThought(t: Thought, f: ThoughtFields): Thought {
  const next: Thought = { ...t };
  if (f.text !== undefined) {
    next.text = typeof f.text === "string" ? f.text.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim() : "";
    if (next.text.length > THOUGHT_MAX) throw problem(`One can be at most ${THOUGHT_MAX} characters. This is ${next.text.length}.`);
  }
  // Marks around a whole line say that it is a quote, and are drawn where it is shown.
  const marked = f.quote === undefined && !t.text ? /^[“"«]([^“”"«»]+)[”"»]$/.exec(next.text) : null;
  if (marked?.[1]) { next.text = marked[1].trim(); next.quote = true; }
  if (!next.text) throw problem("Write down what you want to keep first.");
  if (f.at !== undefined) { const at = typeof f.at === "string" ? f.at.replace(/[\s\p{Cc}]+/gu, " ").trim() : ""; if (at.length > AT_MAX) throw problem(`Where it is can be at most ${AT_MAX} characters.`); if (at) next.at = at; else delete next.at; }
  if (f.quote !== undefined) { if (f.quote === true) next.quote = true; else delete next.quote; }
  return next;
}
/** As a change would give them: what an Undo puts back. */
export const thoughtFields = (t: Thought): { text: string; at: string; quote: boolean } => ({ text: t.text, at: t.at ?? "", quote: !!t.quote });

/** The last written first. */
export const latestFirst = (all: readonly Thought[]): Thought[] => all.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => (a.on < b.on ? 1 : a.on > b.on ? -1 : j - i)).map(([t]) => t);
export const holds = (t: Thought, query: string): boolean => { const all = fold(`${t.text}\n${t.at ?? ""}`); return fold(query).split(/\s+/).filter(Boolean).every((w) => all.includes(w)); };
/** One title's as text, in the order they were written. */
export const thoughtsText = (name: string, all: readonly Thought[]): string => [name, ...all.map((t) => `${t.quote ? `“${t.text}”` : t.text}${t.at ? ` (${t.at.charAt(0).toLowerCase()}${t.at.slice(1)})` : ""}`)].join("\n\n");

// ---------------------------------------------------------------- in one cell of a file

/** One as a file has it: its id is of this app alone. */
export type KeptThought = Omit<Thought, "id">;
const HEAD = /^\[(\d{4}-\d{2}-\d{2})( quote)?(?:, (.*))?\]$/, LOOKS = /^\\*\[\d{4}-\d{2}-\d{2}/;
/** All of one title's, the first written first, each under a line of its own: "[2026-12-20 quote, Page 143]". A line of the text that looks like that gets a backslash in front. */
export const thoughtsCell = (all: readonly KeptThought[]): string =>
  all.map((t) => `[${t.on}${t.quote ? " quote" : ""}${t.at ? `, ${t.at}` : ""}]\n${t.text.split("\n").map((l) => (LOOKS.test(l) ? `\\${l}` : l)).join("\n")}`).join("\n\n");
/** Read back. Words with no such line over them, typed in the spreadsheet, are one of today. `cut`: how many were too long, or too many. */
export function readThoughtsCell(cell: string, today: string): { all: KeptThought[]; cut: number } {
  const all: (KeptThought & { lines: string[] })[] = [];
  for (const line of cell.replace(/\r\n?/g, "\n").split("\n")) {
    const m = HEAD.exec(line.trimEnd()), at = (m?.[3] ?? "").trim();
    if (m && isDay(m[1])) all.push({ text: "", on: m[1] > today ? today : m[1], ...(at ? { at: whole(at, AT_MAX) } : {}), ...(m[2] ? { quote: true as const } : {}), lines: [] });
    else { if (!all.length) all.push({ text: "", on: today, lines: [] }); all[all.length - 1]?.lines.push(LOOKS.test(line) && line.startsWith("\\") ? line.slice(1) : line); }
  }
  let cut = 0;
  const read = all.map(({ lines, ...t }) => { const text = lines.join("\n").trim(); if (text.length > THOUGHT_MAX) cut++; return { ...t, text: whole(text, THOUGHT_MAX) }; }).filter((t) => t.text);
  return { all: read.slice(0, THOUGHTS_MAX), cut: cut + Math.max(0, read.length - THOUGHTS_MAX) };
}
/** The first `max` letters, never half an emoji. */
const whole = (s: string, max: number): string => s.slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();

/** What a file or an assistant gave with a title, checked, in the order it was given. */
export function thoughtsGiven(v: unknown, today: string, newId: (nth: number) => string): Thought[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > THOUGHTS_MAX) throw problem(`thoughts is a list of up to ${THOUGHTS_MAX} for one title.`);
  return v.map((x: unknown, i): Thought => {
    const { text, on, at, quote } = (isObj(x) ? x : {}) as { text?: unknown; on?: unknown; at?: unknown; quote?: unknown };
    if (on !== undefined && (!isDay(on) || on > today)) throw problem("The day of a thought (on) is a date that has come, like 2026-11-02.");
    return withThought({ id: newId(i), text: "", on: on ?? today }, { text, quote: quote === true, ...(at === undefined ? {} : { at }) });
  });
}
