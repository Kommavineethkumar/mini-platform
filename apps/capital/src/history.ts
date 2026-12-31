// History list helpers: search, category counts, day grouping and the week summary for "History & backup".
import { categoryName, type Row } from "./core";
import { fold } from "./words";
import { shortTime, stepsWords } from "./work/workModel";

/** The local calendar date of `now` as YYYY-MM-DD. */
export function isoDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parseDay(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Made once for each way of writing a day: `toLocaleDateString` with options makes one for every day it writes. */
const writers = new Map<string, Intl.DateTimeFormat>();
function written(d: Date, how: Intl.DateTimeFormatOptions): string {
  const key = JSON.stringify(how);
  let w = writers.get(key);
  if (!w) { w = new Intl.DateTimeFormat(undefined, how); writers.set(key, w); }
  return w.format(d);
}

/** "Today", "Yesterday", "Tomorrow", or a short date as this device writes one, "Mon, Dec 14" (with the year when it is not this year). */
export function dayLabel(day: string, today: string): string {
  const d = parseDay(day);
  const t = parseDay(today);
  if (!d || !t) return day || "No date";
  const diff = Math.round((t.getTime() - d.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff === -1) return "Tomorrow";
  return written(d, { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() === t.getFullYear() ? {} : { year: "numeric" }) });
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

const wordsOf = (query: string) => fold(query).split(/[\s,]+/).filter(Boolean);
const NUMBER = /^\d{1,2}(st|nd|rd|th|\.)?$/;

/** What a day can be asked for by: its weekday and month, "today" and "yesterday", and its number and year. */
interface DayNames { names: string[]; day: string; date: string }
function dayNames(date: string, today: string): DayNames | null {
  const d = parseDay(date);
  if (!d) return null;
  const said = (["long", "short"] as const).flatMap((style) => [written(d, { weekday: style }), written(d, { month: style })]);
  const near = dayLabel(date, today);
  if (/^(Today|Yesterday|Tomorrow)$/.test(near)) said.push(near);
  return { names: said.map(fold), day: String(d.getDate()), date };
}
/** Three letters are enough to name a day or a month ("dec", "tue"); fewer would find one in almost any word. */
const named = (word: string, at: DayNames) => word.length >= 3 && at.names.some((n) => n.startsWith(word));

/** What was written about an hour, ready to look through. Kept with the hour: a search looks through all of them again at each key. */
const saidOf = new WeakMap<Row, string>();
function saidIn(h: Row): string {
  let said = saidOf.get(h);
  if (said === undefined) { said = fold([h.intention, h.actualActivity, h.output, h.expectedOutput, h.notes, stepsWords(h.steps), h.followUp, h.category, categoryName(h.category)].map(text).join(" ")); saidOf.set(h, said); }
  return said;
}

/**
 * Hours that hold every word of `query`, in `category` when one is set. A word is looked for in everything that was written
 * about the hour, and in its day: "dec 14", "monday", "yesterday" or "2026-12-14". A bare number is a day only beside a month or weekday.
 */
export function filterHours(hours: Row[], query: string, category: string | null, today = isoDay(new Date()), /** What else is said of an hour, looked through too: the name of its project. */ also: (h: Row) => string = () => ""): Row[] {
  const words = wordsOf(query), days = new Map<string, DayNames | null>();
  const dayOf = (date: string) => { let at = days.get(date); if (at === undefined) { at = dayNames(date, today); days.set(date, at); } return at; };
  return hours.filter((h) => {
    if (category && h.category !== category) return false;
    if (!words.length) return true;
    const at = dayOf(text(h.date)), onDay = at !== null && words.some((w) => named(w, at));
    // "dec 14" is that day, not an hour in December with "14" somewhere in its notes.
    if (onDay && words.some((w) => NUMBER.test(w)) && words.every((w) => NUMBER.test(w) || named(w, at) || w === at.date.slice(0, 4))) return words.every((w) => !NUMBER.test(w) || String(Number.parseInt(w, 10)) === at.day);
    const hay = `${saidIn(h)} ${fold(text(also(h)))}`;
    return words.every((w) => hay.includes(w) || (at !== null && (named(w, at) || (/^\d{4}(-\d{1,2}){0,2}$/.test(w) && at.date.startsWith(w)) || (onDay && NUMBER.test(w) && String(Number.parseInt(w, 10)) === at.day))));
  });
}

/** What is shown under an hour: what happened where it was not what was planned, what came of it, and whatever else holds a word looked for. */
export function hourLines(h: Row, query: string): { name: string; text: string }[] {
  const words = wordsOf(query), has = (v: string) => words.some((w) => fold(v).includes(w));
  const did = text(h.actualActivity).trim(), output = text(h.output).trim();
  // What was written and ticked off while it was worked on is always there to look back on.
  const worked = typeof h.spentMinutes === "number" || Array.isArray(h.steps);
  const lines = [{ name: "What happened", text: did === text(h.intention).trim() ? "" : did }, { name: "Output", text: output }];
  for (const [name, value] of [["Planned output", h.expectedOutput], ["Notes", h.notes], ["Follow-up", h.followUp]] as const) if (has(text(value)) || (name === "Notes" && worked)) lines.push({ name, text: text(value).trim() });
  if (typeof h.spentMinutes === "number" && h.spentMinutes > 0) lines.push({ name: "Time spent", text: shortTime(h.spentMinutes) });
  if (stepsWords(h.steps)) lines.push({ name: "Steps", text: stepsWords(h.steps) });
  return lines.filter((l) => l.text);
}

/** Each category used by at least one hour, with its count, most used first (ties keep first-seen order). */
export function categoryCounts(hours: Row[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const h of hours) if (typeof h.category === "string" && h.category) counts.set(h.category, (counts.get(h.category) ?? 0) + 1);
  return [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
}

/** Hours grouped by day, newest day first and latest start first within a day. */
export function groupByDay(hours: Row[], today: string): { day: string; label: string; hours: Row[] }[] {
  // Days and times are written so that their letters are in order too: no language is asked for each two of them.
  const sorted = hours.map((h) => ({ h, at: `${text(h.date)} ${text(h.startTime)}` })).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).map((x) => x.h);
  const groups: { day: string; label: string; hours: Row[] }[] = [];
  for (const h of sorted) {
    const day = text(h.date);
    const last = groups.at(-1);
    if (last && last.day === day) last.hours.push(h);
    else groups.push({ day, label: dayLabel(day, today), hours: [h] });
  }
  return groups;
}

/** Completed hours from the first day of this week to today, and the category used most among them. `first`: 1 for Monday to 7 for Sunday. */
export function weekSummary(hours: Row[], today: string, first = 1): { logged: number; topCategory: string | null } {
  const t = parseDay(today);
  if (!t) return { logged: 0, topCategory: null };
  const start = new Date(t);
  start.setDate(t.getDate() - ((t.getDay() + 7 - first) % 7));
  const from = isoDay(start);
  const week = hours.filter((h) => h.status === "completed" && text(h.date) >= from && text(h.date) <= today);
  return { logged: week.length, topCategory: categoryCounts(week)[0]?.category ?? null };
}

/** `text` cut into parts, with each match of a word of `query` (any case, with or without accents) marked as a hit. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const words = wordsOf(query).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length || !text) return [{ text, hit: false }];
  // Looked for in the folded text, whose letters may be fewer or more than those written: `from` says which letter each came from.
  const letters = text.match(/\P{Mn}\p{Mn}*|\p{Mn}+/gu) ?? [], from: number[] = [];
  let folded = "";
  letters.forEach((letter, i) => { const f = fold(letter); folded += f; for (let n = 0; n < f.length; n++) from.push(i); });
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const m of folded.matchAll(new RegExp(words.join("|"), "g"))) {
    const start = Math.max(at, from[m.index]!), end = from[m.index + m[0].length - 1]! + 1;
    if (end <= at) continue;
    parts.push({ text: letters.slice(at, start).join(""), hit: false }, { text: letters.slice(start, end).join(""), hit: true });
    at = end;
  }
  parts.push({ text: letters.slice(at).join(""), hit: false });
  return parts.filter((part) => part.text);
}
