// "Free it" after a task is marked done: the time still to come for it on the person's Schedule. Pure: what Board asks Schedule, how
// it reads the answers, and the words. DoneTime.tsx asks and draws. Board asks once, right after the finish, and only a Schedule
// that can free such time and put it back; nothing is said when there is none, and nothing is freed without the press.
import { BOARD_APP, PLANNED, readPlanned, type PlannedSlot, type Slot } from "./taskTime";
import { dayWord, startClock } from "@mini/kit/src/planTimeModel";

export const FREE_TIME = "schedule.about.free.v1";
export const RESTORE_TIME = "schedule.about.restore.v1";
const NEEDED = [PLANNED, FREE_TIME, RESTORE_TIME];
/** The most tasks one ask names. */
const MOST = 50;

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

/** Whether this Schedule can do it, from the host's list of actions. */
export function canFree(listing: unknown): boolean {
  const { actions } = rec(listing), here = new Set((Array.isArray(actions) ? actions : []).map((a) => rec(a).id));
  return NEEDED.every((id) => here.has(id));
}

/** Time that is still on the schedule for tasks that are done. */
export interface TimeLeft { tasks: string[]; /** Soonest first. */ slots: PlannedSlot[] }

export const leftAsk = (tasks: readonly string[]) => ({ app: BOARD_APP, tasks: tasks.slice(0, MOST) });
/** What can be freed: all of it still to come, and none that repeats. Null when there is none. */
export function readLeft(out: unknown, tasks: readonly string[], now: number): TimeLeft | null {
  const { events } = rec(out), repeats = new Set((Array.isArray(events) ? events : []).filter((e) => rec(e).repeats === true).map((e) => rec(e).eventId));
  const slots = tasks.slice(0, MOST).flatMap((id) => readPlanned(out, id, now).map((s) => ({ id, s }))).filter(({ s }) => s.start > now && !repeats.has(s.eventId)).sort((a, b) => a.s.start - b.s.start);
  return slots.length ? { tasks: [...new Set(slots.map((x) => x.id))], slots: slots.map((x) => x.s) } : null;
}
export const freeAsk = (t: TimeLeft) => ({ tasks: t.tasks, events: t.slots.map((s) => s.eventId).slice(0, MOST) });

/** What a press came to: the key to put it back with, or why nothing was freed. */
export function readFreed(out: unknown): { key: string; freed: number } | { why: string } {
  const { freed, key, message } = rec(out);
  if (typeof freed === "number" && freed > 0 && typeof key === "string" && key) return { key, freed };
  return { why: typeof message === "string" && message ? message.slice(0, 200) : NOT_FREED };
}
export function readRestored(out: unknown): { restored: number } | { why: string } {
  const { restored, message } = rec(out);
  return typeof restored === "number" && restored > 0 ? { restored } : { why: typeof message === "string" && message ? message.slice(0, 200) : NOT_BACK };
}
export const NOT_FREED = "That time was not freed. Open Schedule to look at it.";
const NOT_BACK = "That time could not be put back. Open Schedule to look at it.";

// ------------------------------------------------------------------ words

/** "today at 3:00 PM", "on Fri at 3:00 PM", "on Fri, Jan 9 at 3:00 PM". */
function atWords(s: Slot, today: string): string {
  const day = dayWord(s.day, today).replace(/,$/, "");
  return `${/^To(day|morrow)$/.test(day) ? day.toLowerCase() : `on ${day}`} at ${startClock(s)}`;
}
const NAME_MAX = 48;
const cut = (title: string): string => { const t = [...title.trim()]; return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : t.join(""); };
/** Under the message about the task that was moved, or with its title when it stands alone. */
export function leftSaid(t: TimeLeft, today: string, title?: string): string {
  const [first] = t.slots, n = t.slots.length;
  if (!first) return "";
  if (t.tasks.length > 1) return `${t.tasks.length} tasks you finished still have time on your schedule`;
  const what = n > 1 ? `has ${n} times on your schedule, the first ${atWords(first, today)}` : `has time on your schedule ${atWords(first, today)}`;
  return title ? `“${cut(title)}” still ${what}` : `Still ${what}`;
}
export const freeLabel = (t: TimeLeft): string => (t.slots.length > 1 ? "Free them" : "Free it");
export const freedWords = (n: number): string => (n > 1 ? `Freed ${n} times on your schedule` : "That time is free again");
export const backWords = (n: number): string => (n > 1 ? `${n} times are back on your schedule.` : "That time is back on your schedule.");
