// The person's own reminder on a check-in day: a timer of the host's that runs this app's worker half an hour before. The worker
// looks whether there is anything to remind of (worker.ts) and shows the words through Platform tools' notification, so this app
// needs no capability of its own for it. Off until the person turns it on, for one project on one computer. That timer is there
// or it is not: nothing else keeps the choice.
import { reminderEntry, samePlan, type Plan } from "./checkinDays";
import type { Context } from "./core";
import { hash } from "./replies";
import { key } from "./service";

export const REMIND = "checkin.days.remind.v1", SHOW = "platform.notify.v1";
/** `who`: whom it is for. `zone`: their clock, for the words. */
export interface RemindInput { who?: string; zone?: string; place?: string }
export type Cap = (name: string, op: string, args: Record<string, unknown>) => Promise<unknown>;
interface Timer { id?: unknown; enabled?: unknown; tzOffsetMinutes?: unknown; spec?: { at?: unknown; days?: unknown }; input?: RemindInput }

export const reminderId = (c: Context, who: string): string => `cd.${hash(`${key(c, "days")}\n${who}`)}`;
export const setReminder = (cap: Cap, c: Context, plan: Plan, input: RemindInput & { who: string }, now: number): Promise<unknown> =>
  cap("schedule", "set", { id: reminderId(c, input.who), action: REMIND, input, label: "Your check-in reminder", enabled: true, ...reminderEntry(plan, now) });
export const dropReminder = (cap: Cap, c: Context, who: string): Promise<unknown> => cap("schedule", "remove", { id: reminderId(c, who) });

/** The timer that is set, if there is one. */
export async function readReminder(cap: Cap, c: Context, who: string): Promise<Timer | null> {
  const all = (await cap("schedule", "list", {}) as { schedules?: Timer[] } | null)?.schedules;
  return (Array.isArray(all) ? all : []).find(s => s.id === reminderId(c, who) && s.enabled !== false) ?? null;
}
/** Whether it no longer says what the days are now, or the clocks have changed since. */
export function isStale(t: Timer, plan: Plan, input: RemindInput, now: number): boolean {
  const want = reminderEntry(plan, now), days = Array.isArray(t.spec?.days) ? t.spec.days.map(Number).sort((a, b) => a - b) : [];
  return !samePlan({ days, time: String(t.spec?.at), zone: "" }, { days: want.days, time: want.daily, zone: "" }) || t.tzOffsetMinutes !== want.tzOffsetMinutes
    || t.input?.zone !== input.zone || t.input?.place !== input.place;
}
/** Whether something here can show it. */
export async function canRemind(cap: Cap): Promise<boolean> {
  const list = await cap("actions.invoke", "list", {}) as { actions?: { id?: string }[] } | null;
  return Array.isArray(list?.actions) && list.actions.some(a => a.id === SHOW);
}
