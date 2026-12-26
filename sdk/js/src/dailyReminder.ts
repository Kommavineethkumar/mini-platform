// An app's own reminder (`@mini/sdk/dailyReminder`): one short notice a day at the time the person chose, and only on a day with
// something to say. The person's two settings, `remind` and `remindAt`, are what it goes by; the one entry in Mini's schedule follows
// them. The view keeps that entry, and so does the reminder itself each time it runs, so a change made in Settings or a clock change
// while the view was closed is put right too.
import { nextOffsetMinutes } from "./dates";
import { localDay, padDay } from "./days";
import type { WorkerCtx } from "./worker";

export interface Reminder { on: boolean; /** "09:00", on the person's own clock. */ at: string }
/** A time as the person's own clock writes it: "9:00 AM" or "09:00". */
export const clock = (at: string): string => new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
/** The time of `at`, as "18:05". */
export const clockNow = (at: Date): string => `${padDay(at.getHours())}:${padDay(at.getMinutes())}`;

type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
interface Entry { id: string; enabled?: boolean; tzOffsetMinutes?: number; spec?: { at?: string } }
/** The sentence of a day, with what the notice opens in the app's main view where that is more than the view itself. */
export type Said = string | { text: string; open?: Record<string, string> };

/** The day the last notice went out. */
const TOLD = "reminded";

/** `app` and `action` are the app's id and the worker action that calls `run`; `entry` is the name in Mini's schedule, which has to stay what it was. */
export function dailyReminder({ app, action, entry, label, at: usual }: { app: string; action: string; entry: string; label: string; /** The time until the person chooses one. */ at: string }) {
  const read = (s: Record<string, unknown> | undefined): Reminder => ({ on: s?.remind === true, at: isClock(s?.remindAt) ? s.remindAt : usual });

  /** Sets or removes the one schedule entry, and leaves one that is right as it is. The host's times are a fixed distance from UTC, so a clock change means setting it again. */
  async function keep(cap: Cap, { on, at }: Reminder): Promise<void> {
    const have = (await cap<{ schedules: Entry[] }>("schedule", "list", {})).schedules.find((s) => s.id === entry);
    if (!on) { if (have) await cap("schedule", "remove", { id: entry }); return; }
    const tzOffsetMinutes = nextOffsetMinutes(at);
    if (have && have.enabled !== false && have.spec?.at === at && have.tzOffsetMinutes === tzOffsetMinutes) return;
    await cap("schedule", "set", { id: entry, action, daily: at, tzOffsetMinutes, catchUp: true, label });
  }

  /** Runs from the schedule. `say` gives what to say on a day, or null on a day with nothing to say. */
  async function run(ctx: WorkerCtx, say: (day: string) => Promise<Said | null>): Promise<{ sent: boolean }> {
    if (ctx.actor.kind !== "app" || ctx.actor.appId !== app) throw Object.assign(new Error("Only the reminder itself does this, at the time you chose."), { code: "forbidden" });
    const r = read(ctx.settings), now = new Date(), day = localDay(now);
    await keep(ctx.cap, r);
    // A run that was missed and caught up in the small hours, or one set before a clock change, waits for its own time today.
    if (!r.on || clockNow(now) < r.at || (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: TOLD })).value === day) return { sent: false };
    const said = await say(day);
    if (!said) return { sent: false };
    const { text, open } = typeof said === "string" ? { text: said, open: undefined } : said;
    await ctx.cap("storage.kv", "set", { key: TOLD, value: day });
    await ctx.cap("notify", "toast", { text, action: "Open", view: { viewId: "main", ...(open ? { params: open } : {}) }, deliver: true });
    return { sent: true };
  }
  return { read, keep, run };
}
