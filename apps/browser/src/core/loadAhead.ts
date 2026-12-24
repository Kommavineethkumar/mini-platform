// Pages loaded before the person looks at them, so that a page that comes back is ready to read: which ones, how many and how long
// before. Pure. src/loadAhead.ts loads them. Snoozed tabs use it now; a set of pages that opens at a chosen time can use the same.
import { returnsAt } from "./snooze";
import type { Tab } from "./types";
import { isWebUrl } from "./url";

/** A page starts to load this long before its time. */
export const LEAD_MS = 60_000;
/**
 * Pages loaded ahead that nobody has looked at yet, at most. Each is a whole page in memory: when thirty tabs come back on a Monday
 * morning, the three most likely to be read are ready, and the others load when they are opened, as any sleeping tab does.
 */
export const AHEAD_MAX = 3;

type Page = Pick<Tab, "id" | "url" | "pinned" | "lastActive" | "private" | "agent" | "peek" | "sleeping">;
/** A private tab is left alone: it asks its site for nothing while the person is not there. */
const may = (t: Page): boolean => isWebUrl(t.url) && !t.private && !t.agent && !t.peek && !t.sleeping;

/** The ids to load now, best first. `unseen`: loaded ahead before and still not looked at. */
export function pickAhead(pages: readonly Page[], unseen: number): string[] {
  return pages.filter(may).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActive - a.lastActive).slice(0, Math.max(0, AHEAD_MAX - unseen)).map((t) => t.id);
}
/** Snoozed tabs whose time is less than LEAD_MS away. */
export const soonBack = (tabs: readonly Tab[], now: number): Tab[] => tabs.filter((t) => { const at = returnsAt(t); return at !== null && at > now && at - now <= LEAD_MS; });
/** When to look again: each snoozed tab's lead, while it is still to come. */
export const leadTimes = (tabs: readonly Tab[], now: number): number[] => tabs.flatMap((t) => { const at = returnsAt(t); return at !== null && at - LEAD_MS > now ? [at - LEAD_MS] : []; });
