// A look back over a week or a month (Journal): counts and the person's own words, put together by plain rules. No AI model.
import { tagCounts } from "../core";
import { addDays, addMonths, daysOfMonth, monthName, monthOf, sumOf, todosOf, weekStart, wrote, type Day, type Sum } from "./days";
import { dateOf } from "./model";

export type Span = "week" | "month";
export interface LookBack {
  span: Span; days: string[]; written: Day[]; sum: Sum;
  /** To-dos ticked in these days' notes, and the ones still open there. */
  done: number; open: { day: Day; words: string }[];
  tags: { tag: string; count: number }[];
  /** The day with the most words, when there is more than one to choose from. */
  most?: Day;
}

export const spanDays = (span: Span, day: string, first: number): string[] =>
  span === "month" ? daysOfMonth(monthOf(day)) : Array.from({ length: 7 }, (_, i) => addDays(weekStart(day, first), i));
/** The same place one week or month on or back. */
export const stepSpan = (span: Span, day: string, n: number): string => (span === "week" ? addDays(day, 7 * n) : `${addMonths(monthOf(day), n)}-01`);

const short = (day: string, locale?: string) => dateOf(day).toLocaleDateString(locale, { day: "numeric", month: "long" });
export function spanName(span: Span, day: string, first: number, locale?: string): string {
  if (span === "month") return monthName(monthOf(day), locale);
  const days = spanDays(span, day, first), from = days[0] ?? day, to = days[6] ?? day;
  return `${short(from, locale)} to ${dateOf(to).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })}`;
}

export function lookBack(span: Span, day: string, first: number, by: ReadonlyMap<string, Day>): LookBack {
  const days = spanDays(span, day, first), written = days.flatMap((d) => { const e = by.get(d); return wrote(e) ? [e] : []; });
  let done = 0;
  const open: LookBack["open"] = [];
  for (const d of written) { const t = todosOf(d.note.text); done += t.done.length; for (const words of t.open) open.push({ day: d, words }); }
  const long = [...written].sort((a, b) => b.words - a.words);
  return { span, days, written, sum: sumOf(written), done, open, tags: tagCounts(written.map((d) => d.note)).slice(0, 8), ...(written.length > 2 && (long[0]?.words ?? 0) > (long[1]?.words ?? 0) ? { most: long[0] } : {}) };
}

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** A name a `[[link]]` can hold, as a link; any other as its words. */
const linkTo = (title: string) => (/[[\]|]/.test(title) ? title : `[[${title}]]`);

/** The look back as a note of its own, in plain Markdown. Open to-dos are listed as words: they stay to-dos in their own note alone. */
export function lookBackNote(title: string, l: LookBack): string {
  const lines = [title, "", `- Written on ${l.written.length} of ${l.days.length} days, ${count(l.sum.words, "word")}`];
  if (l.sum.moods.length) lines.push(`- Mood: ${l.sum.moods.map((m) => `${m.mood} on ${count(m.days, "day")}`).join(", ")}`);
  if (l.done) lines.push(`- ${count(l.done, "to-do")} done`);
  if (l.tags.length) lines.push(`- Tags: ${l.tags.map((t) => `#${t.tag}`).join(" ")}`);
  lines.push("", "## Day by day", "");
  for (const d of l.written) lines.push(`- ${linkTo(d.note.title)}${d.opening ? `: ${d.opening}` : d.mood ? `: ${d.mood}` : ""}`);
  if (l.open.length) lines.push("", "## Still open", "", ...l.open.map((o) => `- ${o.words} (${linkTo(o.day.note.title)})`));
  return `${lines.join("\n")}\n`;
}
