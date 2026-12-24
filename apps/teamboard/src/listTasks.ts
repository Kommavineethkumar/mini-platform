// Tasks from a list (Labs, Board's own `labsTasksFromList` setting, off by default): lines pasted from a note or a
// spreadsheet column, read as tasks. Pure, and nothing leaves the device to do it.
//
// It only takes off what it is sure of: a mark at the start, and "@name" or a date at the end. Anything it cannot read for
// certain ("5/3", a name nobody here has) stays in the title, with a word about it. What it took off can be put back.
import type { Person } from "./core";
import { addDays, isDay, weekStart } from "./plan";

/** Lines taken at once. The rest wait in the box. */
export const LIST_MAX = 50;
/** The longest title the board takes. */
export const LIST_TITLE_MAX = 200;
/** The longest notes a board takes. */
export const LIST_NOTES_MAX = 10_000;
/** The start of a text, never ending in half a character: an emoji is two units long. */
const cutTo = (text: string, n: number): string => (text.length > n ? text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "") : text);

export interface ListRow {
  key: number;
  /** The line as it was written. */
  line: string;
  title: string;
  /** Left out rows are shown and not added. */
  include: boolean;
  /** Its checkbox was ticked: it is finished work. */
  done: boolean;
  /** `words`: what was taken off the title for it. */
  who: { id: string; name: string; words: string } | null;
  due: { day: string; words: string } | null;
  /** The whole line, when it is too long for a title. */
  notes: string | null;
  hint: string | null;
}
export interface ParsedList {
  rows: ListRow[];
  /** Lines past the first {@link LIST_MAX}, as text. */
  rest: string;
  restCount: number;
}
export interface ListContext { today: string; people: readonly Person[]; meId: string }

const MARK = /^\s*(?:[-*+•‣◦▪●·–—>]\s+|\(?\d{1,3}[.)]\s+|\(?[a-z]\)\s+|\[([ xX✓✔-]?)\]\s*|([☐☑☒✓✔✅])\s*)/u;
const DONE_MARKS = ["x", "X", "✓", "✔", "☑", "☒", "✅"];

/** The line without its bullets, numbers and checkboxes, and whether a checkbox said it is done. */
export function stripMarks(line: string): { text: string; done: boolean } {
  let text = line, done = false;
  for (let i = 0; i < 4; i++) {
    const m = MARK.exec(text);
    if (!m) break;
    if (DONE_MARKS.includes(m[1] || m[2] || "")) done = true;
    text = text.slice(m[0].length);
  }
  return { text: text.trim(), done };
}

// ---------------------------------------------------------------- dates

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** Which of `names` a word is, in full or cut to at least three letters ("Tue", "Tues", "Sept"); -1 for none. */
const nameIndex = (names: readonly string[], word: string): number => (word.length < 3 ? -1 : names.findIndex((n) => n.startsWith(word)));

function dayOf(y: number, m: number, d: number): string | null {
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return at.toISOString().slice(0, 10);
}
/** A day and month with no year: this year's, or next year's when that is more than half a year ago. */
function nearest(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  const here = dayOf(y, m, d);
  return here && here >= addDays(today, -182) ? here : dayOf(y + 1, m, d) ?? here;
}
function dated(m: number, d: number, year: string | undefined, today: string): string | null {
  if (!year) return nearest(m, d, today);
  return dayOf(year.length === 2 ? 2000 + Number(year) : Number(year), m, d);
}

/**
 * The day some words name, or null when they name none for certain: today, tomorrow, a weekday (the next one, today included),
 * "next Fri" (the one in the next week), 2026-03-05, 5 Mar, March 5th 2026, 13.3., 13/3. "5/3" is two days, so it is neither.
 */
