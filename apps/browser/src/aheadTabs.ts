// Tabs that are still away but whose pages may load already (loadAhead.ts). On its own, so that pages.ts can ask without a circle.
import { signal } from "@preact/signals";
import type { Tab } from "./core/types";
import { unseen } from "./unseen";

export const aheadTabs = signal<ReadonlySet<string>>(new Set());
/** Snoozed, and its page is not to be there. */
export const putAway = (t: Pick<Tab, "id" | "snoozedUntil">, ahead: ReadonlySet<string> = aheadTabs.peek()): boolean => !!t.snoozedUntil && !ahead.has(t.id) && !unseen.peek().has(t.id);

let turn: Promise<unknown> = Promise.resolve();
/** One page at a time loads out of sight, whether for a snoozed tab (loadAhead.ts) or for a set of pages (pageSets.ts). */
export function inTurn<T>(load: () => Promise<T>): Promise<T> {
  const mine = turn.then(load);
  turn = mine.catch(() => {});
  return mine;
}
/** For tests: as after a start. */
export const resetTurn = (): void => { turn = Promise.resolve(); };
