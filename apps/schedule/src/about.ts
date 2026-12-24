// What an event was set aside for (`about` in model.ts): the coming events for a task of another app
// (schedule.about.list.v1), the words an event says it with, and what another app may open Schedule with. Pure.
//
// Such an event is an Only me event. The answer goes only to the app whose task it is, or to the person themselves, and it
// names nothing that app did not hand over itself: its own task ids, the event's id and its times.
import { localStamp } from "./agentEvents";
import { newDraft, type Draft, type Visibility } from "./form";
import { DAY_MINUTES, LIMITS, MINUTE, addDays, atMinute, dayFromKey, expandEvents, isAbout, startOfDay, type EventAbout, type Stored } from "./model";
import { clean } from "./reminders";

export const ABOUT_LIST_ACTION = "schedule.about.list.v1";

/** How many tasks one ask names, how many days ahead are looked at, and how many times come back for one task. */
export const MAX_TASKS = 100;
export const AHEAD_DAYS = 366;
export const PER_TASK = 10;

export interface PlannedEvents { events: { task: string; eventId: string; start: string; end: string }[]; incomplete?: boolean }

/** Who is asking, as the host says it (never as the input says it). */
export interface Asker { kind: string; appId?: string | undefined }

/** The app itself, or the person. Never another app, and never an assistant working for either. */
export const mayAskAbout = (actor: Asker | undefined, app: unknown, task?: string): boolean =>
  !task && typeof app === "string" && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === app));

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The events set aside for these tasks that are on now or still to come, soonest first. */
export function plannedFor(events: Stored[], input: unknown, now: number, incomplete = false): PlannedEvents {
  const o = isRecord(input) ? input : {};
  const wanted = new Set((Array.isArray(o.tasks) ? o.tasks : []).filter((x): x is string => typeof x === "string").slice(0, MAX_TASKS));
  // Only from where nobody else writes: an event of a shared schedule never says what this person planned.
  const mine = events.filter((e) => e.private && e.value.about?.app === o.app && wanted.has(e.value.about?.task ?? ""));
  const count = new Map<string, number>();
  return {
    events: expandEvents(mine, { start: now, end: addDays(startOfDay(now), AHEAD_DAYS) })
      .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))
      .flatMap((x) => {
        const task = x.value.about?.task ?? "";
        const n = (count.get(task) ?? 0) + 1;
        count.set(task, n);
        return n > PER_TASK ? [] : [{ task, eventId: x.eventId, start: localStamp(x.value.start), end: localStamp(x.value.end) }];
      }),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

// ------------------------------------------------------------------ now and next, for Focus

export const ABOUT_NOW_ACTION = "schedule.about.now.v1";
const FOCUS_APP = "dev.mini.focus";
const BOARD_APP = "dev.mini.teamboard";

/** A time set aside for a Board task: the task's id, its title as it was when the time was planned, and the times. */
export interface PlannedBlock { task: string; title: string; start: string; end: string }

/** Focus, which offers the block, or the person. Unlike the list above this names a task, so no other app may ask. */
export const mayAskNow = (actor: Asker | undefined, task?: string): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === FOCUS_APP));

/** What is set aside for a Board task now and next today: two at the most, soonest first. */
export function plannedNow(events: Stored[], now: number): { blocks: PlannedBlock[] } {
  const mine = events.filter((e) => e.private && e.value.about?.app === BOARD_APP);
  const all = expandEvents(mine, { start: now, end: addDays(startOfDay(now), 1) })
    .filter((x) => x.value.end > now && x.value.start < addDays(startOfDay(now), 1))
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1));
  // Of two that are on now, the one that started last is the one the person came to.
  const on = all.filter((x) => x.value.start <= now).slice(-1), next = all.filter((x) => x.value.start > now);
  return { blocks: [...on, ...next].slice(0, 2).flatMap((x) => (x.value.about ? [{ task: x.value.about.task, title: x.value.about.title, start: localStamp(x.value.start), end: localStamp(x.value.end) }] : [])) };
}

// ------------------------------------------------------------------ in the event's dialog

/** The apps whose tasks an event can open, as a person says their names. An event for any other app says nothing about it. */
const APPS: Record<string, string> = { "dev.mini.teamboard": "Board" };

export const aboutSaid = (about: EventAbout | undefined): string | null => {
  const app = about && APPS[about.app];
  return app ? `For a task on ${app}:` : null;
};

// ------------------------------------------------------------------ what another app opens Schedule with

/** View params come back with a restored window: what was asked for this long ago is not asked for again. */
const ASK_LASTS = 2 * MINUTE;
const fresh = (at: unknown, now: number): boolean => typeof at === "number" && Math.abs(now - at) <= ASK_LASTS;

/** `{ day: "YYYY-MM-DD", at }`: show that day. */
export function dayAsked(params: unknown, now: number): number | null {
  return isRecord(params) && typeof params.day === "string" && fresh(params.at, now) ? dayFromKey(params.day) : null;
}

export interface PlanAsk { about: EventAbout; start: number; minutes: number }

/**
 * `{ planFor: { app, task, title, minutes, start? }, at }`: open the New event form for a task, filled in and not saved.
 * `start` is a local time (`YYYY-MM-DDTHH:mm`); without one the form starts at the next half hour, like any new event.
 */
export function planAsked(params: unknown, now: number): PlanAsk | null {
  if (!isRecord(params) || !isRecord(params.planFor) || !fresh(params.at, now)) return null;
  const p = params.planFor;
  const about = { app: p.app, task: p.task, title: clean(p.title, LIMITS.title) };
  if (!isAbout(about)) return null;
  const minutes = typeof p.minutes === "number" && Number.isInteger(p.minutes) && p.minutes >= LIMITS.minMinutes && p.minutes < DAY_MINUTES ? p.minutes : 60;
  const m = typeof p.start === "string" ? /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(p.start) : null;
  const day = m?.[1] ? dayFromKey(m[1]) : null;
  const at = m && day !== null ? atMinute(day, Number(m[2]) * 60 + Number(m[3])) : null;
  return { about, minutes, start: at !== null && at > now ? at : nextHalfHour(now) };
}

const HALF_HOUR = 30 * MINUTE;
const nextHalfHour = (now: number): number => {
  const day = startOfDay(now);
  return day + Math.ceil((now + 1 - day) / HALF_HOUR) * HALF_HOUR;
};

/** The form's fields for it: the task's title as a build session, which is what the River makes of a task too. */
export const planDraft = (ask: PlanAsk, now: number, visibility: Visibility): Draft =>
  ({ ...newDraft(now, { start: ask.start, end: ask.start + ask.minutes * MINUTE }, visibility), title: ask.about.title, kind: "build" });
