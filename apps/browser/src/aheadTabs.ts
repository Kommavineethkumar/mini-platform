// Tabs that are still away but whose pages may load already (loadAhead.ts). On its own, so that pages.ts can ask without a circle.
import { signal } from "@preact/signals";
import type { Tab } from "./core/types";

export const aheadTabs = signal<ReadonlySet<string>>(new Set());
/** Snoozed, and its page is not to be there. */
export const putAway = (t: Pick<Tab, "id" | "snoozedUntil">, ahead: ReadonlySet<string> = aheadTabs.peek()): boolean => !!t.snoozedUntil && !ahead.has(t.id);
