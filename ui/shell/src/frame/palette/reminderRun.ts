// Does what was pressed on a reminder in the launcher (reminders.ts), through the actions Platform tools has, and says so with
// Undo. Runs in the main window, also for a press in the floating launcher.
import { api, explain } from "../../api/client";
import { clockSaid, startOfDay } from "../../state/quickAdd";
import { takesBack } from "../../state/launcherUndo";
import { REMINDER_LIST, REMINDER_REMOVE, REMINDER_RESTORE, REMINDER_SET, timerName } from "../../state/reminderTimersModel";
import { dealtWith, waitsAgain } from "../../state/reminderWent";
import { toast } from "../../state/store";
import { readReminders, setInput, type Reminder } from "../../pages/reminders/logic";
import { dayName } from "./glance";
import { readReminderJob, setAlike, type ReminderJob } from "./reminders";

async function call(action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await api.invoke({ action, input });
  if (r.status !== "ok") throw new Error(r.status === "pending" ? "It waits for your answer in Requests." : "Mini could not do that. Try again.");
  return (r.output ?? {}) as Record<string, unknown>;
}
const failed = (e: unknown) => toast(explain(e), { icon: "warn" });
/** Say it, with Undo. `line`: the same with the reminder's name, for the launcher's list of changes; `done`: said once it is taken back. */
const offer = (text: string, back: () => unknown, o: { line: string; done: string; icon?: string }) => toast(text, { icon: o.icon ?? "check", action: "Undo", undo: true, private: true, onAction: takesBack(o.line, async () => {
  try { return await back(); } catch (e) { failed(e); return false; }
}, { done: o.done }) });
const quoted = (text: string): string => `“${timerName(text)}”`;
const AS_BEFORE = "The reminder is as it was.";
/** The reminder an answer of the set action is about, or undefined when it does not say. */
const setNow = (out: Record<string, unknown>): Reminder | undefined => readReminders({ reminders: [out] })[0];
/**
 * True, after saying so, when the reminder is no longer as the launcher left it: Undo would take back what was done to it since.
 * `left`: as it was set from here, absent when it was taken off. `was`: as it was before, which there is nothing against either.
 */
async function touchedSince(id: string, left: Reminder | undefined, was?: Reminder): Promise<boolean> {
  const now = readReminders(await call(REMINDER_LIST, {})).find((r) => r.id === id);
  if (!now) {
    // One that has come is off the list by itself; one that had time left was taken off.
    if (!left || (was && !left.repeat && (left.at ?? 0) <= Date.now())) return false;
    toast("It is no longer set.", { icon: "info" });
    return true;
  }
  if ([left, was].some((r) => r && setAlike(now, r))) return false;
  toast(`${quoted(now.text)} was changed since, so it stays as it is.`, { icon: "info", private: true });
  return true;
}
/** As it was, unless it was changed or its time has gone by since. `left`: as it was set from here. */
const putBack = async (r: Reminder, left?: Reminder): Promise<unknown> => {
  if (await touchedSince(r.id, left, r)) return false;
  if (!r.repeat && (r.at ?? 0) <= Date.now()) { toast("Its time has passed.", { icon: "info" }); return false; }
  const was = setInput(r);
  return was !== null && call(REMINDER_SET, was);
};

export async function runReminder(job: ReminderJob): Promise<void> {
  try {
    if (job.do === "done") { dealtWith(job.went); offer("Marked as done", () => waitsAgain(job.went), { line: `Marked ${quoted(job.went.text)} as done`, done: "It waits for you again." }); return; }
    if (job.do === "off") {
      const r = job.reminder, out = await call(REMINDER_REMOVE, { id: r.id });
      if (out.removed === false) { toast("It is no longer set.", { icon: "info" }); return; }
      const said = / timer is up$/.test(r.text) ? "Timer cancelled" : "Reminder taken off";
      const undo = out.undo as { action?: unknown; input?: Record<string, unknown> } | undefined, kept = undo?.action === REMINDER_RESTORE ? undo.input : undefined;
      if (kept || setInput(r)) offer(said, () => (kept ? call(REMINDER_RESTORE, kept) : putBack(r)), / timer is up$/.test(r.text) ? { line: `Cancelled ${quoted(r.text)}`, done: "The timer runs again." } : { line: `Took off the reminder ${quoted(r.text)}`, done: "The reminder is set again." }); else toast(said, { icon: "check" });
      return;
    }
    const out = await call(REMINDER_SET, job.input), at = typeof out.nextAt === "number" && typeof job.input.at === "string" ? out.nextAt : null, now = Date.now();
    if (job.went) dealtWith(job.went);
    const name = quoted(job.reminder?.text ?? job.went?.text ?? String(job.input.text ?? "")), when = at === null ? null : `${dayName(startOfDay(at), now, true)} at ${clockSaid(at)}`;
    offer(when === null ? "Reminder changed" : `Mini will remind you ${when}`, async () => {
      const left = setNow(out);
      if (job.reminder) return putBack(job.reminder, left);
      if (left && (await touchedSince(left.id, left))) return false;
      if (typeof out.id === "string") await call(REMINDER_REMOVE, { id: out.id });
      if (job.went) waitsAgain(job.went);
    }, { icon: "bell", line: when === null ? `Changed the reminder ${name}` : job.reminder || job.went ? `Snoozed ${name} until ${when}` : `Set the reminder ${name} for ${when}`, done: job.reminder ? AS_BEFORE : job.went ? "It waits for you again." : "The reminder is off." });
  } catch (e) { failed(e); }
}

export function runReminderPayload(payload: Record<string, unknown>): void {
  const job = readReminderJob(payload.job);
  if (job) void runReminder(job);
}
