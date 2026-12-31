// To-dos in one place (labs): every open checkbox of the notes shown, grouped by when. Pure logic, no imports but the note
// rules in core.ts and how a search reads words: what a line says about a date, which group it falls in, and where a line is in a note that changed since.
import { folded, searchTerms } from "../accents";
import { TASK_LINE, agentsOnlyRead, extractActionItemLines, scanLines, titleOf, toggleTaskLine, withoutPictures, type Note } from "../core";

export interface Todo {
  /** Stable while the note's lines stay where they are: note, line and words. */
  key: string;
  noteId: string;
  /** The note's title, without a checkbox when the first line is itself a to-do. */
  note: string;
  /** 0-based line in the note, as `toggleTaskLine` takes it. */
  line: number;
  /** The words after the box, as written. */
  text: string;
  /** The same words as people read them: no markdown marks. */
  shown: string;
  /** The date the line names, as YYYY-MM-DD. */
  due: string | null;
}

export type WhenId = "overdue" | "today" | "week" | "later" | "none";
export const WHEN_LABEL: Record<WhenId, string> = { overdue: "Overdue", today: "Today", week: "This week", later: "Later", none: "No date" };
export interface TodoGroup { id: WhenId; count: number; parts: { note: string | null; key: string; items: Todo[] }[] }

/** The filter field is offered once there are more to-dos than this. */
export const FILTER_FROM = 8;

const pad = (n: number) => String(n).padStart(2, "0");
/** A local day as YYYY-MM-DD. */
export const dayOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Noon of a day, so a clock change never moves it to the day before. */
export const dateOf = (day: string): Date => { const [y, m, d] = day.split("-").map(Number); return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 12); };
export const addDays = (day: string, n: number): string => { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); };
/** Whole days from `a` to `b`. */
export const daysBetween = (a: string, b: string): number => Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86_400_000);

