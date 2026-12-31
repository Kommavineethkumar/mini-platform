// "Keep it in Belongings" on an entry: Belongings opens its form for a new thing with the name, the price and the day bought filled in.
// The person adds the warranty and saves it there. This is the `create.belonging` intent, which any app may send, so it needs no permission.
import { mini } from "@mini/sdk";
import type { EntryOut } from "./answers";

/** What is handed over. The note and the category stay here: they are about the money. */
export const belongingOf = (e: EntryOut) => ({ ...(e.what ? { title: e.what } : {}), date: e.date, amount: e.amount, currency: e.currency });

/** Whether Belongings took it. False when the person let it be. */
export async function toBelongings(e: EntryOut): Promise<boolean> {
  const r = await mini.intents.send({ intent: "create.belonging", data: belongingOf(e) });
  if (r.ok) return true;
  if (r.status === "none") throw new Error("Belongings is not here. Add it from the Library, then try again.");
  if (r.status !== "cancelled") throw new Error(r.error?.message ?? "Belongings did not take it. Try again.");
  return false;
}
