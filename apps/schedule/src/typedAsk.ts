// "Type an event" from the Up next widget (schedule.event.type.v1): one plain line ("Lunch with Sam tomorrow 1pm") becomes one of
// the person's own events. The line is read by the reader the Labs line uses (typeEvent.ts) and written the way an ask from Chat is
// (askedEvent.ts): an Only me event, nobody invited, never a team schedule. A line that does not say what and when is refused with
// what to add, and the words stay in the box. What was added is said in full, day and time, with Undo, so a guess is never hidden.
import { eventOf, newDraft } from "./form";
import { MINUTE, addDays, dayFromKey, eventProblem, rangeLabel, repeatSaid, startOfDay, type Person, type ScheduleEvent, type WeekStart } from "./model";
import { everySaid } from "./onDays";
import { clean } from "./reminders";
import { NO_DAY, ONE_DAY, daySaid, readLine, typedDraft } from "./typeEvent";
import { EXAMPLE } from "./typedLine";
import { ownFromText, type Own } from "./ownRemind";
import { onOfDays, perWeekday } from "./weekdays";

export const UNDO = "Undo";
const LINE_MAX = 500;
const YEAR_DAYS = 366;

const DATE_IN_FIGURES = /(?<![\d./])(?!24\/7\b)\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?|\.\d{1,2}\.(?:\d{2,4})?)(?![\d/])/;

/** An end that was typed and not read as a day. */
const OPEN_END = /\b(?:until|till?)\s+\w/i;

/** A typed line on its way to the screen. A class, so an ask from Chat can never pass for one. */
export class TypedLine {
  constructor(readonly line: string, readonly weekStart: WeekStart = 1) {}
}

/**
 * The event a line says, or one plain sentence for what is missing. A name after "with" stays in the title: nobody is invited.
 * `others` are its other weekdays when it is on several ("Class every Tue and Thu 5pm"), each kept beside it (weekdays.ts).
 */
export function eventFromLine(typed: TypedLine, now: number, me: Person): { value: ScheduleEvent; others?: ScheduleEvent[]; remind?: Own } | { message: string } {
  const line = clean(typed.line, LINE_MAX);
  if (!line) return { message: `Type what and when, like “${EXAMPLE}”.` };
  const t = readLine(line, { now, weekStart: typed.weekStart, names: [], several: true });
  if (t.notes.some((n) => n.startsWith(ONE_DAY))) return { message: "Add one day at a time, or use New event in Schedule." };
  // Nothing here says whether "5/3" is in March or in May, and today would be a guess.
  if (!t.dayNamed && DATE_IN_FIGURES.test(t.title)) return { message: "Write the day with its month in words, like 5 March." };
  if (t.notes.some((n) => n.endsWith(NO_DAY))) return { message: "That day could not be read. Write it like 5 March, or use New event in Schedule." };
  if (t.start === null || t.day === null) return { message: `Add a time, like “${EXAMPLE}”.` };
  if (!t.title) return { message: `Say what it is too, like “${EXAMPLE}”.` };
  // "Until March" is not a day, and without one the event would go on for good.
  if (t.repeat !== "none" && !t.until && OPEN_END.test(t.title)) return { message: "Say which day it ends, like until 31 March, or until the end of March." };
  const value = eventOf(typedDraft(newDraft(now, undefined, "me"), t), me, []);
  if (!value) return { message: "That time could not be read. Try it another way." };
  if (value.start < now - (now % MINUTE)) return { message: "That time has already passed." };
  if (value.start >= addDays(startOfDay(now), YEAR_DAYS)) return { message: "Pick a day within the next year." };
  const [first = value, ...others] = perWeekday(value, t.on ?? "", typed.weekStart);
  const problem = eventProblem(first), remind = ownFromText(t.remind);
  return problem ? { message: problem } : { value: first, ...(others.length ? { others } : {}), ...(remind ? { remind } : {}) };
}

/** "Added for Fri, Dec 25, 1 – 2 PM. Only you see it." No title: a notice may show where others look. */
export function addedWords(e: Pick<ScheduleEvent, "start" | "end" | "repeat" | "every" | "until">, now: number, hour12: boolean, others: readonly ScheduleEvent[] = []): string {
  const repeats = others.length ? everySaid(onOfDays([{ value: e as ScheduleEvent }, ...others.map((value) => ({ value }))]), e.every ?? 1).replace("Every", "every")
    : repeatSaid(e as ScheduleEvent)?.replace("Repeats ", "");
  const until = e.until ? dayFromKey(e.until) : null;
  return `Added for ${daySaid(startOfDay(e.start), now)}, ${rangeLabel(e.start, e.end, hour12)}${repeats ? `, ${repeats}` : ""}${until === null ? "" : ` until ${daySaid(until, now)}`}. Only you see it.`;
}