export function parseDay(words: string, today: string): string | null {
  const s = words.toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/g, "$1").replace(/([a-z])\./g, "$1").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (s === "today") return today;
  if (s === "tomorrow") return addDays(today, 1);
  if (isDay(s)) { const [y, m, d] = s.split("-").map(Number); return dayOf(y ?? 0, m ?? 0, d ?? 0); }
  const week = /^(?:(this|next) )?([a-z]+)$/.exec(s);
  const weekday = week ? nameIndex(WEEKDAYS, week[2] ?? "") : -1;
  if (weekday >= 0) {
    const day = addDays(weekStart(today), weekday);
    return week?.[1] === "next" || day < today ? addDays(day, 7) : day;
  }
  const lead = /^([a-z]+) (.*\d.*)$/.exec(s);
  if (lead?.[1] && lead[2] && nameIndex(WEEKDAYS, lead[1]) >= 0) return parseDay(lead[2], today);
  const dayFirst = /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(s);
  if (dayFirst) { const m = nameIndex(MONTHS, dayFirst[2] ?? ""); return m < 0 ? null : dated(m + 1, Number(dayFirst[1]), dayFirst[3], today); }
  const monthFirst = /^([a-z]+) (\d{1,2})(?: (\d{4}))?$/.exec(s);
  if (monthFirst) { const m = nameIndex(MONTHS, monthFirst[1] ?? ""); return m < 0 ? null : dated(m + 1, Number(monthFirst[2]), monthFirst[3], today); }
  const dots = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)?$/.exec(s);
  if (dots) return dated(Number(dots[2]), Number(dots[1]), dots[3], today);
  const slashes = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(s);
  if (slashes) {
    const a = Number(slashes[1]), b = Number(slashes[2]);
    if (a > 12 || a === b) return dated(b, a, slashes[3], today);
    if (b > 12) return dated(a, b, slashes[3], today);
  }
  return null;
}
/** "24/7", "1.5" and "2/2" are often not dates, so without "due" before them they are not read as one. */
const barePair = (words: string): boolean => /^\d{1,2}[./]\d{1,2}$/.test(words.trim());
const maybeNot = (words: string) => ({ hint: `“${words.trim()}” may not be a date, so it stays in the title. Write “due” before it if it is.` });
const twoDays = (words: string): boolean => /^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(words.trim());

/** "Fri, Mar 13", with the year when it is another one. */
export function dayWords(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC", ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
}

// ---------------------------------------------------------------- what stands at the end of a line

const cut = (text: string, at: number): { text: string; words: string } => {
  const head = text.slice(0, at).replace(/[\s,;:(–—|-]+$/u, "");
  return { text: head, words: text.slice(head.length) };
};
const LOOSE_BEFORE = new Set(["for", "from", "of", "on", "since", "until", "till", "before", "after", "at", "the", "to", "and", "or", "in", "with", "by"]);

type Taken<T> = ({ text: string; words: string } & T) | { hint: string } | null;
function takeDue(text: string, today: string): Taken<{ day: string }> {
  const said = /^(?:.*[\s,;(–—|-])?((?:due|by)\b:?\s*(?:on\s+)?([^@()]{2,28}?)\)?[.;]?)$/iu.exec(text);
  if (said?.[1] && said[2]) {
    const day = parseDay(said[2], today), at = text.length - said[1].length;
    if (day && at > 0 && /^by/i.test(said[1]) && barePair(said[2])) return maybeNot(said[2]);
    if (day && at > 0) { const c = cut(text, at); if (c.text) return { ...c, day }; }
    if (at > 0 && twoDays(said[2])) return { hint: `“${said[2].trim()}” could be two dates, so it stays in the title.` };
  }
  // A date with no word before it, set apart by a comma, a dash or a bracket: "Send the slides, 5 Mar".
  const apart = /^.*(?:[,;(–—|]|\s-)\s*([^@(),;]{2,24}?)\)?$/u.exec(text);
  const loose = apart?.[1] ? parseDay(apart[1], today) : null;
  if (apart?.[1] && loose && barePair(apart[1])) return maybeNot(apart[1]);
  if (apart?.[1] && loose) { const c = cut(text, text.length - (/\)$/.test(text) ? 1 : 0) - apart[1].length); if (c.text) return { ...c, day: loose }; }
  const bare = /(\S+)\s+(\d{4}-\d{2}-\d{2})$/.exec(text);
  const day = bare?.[2] ? parseDay(bare[2], today) : null;
  if (bare?.[1] && bare[2] && day && !LOOSE_BEFORE.has(bare[1].toLowerCase())) return { ...cut(text, text.length - bare[2].length), day };
  return null;
}

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

