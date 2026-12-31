// Reminders: Mini's own reminders and timers in one list. The rules, without the page: which group a row is in, what it says about
// when, and what the words typed in the add field make.
import type { ActionInfo } from "@mini/types";
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";
import { readDays, readRepeats, type Repeats } from "@mini/types/reminderDays";
import { quickOf, quickRow, type QuickRow } from "../../frame/palette/quickAdd";
import { addDays, atMinute, parseQuickAdd, startOfDay, type DateOrder } from "../../state/quickAdd";
import { HOUR_MS, NEAR_MS, REMINDER_SET, timerName } from "../../state/reminderTimersModel";
import { hasWords } from "../../state/words";

export interface Reminder { id: string; text: string; /** One-time, or the host's words for how it repeats. */ repeat: string | null; at: number | null; /** A timer of this many minutes; `leftMs` while it is paused. */ timer?: number; leftMs?: number; /** This one time was moved: when it would have come. */ movedFrom?: number; /** How it repeats, as setting it again takes it. Absent on one set before Mini kept it: that one can only be taken off. */ every?: string; daily?: string; /** With `daily`: only on these days of the week, 0 is Sunday. */ days?: number[]; /** From `at` on, every month or year, on this day of the month. */ repeats?: Repeats; day?: number; /** Its next time is left out: `at` is the one after it. */ skipped?: boolean; about?: ReminderAbout; /** It is said again until it is marked as done. */ keep?: boolean }
export type Group = "Now" | "Today" | "Tomorrow" | "Later" | "Repeating";

export const EVERY = /^([1-9]\d{0,3})([mhd])$/;
const DAILY = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What setting it again takes, or null when Mini does not know how it was set. The time of a daily one is in the person's own zone. */
export function setInput(r: Reminder): Record<string, unknown> | null {
  const input = whenInput(r);
  return input && { ...input, ...(r.skipped ? { skip: true } : {}), ...(r.about ? { about: r.about } : {}), ...(r.keep ? { keep: true } : {}) };
}
function whenInput(r: Reminder): Record<string, unknown> | null {
  if (!r.repeat) return r.at === null ? null : { id: r.id, text: r.text, at: new Date(r.at).toISOString(), ...(r.timer ? { timer: r.timer } : {}) };
  // Days apart keep the day they stand at: every two weeks on Monday stays on its Mondays when only its words change.
  if (r.every) return { id: r.id, text: r.text, every: r.every, ...(r.every.endsWith("d") && r.at !== null && r.at > Date.now() && !r.skipped && r.movedFrom === undefined ? { starts: new Date(r.at).toISOString() } : {}) };
  if (r.repeats) return r.at === null ? null : { id: r.id, text: r.text, at: new Date(r.at).toISOString(), repeats: r.repeats, ...(r.day ? { day: r.day } : {}), timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone };
  return r.daily ? { id: r.id, text: r.text, daily: r.daily, ...(r.days ? { days: r.days } : {}), tzOffsetMinutes: -new Date().getTimezoneOffset() } : null;
}

