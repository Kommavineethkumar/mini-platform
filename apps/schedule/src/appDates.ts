// "Dates from your apps" (Labs, `labsAppDates`, off by default): the days any Mini app offers (`dates.items`,
// developer/dates-items.md) as quiet items beside the events. The person picks the apps, one by one; an app nobody picked is
// never asked. Nothing is kept or shared: the dates are read again each time, and only this person sees them.
//
// Also the dates of the apps a team made itself (docs/design/made-app-links.md), which are the same for everyone here. Which of those
// apps stand on the schedule is kept in the room "schedule-dates" beside it, one entry for each, and whoever may change the schedule
// may change that. The records stay in their app: Mini's window sets them, as the person who moved or ticked off a date. Pure.
import { movedTo, parseAct, standsAt, type DateItem, type DatesList, type DatesProvider } from "@mini/sdk/dates";
import { type MadeAction, madeTables } from "@mini/sdk/madeRecords";
import { recordOfKey } from "@mini/types/recordLinks";
import { isTimed, type OverlayItem } from "./overlays";
import { DAY_MINUTES, MINUTE, addDays, atMinute, dayFromKey, dayKey, daysBetween, minuteOfDay, startOfDay, type Span } from "./model";
import { NAME_MAX, cut, isRecord } from "./talk";

/** The `storage.kv` key the picked apps are remembered under, on this device. */
export const PICKED_KEY = "schedule:dates-from";
const PICKED_MAX = 50;
/** What was remembered: the ids of the picked apps. Anything else reads as none. */
export function parsePicked(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 100))].slice(0, PICKED_MAX) : [];
}
export const withPicked = (picked: readonly string[], app: string, on: boolean): string[] => (on ? [...new Set([...picked, app])] : picked.filter((a) => a !== app));

/** The team's dates this person does not want to see, by app, on this device. Read as the picked ones are. */
export const HIDDEN_KEY = "schedule:dates-hidden";

// ------------------------------------------------------------------ for everyone

export const TEAM_ROOM = "schedule-dates";
/** What is kept of an app whose dates everyone here sees: the entry's id is the app's. `by`: the name of who put them here. */
export interface TeamDates { v: 1; by: string; at: number }
const APP_ID = /^[a-z0-9][a-z0-9.-]{1,99}$/;
/** The room's `validate` option. */
export const validTeamDates = (id: string, v: unknown): string | null => (!APP_ID.test(id) ? "This is not an app." : isRecord(v) && v.v === 1 && typeof v.by === "string" && v.by.length <= NAME_MAX && typeof v.at === "number" ? null : "This is not valid.");
/** Which apps' dates everyone sees, and who put them here. What is malformed is not there. */
export const readTeamDates = (entries: readonly { id: string; value: unknown }[]): Map<string, string> =>
  new Map(entries.filter((e) => validTeamDates(e.id, e.value) === null).map((e) => [e.id, cut((e.value as TeamDates).by, NAME_MAX)]));

/** What each app here that was made in Builder shares with the workspace: its tables. An app that shares nothing is not in it. */
export function sharedIn(catalog: unknown): Map<string, Set<string>> {
  const list = Array.isArray(catalog) ? catalog : isRecord(catalog) && Array.isArray(catalog.actions) ? catalog.actions : [], out = new Map<string, Set<string>>();
  for (const t of madeTables(list.filter((a): a is MadeAction => isRecord(a) && typeof a.id === "string"))) {
    if (t.team) out.set(t.appId, (out.get(t.appId) ?? new Set()).add(t.table));
  }
  return out;
}

/** What Schedule may do with the dates of one app: run these of its own actions, and have records of these tables set. */
export interface May { acts?: ReadonlySet<string>; tables?: ReadonlySet<string> }
const may = (how: { action: string } | { record: string }, m: May): boolean =>
  ("record" in how ? m.tables?.has(recordOfKey(how.record)?.table ?? "") : m.acts?.has(how.action)) ?? false;

/** The days asked for: a month back, so the month on screen is whole, and a year on. */
const BACK_DAYS = 31, AHEAD_DAYS = 366;
export function rangeAround(now: number): { from: string; to: string } {
  const today = startOfDay(now);
  return { from: dayKey(addDays(today, -BACK_DAYS)), to: dayKey(addDays(today, AHEAD_DAYS)) };
}

const TIMED_MINUTES = 30;
function itemOf(d: DateItem, app: DatesProvider, icon: string, m: May, team: boolean): OverlayItem[] {
  const day = dayFromKey(d.day);
  if (day === null) return [];
  const [h, min] = (d.time ?? "").split(":").map(Number);
  const start = d.time && h !== undefined && min !== undefined ? atMinute(day, h * 60 + min) : undefined;
  return [{
    id: `app:${app.appId}:${d.id}`, source: "app", from: app.appName, icon, title: d.title, day: d.day, ...(d.until ? { until: d.until } : {}),
    ...(start !== undefined ? { start, end: start + (d.minutes ?? TIMED_MINUTES) * MINUTE, ...(d.minutes === undefined ? { noEnd: true as const } : {}) } : {}), ...(d.detail ? { detail: d.detail } : {}),
    // Always the app that was asked: an answer cannot send a press somewhere else.
    open: { app: app.appId, view: d.open.view, ...(d.open.params ? { params: d.open.params } : {}) },
    // Only what that app itself does to its own things: an answer cannot have Schedule run anything else.
    ...(d.done && may(d.done, m) ? { done: d.done } : {}), ...(d.move && may(d.move, m) ? { move: d.move } : {}), ...(team ? { team: true as const } : {}),
  }];
}
export const dateItems = (list: DatesList, app: DatesProvider, m: May = {}, team = false): OverlayItem[] => list.dates.flatMap((d) => itemOf(d, app, list.icon ?? "cal", m, team));
/** One date that came both ways, picked by the person and put here for everyone, is there once. */
export const once = (items: readonly OverlayItem[]): OverlayItem[] => [...new Map(items.map((i) => [i.id, i])).values()];

