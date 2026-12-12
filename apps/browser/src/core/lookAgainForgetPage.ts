// Look again (Labs), forget one page (browse.html#look-again): "one button forgets it all" lives on the History page, and "Never keep
// this site" in the change panel takes a whole site. Neither lets the person drop what Mini kept of the one page in front of them,
// and a page with no changes has no panel at all. The site panel (the address's own button) now says what Mini kept of the page
// and offers "Forget this page". The pure part: what the panel says. The runtime is src/lookAgain.ts `forgetKeptPage`; the section
// is ui/LookAgainPage.tsx.
//
// Only what this device kept is named: when the text was last read, how long it stays, and how many changes not looked at yet go
// with it. Nothing here reads the page or the site.
import { KEEP_MS, pendingChanges, sinceWord, type Snapshot } from "./lookAgain";

/** What the site panel says about a kept page. */
export interface KeptPageFacts {
  /** When Mini last read this page's text. */
  lastRead: number;
  /** When the kept text goes unless the page is visited again (30 days after it was last read). */
  goesAt: number;
  /** Changes Mini read but the person has not looked at yet; forgetting drops them too. */
  unseen: number;
}

/** The facts of a kept snapshot, or null when there is none. */
export function keptPageFacts(s: Snapshot | undefined): KeptPageFacts | null {
  if (!s) return null;
  const lastRead = Math.max(s.latest.seen, s.latest.at);
  const p = pendingChanges(s);
  return { lastRead, goesAt: lastRead + KEEP_MS, unseen: p?.unseen ?? 0 };
}

/** "at 09:41" for today, else the day word ("yesterday", "Tue", "3 Nov"). */
function whenWord(at: number, now: number, locale?: string): string {
  const w = sinceWord(at, now, locale);
  const d = new Date(at), n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay || at > now ? `at ${w}` : w;
}

/** The panel's line: "Mini kept this page's text on this device, last read yesterday. It goes on 11 Jan unless you visit again." */
export function keptPageLine(f: KeptPageFacts, now: number, locale?: string): string {
  const goes = new Date(f.goesAt).toLocaleDateString(locale, { day: "numeric", month: "short" });
  return `Mini kept this page's text on this device, last read ${whenWord(f.lastRead, now, locale)}. It goes on ${goes} unless you visit again.`;
}

/** The question before forgetting: it can't be undone, and unseen changes go with it. */
export function forgetPageQuestion(f: KeptPageFacts): string {
  const unseen = f.unseen > 0 ? ` The ${f.unseen === 1 ? "change" : `${f.unseen} changes`} you haven't looked at yet will go too.` : "";
  return `Forget what Mini kept of this page?${unseen} This can't be undone.`;
}

/** What the panel says once the page was forgotten. */
export const FORGOT_PAGE_TEXT = "Mini forgot this page's text. It keeps a fresh copy the next time you open the page, unless you choose Never keep this site.";

/** What the panel says when the forget could not be confirmed. */
export const FORGET_PAGE_PROBLEM = "Browser couldn't confirm that this page was forgotten. Try again.";

/** What the panel says when "Never keep this site" could not be saved. */
export const NEVER_SITE_PROBLEM = "Browser couldn't save this choice for the site. Try again.";
