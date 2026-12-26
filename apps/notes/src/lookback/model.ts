// A look back over a week or a month (labs): what the days' notes of that time say, read out of the notes themselves. Pure logic
// over text and dates. Nothing here judges: a day without a note is a day without a note, and is never counted against anybody.
import { TASK_LINE, extractTags, extractWikiLinks, isPictureLine, plainLine, scanLines, titleOf, wordCount } from "../core";
import { digestOf } from "../related/model";
import { todosIn, type Todo } from "../todos/model";
import { dateOf, dayOf, dayTitle, daysBetween } from "../today/model";

export type Span = "week" | "month";
/** A day's note as the look back reads it. `mood`: the id of the mood kept with that day. */
export interface DayText { day: string; id: string; text: string; mood?: string }
/** From the first to the last day, both in it. */
export interface Period { span: Span; from: string; to: string }

const shift = (day: string, by: number): string => { const d = dateOf(day); d.setDate(d.getDate() + by); return dayOf(d); };

/** The week or month `day` is in. `first`: the first day of the week where the person is, 1 for Monday to 7 for Sunday. */
export function periodOf(span: Span, day: string, first = 1): Period {
  const d = dateOf(day);
  if (span === "month") return { span, from: dayOf(new Date(d.getFullYear(), d.getMonth(), 1, 12)), to: dayOf(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)) };
  const from = shift(day, -((d.getDay() - (first % 7) + 7) % 7));
  return { span, from, to: shift(from, 6) };
}
/** The one `by` weeks or months away. */
export function periodBeside(p: Period, by: number, first = 1): Period {
  if (p.span === "week") return periodOf("week", shift(p.from, by * 7), first);
  const d = dateOf(p.from);
  return periodOf("month", dayOf(new Date(d.getFullYear(), d.getMonth() + by, 1, 12)), first);
}
export const daysOf = (p: Period): string[] => Array.from({ length: daysBetween(p.from, p.to) + 1 }, (_, i) => shift(p.from, i));
export const within = (p: Period, day: string): boolean => day >= p.from && day <= p.to;

/** "21 – 27 December 2026", "December 2026": the person's own way of writing it. */
export function periodName(p: Period, locale?: string): string {
  if (p.span === "month") return dateOf(p.from).toLocaleDateString(locale, { month: "long", year: "numeric" });
  const f = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" });
  try { return f.formatRange(dateOf(p.from), dateOf(p.to)); } catch { return `${f.format(dateOf(p.from))} – ${f.format(dateOf(p.to))}`; }
}
/** Its name beside today: This week, Last week, or null when its dates say it better. */
export function periodWord(p: Period, today: string, first = 1): string | null {
  const now = periodOf(p.span, today, first);
  if (now.from === p.from) return p.span === "week" ? "This week" : "This month";
  return periodBeside(now, -1, first).from === p.from ? (p.span === "week" ? "Last week" : "Last month") : null;
}

/** An open to-do of a day, as Notes ticks one. */
export interface BackTodo extends Todo { day: string }
/** One line of a day in the person's words, and where it stands in the note. */
export interface Line { day: string; id: string; text: string; line: number; mood?: string }
export interface CameUp { name: string; kind: "tag" | "note" | "word"; days: string[] }
export interface DayBar { day: string; id?: string; words: number; mood?: string }
export interface LookBack {
  period: Period;
  bars: DayBar[];
  /** Days with something written in their note, and the words on them. */
  days: number; words: number;
  /** Moods kept in this time, most frequent first. */
  moods: { mood: string; days: number }[];
  lines: Line[]; cameUp: CameUp[];
  done: number; open: BackTodo[];
}

/** A line shorter than this says little on its own ("ok", "Lunch"), so a longer one is looked for first. */
const TELLS = 24;
const LINE_MOST = 220;
/** What came up more than once: at most this many, and a word only when it was on this many days. */
const CAME_MOST = 12, WORD_DAYS: Record<Span, number> = { week: 2, month: 3 };

