// The decisions in "Add to Board": which lines of a note are decisions, the day they were made and the words the task gets
// in its notes. Pure. What counts as decided is what "Write a follow-up" reads (followup/model.ts); a point under a decision
// is part of it and no decision of its own. On Board a decision is a task labelled "Decision", as its own "Mark as decision"
// makes one (apps/teamboard/src/decisions.ts): it rests in the board's first column until someone moves it.
import { withoutPictures } from "../core";
import { readFollowUp } from "../followup/model";
import { MEETING_KEY, meetingBook, meetingDay } from "../meeting/record";
import { dateOf, dayOf, daysBetween, dueOf, withoutDate } from "../todos/model";

export { MEETING_KEY };
/** Board's own label for a decision. */
export const DECISION_LABEL = "Decision";

export interface DecisionLine { /** 0-based. */ line: number; text: string; done: false; decision: true }

/** Every way a line or a heading can say something was decided has one of these in it, so most notes are not read further. */
const MAYBE = /deci[ds]|agree/i;
export const decisionLines = (markdown: string): DecisionLine[] => (!MAYBE.test(markdown) ? [] : readFollowUp(markdown).lines.decided.flatMap((l): DecisionLine[] => {
  const text = withoutPictures(l.text).trim();
  return l.under || !text ? [] : [{ line: l.line, text, done: false, decision: true }];
}));

/** What the sheet and its menu entry are called. */
export const boardWords = (todos: boolean, decisions: boolean): string => (!decisions ? "Add to-dos to Board" : todos ? "Add to Board" : "Add decisions to Board");

/** A note changed longer than this after it was made may hold decisions of any day in between. */
const ONE_SITTING = 7;
/**
 * The day the note's decisions were made: its meeting's, else the date on its "Date:" line, else the one in its title when the
 * note was made about then ("Launch on 5 March" names another day), else the day it was made when it was not kept up long
 * after. Null when none says, and never a day still to come.
 */
export function decidedDay(markdown: string, note: { id: string; createdAt?: number | undefined; updatedAt?: number | undefined }, meetings: unknown, today: string): string | null {
  const made = note.createdAt ? dayOf(new Date(note.createdAt)) : null;
  const meeting = meetingBook(meetings).filter((m) => m.noteId === note.id).pop();
  const lines = markdown.split("\n", 12), title = lines.find((l) => l.trim()) ?? "", dated = lines.find((l) => /^[\s>*_-]*date[*_\s]*:/i.test(l)) ?? "";
  const named = dueOf(title, made ?? today), then = named && made && Math.abs(daysBetween(made, named)) <= 1 ? named : null;
  const fresh = made && note.updatedAt && daysBetween(made, dayOf(new Date(note.updatedAt))) <= ONE_SITTING ? made : null;
  return [meeting ? meetingDay(meeting) : null, dueOf(dated, made ?? today), then, fresh].find((d) => d && d <= today) ?? null;
}

/** "Decided on Dec 24 in Design review". `from` is null where others read it: a note's title is only for the person's own board. */
export function decidedWords(day: string | null, from: string | null, today: string, locale?: string): string | null {
  const on = day && dateOf(day).toLocaleDateString(locale, { day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  const named = from && (day ? withoutDate(from, day, today) : from);
  return on || named ? `Decided${on ? ` on ${on}` : ""}${named ? ` in ${named}` : ""}` : null;
}
