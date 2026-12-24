// The morning reminder: one short notice a day, only when tonight's dinner has something for this person (tonight.ts). Their two settings
// are what it goes by; the one entry in Mini's schedule follows them. The view keeps that entry, and so does the reminder itself each time
// it runs, so a change made in Settings or a clock change while the view was closed is put right too.
import { nextOffsetMinutes } from "@mini/sdk/dates";
import type { WorkerCtx } from "@mini/sdk/worker";
import { dayOf } from "./days";
import { refuse } from "./store";

export const APP = "dev.mini.cookbook";
const ACTION = "cookbook.remind.v1";
const ENTRY = "morning";
const LABEL = "Morning reminder";
const DEFAULT_AT = "09:00";
/** The day the last notice went out. */
const TOLD = "reminded";

export interface Reminder { on: boolean; /** "09:00", on the person's own clock. */ at: string }
export const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
/** A time as the person's own clock writes it: "9:00 AM" or "09:00". */
export const clock = (at: string): string => new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** The time now, as "18:05". */
export const clockNow = (at: Date): string => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
export const readReminder = (s: Record<string, unknown> | undefined): Reminder => ({ on: s?.remind === true, at: isClock(s?.remindAt) ? s.remindAt : DEFAULT_AT });

type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
interface Entry { id: string; enabled?: boolean; tzOffsetMinutes?: number; spec?: { at?: string } }

/** Sets or removes the one schedule entry, and leaves one that is right as it is. The host's times are a fixed distance from UTC, so a clock change means setting it again. */
export async function keepReminder(cap: Cap, { on, at }: Reminder): Promise<void> {
  const have = (await cap<{ schedules: Entry[] }>("schedule", "list", {})).schedules.find((s) => s.id === ENTRY);
  if (!on) { if (have) await cap("schedule", "remove", { id: ENTRY }); return; }
  const tzOffsetMinutes = nextOffsetMinutes(at);
  if (have && have.enabled !== false && have.spec?.at === at && have.tzOffsetMinutes === tzOffsetMinutes) return;
  await cap("schedule", "set", { id: ENTRY, action: ACTION, daily: at, tzOffsetMinutes, catchUp: true, label: LABEL });
}

/** Runs from the schedule. `say` gives the sentence for a day and what the notice opens, or null on a day with nothing to say. */
export async function remind(ctx: WorkerCtx, say: (day: string) => Promise<{ text: string; open: Record<string, string> } | null>): Promise<{ sent: boolean }> {
  if (ctx.actor.kind !== "app" || ctx.actor.appId !== APP) throw refuse("Only the reminder itself does this, at the time you chose.", "forbidden");
  const r = readReminder(ctx.settings), now = new Date(), day = dayOf(now);
  await keepReminder(ctx.cap, r);
  // A run missed yesterday and caught up in the small hours, or one set before a clock change, waits for its own time today.
  const early = clockNow(now) < r.at;
  if (!r.on || early || (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: TOLD })).value === day) return { sent: false };
  const said = await say(day);
  if (!said) return { sent: false };
  await ctx.cap("storage.kv", "set", { key: TOLD, value: day });
  await ctx.cap("notify", "toast", { text: said.text, action: "Open", view: { viewId: "main", params: said.open }, deliver: true });
  return { sent: true };
}
