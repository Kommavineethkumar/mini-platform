// "Dates from your apps" (Labs, `labsAppDates`, off by default): the days any Mini app offers (`dates.items`,
// developer/dates-items.md) as quiet items beside the events. The person picks the apps, one by one; an app nobody picked is
// never asked. Nothing is kept or shared: the dates are read again each time, and only this person sees them. Pure.
import { parseAct, type DateItem, type DatesList, type DatesProvider } from "@mini/sdk/dates";
import type { OverlayItem } from "./overlays";
import { MINUTE, addDays, atMinute, dayFromKey, dayKey, startOfDay } from "./model";

/** The `storage.kv` key the picked apps are remembered under, on this device. */
export const PICKED_KEY = "schedule:dates-from";
const PICKED_MAX = 50;
/** What was remembered: the ids of the picked apps. Anything else reads as none. */
export function parsePicked(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 100))].slice(0, PICKED_MAX) : [];
}
export const withPicked = (picked: readonly string[], app: string, on: boolean): string[] => (on ? [...new Set([...picked, app])] : picked.filter((a) => a !== app));

/** The days asked for: a month back, so the month on screen is whole, and a year on. */
const BACK_DAYS = 31, AHEAD_DAYS = 366;
export function rangeAround(now: number): { from: string; to: string } {
  const today = startOfDay(now);
  return { from: dayKey(addDays(today, -BACK_DAYS)), to: dayKey(addDays(today, AHEAD_DAYS)) };
}

const TIMED_MINUTES = 30;
function itemOf(d: DateItem, app: DatesProvider, icon: string, acts: ReadonlySet<string>): OverlayItem[] {
  const day = dayFromKey(d.day);
  if (day === null) return [];
  const [h, m] = (d.time ?? "").split(":").map(Number);
  const start = d.time && h !== undefined && m !== undefined ? atMinute(day, h * 60 + m) : undefined;
  return [{
    id: `app:${app.appId}:${d.id}`, source: "app", from: app.appName, icon, title: d.title, day: d.day, ...(d.until ? { until: d.until } : {}),
    ...(start !== undefined ? { start, end: start + (d.minutes ?? TIMED_MINUTES) * MINUTE } : {}), ...(d.detail ? { detail: d.detail } : {}),
    // Always the app that was asked: an answer cannot send a press somewhere else.
    open: { app: app.appId, view: d.open.view, ...(d.open.params ? { params: d.open.params } : {}) },
    // Only what that app itself does to its own things: an answer cannot have Schedule run anything else.
    ...(d.done && "action" in d.done && acts.has(d.done.action) ? { done: d.done } : {}),
  }];
}
export const dateItems = (list: DatesList, app: DatesProvider, acts: ReadonlySet<string> = new Set()): OverlayItem[] => list.dates.flatMap((d) => itemOf(d, app, list.icon ?? "cal", acts));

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
