// "Watch this page" (everyday basics, round two): the rules. The Browser builds nothing of its own here: it starts Recipes' built-in
// "Watch a web page" recipe (apps/recipes `watch-page`) as a daily routine for the page in front, through Recipes' public action
// `recipes.routine.create.v1`. Recipes owns the routine from then on: it lists it, shows each check, pauses and deletes it.
// Each check opens the page in the Browser and compares its visible text with the last one (`browser.page.compare.v1`).
//
// What is handed to Recipes: the page's address (without any sign-in name or password written in it) and an id made from that
// address. Never a private tab's or an agent tab's page, and nothing read from the page.
import { displayHost, isWebUrl } from "./url";
import type { Tab } from "./types";

export const WATCH_RECIPE = "watch-page";
/** The time of day the watch runs (the recipe's own suggested schedule). */
export const WATCH_AT = "09:00";
export const WATCH_LABEL = "Watch this page…";
/** What the dialog says before anything starts. The honest part: nothing runs while Mini is closed. */
export const WATCH_WHAT = "Mini looks at this page every day at 9:00 and tells you when its text has changed. The first check only saves the page as it is.";
export const WATCH_WHEN = "It runs only while Mini is open, with the Browser open in it. A check that falls while Mini is closed may not happen.";
export const WATCH_WHERE = "Recipes lists the watch under Routines. Pause it or delete it there.";
export const WATCH_STARTED = "Watching this page. It is checked only while Mini is open.";
export const WATCH_ALREADY = "You're already watching this page. Recipes lists it under Routines.";

type WatchTab = Pick<Tab, "url" | "private" | "agent">;

/** A web page in one of the person's own tabs. */
export const canWatch = (tab: WatchTab | null | undefined): boolean => !!tab && !tab.private && !tab.agent && isWebUrl(tab.url) && watchUrl(tab.url) !== "";

/**
 * The address handed to Recipes: http or https, with any sign-in name and password taken out, and without the part after
 * `#` (it is never sent to the site, so `page#a` and `page#b` are one page and one watch). "" when it is not a web address.
 */
export function watchUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    u.username = ""; u.password = ""; u.hash = "";
    return u.href;
  } catch { return ""; }
}

/** A stable id for a page's watch (letters and digits): the same page always gets the same one, so its baseline is kept. */
export function watchIdFor(url: string): string {
  // Two 32-bit FNV-1a passes (forwards and backwards) are plenty to keep one person's watched pages apart.
  let a = 0x811c9dc5, b = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    a = Math.imul(a ^ url.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ url.charCodeAt(url.length - 1 - i), 0x01000193);
  }
  return `page-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

export interface WatchRequest { recipeId: string; label: string; daily: string; notify: "toast"; inputs: { url: string; watchId: string } }

/** The input for `recipes.routine.create.v1`, or null for a page that can't be watched. */
export function watchRequest(tab: WatchTab | null | undefined): WatchRequest | null {
  if (!tab || !canWatch(tab)) return null;
  const url = watchUrl(tab.url);
  return { recipeId: WATCH_RECIPE, label: `Watch ${displayHost(url)}`.slice(0, 80), daily: WATCH_AT, notify: "toast", inputs: { url, watchId: watchIdFor(url) } };
}
