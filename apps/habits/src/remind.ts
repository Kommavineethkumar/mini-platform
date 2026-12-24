// The evening reminder: one short notice a day, only when something is still left. The person's two settings are what it goes by; the
// one entry in Mini's schedule follows them. The view keeps that entry, and so does the reminder itself each time it runs, so a change
// made in Settings or a clock change while the view was closed is put right too.
import { nextOffsetMinutes } from "@mini/sdk/dates";
import type { WorkerCtx } from "@mini/sdk/worker";
import { dateText, localDay } from "./days";
import { forbidden } from "./edits";

const APP = "dev.mini.habits";
const ACTION = "habits.remind.v1";
const ENTRY = "evening";
const LABEL = "Evening reminder";
const DEFAULT_AT = "20:00";
/** The day the last notice went out. */
const TOLD = "reminded";

export interface Reminder { on: boolean; /** "20:00", on the person's own clock. */ at: string }
/** A time as the person's own clock writes it: "8:00 PM" or "20:00". */
export const clock = (at: string): string => new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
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

/** Runs from the schedule. `say` gives the sentence, or null when there is nothing to say. */
export async function remind(ctx: WorkerCtx, say: () => Promise<string | null>): Promise<{ sent: boolean }> {
  if (ctx.actor.kind !== "app" || ctx.actor.appId !== APP) throw forbidden("Only the reminder itself does this, at the time you chose.");
  const r = readReminder(ctx.settings), now = new Date(), day = dateText(localDay(now));
  await keepReminder(ctx.cap, r);
  // A run missed last evening and caught up the next morning, or one set before a clock change, waits for its own time today.
  const early = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` < r.at;
  if (!r.on || early || (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: TOLD })).value === day) return { sent: false };
  const text = await say();
  if (!text) return { sent: false };
  await ctx.cap("storage.kv", "set", { key: TOLD, value: day });
  await ctx.cap("notify", "toast", { text, action: "Open", view: { viewId: "main" }, deliver: true });
  return { sent: true };
}
