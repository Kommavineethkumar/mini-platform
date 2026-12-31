// "Put it in Schedule" on a plan: Schedule opens its New event form with the plan's name, so that the person can give it a time, and make it
// repeat. They create the event there. This is the `create.event` intent, which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import type { PlanOut } from "./answers";
import { dayOf } from "./days";

/** The latest hour offered for today. After it, tomorrow morning is. */
const LATE = 21, MORNING = 9;

/** What is handed over: the name, an hour to begin with (the next whole one), and the way back to the plan. Not its exercises: a schedule may be seen by others. */
export function eventOf(p: Pick<PlanOut, "id" | "name">, now: Date) {
  const hour = now.getHours() + 1, late = hour > LATE, start = late ? MORNING : hour;
  const day = dayOf(late ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) : now), at = (h: number): string => `${day}T${String(h).padStart(2, "0")}:00`;
  return { title: p.name, start: at(start), end: at(start + 1), back: { view: "main", params: { plan: p.id } } };
}

/** Throws a sentence for the person when Schedule did not take it. */
export async function toSchedule(p: PlanOut): Promise<void> {
  const r = await mini.intents.send({ intent: "create.event", data: eventOf(p, new Date()) });
  if (r.ok || r.status === "cancelled") return;
  throw new Error(r.status === "none" ? "Schedule is not here. Add it from the Library, then try again." : r.error?.message ?? "Schedule did not take it. Try again.");
}
