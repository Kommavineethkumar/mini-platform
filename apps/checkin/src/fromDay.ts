// "Write a check-in" on the Dashboard's wrap-up of the day: Check-ins opens with what the person finished today picked in its
// own list. The hand-off is `{ fromDay: "YYYY-MM-DD", at }` and nothing else, so no word of a task or an event crosses: Check-ins
// reads the day itself, as "Pick what to include" always does. Nothing is written into the form until "Add to draft", and
// nothing is posted until the person posts it. Pure: App.tsx listens and draws.
import { doneTask, isBlocked, type Candidate, type Task } from "./core";
import { dayKey, nextWorkingDay } from "./yourDay";

/** View params come back with a restored window: a day asked for this long ago is not asked for again. */
const ASK_LASTS = 2 * 60_000;

/** When today was asked for (its `at`, to tell one ask from another), or null for anything that is not exactly that ask. */
export function dayAsked(params: unknown, now: number): number | null {
  if (typeof params !== "object" || params === null || Array.isArray(params)) return null;
  const { fromDay, at } = params as Record<string, unknown>;
  return fromDay === dayKey(now) && typeof at === "number" && Math.abs(now - at) <= ASK_LASTS ? at : null;
}

/** Since when to look for the day: from its start, or from a check-in posted today, whose lines were told there. */
export function sinceToday(last: number | null, now: number): number {
  const d = new Date(now), start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return last !== null && last > start && last <= now ? last : start;
}

/**
 * Whether a line is something finished since then. Board and Agent say when; Schedule, Focus and Notes are asked since the same
 * moment, so what they call done is all of it.
 */
export const finishedSince = (c: Candidate, since: number): boolean =>
  c.bucket === "done" && (c.source === "board" || c.source === "agent" ? c.at !== undefined && c.at >= since : true);

/**
 * The Board tasks the day is about: those in the finished column since then, and open ones that are blocked or due by the next
 * working day, finished ones first. Older finished work and the rest of the board stay out of the list, and so does what a bot or an agent has.
 */
export function dayTasks(tasks: Task[], doneColumn: string, since: number, now: number): Task[] {
  const by = dayKey(nextWorkingDay(now));
  const mine = tasks.filter((t) => {
    if (!t || (typeof t.assignee === "string" && /^(?:bot|agent):/.test(t.assignee))) return false;
    if (typeof (t.columnId ?? t.column) !== "string") return false;
    if (doneTask(t, doneColumn)) return typeof t.updatedAt === "number" && t.updatedAt >= since;
    return (typeof t.due === "string" && !!t.due && t.due.slice(0, 10) <= by) || (Array.isArray(t.labels ?? []) && (t.labels ?? []).every((l) => typeof l === "string") && isBlocked(t));
  });
  return [...mine.filter((t) => doneTask(t, doneColumn)), ...mine.filter((t) => !doneTask(t, doneColumn))];
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLocaleLowerCase();
/** Time set aside for a Board task carries the task's title: that it passed is no meeting, and says nothing about the task. */
export function withoutTaskTimes(items: Candidate[], tasks: readonly { title?: unknown }[]): Candidate[] {
  const titles = new Set(tasks.map((t) => (typeof t?.title === "string" ? plain(`Met: ${t.title}`) : "")));
  return items.filter((i) => i.source !== "schedule" || i.bucket !== "done" || !titles.has(plain(i.title)));
}

/** What the list says above it. `some`: whether anything was picked when it opened. */
export const dayWords = (some: boolean, draft: boolean): string =>
  `${some ? "What you finished today is picked. Nothing is shared until you post it." : "Nothing finished today was found, so nothing is picked."}${draft ? " Your draft below stays, and what you pick is added to it." : ""}`;
