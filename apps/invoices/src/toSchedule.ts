// "Put the due day in Schedule": Schedule opens its New event form with the day an invoice is due, so that the person can be reminded to look
// whether it was paid. They create the event there. This is the `create.event` intent, which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import type { InvoiceOut } from "./answers";

/** What is handed over. No amount, and no client where a team works together: an event there is for everyone, and these invoices are not. */
export const dueEvent = (o: Pick<InvoiceOut, "id" | "number" | "client" | "due">, inTeam: boolean) =>
  ({ title: `Invoice ${o.number} is due${o.client && !inTeam ? `: ${o.client}` : ""}`, start: o.due, back: { view: "main", params: { invoice: o.id } } });

/** Throws a sentence for the person when Schedule did not take it. */
export async function toSchedule(o: InvoiceOut, inTeam: boolean): Promise<void> {
  const r = await mini.intents.send({ intent: "create.event", data: dueEvent(o, inTeam) });
  if (r.ok || r.status === "cancelled") return;
  throw new Error(r.status === "none" ? "Schedule is not here. Add it from the Library, then try again." : r.error?.message ?? "Schedule did not take it. Try again.");
}
