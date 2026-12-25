// "Remind me each morning about …" from Chat or another agent: what Save in the reminder's own dialog does. It runs in the view, since only a
// view may change the app's settings; the open one follows by the "settings" event.
import { mini } from "@mini/sdk";
import { problem } from "./core";
import { isTime } from "./days";
import { keepReminder, readReminder, type Reminder } from "./remind";

export const REMINDER_ACTION = "trips.reminder.set.v1";
type Input = { on: boolean; time?: string };
export interface ReminderSet { on: boolean; time: string; message: string; undo?: { action: string; input: Input; title: string } }

const inputOf = (r: Reminder): Input => ({ on: r.on, time: r.at });

export async function setReminder(input: unknown): Promise<ReminderSet> {
  const { on, time } = (input ?? {}) as Record<string, unknown>;
  if (typeof on !== "boolean") throw problem("Say whether the morning reminder is to be on or off.");
  if (time !== undefined && !isTime(time)) throw problem("Give a time like 09:00.");
  // The first press after Mini opens the app can come before its settings are here.
  await mini.ready();
  const was = readReminder(mini.settings), next: Reminder = { on, at: time ?? was.at };
  // On only once Mini has taken it; off whatever Mini says, since the setting alone keeps it silent.
  if (on) await keepReminder(mini.cap, next);
  await mini.updateSettings({ remind: next.on, remindAt: next.at });
  if (!on) await keepReminder(mini.cap, next).catch(() => {});
  const same = was.on === next.on && was.at === next.at;
  return {
    on, time: next.at, message: on ? `The morning reminder is on, at ${next.at}. It works while Mini is open.` : "The morning reminder is off.",
    ...(same ? {} : { undo: { action: REMINDER_ACTION, input: inputOf(was), title: was.on === on ? "Set the morning reminder as it was" : `Turn the morning reminder ${was.on ? "on" : "off"} again` } }),
  };
}