/** That day, when the calendar has it (not 31 Feb). */
function realDay(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const at = new Date(y, m - 1, d, 12);
  return at.getMonth() === m - 1 && at.getDate() === d ? dayOf(at) : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const ISO = /(?<![\w/.-])(\d{4})-(\d{2})-(\d{2})(?![\w/-])/g;
const DAY_MONTH = new RegExp(`(?<![\\w:.,/-])(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}(?![a-z])(?:,? (\\d{4})(?!\\d))?`, "gi");
const MONTH_DAY = new RegExp(`(?<![\\w-])${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?![\\w%/]|[:.,]\\d)(?:,? (\\d{4})(?!\\d))?`, "gi");

const blank = (s: string): string => " ".repeat(s.length);
/** Links, web addresses and code hold dates that say nothing about when the thing is due. As long as the text, so a place in one is the same place in the other. */
const wordsOnly = (text: string): string => text.replace(/(`+)[\s\S]*?\1/g, blank).replace(/\]\([^)]*\)/g, (m) => `]${blank(m.slice(1))}`).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, blank);

/**
 * The first explicit date in a line: 2026-01-12, 12 Jan, 12th January 2027, Jan 12, January 12, 2027. A date without a year is
 * the nearest one to today, so in late December "12 Jan" is next month and "20 Dec" was days ago. 12/01 means different days
 * in different places, so it is not read as a date.
 */
export const dueOf = (text: string, today: string): string | null => datesIn(text, today)[0]?.day ?? null;

/** The explicit dates of a line, first to last, each with where it stands and the words it is written in. */
export function datesIn(text: string, today: string): { at: number; words: string; day: string }[] {
  if (!/\d/.test(text)) return []; // every date it knows has a figure in it
  const s = wordsOnly(text);
  const out: { at: number; words: string; day: string }[] = [];
  const take = (at: number, words: string, day: string | null) => { if (day) out.push({ at, words, day }); };
  const named = (at: number, month: string, d: string, y: string | undefined, whole: string) => {
    // "we may 5" is not a date: May counts only with its capital.
    if (/^may$/i.test(month) && !/May|MAY/.test(whole)) return;
    const m = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
    if (y) { take(at, whole, realDay(Number(y), m, Number(d))); return; }
    const year = Number(today.slice(0, 4));
    let near: string | null = null;
    for (const day of [year - 1, year, year + 1].map((n) => realDay(n, m, Number(d)))) {
      if (day && (!near || Math.abs(daysBetween(today, day)) < Math.abs(daysBetween(today, near)))) near = day;
    }
    take(at, whole, near);
  };
  for (const m of s.matchAll(ISO)) take(m.index ?? 0, m[0], realDay(Number(m[1]), Number(m[2]), Number(m[3])));
  for (const m of s.matchAll(DAY_MONTH)) named(m.index ?? 0, m[2] ?? "", m[1] ?? "", m[3], m[0]);
  for (const m of s.matchAll(MONTH_DAY)) named(m.index ?? 0, m[1] ?? "", m[2] ?? "", m[3], m[0]);
  return out.sort((a, b) => a.at - b.at);
}

/** The last day of this week. `firstDay`: 1 for Monday to 7 for Sunday, as `Intl.Locale` says it. */
export function weekEnd(today: string, firstDay = 1): string {
  const dow = dateOf(today).getDay() || 7;
  return addDays(today, (firstDay - dow + 6 + 7) % 7);
}

export const whenOf = (due: string | null, today: string, end: string): WhenId =>
  due === null ? "none" : due < today ? "overdue" : due === today ? "today" : due <= end ? "week" : "later";

/** A to-do's words without markdown marks. */
export function plainWords(text: string): string {
  const s = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^[\]|]+)\|([^[\]]+)\]\]/g, "$2").replace(/\[\[([^[\]]+)\]\]/g, "$1")
    .replace(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/g, "$2").replace(/(?<![\w*])\*(\S(?:[^*]*\S)?)\*(?![\w*])/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1").replace(/\s+/g, " ").trim();
  return s || text;
}

/** A note's title for a caption: a first line that is itself a to-do loses its box. */
export const noteName = (text: string): string => titleOf(text).replace(/^\[[ xX]\]\s*/, "") || "Untitled";

/** Every open to-do of `notes`, note by note, in the order written. */
export function todosIn(notes: readonly Pick<Note, "id" | "text">[], today: string): Todo[] {
  const out: Todo[] = [];
  for (const n of notes) {
    if (!n.text.includes("[ ]")) continue;
    const lines = extractActionItemLines(n.text);
    if (!lines.length) continue;
    const note = noteName(n.text);
    // A picture in the line is not part of its words, and a date in the picture's name is not when it is due.
    for (const { line, text } of lines) { const said = withoutPictures(text); out.push({ key: `${n.id}:${line - 1}:${text}`, noteId: n.id, note, line: line - 1, text, shown: plainWords(said || text), due: dueOf(said, today) }); }
  }
  return out;
}

/** How many open to-dos there are, for the count on the way in. */
export const countTodos = (notes: readonly Pick<Note, "text">[]): number =>
  notes.reduce((sum, n) => sum + (n.text.includes("[ ]") ? extractActionItemLines(n.text).length : 0), 0);

/** A dated open to-do as another app is told it (`notes.todos.dated.v1`). */
export interface DatedTodo {
  id: string; noteId: string;
  /** The note's title. */
  note: string;
  /** Its words as people read them, without the date when that ends the line. */
  text: string;
  /** The date the line names, as YYYY-MM-DD. */
  due: string;
  /** What opens its note at its line, as the view param `todo`. */
  open: string;
  /** Its note may only be read by agents and other apps (agentAccess), so a tick from outside Notes is refused: none is offered there. */
  locked?: true;
}

/** A date as a to-do names it (`datesIn`), and what can stand right before it: "by", "due on", "Thu". */
const A_DATE = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}(?:,? \\d{4})?|${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?)`;
const LEAD = "(?:(?:due|by|on):?\\s+){0,2}(?:(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\.?,?\\s+)?";
const LAST_DATE = new RegExp(`[\\s,;:([{@#|>~\\u2013\\u2014-]+(?:\\p{Extended_Pictographic}\\ufe0f?\\s*)?${LEAD}@?${A_DATE}[\\s.)\\]}]*$`, "iu");
/** A date set apart from the words wherever it stands: "@2026-01-05", "(due 5 Jan)", "[by 2026-01-05]". */
const MARKED_DATE = new RegExp(`(?<![^\\s])(?:@${A_DATE}(?![\\w/-])|\\(${LEAD}@?${A_DATE}\\)|\\[${LEAD}@?${A_DATE}\\])`, "giu");
/** Words that need the date after them. */
const NEEDS_DATE = /\b(?:for|from|until|till|before|after|to|and|of|the|in|at|since)\s*$/i;
/**
 * The words without the date that says when they are due, for a place that already shows them on that day: one they end with, or
 * one set apart by its own mark. "Book it for 5 Jan" and "12 Jan: call Ana" stay whole.
 */
export function withoutDate(shown: string, due: string, today: string): string {
  const cut = shown.replace(LAST_DATE, "");
  if (cut && cut !== shown && !NEEDS_DATE.test(cut) && dueOf(shown.slice(cut.length), today) === due) return cut;
  const mark = [...shown.matchAll(MARKED_DATE)].find((m) => dueOf(m[0], today) === due && !NEEDS_DATE.test(shown.slice(0, m.index)));
  if (!mark) return shown;
  const rest = `${shown.slice(0, mark.index)}${shown.slice(mark.index + mark[0].length)}`.replace(/\s+(?=[,;:.]|\s|$)/g, "").trim();
  return /[\p{L}\p{N}]/u.test(rest) ? rest : shown;
}

/** The open to-dos of `notes` that name a date from `from` to `to`, both included. */
export const datedTodos = (notes: readonly Pick<Note, "id" | "text" | "agentAccess">[], today: string, from: string, to: string): DatedTodo[] => {
  const locked = new Set(notes.filter(agentsOnlyRead).map((n) => n.id));
  return todosIn(notes, today).flatMap((t) => (t.due !== null && t.due >= from && t.due <= to
    ? [{ id: `${t.noteId}:${t.line}`, noteId: t.noteId, note: t.note, text: withoutDate(t.shown, t.due, today).slice(0, 200), due: t.due, open: openParam(t), ...(locked.has(t.noteId) ? { locked: true as const } : {}) }] : []));
};

/** A to-do as the view param `todo` ("<line>:<words>"), and back. */
export const openParam = (t: Pick<Todo, "line" | "text">): string => `${t.line}:${t.text}`;
export function openParamOf(v: unknown): Pick<Todo, "line" | "text"> | null {
  const m = typeof v === "string" ? /^(\d{1,6}):([\s\S]+)$/.exec(v) : null;
  return m ? { line: Number(m[1]), text: m[2] ?? "" } : null;
}

/** The to-dos whose words or note title hold every word of `query`. */
export function filterTodos(items: readonly Todo[], query: string): Todo[] {
  const ws = searchTerms(query);
  return ws.length ? items.filter((t) => { const s = folded(`${t.shown} ${t.note}`); return ws.every((w) => s.includes(w)); }) : [...items];
}

/**
 * The groups to draw, empty ones left out: dated to-dos by day, then those with no date under each note's title. `rank` is the
 * place of a note (lower first), kept by the caller so that ticking a box, which makes its note the newest, moves nothing.
 */
export function groupTodos(items: readonly Todo[], today: string, end: string, rank: (noteId: string) => number): TodoGroup[] {
  const order = (a: Todo, b: Todo) => rank(a.noteId) - rank(b.noteId) || a.line - b.line;
  const by = new Map<WhenId, Todo[]>();
  for (const t of items) { const id = whenOf(t.due, today, end); by.set(id, [...(by.get(id) ?? []), t]); }
  const out: TodoGroup[] = [];
  for (const id of ["overdue", "today", "week", "later"] as const) {
    const list = by.get(id);
    if (list) out.push({ id, count: list.length, parts: [{ note: null, key: id, items: list.sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || order(a, b)) }] });
  }
  const none = by.get("none")?.sort(order);
  if (none) {
    const parts: TodoGroup["parts"] = [];
    for (const t of none) {
      const last = parts[parts.length - 1];
      if (last?.key === t.noteId) last.items.push(t);
      else parts.push({ note: t.note, key: t.noteId, items: [t] });
    }
    out.push({ id: "none", count: none.length, parts });
  }
  return out;
}

/**
 * Where a to-do is in the note as it reads now, open or `done`: its own line when that still holds its words, else the nearest
 * line that does; -1 when no line does. Two lines with the same words are told apart by their distance from the old place.
 */
export function findTodo(markdown: string, todo: Pick<Todo, "line" | "text">, done: boolean): number {
  let at = -1;
  scanLines(markdown).forEach(({ text, code }, i) => {
    const m = code ? null : text.match(TASK_LINE);
    if (!m || (m[2] !== " ") !== done || (m[3] ?? "").slice(1).trim() !== todo.text) return;
    if (at < 0 || Math.abs(i - todo.line) < Math.abs(at - todo.line)) at = i;
  });
  return at;
}

/** Whether the line a to-do was seen on still has its words, open or `done`. A press that finds it so already must not go on to another line with the same words. */
export function standsAt(markdown: string, todo: Pick<Todo, "line" | "text">, done: boolean): boolean {
  const at = scanLines(markdown)[todo.line], m = at && !at.code ? at.text.match(TASK_LINE) : null;
  return !!m && (m[2] !== " ") === done && (m[3] ?? "").slice(1).trim() === todo.text;
}

/** Any line by its words, the nearest to where it was (a link from Files, "About this file"); -1 when it is gone. */
export function findLine(markdown: string, spot: Pick<Todo, "line" | "text">): number {
  let at = -1;
  markdown.split("\n").forEach((line, i) => { if (line.replace(/\r$/, "").slice(0, spot.text.length) === spot.text && (at < 0 || Math.abs(i - spot.line) < Math.abs(at - spot.line))) at = i; });
  return at;
}

/** The note with the to-do ticked (or unticked again), or null when it is not there to change. Only that line changes. */
export function setTodo(markdown: string, todo: Pick<Todo, "line" | "text">, done: boolean): { text: string; line: number } | null {
  const line = findTodo(markdown, todo, !done);
  if (line < 0) return null;
  const text = toggleTaskLine(markdown, line, done);
  return text === markdown ? null : { text, line };
}