/** The note's own lines after its title: no code, no pictures, no headings alone. */
function linesOf(text: string): { raw: string; line: number }[] {
  const all = scanLines(text);
  const title = all.findIndex((l) => l.text.trim() && !isPictureLine(l.text));
  return all.flatMap((l, i) => (i <= title || l.code || !l.text.trim() ? [] : [{ raw: l.text, line: i }]));
}
/** Whether anything is written on the day besides its title. */
export const wroteOn = (text: string): boolean => linesOf(text).length > 0;
/** The words written that day: the title Notes gave the note is none of them. */
export const wordsOn = (text: string): number => wordCount(linesOf(text).map((l) => l.raw).join("\n"));

/** Answers to a question stand under it (`> question`, or a heading): the answer is the person's, the question is not. */
const NOT_THEIRS = /^\s*(?:>|#{1,6}\s)/;
/** The line that says most about a day: the first one with a sentence's worth of words, else the first there is. A to-do says what was planned, so it comes last. */
export function lineOf(text: string): { text: string; line: number } | null {
  const lines = linesOf(text).flatMap(({ raw, line }) => {
    const said = NOT_THEIRS.test(raw) || isPictureLine(raw) ? "" : plainLine(raw);
    return said && /\p{L}|\p{N}/u.test(said) ? [{ text: said, line, todo: TASK_LINE.test(raw.replace(/\r$/, "")) }] : [];
  });
  const own = lines.filter((l) => !l.todo), pick = own.find((l) => l.text.length >= TELLS) ?? own[0] ?? lines[0];
  if (!pick) return null;
  if (pick.text.length <= LINE_MOST) return { text: pick.text, line: pick.line };
  // Cut at the end of a sentence where there is one, else at a word.
  const head = pick.text.slice(0, LINE_MOST), stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  return { text: stop > LINE_MOST / 3 ? head.slice(0, stop + 1) : `${head.slice(0, Math.max(head.lastIndexOf(" "), 1)).trimEnd()}…`, line: pick.line };
}

function todosOn(d: DayText): { done: number; open: BackTodo[] } {
  const own = linesOf(d.text), from = own[0]?.line ?? 0;
  return {
    done: own.filter(({ raw }) => (raw.replace(/\r$/, "").match(TASK_LINE)?.[2] ?? " ") !== " ").length,
    open: todosIn([d], d.day).filter((t) => t.line >= from).map((t) => ({ ...t, day: d.day })),
  };
}

/** Tags, linked notes and words that came back. Another day's note, linked when a to-do moved, is no subject. */
function cameUpIn(days: readonly DayText[], span: Span): CameUp[] {
  const found = new Map<string, CameUp & { rank: number }>();
  const add = (kind: CameUp["kind"], key: string, name: string, day: string, rank: number) => {
    const at = found.get(`${kind}:${key}`);
    if (!at) found.set(`${kind}:${key}`, { kind, name, days: [day], rank });
    else if (at.days[at.days.length - 1] !== day) at.days.push(day);
  };
  const titles = new Set(days.map((d) => titleOf(d.text).toLowerCase()));
  const looksLikeDay = (title: string) => titles.has(title.toLowerCase()) || days.some((d) => title === dayTitle(d.day));
  for (const d of days) {
    const body = d.text.split("\n"), first = linesOf(d.text)[0]?.line ?? body.length;
    const text = body.slice(first).join("\n");
    for (const t of extractTags(text)) add("tag", t, `#${t}`, d.day, 0);
    for (const l of extractWikiLinks(text)) if (!looksLikeDay(l) && !/\b(?:19|20)\d{2}\b/.test(l)) add("note", l.toLowerCase(), l, d.day, 0);
    for (const [root, w] of digestOf({ title: "", text: `\n${text}`, tags: [], links: [] }).words) add("word", root, w.shown, d.day, w.strong ? 0 : 1);
  }
  const taken = new Set([...found.values()].filter((c) => c.kind !== "word").flatMap((c) => c.name.toLowerCase().replace(/^#/, "").split(/[\s/_-]+/)));
  return [...found.values()]
    .filter((c) => c.kind !== "word" || (c.days.length >= WORD_DAYS[span] && !taken.has(c.name.toLowerCase())))
    .sort((a, b) => b.days.length - a.days.length || (a.kind === "word" ? 1 : 0) - (b.kind === "word" ? 1 : 0) || a.rank - b.rank || a.name.localeCompare(b.name))
    .slice(0, CAME_MOST).map(({ rank: _, ...c }) => c);
}

/** What the notes of `period` say. `all`: every day's note there is, in any order. */
export function lookBack(all: readonly DayText[], period: Period): LookBack {
  const by = new Map(all.filter((d) => within(period, d.day)).map((d) => [d.day, d]));
  const here = [...by.values()].sort((a, b) => a.day.localeCompare(b.day));
  const written = here.filter((d) => wroteOn(d.text)), moods = new Map<string, number>();
  for (const d of here) if (d.mood) moods.set(d.mood, (moods.get(d.mood) ?? 0) + 1);
  const bars = daysOf(period).map((day): DayBar => { const d = by.get(day); return { day, words: d ? wordsOn(d.text) : 0, ...(d ? { id: d.id } : {}), ...(d?.mood ? { mood: d.mood } : {}) }; });
  const todos = written.map(todosOn);
  return {
    period, bars, days: written.length, words: bars.reduce((n, b) => n + b.words, 0),
    moods: [...moods].map(([mood, days]) => ({ mood, days })).sort((a, b) => b.days - a.days),
    lines: written.flatMap((d) => { const l = lineOf(d.text); return l ? [{ day: d.day, id: d.id, ...l, ...(d.mood ? { mood: d.mood } : {}) }] : []; }),
    cameUp: cameUpIn(written, period.span),
    done: todos.reduce((n, t) => n + t.done, 0), open: todos.flatMap((t) => t.open),
  };
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** How it went in one line, for a person: only what is there. */
export function sayLook(l: LookBack): string {
  if (!l.days) return "Nothing is written in these days.";
  return `You wrote on ${count(l.days, "day")}: ${count(l.words, "word")}.`;
}

/** Plain words as they can stand in a Markdown line without becoming a mark, a link or a tag of this note. */
const safe = (text: string): string => text.replace(/([\\`*_[\]])/g, "\\$1").replace(/(^|[\s(])#(?=\p{L})/gu, "$1");
export const LOOK_TITLE = "Looking back:";
/** The title of the note a look back is saved as; the same time always has the same one. */
export const lookTitle = (p: Period, locale?: string): string => `${LOOK_TITLE} ${periodName(p, locale)}`;
/**
 * The look back as a note to keep, with a place to write in first. Days are links to their notes, so the note leads back to them.
 * `titleFor`: the title of a day's note as it is now; `moodName`: a mood in words.
 */
export function lookNote(l: LookBack, titleFor: (id: string, day: string) => string, moodName: (mood: string) => string, locale?: string): string {
  const link = (id: string, day: string) => { const t = titleFor(id, day); return /[[\]|]/.test(t) || !t || t.endsWith("…") ? safe(dayTitle(day, locale)) : `[[${t}]]`; };
  const parts = [lookTitle(l.period, locale), "", sayLook(l)];
  if (l.moods.length) parts.push("", `How it felt: ${l.moods.map((m) => `${moodName(m.mood)} on ${count(m.days, "day")}`).join(", ")}.`);
  parts.push("", "## What I want to remember", "", "", "## In my words", "");
  for (const x of l.lines) parts.push(`- ${link(x.id, x.day)}: ${safe(x.text)}`);
  if (l.cameUp.length) parts.push("", "## What came up", "", ...l.cameUp.map((c) => `- ${c.kind === "note" ? `[[${c.name}]]` : safe(c.name)}, on ${count(c.days.length, "day")}`));
  // Plain lines and no boxes: the to-dos are open in their own notes, and must not be there twice.
  if (l.open.length) parts.push("", "## Still open then", "", ...l.open.map((t) => `- ${safe(t.shown)}`));
  return `${parts.join("\n").trimEnd()}\n`;
}
