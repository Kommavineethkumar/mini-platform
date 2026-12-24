// Close the day (Labs, `labsWrapup`): the two ways on from the wrap-up card into another app. A time that was set aside today and
// passed is planned again in Schedule, and Check-ins is opened on the day. Pure. Neither changes anything by itself: Schedule gets
// what it needs to fill in its own form, which saves nothing until the person says so, and Check-ins gets a date and nothing else.
// Moving the task itself is in settle.ts.
import type { OpenTarget } from "./types";
import { dayOf } from "./days";

export const SCHEDULE_APP = "dev.mini.schedule";
export const CHECKIN_APP = "dev.mini.checkin";
export const PLANNED_TODAY = "schedule.about.today.v1";
const BOARD_APP = "dev.mini.teamboard";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export interface Planned { task: string; start: string; minutes: number }
const STAMP = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

/** The times Schedule says are over, checked: only today's, and only as long as a time can be. */
export function plannedOf(out: unknown, now: number): Planned[] {
  const today = dayOf(now);
  return (isObj(out) && Array.isArray(out.tasks) ? out.tasks : []).slice(0, 100).flatMap((x): Planned[] => {
    if (!isObj(x) || typeof x.task !== "string" || typeof x.start !== "string" || typeof x.end !== "string" || !STAMP.test(x.start) || !STAMP.test(x.end)) return [];
    const minutes = Math.round((new Date(x.end).getTime() - new Date(x.start).getTime()) / 60_000);
    return x.start.startsWith(today) && minutes >= 5 && minutes < 1440 ? [{ task: x.task, start: x.start, minutes }] : [];
  });
}

/** A time of the person's own today that is on now or still to come. */
export interface Ahead { title: string; start: number; end: number }
/** A time set aside for a task has the task's name, as long as an event's title can be (`titleOf` in Schedule's taskBlocks.ts). Schedule does not say here which task it is for. */
export const sameName = (event: string, task: string): boolean => { const name = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 120).trim(); return !!name(event) && name(event) === name(task); };
/** The person's own times in what `schedule.day.v1` says of today that are not over, soonest first. One with its title kept back tells nothing. */
export function aheadOf(out: unknown, now: number): Ahead[] {
  const today = dayOf(now);
  return (isObj(out) && Array.isArray(out.events) ? out.events : []).flatMap((x): Ahead[] => {
    if (!isObj(x) || x.private !== true || x.busy === true || typeof x.title !== "string" || typeof x.start !== "string" || typeof x.end !== "string" || !STAMP.test(x.start) || !STAMP.test(x.end)) return [];
    const start = new Date(x.start).getTime(), end = new Date(x.end).getTime();
    return x.start.startsWith(today) && end > now && end > start ? [{ title: x.title, start, end }] : [];
  }).sort((a, b) => a.start - b.start);
}

/**
 * Schedule's own form, filled in for the task at the same hour of `day`. `at` keeps a restored window from asking again. `project`:
 * whose board the task is on, as the Board says it, so that the new time leads back to that one.
 */
export function planAgain(t: { id: string; title: string }, p: Planned, day: string, now: number, project?: string): OpenTarget {
  const title = t.title.slice(0, 120).replace(/[\ud800-\udbff]$/, "").trim();
  return { app: SCHEDULE_APP, view: "main", params: { planFor: { app: BOARD_APP, task: t.id, title, ...(project !== undefined ? { project } : {}), minutes: p.minutes, start: `${day}${p.start.slice(10)}` }, at: now } };
}

/** Check-ins, asked to gather today: the date and when it was asked, nothing of what the day held. */
export const writeCheckin = (now: number): OpenTarget => ({ app: CHECKIN_APP, view: "main", params: { fromDay: dayOf(now), at: now } });