// ------------------------------------------------------------------ moving one

const two = (n: number): string => String(n).padStart(2, "0");
const timeOf = (at: number): string => { const m = minuteOfDay(at); return `${two(Math.floor(m / 60))}:${two(m % 60)}`; };
const dateOf = (i: OverlayItem): Parameters<typeof movedTo>[0] =>
  ({ day: i.day, ...(i.until ? { until: i.until } : {}), ...(isTimed(i) ? { time: timeOf(i.start), minutes: Math.round((i.end - i.start) / MINUTE) } : {}), ...(i.move ? { move: i.move } : {}) });
/** Where a date is put: another day, and for one with a time another time as well. */
export interface PutAt { day: string; time?: string }
export const putAt = (day: number, minute?: number): PutAt => ({ day: dayKey(day), ...(minute === undefined ? {} : { time: `${two(Math.floor(minute / 60))}:${two(minute % 60)}` }) });
/** The fields to set for that, and what they say now; null when it is there already or can't stand there. */
export function moveFields(i: OverlayItem, to: PutAt): { fields: Record<string, string>; expect: Record<string, string> } | null {
  const fields = movedTo(dateOf(i), to), expect = standsAt(dateOf(i));
  return fields && expect ? { fields, expect } : null;
}
/** The date as it stands there. */
export function movedItem(i: OverlayItem, to: PutAt): OverlayItem {
  const day = dayFromKey(to.day), was = dayFromKey(i.day);
  if (day === null || was === null) return i;
  if (!isTimed(i)) { const last = i.until ? dayFromKey(i.until) : null; return { ...i, day: to.day, ...(last !== null ? { until: dayKey(addDays(last, daysBetween(was, day))) } : {}) }; }
  const [h = 0, m = 0] = (to.time ?? timeOf(i.start)).split(":").map(Number), start = atMinute(day, h * 60 + m);
  return { ...i, day: to.day, start, end: start + (i.end - i.start) };
}
/** The last minute of a day one can start at: what has an end of its own stays on its day. */
const latest = (i: OverlayItem & Span, step: number): number => (i.move?.until ? Math.max(0, Math.floor((DAY_MINUTES - 1 - (i.end - i.start) / MINUTE) / step) * step) : DAY_MINUTES - step);
/** Where a drag has it: the day, and for one with a time the quarter of an hour nearest to where it was let go. */
export const dropAt = (i: OverlayItem, day: number, minute: number, step: number): PutAt =>
  (isTimed(i) ? putAt(day, Math.min(latest(i, step), Math.max(0, Math.round(minute / step) * step))) : putAt(day));
/** Where an arrow key puts it: a day on or back, or a step up or down the day. Null where it can't go. */
export function stepAt(i: OverlayItem, days: number, steps: number, step: number): PutAt | null {
  const day = dayFromKey(i.day);
  if (day === null || (!days && !isTimed(i))) return null;
  if (!isTimed(i)) return putAt(addDays(day, days));
  const minute = minuteOfDay(i.start) + steps * step;
  return minute < 0 || (steps > 0 && minute > latest(i, step)) ? null : putAt(addDays(day, days), minute);
}

/** The way back in what ticking a date off answered: one more of the same app's own actions, or nothing. */
export function undoOf(answer: unknown, acts: ReadonlySet<string>): { action: string; input: Record<string, unknown> } | null {
  const undo = parseAct(typeof answer === "object" && answer !== null ? (answer as { undo?: unknown }).undo : null);
  return undo && acts.has(undo.action) ? { action: undo.action, input: undo.input ?? {} } : null;
}

/** How many days of one app stand on a day of the week or the month before the rest are one line. */
export const PER_DAY = 2;
/** An app with a lot on one day must not push the hours down: its first ones, then "3 more from Chores", which opens that app. */
export function folded(allDay: readonly OverlayItem[]): OverlayItem[] {
  const by = new Map<string, OverlayItem[]>();
  for (const i of allDay) if (i.source === "app") by.set(i.open.app, [...(by.get(i.open.app) ?? []), i]);
  return allDay.flatMap((i) => {
    const same = i.source === "app" ? by.get(i.open.app) : undefined;
    // One over the limit is shown as itself: "1 more" would take the same room.
    if (!same || same.length <= PER_DAY + 1) return [i];
    const at = same.indexOf(i), more = same.length - PER_DAY;
    if (at < PER_DAY) return [i];
    return at === PER_DAY ? [{ id: `${i.id}:more`, source: "app", from: i.from, icon: i.icon, title: `${more} more from ${i.from}`, day: i.day, open: { app: i.open.app, view: i.open.view } } satisfies OverlayItem] : [];
  });
}

/** What the picker says of a picked app: how many dates it has from today on. */
export function dateCount(items: readonly OverlayItem[], app: string, now: number): string {
  const today = dayKey(now), n = items.filter((i) => i.open.app === app && (i.until ?? i.day) >= today).length;
  return n ? `${n} ${n === 1 ? "date" : "dates"} in the year ahead` : "No dates coming up";
}
/** The picked apps that are here, by name, for the More menu: "Bills and Trips", "Bills, Trips and 2 more". */
export function pickedSaid(names: readonly string[]): string {
  if (!names.length) return "None picked yet";
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}
