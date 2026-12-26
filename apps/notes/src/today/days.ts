// The days of the Journal: what is in a day's note, the months and years as they are laid out, what was written on this day
// before, and the run of days. Pure logic over the notes given to it.
import { TASK_LINE, plainLine, scanLines, titleSpan, wordCount, type NoteView } from "../core";
import { dateOf, dayOf, daysBetween } from "./model";
import { moodOf, withoutMood, type Mood } from "./mood";
import { isQuestion } from "./questions";

/** One day that has a note. */
export interface Day {
  day: string; id: string; note: NoteView;
  /** Words the person wrote: not the title, the mood or an unanswered question. */
  words: number; level: Level;
  mood?: Mood; /** Their own words beside the mood. */ moodWords: string;
  /** The first words, for a line in a list. */ opening: string;
}
export type Level = 0 | 1 | 2 | 3 | 4;
/** How much a day holds, in four steps: a line, a paragraph, a page, more. */
export const levelOf = (words: number): Level => (words <= 0 ? 0 : words < 40 ? 1 : words < 120 ? 2 : words < 300 ? 3 : 4);
export const LEVEL_WORDS = ["Nothing written", "A few words", "A paragraph", "About a page", "More than a page"] as const;

/** What was written on a day, without the title over it and the mood. */
export function bodyOfDay(text: string): string {
  const t = withoutMood(text), title = titleSpan(t);
  if (!title) return t.trim();
  const end = t.indexOf("\n", title.end);
  // A first line longer than a title is words of the day too.
  return (title.end - title.start > 80 ? t : end < 0 ? "" : t.slice(end + 1)).trim();
}
/** At most `most` letters, ending after a whole word: half a #tag would be another tag. */
export function cutWords(text: string, most: number): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most), at = cut.lastIndexOf(" ");
  return `${(at > most / 2 ? cut.slice(0, at) : cut.replace(/[\uD800-\uDBFF]$/, "")).trimEnd()}…`;
}
const known = new WeakMap<NoteView, Omit<Day, "day" | "id" | "note">>();
export function readDay(day: string, note: NoteView): Day {
  let k = known.get(note);
  if (!k) {
    const lines = bodyOfDay(note.text).split("\n").filter((l) => !isQuestion(l)), said = moodOf(note.text);
    let words = 0;
    for (const l of lines) words += wordCount(l.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[[ xX]\]/, "$1"));
    const opening = lines.map((l) => plainLine(l.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[[ xX]\]/, "")).trim()).filter(Boolean).slice(0, 4).join(" ");
    k = { words, level: levelOf(words), ...(said?.mood ? { mood: said.mood } : {}), moodWords: said?.rest ?? "", opening: cutWords(opening, 220) };
    known.set(note, k);
  }
  return { day, id: note.id, note, ...k };
}
/** Whether something was put down for the day: words, or a mood on its own. */
export const wrote = (d: Day | undefined): d is Day => !!d && (d.words > 0 || !!d.mood || !!d.moodWords);