function takeWho(text: string, c: ListContext): Taken<{ id: string; name: string }> {
  const m = /(?:^|[\s,;(])(@([\p{L}\p{N}][^@()]*?)\)?[.,;]?)$/u.exec(text);
  if (!m?.[1] || !m[2]) return null;
  const name = fold(m[2]);
  const full = c.people.filter((p) => (name === "me" ? p.id === c.meId : fold(p.name) === name));
  const found = full.length ? full : c.people.filter((p) => fold(p.name).split(" ")[0] === name);
  const [person] = found;
  if (person && found.length === 1) {
    const rest = cut(text, text.length - m[1].length);
    return rest.text ? { ...rest, id: person.id, name: person.name } : null;
  }
  if (found.length > 1) return { hint: `More than one person here is called “${m[2].trim()}”, so it stays in the title.` };
  return /\s/.test(name) ? null : { hint: `Nobody on this board is called “${m[2].trim()}”, so it stays in the title.` };
}

function readLine(raw: string, key: number, c: ListContext): ListRow | null {
  // Cells side by side in a spreadsheet arrive with tabs between them.
  const line = raw.split("\t").map((x) => x.trim()).filter(Boolean).join(", ").replace(/\s+/g, " ").trim();
  const { text: whole, done } = stripMarks(line);
  if (!/[\p{L}\p{N}]/u.test(whole)) return null; // empty, or a rule such as "---"
  let title = whole, who: ListRow["who"] = null, due: ListRow["due"] = null, hint: string | null = null;
  // A name or a date stands at the end of a short line; a pasted paragraph is only a long title.
  for (let i = 0; i < 2 && whole.length < 1000; i++) {
    const d: Taken<{ day: string }> = due ? null : takeDue(title, c.today);
    if (d && "day" in d) { due = { day: d.day, words: d.words }; title = d.text; }
    const w: Taken<{ id: string; name: string }> = who ? null : takeWho(title, c);
    if (w && "id" in w) { who = { id: w.id, name: w.name, words: w.words }; title = w.text; }
    if (!i) hint = (w && "hint" in w && w.hint) || (d && "hint" in d && d.hint) || null;
  }
  let notes: string | null = null;
  if (title.length > LIST_TITLE_MAX) {
    notes = cutTo(whole, LIST_NOTES_MAX);
    title = `${cutTo(title, LIST_TITLE_MAX - 1).replace(/\s+\S*$/, "")}…`;
    hint = notes === whole ? "A long line: the task’s notes keep all of it." : "A very long line: the task’s notes keep the start of it, and the end is left out.";
  }
  return { key, line, title, include: !done, done, who, due, notes, hint };
}

export function parseList(text: string, c: ListContext): ParsedList {
  const lines = text.split(/\r\n|\r|\n/);
  const rows: ListRow[] = [], rest: string[] = [];
  for (const raw of lines) {
    const row = readLine(raw, rows.length + 1, c);
    if (!row) continue;
    if (rows.length < LIST_MAX) rows.push(row);
    else rest.push(raw);
  }
  return { rows, rest: rest.join("\n"), restCount: rest.length };
}

/** Puts back into the title what was read as a person or a date. */
export function putBack(row: ListRow, part: "who" | "due"): ListRow {
  const words = row[part]?.words;
  return words === undefined ? row : { ...row, title: cutTo(`${row.title}${words}`, LIST_TITLE_MAX), [part]: null };
}

/** A row as a line again, with what was edited in it, so going back to the text loses nothing: a long line keeps all its words after a new title. */
export const rowLine = (row: ListRow, was: ListRow | undefined): string =>
  was && was.title === row.title && was.who === row.who && was.due === row.due ? row.line
    : `${row.done ? "[x] " : ""}${row.title}${row.notes ? `: ${row.notes}` : `${row.who?.words ?? ""}${row.due?.words ?? ""}`}`;
