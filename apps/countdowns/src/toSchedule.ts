// "Add to Schedule" on a countdown: Schedule opens its New event form with the name and the day filled in, so that the person can be
// reminded of it. They create the event there. This is the `create.event` intent, which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import { rowOf, newCountdown, type Fields } from "./core";
import { localDay } from "./days";

/** What is handed over: the next day it counts to, with its time when it has one, and the way back to the countdown. */
export function eventOf(id: string, fields: Fields, now: number) {
  const { name, day, time, note } = rowOf(newCountdown(id, fields, localDay(now)), now);
  return { title: name, start: time ? `${day}T${time}` : day, ...(note ? { notes: note } : {}), back: { view: "main", params: { countdown: id } } };
}

/** Whether Schedule took it. A countdown that cannot be read as it is typed throws a sentence for the person. */
export async function toSchedule(id: string, fields: Fields): Promise<boolean> {
  const r = await mini.intents.send({ intent: "create.event", data: eventOf(id, fields, Date.now()) });
  if (r.ok) return true;
  if (r.status === "none") throw new Error("Schedule is not here. Add it from the Library, then try again.");
  if (r.status !== "cancelled") throw new Error(r.error?.message ?? "Schedule did not take it. Try again.");
  return false;
}
