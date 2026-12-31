// "Count down to it" in a trip's menu: Countdowns opens its form with the trip's name and first day filled in, and the person presses Add
// there. The day goes as a day and not in words, so that a trip called "Rome 2027" keeps its name. This is the `create.countdown` intent
// (docs/CONTRACT.md § 3.8), which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import type { TripRow } from "./core";

/** A trip whose first day is still to come. Of a shared one that has not been read yet there is no day to give. */
export const canCountDown = ({ from, shared }: Pick<TripRow, "from" | "shared">, today: string): boolean => !!from && from > today && !shared?.unread;

/** Hands over the name and the day, and nothing else of the trip. Closing it without a choice says nothing. */
export async function toCountdowns({ name, from }: Pick<TripRow, "name" | "from">): Promise<void> {
  const r = await mini.intents.send({ intent: "create.countdown", data: { title: name, date: from } });
  if (r.ok || r.status === "cancelled") return;
  throw new Error(r.status === "none" ? "Countdowns is not here. Add it from the Library, then try again." : r.error?.message ?? "Countdowns did not take it. Try again.");
}
