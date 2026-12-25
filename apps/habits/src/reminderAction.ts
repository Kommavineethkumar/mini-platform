// "Remind me about my habits each evening", asked of the agent: the same switch and time as the dialog (RemindDialog.tsx).
import { mini } from "@mini/sdk";
import { invalid } from "./edits";
import { clock, isClock, keepReminder, readReminder, type Reminder } from "./remind";

export const REMINDER_ACTION = "habits.reminder.set.v1";
interface Ask { on: boolean; time?: string }
export interface ReminderSet { on: boolean; time: string; message: string; /** Null: it was so already. */ undo: { action: string; input: Ask; title: string } | null }

/** What Save in the dialog does. On only once Mini has taken it; off whatever Mini says, since the setting alone keeps it silent. */
export async function saveReminder(next: Reminder): Promise<void> {
  if (next.on) await keepReminder(mini.cap, next);
  await mini.updateSettings({ remind: next.on, remindAt: next.at });
  if (!next.on) await keepReminder(mini.cap, next).catch(() => {});
}

export async function setReminder(input: unknown): Promise<ReminderSet> {
  const { on, time } = (input ?? {}) as { on?: unknown; time?: unknown };
  if (typeof on !== "boolean") throw invalid("Say whether the reminder is to be on or off.");
  if (time !== undefined && !isClock(time)) throw invalid("Give a time like 20:00.");
  const was = readReminder(mini.settings), next: Reminder = { on, at: time ?? was.at };
  await saveReminder(next);
  const same = was.on === next.on && was.at === next.at;
  const title = !was.on ? "Turn the evening reminder off again" : next.on ? `Set the evening reminder back to ${clock(was.at)}` : "Turn the evening reminder on again";
  return {
    on, time: next.at,
    message: on ? `Evening reminder on, at ${clock(next.at)}. It shows only while Mini is open.` : "Evening reminder off.",
    undo: same ? null : { action: REMINDER_ACTION, input: { on: was.on, time: was.at }, title },
  };
}
