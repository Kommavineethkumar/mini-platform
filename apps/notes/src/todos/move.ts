// "Not now" for a to-do in a note: the same line with its date moved, written the way the person wrote it. Pure logic; the worker reads
// and saves. A line whose date cannot be moved without guessing (two dates, a range) is not offered the move.
import { MONTHS, sayDate } from "@mini/sdk/days";
import { TASK_LINE, withoutPictures, type UndoHint, titleOf, wrongInput } from "../core";
import { addDays, dateOf, datesIn, dueOf, findTodo, standsAt } from "./model";

export const TODO_CHANGED = "That to-do changed in its note since, so the note was left as it is. Open the note to change it there.";
export const todoChanged = (): Error => Object.assign(new Error(TODO_CHANGED), { code: "conflict" });

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** A weekday right before the date ("Thu 24 Dec", "Thursday, 24 December"): it moves too, or it would no longer be true. */
const WEEKDAY = /(?<![\p{L}\p{N}])(Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(\.?,? )$/iu;

/** A name as long as the one it takes the place of ("Dec" or "December"), in capitals when that was. */
const like = (was: string, name: string): string => {
  const next = was.length > 5 || /^(?:march|april|june|july)$/i.test(was) ? name : name.slice(0, 3);
  return was.length > 1 && was === was.toUpperCase() ? next.toUpperCase() : next;
};
const ordinal = (n: number): string => (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

/** `day` written as `words` writes its own date: 2026-12-24, 24 Dec, 24th of December, Dec 24, 2026. */
function written(words: string, day: string): string {
  if (/^\d{4}-/.test(words)) return day;
  const d = dateOf(day), n = d.getDate();
  // The figures first (the year is the one with four), then the month's name.
  return words
    .replace(/\d+(st|nd|rd|th)?/gi, (m, th?: string) => (m.length === 4 && !th ? String(d.getFullYear()) : `${n}${th ? ordinal(n) : ""}`))
    .replace(/[a-z]{3,}/i, (m) => like(m, MONTHS[d.getMonth()] ?? ""));
}

/** The to-do's words with its date moved to `day`, or null when that cannot be done for sure. */
export function movedWords(text: string, today: string, day: string): string | null {
  const [at, more] = datesIn(text, today);
  if (!at || more) return null;
  const before = text.slice(0, at.at), named = WEEKDAY.exec(before);
  const lead = named ? `${before.slice(0, named.index)}${like(named[1] ?? "", DAYS[dateOf(day).getDay()] ?? "")}${named[2] ?? ""}` : before;
  const next = `${lead}${written(at.words, day)}${text.slice(at.at + at.words.length)}`;
  // Read again as every list reads it: the move is offered only when the line then says that day.
  return next !== text && dueOf(withoutPictures(next), today) === day ? next : null;
}

/**
 * Words with a day written into them the way a list reads it: "Pay rent 25 Dec", with the year where it would otherwise mean another. It
 * goes first when the words name a date themselves, because the first date of a line is when it is due.
 */
export function wordsWithDay(words: string, day: string, today: string): string {
  const d = dateOf(day), short = (year?: number) => sayDate(d.getDate(), (MONTHS[d.getMonth()] ?? "").slice(0, 3), year), full = short(d.getFullYear());
  const reads = [`${words} ${short()}`, `${words} ${full}`, `${full}: ${words}`];
  return reads.find((line) => dueOf(withoutPictures(line), today) === day) ?? `${day}: ${words}`;
}

/** Tomorrow, and the Monday of next week. */
export const laterDays = (today: string): { tomorrow: string; monday: string } => ({ tomorrow: addDays(today, 1), monday: addDays(today, 8 - (dateOf(today).getDay() || 7)) });

/** Where a dated to-do can be put off to, with its words for that day: tomorrow, and the Monday of next week when that is another day. None when its date cannot be moved for sure. */
export function laterWords(todo: { text: string; due: string | null }, today: string): { day: string; name: "tomorrow" | "next week"; words: string }[] {
  const { due } = todo, { tomorrow, monday } = laterDays(today);
  if (due === null) return [];
  return ([[tomorrow, "tomorrow"], ...(monday === tomorrow ? [] : [[monday, "next week"]])] as [string, "tomorrow" | "next week"][])
    .flatMap(([day, name]) => { const words = due < day ? movedWords(todo.text, today, day) : null; return words === null ? [] : [{ day, name, words }]; });
}

export interface TodoWords { id: string; line: number; text: string; words: string }

/** The note's text with the words of one open to-do changed, or the reason it was left alone. Only that line changes. */
export function rewordIn(text: string, input: TodoWords): string {
  if (!Number.isSafeInteger(input?.line) || input.line < 0) throw wrongInput('"line" must be a line number, 0 for the first');
  if (typeof input.text !== "string" || !input.text) throw wrongInput('"text" must be the words after the box');
  const words = input.words;
  if (typeof words !== "string" || !words.trim() || words !== words.trim() || /[\r\n]/.test(words) || words.length > 2000) throw wrongInput('"words" must be the new words, on one line');
  const line = standsAt(text, { line: input.line, text: words }, false) && words !== input.text ? -1 : findTodo(text, { line: input.line, text: input.text }, false);
  if (line < 0) throw todoChanged();
  const lines = text.split("\n"), raw = lines[line] ?? "", cr = raw.endsWith("\r") ? "\r" : "";
  const row = cr ? raw.slice(0, -1) : raw, at = row.lastIndexOf(input.text);
  if (at < 0 || !TASK_LINE.test(row)) throw todoChanged();
  lines[line] = `${row.slice(0, at)}${words}${row.slice(at + input.text.length)}${cr}`;
  return lines.join("\n");
}

export const undoReword = (input: TodoWords, note: string): UndoHint =>
  ({ action: "notes.todo.reword.v1", input: { id: input.id, line: input.line, text: input.words, words: input.text }, title: `Put the words of a to-do in “${titleOf(note)}” back` });
