// A reminder that is close counts down in the top bar, so a timer set in the search bar can be seen running: the pure half. The
// entries are activities of the shell's own (islandActivities.ts), made here from Platform tools' list of reminders.
import * as MINI from "@mini/types/appIds";
import { formatRemaining, type ActivityEventBody } from "@mini/sdk/activities";
import type { Context, MiniEvent } from "@mini/types";
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";

/** The registry's owner name for them. No app has this id: a press is answered by the shell (`shellActivities`). */
export const TIMER_OWNER = "core.timer";
export const REMINDERS_APP = MINI.platform;
export const REMINDER_LIST = "platform.reminder.list.v1", REMINDER_SET = "platform.reminder.set.v1", REMINDER_REMOVE = "platform.reminder.remove.v1", REMINDER_FIRE = "platform.reminder.fire.v1";
export const REMINDER_MOVE = "platform.reminder.move.v1";
export const REMINDER_DONE = "platform.reminder.done.v1", REMINDER_RESTORE = "platform.reminder.restore.v1", TIMER_START = "platform.timer.start.v1", TIMER_CHANGE = "platform.timer.change.v1", STOPWATCH_SET = "platform.stopwatch.set.v1";
export const ADD_TIME = "more", CANCEL = "cancel", PAUSE = "pause", RESUME = "resume", ADD_MINUTE = "minute";
export const ADD_MS = 5 * 60_000;
/** A reminder counts down for its last hour, the three nearest at most; its entry waits this long past its time to be taken off. */
export const NEAR_MS = 60 * 60_000;
export const TIMERS_MAX = 3;
export const LATE_MS = 2 * 60_000;

/** One that does not run stands behind all that do. */
export const PAUSED_AT = Number.MAX_SAFE_INTEGER;
/** `minutes`: it was set as a timer of that length. `left`: it is paused, with this much to go. `where`: another workspace than the one in front. */
export interface Timer { id: string; text: string; at: number; about?: ReminderAbout; minutes?: number; left?: number; where?: Context }

/** The one-time reminders of an answer, soonest first and paused timers last. One that repeats is a habit, not a timer, and never counts down. */
export function readTimers(out: unknown): Timer[] {
  const list = (out as { reminders?: unknown } | null | undefined)?.reminders;
  if (!Array.isArray(list)) return [];
  return list.flatMap((r: { id?: unknown; text?: unknown; when?: unknown; nextAt?: unknown; about?: unknown; timer?: unknown; leftMs?: unknown } | null) => {
    if (!r || typeof r.id !== "string" || !r.id || typeof r.text !== "string" || r.when !== "Once") return [];
    const left = typeof r.leftMs === "number" ? r.leftMs : undefined, at = left === undefined ? r.nextAt : PAUSED_AT;
    if (typeof at !== "number") return [];
    return [{ id: r.id, text: r.text, at, ...(readAbout(r.about) ? { about: readAbout(r.about) } : {}), ...(typeof r.timer === "number" ? { minutes: r.timer } : {}), ...(left === undefined ? {} : { left }) }];
  })
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/** How the id of a reminder that a record is due begins (recordDue.ts). It is said the moment it is set, so there is nothing to count down. */
export const DUE_ID = "due-";
/** Those that count down now: a timer from its start, also while it is paused, a reminder in its last hour. `hidden`: the ones the person put away; a new time for one brings it back. */
export function nearTimers(all: readonly Timer[], now: number, hidden: ReadonlyMap<string, number>): Timer[] {
  return all.filter((t) => !t.id.startsWith(DUE_ID) && (t.minutes !== undefined || t.at - now <= NEAR_MS) && now - t.at < LATE_MS && hidden.get(t.id) !== t.at).slice(0, TIMERS_MAX);
}

/** How long until the list looks different with nothing done to it: one comes within the hour, or one is past waiting for. */
export function nextLook(all: readonly Timer[], now: number): number | null {
  const at = all.filter((t) => t.left === undefined).flatMap((t) => [t.at - NEAR_MS, t.at + LATE_MS]).filter((x) => x > now);
  return at.length ? Math.min(...at) - now : null;
}

const cut = (s: string, max: number): string => { const c = [...s.replace(/\s+/g, " ").trim()]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : c.join(""); };

/** What it is called while it runs: an unnamed one is kept as "5-minute timer is up", the words for its end. */
export const timerName = (text: string): string => cut(text.replace(/ timer is up$/, " timer"), 80) || "Timer";

/** The entry. `covered`: someone else may be looking, so it says only that a timer runs. */
export function timerActivity(t: Timer, startedAt: number, covered: boolean): Extract<ActivityEventBody, { op: "start" }> {
  return {
    v: 1, op: "start", id: t.id,
    activity: {
      id: t.id, kind: "timer", title: covered ? "Timer" : timerName(t.text), icon: "clock", priority: "normal",
      ...(t.left === undefined ? { startedAt, endsAt: t.at } : { compact: { text: formatRemaining(t.left) }, subtitle: "Paused" }),
      actions: covered ? [] : t.minutes === undefined ? [{ id: ADD_TIME, label: "Add 5 min" }, { id: CANCEL, label: "Cancel" }]
        : [t.left === undefined ? { id: PAUSE, label: "Pause" } : { id: RESUME, label: "Resume" }, { id: ADD_MINUTE, label: "Add a minute" }, { id: CANCEL, label: "Stop" }],
    },
  };
}

export const AGAIN_MS = 10 * 60_000;
/** How long a reminder's notice waits to be read: a glance away must not cost it. */
export const NOTICE_MS = 60_000;
/** What a reminder that has just come says, when a notice from `appId` is one; anything else is null. */
export const remindedOf = (appId: string | undefined, text: string): string | null => (appId === REMINDERS_APP && text.startsWith("Reminder: ") && text.length > 10 ? text.slice(10) : null);

/** True for the one notice that tells of several reminders that came while Mini was closed. */
export const missedOf = (appId: string | undefined, text: string): boolean => appId === REMINDERS_APP && /^While Mini was closed, \d+ reminders came: /.test(text);

export const HOUR_MS = 60 * 60_000;
/** What "Again in 10 min" and "In 1 hour" set. An unnamed timer is called after its length, so it takes the new one. */
/** `keep`: it was kept until done, and stays so. */
export const againInput = (text: string, now: number, about?: ReminderAbout, wait: number = AGAIN_MS, keep = false) => ({ ...(about ? { about } : {}), ...(keep && !/ timer is up$/.test(text) ? { keep: true } : {}), text: text.replace(/^\d+-(?:minute|hour) timer is up$/, wait === HOUR_MS ? "1-hour timer is up" : "10-minute timer is up"), at: new Date(now + wait).toISOString() });

/** True for the event that says a reminder, a timer or the stopwatch was changed or shown, whoever did it. */
export function remindersChanged(ev: MiniEvent): boolean {
  if (ev.type !== "activity.appended") return false;
  const a = (ev as { activity?: { kind?: unknown; action?: unknown } }).activity;
  return a?.kind === "action.invoke" && typeof a.action === "string" && /^platform\.(?:reminder\.(?:set|add|remove|done|move|restore|fire)|timer\.(?:start|change)|stopwatch\.set)\./.test(a.action);
}
