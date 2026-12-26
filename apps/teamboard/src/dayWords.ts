// "Call the dentist tomorrow": the day a new task's words say it is due, read as a widget's box reads it (the kit's `dayInLine`),
// so the same line makes the same task wherever it is typed. What was read is shown before the task is added (DueRead.tsx). Pure.
import { dateOrder, dayInLine } from "@mini/kit/src/quickAdd";
import { dayString } from "./core";

export interface DayRead { /** The title without the words for the day. */ title: string; /** YYYY-MM-DD. */ due: string }

/** "Read about the sun", "Watch Good Friday": the word is a name, not a day to be done by. */
const A_NAME = /\s(?:the|an?|my|our|good|black)$/i;

/** The due date `typed` names, or null: none, a day gone by, or a day that is what the task is about. */
export function readDue(typed: string, now = Date.now(), order = dateOrder()): DayRead | null {
  const read = dayInLine(typed.trim(), { now, order }), due = read && dayString(new Date(read.day));
  return read && due && due >= dayString(new Date(now)) && !A_NAME.test(read.title) ? { title: read.title, due } : null;
}
