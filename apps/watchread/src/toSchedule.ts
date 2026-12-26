// "Add to Schedule" on a title that is not out yet: Schedule opens its New event form with the day it comes out, so that the person can be
// reminded of it. They create the event there. This is the `create.event` intent, which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import type { Row } from "./rows";

export async function toSchedule(row: Row): Promise<void> {
  if (!row.out) return;
  const r = await mini.intents.send({ intent: "create.event", data: { title: `${row.name} comes out`, start: row.out, ...(row.where ? { notes: row.where } : {}), back: { view: "main", params: { title: row.id } } } });
  if (r.ok || r.status === "cancelled") return;
  throw new Error(r.status === "none" ? "Schedule is not here. Add it from the Library, then try again." : r.error?.message ?? "Schedule did not take it. Try again.");
}
