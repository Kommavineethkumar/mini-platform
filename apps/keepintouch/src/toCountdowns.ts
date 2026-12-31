// "Count down to the birthday" in a person's menu: Countdowns opens its form with a yearly countdown filled in, and Add is pressed there.
// This is the `create.countdown` intent (docs/CONTRACT.md § 3.8), which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import type { PersonRow } from "./core";
import { dayInYear, isLeapDay, nextYearly, yearOf } from "./days";

/** The birthday as a whole day. Without its year it is the next one; 29 February the last one there was, so that it stays the 29th. */
export function birthdayDate(birthday: string, today: string): string {
  if (yearOf(birthday) !== undefined) return birthday;
  if (!isLeapDay(birthday)) return nextYearly(birthday, today);
  let year = Number(today.slice(0, 4));
  while (!isLeapDay(dayInYear(birthday, year)) || dayInYear(birthday, year) > today) year--;
  return dayInYear(birthday, year);
}

/** Hands over whose birthday it is and the day, and nothing else of the person. Closing it without a choice says nothing. */
export async function toCountdowns({ name, birthday }: Pick<PersonRow, "name" | "birthday">, today: string): Promise<void> {
  if (!birthday) return;
  const r = await mini.intents.send({ intent: "create.countdown", data: { title: `${name}'s birthday`, date: birthdayDate(birthday, today), yearly: true } });
  if (r.ok || r.status === "cancelled") return;
  throw new Error(r.status === "none" ? "Countdowns is not here. Add it from the Library, then try again." : r.error?.message ?? "Countdowns did not take it. Try again.");
}
