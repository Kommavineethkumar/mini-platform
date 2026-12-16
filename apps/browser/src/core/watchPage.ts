// "Watch this page" (everyday basics, round two): the rules. The Browser builds nothing of its own here: it starts Recipes' built-in
// "Watch a web page" recipe (apps/recipes `watch-page`) as a daily routine for the page in front, through Recipes' public action
// `recipes.routine.create.v1`. Recipes owns the routine from then on: it lists it, shows each check, pauses and deletes it.
// Each check opens the page in the Browser and compares its visible text with the last one (`browser.page.compare.v1`).
//
// What is handed to Recipes: the page's address (without any sign-in name or password written in it, and without the query
// pairs that carry a key: `WATCH_SECRET_PARAMS`) and an id made from that address. Never a private tab's or an agent tab's page, and nothing read from the page.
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
 * Names after the `?` that carry a sign-in key, a reset or invite link's secret, or a signed link's signature. A watch is
 * replayed every day and its address is kept by Recipes, so these are left out of it (compared without regard to case).
 */
export const WATCH_SECRET_PARAMS: readonly string[] = [
  "token", "access_token", "id_token", "refresh_token", "auth_token", "authtoken", "reset_token", "invite_token", "magic_token", "login_token",
  "auth", "authorization", "bearer", "jwt", "ticket", "otp", "code",
  "key", "api_key", "apikey", "secret", "client_secret",
  "password", "passwd", "pass", "pwd",
  "session", "sessionid", "session_id", "sid", "phpsessid", "jsessionid",
  "sig", "signature", "x-amz-signature", "x-amz-credential", "x-amz-security-token", "x-goog-signature", "x-goog-credential", "key-pair-id", "policy",
];
const SECRET = new Set(WATCH_SECRET_PARAMS);

const paramName = (pair: string): string => {
  const raw = pair.split("=", 1)[0].replace(/\+/g, " ");
  try { return decodeURIComponent(raw).toLowerCase(); } catch { return raw.toLowerCase(); }
};

/** The part after the `?` without the pairs named in `WATCH_SECRET_PARAMS`; every other pair is kept as it was written. */
function withoutSecrets(search: string): string {
  const kept = search.replace(/^\?/, "").split("&").filter((pair) => pair !== "" && !SECRET.has(paramName(pair)));
  return kept.length ? `?${kept.join("&")}` : "";
}

/**
 * The address handed to Recipes: http or https, with any sign-in name and password taken out, without the query pairs
 * that carry a key (`WATCH_SECRET_PARAMS`), and without the part after `#` (it is never sent to the site, so `page#a`
 * and `page#b` are one page and one watch). "" when it is not a web address.
 */
export function watchUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    u.username = ""; u.password = ""; u.hash = "";
    if (u.search) u.search = withoutSecrets(u.search);
    return u.href;
  } catch { return ""; }
}

/** Said in the question when a key was left out of the address: the page checked is then not quite the one in front. */
export const WATCH_STRIPPED_NOTE = "Parts of this address that look like sign-in keys are left out of the watch, so the page Mini checks may not be the one you see now.";
/** Said in the question when the address still carries something after the "?". */
export const WATCH_QUERY_NOTE = "This address has extra parts after the \"?\". They are saved with the watch and sent every time the page is checked. If this is a private or sign-in link, don't watch it.";

/** What the question adds for this address, in order: a key was left out; a query is still there. Nothing for a plain address. */
export function watchNotes(url: string): string[] {
  const kept = watchUrl(url);
  if (!kept) return [];
  const notes: string[] = [];
  try {
    const before = new URL(url).search;
    const after = new URL(kept).search;
    if (before.replace(/^\?/, "").split("&").some((pair) => pair !== "" && SECRET.has(paramName(pair)))) notes.push(WATCH_STRIPPED_NOTE);
    if (after) notes.push(WATCH_QUERY_NOTE);
  } catch { /* not an address: nothing to add */ }
  return notes;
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
