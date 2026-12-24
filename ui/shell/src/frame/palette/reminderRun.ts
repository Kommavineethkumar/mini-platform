// Does what was pressed on a reminder in the launcher (reminders.ts), through the actions Platform tools has, and says so with
// Undo. Runs in the main window, also for a press in the floating launcher.
import { api, explain } from "../../api/client";
import { clockSaid, startOfDay } from "../../state/quickAdd";
import { REMINDER_REMOVE, REMINDER_SET } from "../../state/reminderTimersModel";
import { dealtWith, waitsAgain } from "../../state/reminderWent";
import { toast } from "../../state/store";
import { setInput, type Reminder } from "../../pages/reminders/logic";
import { dayName } from "./glance";
import { readReminderJob, type ReminderJob } from "./reminders";

async function call(action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await api.invoke({ action, input });
  if (r.status !== "ok") throw new Error(r.status === "pending" ? "It waits for your answer in Requests." : "Mini could not do that. Try again.");
  return (r.output ?? {}) as Record<string, unknown>;
}
const failed = (e: unknown) => toast(explain(e), { icon: "warn" });
const offer = (text: string, back: () => unknown, icon = "check") => toast(text, { icon, action: "Undo", undo: true, private: true, onAction: () => { void Promise.resolve().then(back).catch(failed); } });
/** As it was, unless its time has gone by since. */
const putBack = (r: Reminder): unknown => {
  if (!r.repeat && (r.at ?? 0) <= Date.now()) { toast("Its time has passed.", { icon: "info" }); return; }
  const was = setInput(r);
  return was && call(REMINDER_SET, was);
};

export async function runReminder(job: ReminderJob): Promise<void> {
  try {
    if (job.do === "done") { dealtWith(job.went); offer("Marked as done", () => waitsAgain(job.went)); return; }
    if (job.do === "off") {
      const r = job.reminder, out = await call(REMINDER_REMOVE, { id: r.id });
      if (out.removed === false) { toast("It is no longer set.", { icon: "info" }); return; }
      const said = / timer is up$/.test(r.text) ? "Timer cancelled" : "Reminder taken off";
      if (setInput(r)) offer(said, () => putBack(r)); else toast(said, { icon: "check" });
      return;
    }
    const out = await call(REMINDER_SET, job.input), at = typeof out.nextAt === "number" && typeof job.input.at === "string" ? out.nextAt : null, now = Date.now();
    if (job.went) dealtWith(job.went);
    offer(at === null ? "Reminder changed" : `Mini will remind you ${dayName(startOfDay(at), now, true)} at ${clockSaid(at)}`, async () => {
      if (job.reminder) return putBack(job.reminder);
      if (typeof out.id === "string") await call(REMINDER_REMOVE, { id: out.id });
      if (job.went) waitsAgain(job.went);
    }, "bell");
  } catch (e) { failed(e); }
}

export function runReminderPayload(payload: Record<string, unknown>): void {
  const job = readReminderJob(payload.job);
  if (job) void runReminder(job);
}
