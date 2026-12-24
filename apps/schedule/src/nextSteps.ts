// "Your next steps" (Labs, `labsNextSteps`, off by default): what the person said they would do, over all of their meetings, in one list,
// and what others took on in the meetings they run. Pure. It reads the next steps of the agenda's own room (cameOfIt.ts), which
// everyone on this schedule reads in each event already, so nobody sees more here. NextStepsDialog.tsx draws it.
//
// A step that became a task is not here: the Board says how that one goes.
import { dueSaid, stepDone, type LeftReader, type NextStep } from "./cameOfIt";
import { samePerson } from "./freeTime";
import { dayFromKey, startOfDay, startOnDay, type Person, type ScheduleEvent } from "./model";

/** A step with the time of the event it was written down in. */
export interface StepOf { step: NextStep; event: string; day: string; title: string; start: number; hostedBy: string }

export function stepsOf(left: Pick<LeftReader, "all">, events: ReadonlyMap<string, ScheduleEvent>): StepOf[] {
  return left.all().flatMap(({ event, day, left: { steps } }) => {
    const e = events.get(event), start = e && (startOnDay(e, day) ?? dayFromKey(day));
    return e && start !== null && start !== undefined ? steps.map((step) => ({ step, event, day, title: e.title, start, hostedBy: e.host.id })) : [];
  });
}

export interface NextSteps {
  mine: StepOf[];
  /** Asked of others: what this person wrote down for them, or came of a meeting this person hosts. */
  others: StepOf[];
  /** The person's own that are tasks on the Board, and not known to be finished there. */
  onBoard: number;
}
/** What is due comes first, the earliest first; then the rest, from the latest meeting on. */
const inOrder = (a: StepOf, b: StepOf): number =>
  (a.step.due ?? "9999").localeCompare(b.step.due ?? "9999") || b.start - a.start || a.step.at - b.step.at || (a.step.id < b.step.id ? -1 : 1);

export function nextSteps(all: readonly StepOf[], me: Person): NextSteps {
  const open = all.filter((s) => !stepDone(s.step)), own = open.filter((s) => samePerson(s.step.who, me)), task = (s: StepOf) => s.step.task?.state === "made";
  return {
    mine: own.filter((s) => !task(s)).sort(inOrder), onBoard: own.filter(task).length,
    others: open.filter((s) => !samePerson(s.step.who, me) && !task(s) && (s.step.by === me.id || s.hostedBy === me.id)).sort(inOrder),
  };
}

const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
export interface DueWords { text: string; late: boolean }
/** "Was due Mon, Feb 5", "Due today", "By Fri, Feb 9". */
export function dueWords(due: string | null, now: number): DueWords | null {
  const at = due === null ? null : dayFromKey(due);
  if (due === null || at === null) return null;
  const today = startOfDay(now);
  return at < today ? { text: `Was due ${dueSaid(due)}`, late: true } : { text: at === today ? "Due today" : `By ${dueSaid(due)}`, late: false };
}
/** Where a step comes from: "Launch review, Feb 5". */
export const cameFrom = (s: Pick<StepOf, "title" | "start">): string => `${s.title}, ${dayFmt.format(s.start)}`;
/** The words of the row in the menu that opens the list. */
export const stepsSaid = (n: NextSteps, now: number): string => {
  const late = n.mine.filter((s) => dueWords(s.step.due, now)?.late).length;
  return n.mine.length === 0 ? "Nothing waits for you" : `${n.mine.length} for you${late > 0 ? `, ${late} past the day it was due` : ""}`;
};
