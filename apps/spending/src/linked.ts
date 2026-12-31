// What another app writes here for the person: by its own name for each entry, so it is written once, and only that app can find,
// change or take out its own. The same for entries and for money that came in.
import type { WorkerCtx } from "@mini/sdk/worker";
import { currencyOf } from "@mini/types/currencies";
import type { Book, Entry } from "./book";
import { markOf } from "./importPlan";
import type { Cash } from "./money";
import { refuse } from "./store";

const KEY_MAX = 120;
/** The app that calls, and its name for an entry. */
export function linkOf(ctx: WorkerCtx, key: unknown): { app: string; key: string } {
  if (ctx.actor.kind !== "app") throw refuse("Only an app that writes entries here for the person gives a key. Leave it out.", "forbidden");
  if (typeof key !== "string" || !key || key.length > KEY_MAX) throw refuse(`key is the app's own name for the entry, up to ${KEY_MAX} characters.`);
  return { app: ctx.actor.appId, key };
}
export const isLink = (by: { app: string; key: string }) => (e: Entry): boolean => e.by?.app === by.app && e.by.key === by.key;
/** Whether the person changed the day, the amount or the words since the app wrote them. A new category or note is no reason to leave it alone. */
export const isTheirs = (e: Entry, cash: Cash): boolean => e.by !== undefined && markOf(e, cash) !== e.by.mark;
/** An amount in another currency is refused: the numbers would be added up as if they were the same. */
export function sameCurrency(given: unknown, book: Book): void {
  if (given !== undefined && given !== book.cash.code) throw refuse(`Amounts in Spending are in ${currencyOf(book.cash.code).name}, so one in another currency cannot be added.`, "conflict");
}
