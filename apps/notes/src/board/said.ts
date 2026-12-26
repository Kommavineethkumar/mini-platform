// A day a to-do says in words ("by Friday", "due Monday", "tomorrow"), for a task that is made from it. The dates written with
// figures are read by todos/model.ts, for every to-do; these are read only on the way to Board, where the day shows and can be
// changed. Only what is certain counts: "after Friday", "by next Friday" and "Friday's list" are left to the person.
import { addDays, dateOf, plainWords } from "../todos/model";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY = /\b(?:by|due|due by|due on)(?: the)?(?: end of)? (sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)(?![\p{L}\p{N}'’-])/iu;
const NEAR = /\b(?:(?:by|due|due by|due on)(?: the)?(?: end of)? (today|tonight|tomorrow)(?![\p{L}\p{N}'’-])|(today|tonight|tomorrow)[.!]?$)/iu;

/** The title without its "tomorrow", which the date says: read a day later, the word would name another day. "By Friday" stays, as written. */
export function withoutNear(words: string): string {
  const rest = words.replace(NEAR, "").replace(/\s+/g, " ").replace(/[\s,;:–-]+$/, "").trim();
  return rest || words;
}

/** The day, counted from the one the note was made on, or null: nothing certain is said, or it is past. */
export function saidDay(text: string, made: string, today: string): string | null {
  // Code names no day.
  const words = plainWords(text.replace(/`[^`]*`/g, " ")).trim();
  const near = NEAR.exec(words);
  // The words of an older note may be from any day since, so its "tomorrow" is no day anyone can name.
  if (near) return made === today ? addDays(today, /tomorrow/i.test(near[1] ?? near[2] ?? "") ? 1 : 0) : null;
  const named = WEEKDAY.exec(words)?.[1];
  if (!named) return null;
  const ahead = (DAYS.indexOf(named.slice(0, 3).toLowerCase()) - dateOf(made).getDay() + 7) % 7;
  // "By Friday" written on a Friday may be either one.
  if (!ahead) return null;
  const day = addDays(made, ahead);
  return day >= today ? day : null;
}
