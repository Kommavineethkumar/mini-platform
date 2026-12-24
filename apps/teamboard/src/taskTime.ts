// "Plan time" on a task: an hour on the person's own Schedule for it, without leaving Board. Pure: what Board asks Schedule,
// how it reads the answers, and the words it says. PlanTime.tsx draws it and sends the asks. What Canvas asks
// in the same way is in the kit (planTimeModel.ts), and this file gives it Board's side.
//
// Board asks for three things, all by action: open times (`schedule.time.open.v1`, times only), one Only me event for this task
// (`schedule.event.create.v1` with `about`), and when this task is planned (`schedule.about.list.v1`, answered to Board alone).
// The task's title goes into that one event, which nobody else sees, whatever board the task is on. Nothing is written on the
// task, so a planned time is never a copy that can go out of date: it is read from Schedule each time.
import { bare, inOrganisation, type Ctx, type Task } from "./core";
import { dayWord, planForm, planInput, slotWords, startClock, type Length, type PlanFor, type Slot } from "@mini/kit/src/planTimeModel";

export {
  ADD_EVENT, LENGTHS, LENGTH_LABEL, OFFERED, OPEN_TIME, PLANNED, SCHEDULE_APP, UNDO_EVENT, canPlan, clockWords, dayWord, eventTitle, localeHour12, offerOf, openDay, readLength, readPlanned, readTimes, slotOf, slotWords,
  type Length, type Offer, type PlannedSlot, type Slot,
} from "@mini/kit/src/planTimeModel";

export const BOARD_APP = "dev.mini.teamboard";
/** Remembered on this device under this `storage.kv` key. */
export const LENGTH_KEY = "teamboard.plan.length.v1";

export type PlanTask = PlanFor;
/** A task as Schedule is told of it. Only me events are the workspace's, whichever project was open, so in a team the task's project goes with it. */
export const planTask = (t: Pick<Task, "id" | "title" | "projectId">, at: Ctx | undefined | null): PlanTask => ({ id: t.id, title: t.title, ...(inOrganisation(at) ? { project: bare(t.projectId) } : {}) });
export const addInput = (t: PlanTask, s: Slot) => planInput(BOARD_APP, t, s);
/** Schedule's New event form, filled in for this task and not saved, at the first open time when there is one. */
export const openForm = (t: PlanTask, length: Length, first: Slot | undefined, now: number) => planForm(BOARD_APP, t, length, first, now);

/** "Planned Thu 2:00 – 3:00 PM", with how many more there are. `due`: a day still ahead that the soonest of them misses is said; one that has passed says so itself, in its field. */
export function plannedWords(all: readonly Slot[], today: string, due = ""): string {
  const first = all[0];
  if (!first) return "";
  const words = slotWords(first, today).replace(/^To(day|morrow)/, "to$1");
  return `Planned ${words}${all.length > 1 ? ` and ${all.length - 1} more` : ""}${due >= today && first.day > due ? ", after it is due" : ""}`;
}

/** Its start alone, for a list of today's tasks: "Planned 2:00 PM", "Planned tomorrow 9:00 AM". */
export function plannedAt(s: Slot, today: string): string {
  const at = startClock(s);
  return s.day === today ? `Planned ${at}` : `Planned ${dayWord(s.day, today).replace(/^Tomorrow/, "tomorrow")} ${at}`;
}