export const addDays = (day: string, n: number): string => { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); };
export const monthOf = (day: string): string => day.slice(0, 7);
const lastOf = (month: string): number => { const [y, m] = month.split("-").map(Number); return new Date(y ?? 0, m ?? 1, 0, 12).getDate(); };
export const addMonths = (month: string, n: number): string => { const [y, m] = month.split("-").map(Number); return dayOf(new Date(y ?? 0, (m ?? 1) - 1 + n, 1, 12)).slice(0, 7); };
/** The same day another month, or the last one it has. */
export const dayInMonth = (month: string, date: number): string => `${month}-${String(Math.min(date, lastOf(month))).padStart(2, "0")}`;
export const daysOfMonth = (month: string): string[] => Array.from({ length: lastOf(month) }, (_, i) => dayInMonth(month, i + 1));
/** 1 for Monday to 7 for Sunday, as the region says it. */
const weekday = (day: string): number => dateOf(day).getDay() || 7;
/** The first day of the week `day` is in, for a week that starts on `first`. */
export const weekStart = (day: string, first: number): string => addDays(day, -((weekday(day) - first + 7) % 7));
/** A month in weeks from the person's first day; null where the week belongs to another month. */
export function weeksOf(month: string, first: number): (string | null)[][] {
  const days = daysOfMonth(month), lead = (weekday(days[0] ?? "") - first + 7) % 7;
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
/** The days of the week from the person's first one, long and short. */
export const weekdays = (first: number, locale?: string): { long: string; short: string }[] =>
  Array.from({ length: 7 }, (_, i) => { const d = dateOf(addDays("2024-01-01", first - 1 + i)); return { long: d.toLocaleDateString(locale, { weekday: "long" }), short: d.toLocaleDateString(locale, { weekday: "short" }) }; });
export const monthName = (month: string, locale?: string): string => dateOf(`${month}-01`).toLocaleDateString(locale, { month: "long", year: "numeric" });

export interface Before { entry: Day; /** "Last year", "3 months earlier". */ ago: string }
const some = (n: number, one: string): string => (n === 1 ? `One ${one} earlier` : `${n} ${one}s earlier`);
/** What was written on this date in earlier years, then on this day of the last eleven months. Newest first in each. */
export function onThisDay(day: string, days: ReadonlyMap<string, Day>): Before[] {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number), out: Before[] = [];
  const leap = m === 2 && d === 28 && lastOf(monthOf(day)) === 28;
  for (const e of [...days.values()].filter(wrote).sort((a, b) => b.day.localeCompare(a.day))) {
    const [ey = 0, em, ed] = e.day.split("-").map(Number);
    if (ey < y && em === m && (ed === d || (leap && ed === 29))) out.push({ entry: e, ago: some(y - ey, "year") });
  }
  for (let i = 1; i < 12; i++) {
    const month = addMonths(monthOf(day), -i), e = d <= lastOf(month) ? days.get(dayInMonth(month, d)) : undefined;
    if (wrote(e)) out.push({ entry: e, ago: some(i, "month") });
  }
  return out;
}

export interface Run { /** Days written. */ days: number; /** Days from the first of them to the last. */ over: number }
/**
 * The run of days up to now. One day off between two written ones does not end it, and a day that is still going on is never
 * counted as missed. Null when there is none worth saying: nothing is said then about what was missed.
 */
export function runOf(days: ReadonlyMap<string, Day>, today: string): Run | null {
  let at = wrote(days.get(today)) ? today : addDays(today, -1), n = 0, first = "", last = "";
  for (let off = 0; off < 2; at = addDays(at, -1)) {
    if (wrote(days.get(at))) { n++; first = at; last ||= at; off = 0; } else off++;
  }
  return n > 1 ? { days: n, over: daysBetween(first, last) + 1 } : null;
}
/** The one line about writing often. It says what is there, never what is not. */
export function runWords(days: ReadonlyMap<string, Day>, today: string): string | null {
  const run = runOf(days, today);
  if (run) return run.days === run.over ? `${run.days} days in a row` : `${run.days} of the last ${run.over} days`;
  const n = [...days.values()].filter((d) => d.day <= today && daysBetween(d.day, today) < 30 && wrote(d)).length;
  return n > 1 ? `${n} days in the last month` : null;
}

export interface Sum { written: number; words: number; moods: { mood: Mood; days: number }[] }
export function sumOf(days: readonly Day[]): Sum {
  const by = new Map<Mood, number>();
  for (const d of days) if (d.mood) by.set(d.mood, (by.get(d.mood) ?? 0) + 1);
  return { written: days.filter(wrote).length, words: days.reduce((n, d) => n + d.words, 0), moods: [...by].map(([mood, n]) => ({ mood, days: n })).sort((a, b) => b.days - a.days) };
}

/** The to-dos in a text, ticked and still open. */
export function todosOf(text: string): { done: string[]; open: string[] } {
  const done: string[] = [], open: string[] = [];
  for (const l of scanLines(text)) {
    const m = l.code ? null : l.text.match(TASK_LINE), words = m ? plainLine((m[3] ?? "").slice(1)).trim() : "";
    if (m && words) (m[2] === " " ? open : done).push(words);
  }
  return { done, open };
}