const UNITS: Record<string, string> = { m: "minute", h: "hour", d: "day" };
/** "Every 2 hours", "Every day", "Every 2 weeks". The host has words only for what its own timer repeats; one with a first day comes as "14d". */
export function everySaid(every: string): string {
  const [, n = "1", of = "d"] = EVERY.exec(every) ?? [], weeks = of === "d" && Number(n) % 7 === 0, count = weeks ? Number(n) / 7 : Number(n), unit = weeks ? "week" : UNITS[of]!;
  return count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`;
}

/** An answer of `platform.reminder.list.v1`, soonest first. */
export function readReminders(out: unknown): Reminder[] {
  const list = (out as { reminders?: unknown } | null | undefined)?.reminders;
  if (!Array.isArray(list)) return [];
  return list.flatMap((r: Record<string, unknown> | null) => (r && typeof r.id === "string" && r.id && typeof r.text === "string"
    ? [{ id: r.id, text: r.text, repeat: r.when === "Once" ? null : typeof r.every === "string" && EVERY.test(r.every) ? everySaid(r.every) : typeof r.when === "string" && r.when ? r.when : "Repeats", at: typeof r.nextAt === "number" ? r.nextAt : null,
      ...(typeof r.timer === "number" ? { timer: r.timer } : {}), ...(typeof r.leftMs === "number" ? { leftMs: r.leftMs } : {}), ...(typeof r.movedFrom === "number" ? { movedFrom: r.movedFrom } : {}),
      ...(typeof r.every === "string" && EVERY.test(r.every) ? { every: r.every } : {}), ...(typeof r.daily === "string" && DAILY.test(r.daily) ? { daily: r.daily, ...(readDays(r.days) ? { days: readDays(r.days) } : {}) } : {}),
      ...(readRepeats(r.repeats) ? { repeats: readRepeats(r.repeats), ...(typeof r.day === "number" ? { day: r.day } : {}) } : {}), ...(r.skipped === true ? { skipped: true } : {}), ...(readAbout(r.about) ? { about: readAbout(r.about) } : {}), ...(r.keep === true ? { keep: true } : {}) }] : []))
    .sort((a, b) => (a.at ?? Number.POSITIVE_INFINITY) - (b.at ?? Number.POSITIVE_INFINITY) || a.text.localeCompare(b.text));
}

const dayStart = (t: number, days = 0): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };
export function groupOf(r: Reminder, now: number): Group {
  if (r.repeat) return "Repeating";
  if (r.leftMs !== undefined) return "Today";
  if (r.at === null || r.at <= now) return "Now";
  return r.at < dayStart(now, 1) ? "Today" : r.at < dayStart(now, 2) ? "Tomorrow" : "Later";
}
const ORDER: readonly Group[] = ["Now", "Today", "Tomorrow", "Later", "Repeating"];
/** The moment whose date says how it repeats: a yearly one for 29 February stands at the 28th in most years, and is still for the 29th. */
export function saidAt(r: Pick<Reminder, "repeats" | "day">, at: number): number {
  const d = new Date(at);
  return r.repeats === "year" && r.day === 29 && d.getMonth() === 1 && d.getDate() === 28 ? new Date(2028, 1, 29, d.getHours(), d.getMinutes()).getTime() : at;
}
/** The groups that hold something, in the order of time. */
export const grouped = (all: readonly Reminder[], now: number): { name: Group; rows: Reminder[] }[] =>
  ORDER.map((name) => ({ name, rows: all.filter((r) => groupOf(r, now) === name) })).filter((g) => g.rows.length > 0);

/** Those whose own words hold every word typed, in any order. The one being changed stays, so typing never takes its fields away. */
export const findIn = (all: readonly Reminder[], typed: string, editing: string | null): readonly Reminder[] =>
  typed.trim() ? all.filter((r) => r.id === editing || hasWords(typed, [timerName(r.text)])) : all;

/** True while its last hour runs, so the row shows a clock that moves. */
export const counting = (r: Reminder, now: number): boolean => !r.repeat && r.at !== null && r.at > now && r.at - now <= NEAR_MS;

/** What this evening and tomorrow morning mean, in minutes of the day: the person's own, or the usual. */
export interface LaterTimes { evening: number; morning: number }
const USUAL: LaterTimes = { evening: 18 * 60, morning: 9 * 60 };
export function readLater(out: unknown): LaterTimes {
  const v = (out as { later?: Partial<LaterTimes> } | null | undefined)?.later, ok = (n: unknown): n is number => typeof n === "number" && n >= 0 && n < 24 * 60;
  return { evening: ok(v?.evening) ? v.evening : USUAL.evening, morning: ok(v?.morning) ? v.morning : USUAL.morning };
}
/**
 * The times a reminder can be put off to, soonest first, each later than the one it has: from its row it only ever moves on. One that
 * repeats comes again by itself, and a timer with no name is a length of time, so neither is put off.
 */
export function putOffTimes(r: Reminder, now: number, later: LaterTimes = USUAL): { id: "hour" | "evening" | "morning" | "week"; label: string; at: number }[] {
  if (r.repeat || r.at === null || / timer is up$/.test(r.text)) return [];
  const today = startOfDay(now), evening = atMinute(today, later.evening), from = Math.max(r.at, now), morning = atMinute(addDays(today, 1), later.morning);
  // Next week begins on its Monday morning. On a Sunday that is tomorrow morning, which is there already.
  const week = atMinute(addDays(today, ((8 - new Date(now).getDay()) % 7) || 7), later.morning);
  return [
    // Not into the small hours: an hour on from late at night nobody is up for it.
    ...(new Date(now + HOUR_MS).getHours() < 6 && new Date(now).getHours() >= 22 ? [] : [{ id: "hour" as const, label: "In 1 hour", at: now + HOUR_MS }]),
    // Within the hour it would come before "In 1 hour" does.
    ...(evening - now > HOUR_MS ? [{ id: "evening" as const, label: "This evening", at: evening }] : []),
    { id: "morning" as const, label: "Tomorrow morning", at: morning },
    ...(week > morning ? [{ id: "week" as const, label: "Next week", at: week }] : []),
  ].filter((t) => t.at > from).sort((a, b) => a.at - b.at);
}

/** One that was marked as done (`done` of the list), newest first. */
export interface DoneRow { id: string; text: string; at: number; about?: ReminderAbout }
export function readDone(out: unknown): DoneRow[] {
  const list = (out as { done?: unknown } | null | undefined)?.done;
  if (!Array.isArray(list)) return [];
  return list.flatMap((d: Record<string, unknown> | null) => (d && typeof d.id === "string" && d.id && typeof d.text === "string" && typeof d.at === "number" ? [{ id: d.id, text: d.text, at: d.at, ...(readAbout(d.about) ? { about: readAbout(d.about) } : {}) }] : []))
    .sort((a, b) => b.at - a.at);
}
/** "Today", "Yesterday" or the days before, for the Done list. */
export function doneGroups(all: readonly DoneRow[], now: number): { name: string; rows: DoneRow[] }[] {
  const name = (t: number) => (t >= dayStart(now) ? "Today" : t >= dayStart(now, -1) ? "Yesterday" : "Earlier");
  return ["Today", "Yesterday", "Earlier"].map((n) => ({ name: n, rows: all.filter((d) => name(d.at) === n) })).filter((g) => g.rows.length > 0);
}

/** The page's three lists. Today holds what is due before midnight, also of those that repeat; Upcoming is everything after. */
export type Tab = "today" | "upcoming" | "done";
export const tabOf = (r: Reminder, now: number): Exclude<Tab, "done"> => (r.leftMs !== undefined || r.at === null || r.at < dayStart(now, 1) ? "today" : "upcoming");

/** Whether its next time can be left out. Not of one that comes once a year, nor of one Mini does not know how to set again. */
export const canSkip = (r: Reminder): boolean => !!r.repeat && r.at !== null && r.repeats !== "year" && setInput(r) !== null;

const SET: ActionInfo = { id: REMINDER_SET, appName: "Mini", title: "", input: { type: "object", properties: { at: {} } } } as unknown as ActionInfo;
/**
 * What the add field makes. Here everything is a reminder, so "call mum at 5pm" needs no "remind me to", and a line that says no time
 * asks for one. Null with nothing typed or with words that only repeat the page's own ("remind me").
 */
export function readTyped(typed: string, now: number, order: DateOrder): QuickRow | null {
  const line = typed.trim();
  if (line.length < 2) return null;
  const said = parseQuickAdd(line, { now, order });
  const q = said?.kind === "reminder" ? said : parseQuickAdd(`remind me to ${line}`, { now, order });
  return q?.kind === "reminder" ? quickOf(quickRow(q, (id) => (id === REMINDER_SET ? SET : undefined), now) ?? undefined) : null;
}
/** Under the field: what will be made, or what is missing. */
export function previewOf(row: QuickRow): string {
  const when = row.parts.find((p) => p.label === "Until" || p.label === "When")?.value ?? "", long = row.parts.find((p) => p.label === "How long")?.value;
  const what = row.parts.find((p) => p.label === "What")?.value;
  if (row.ask) return "Say when too, like “at 5pm”, “in 20 minutes” or “every day at 9”.";
  return [what, long ? `${long}, until ${when.replace(/^Today, /, "")}` : when].filter(Boolean).join(" · ");
}
export const EXAMPLES = ["Call mum at 5pm", "Timer 10 min for tea", "Stretch every 2 hours", "Put the bins out every Thursday at 7pm", "Pay rent on the 1st of every month"];
