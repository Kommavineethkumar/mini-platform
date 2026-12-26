// "Remind me" on one item of any app: the few times that make sense now, and what Mini's reminders are asked for
// (`platform.reminder.set.v1`). The reminder links back to the item: its notice and its row on the Reminders page open it again
// (reminderAbout.ts). The dialog is the kit's (ui/kit/src/remindMe.tsx); these rules are pure, so an app can also use them alone.
import type { ReminderAbout } from "./reminderAbout";

export const REMIND_ACTION = "platform.reminder.set.v1";
export interface RemindTime { id: "hour" | "evening" | "morning" | "week"; label: string; at: number }

const HOUR = 3_600_000;
const dayAt = (now: number, days: number, minute: number): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, minute).getTime(); };

/**
 * The times offered, soonest first. Only those that make sense at this hour: no "this evening" once it is here, nothing an hour on
 * into the small hours, and no "next week" on a Sunday, when that is tomorrow morning.
 */
export function remindTimes(now: number, evening = 18 * 60, morning = 9 * 60): RemindTime[] {
  const tonight = dayAt(now, 0, evening), tomorrow = dayAt(now, 1, morning), monday = dayAt(now, ((8 - new Date(now).getDay()) % 7) || 7, morning);
  const late = new Date(now).getHours() >= 22 && new Date(now + HOUR).getHours() < 6;
  return [
    ...(late ? [] : [{ id: "hour" as const, label: "In 1 hour", at: now + HOUR }]),
    ...(tonight - now > HOUR ? [{ id: "evening" as const, label: "This evening", at: tonight }] : []),
    { id: "morning" as const, label: "Tomorrow morning", at: tomorrow },
    ...(monday > tomorrow ? [{ id: "week" as const, label: "Next week", at: monday }] : []),
  ].sort((a, b) => a.at - b.at);
}

const pad = (n: number): string => String(n).padStart(2, "0");
/** A moment as the action takes one: local time with its offset from UTC. */
export function withOffset(t: number): string {
  const d = new Date(t), off = -d.getTimezoneOffset(), by = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${off < 0 ? "-" : "+"}${pad(Math.floor(by / 60))}:${pad(by % 60)}`;
}

export interface RemindWhat { /** What the reminder says: the item's own name, or a line about it. */ text: string; /** What it opens again. */ about: ReminderAbout; /** Keep reminding until it is marked as done. */ keep?: boolean }
export const remindInput = (what: RemindWhat, at: number): Record<string, unknown> =>
  ({ text: what.text.replace(/\s+/g, " ").trim().slice(0, 300), at: withOffset(at), about: what.about, ...(what.keep ? { keep: true } : {}) });

/** A day and a time from two fields ("2026-12-28", "17:00") as a moment, or null when they are none or already past. */
export function pickedAt(day: string, time: string, now: number): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const at = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2])).getTime();
  return Number.isFinite(at) && at > now ? at : null;
}

type Answer = { status: string; output?: unknown; error?: { message?: string } };
/** Sets it. Throws a sentence for the person when Mini did not take it. */
export async function remindMe(invoke: (action: string, input: unknown) => Promise<Answer>, what: RemindWhat, at: number): Promise<{ id: string; at: number }> {
  let r: Answer;
  try { r = await invoke(REMIND_ACTION, remindInput(what, at)); } catch { throw new Error("Mini could not set the reminder. Try again."); }
  if (r.status === "pending") throw new Error("It waits for your answer in Requests.");
  if (r.status !== "ok") throw new Error(/not.?found|unknown action|no app/i.test(r.error?.message ?? "") ? "Reminders need Platform tools. Add it from the Library, then try again." : r.error?.message ?? "Mini could not set the reminder. Try again.");
  const out = r.output as { id?: unknown; nextAt?: unknown } | null;
  return { id: typeof out?.id === "string" ? out.id : "", at: typeof out?.nextAt === "number" ? out.nextAt : at };
}
