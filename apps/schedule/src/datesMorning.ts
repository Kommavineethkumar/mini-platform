// One note in the morning with what the picked apps have on that day ("Dates from your apps", Labs): "Today: Rent, Water the plants.
// Tomorrow: Tuscany." Several apps can each send a reminder of their own; this one is for all of them. Off until the person switches it
// on where the apps are picked. The one entry in Mini's schedule follows that choice: the dialog keeps it, and so does the note itself
// each time it runs, so a clock change or a switch turned off elsewhere is put right too. Nothing of a date is kept.
import { nextOffsetMinutes } from "@mini/sdk/dates";
import type { WorkerCtx } from "@mini/sdk/worker";
import { pickedDates, type DatesDay } from "./datesDay";
import { labsOf } from "./labs";
import { addDays, dayKey, startOfDay } from "./model";

export const MORNING_ACTION = "schedule.dates.morning.v1";
/** The choice, on this device. */
export const MORNING_KEY = "schedule:dates-morning";
/** The day the last note went out. */
const TOLD_KEY = "schedule:dates-morning-told";
const ENTRY = "dates-morning";
const APP = "dev.mini.schedule";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (v: unknown): v is string => typeof v === "string" && TIME.test(v);

export interface Morning { on: boolean; /** "08:30", on the person's own clock. */ at: string }
export const NOT_SET: Morning = { on: false, at: "08:30" };
export function readMorning(v: unknown): Morning {
  const m = typeof v === "object" && v !== null ? (v as Partial<Morning>) : {};
  return { on: m.on === true, at: isTime(m.at) ? m.at : NOT_SET.at };
}

type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
interface Entry { id: string; enabled?: boolean; tzOffsetMinutes?: number; spec?: { at?: string } }
/** Sets or removes the one entry, and leaves one that is right as it is. The host's times are a fixed distance from UTC, so a clock change means setting it again. */
export async function keepMorning(cap: Cap, { on, at }: Morning): Promise<void> {
  const have = (await cap<{ schedules?: Entry[] }>("schedule", "list", {})).schedules?.find((s) => s.id === ENTRY);
  if (!on) { if (have) await cap("schedule", "remove", { id: ENTRY }); return; }
  const tzOffsetMinutes = nextOffsetMinutes(at);
  if (have && have.enabled !== false && have.spec?.at === at && have.tzOffsetMinutes === tzOffsetMinutes) return;
  await cap("schedule", "set", { id: ENTRY, action: MORNING_ACTION, daily: at, tzOffsetMinutes, catchUp: true, label: "Morning note" });
}

const NAMED = 3, NAME_MAX = 48;
const cut = (s: string): string => { const all = [...s]; return all.length > NAME_MAX ? `${all.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : s; };
function names(titles: readonly string[]): string {
  // One over the limit is named: "1 more" would take the same room.
  const shown = titles.length === NAMED + 1 ? titles : titles.slice(0, NAMED), more = titles.length - shown.length;
  const all = [...shown.map(cut), ...(more ? [`${more} more`] : [])];
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}
/** The note for a morning, or null on a day with nothing. A trip is named the day before and on its first day, not on every day of it. */
export function morningText({ dates }: DatesDay, today: string, tomorrow: string): string | null {
  const on = dates.filter((d) => d.day === today).sort((a, b) => ((a.time ?? "") < (b.time ?? "") ? -1 : (a.time ?? "") > (b.time ?? "") ? 1 : 0)).map((d) => d.title);
  const next = dates.filter((d) => d.day === tomorrow && d.until).map((d) => d.title);
  return [on.length ? `Today: ${names(on)}.` : "", next.length ? `Tomorrow: ${names(next)}.` : ""].filter(Boolean).join(" ") || null;
}

/** Runs from Mini's schedule, for this app alone. */
export async function sendMorning(ctx: WorkerCtx): Promise<{ sent: boolean }> {
  if (ctx.actor.kind !== "app" || ctx.actor.appId !== APP) throw Object.assign(new Error("Only the morning note itself does this, at the time you chose."), { code: "forbidden" });
  const kv = async (key: string) => (await ctx.cap<{ value?: unknown } | null>("storage.kv", "get", { key }))?.value;
  const chosen = readMorning(await kv(MORNING_KEY)), m = { ...chosen, on: chosen.on && labsOf(ctx.settings).appDates };
  await keepMorning(ctx.cap, m);
  const now = new Date(), today = dayKey(now.getTime()), clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  // A run missed yesterday and caught up in the small hours, or one set before a clock change, waits for its own time today.
  if (!m.on || clock < m.at || (await kv(TOLD_KEY)) === today) return { sent: false };
  const tomorrow = dayKey(addDays(startOfDay(now.getTime()), 1));
  const text = morningText(await pickedDates({ from: today, to: tomorrow }, ctx), today, tomorrow);
  if (!text) return { sent: false };
  await ctx.cap("storage.kv", "set", { key: TOLD_KEY, value: today });
  await ctx.cap("notify", "toast", { text, action: "Open", view: { viewId: "main" }, deliver: true });
  return { sent: true };
}
