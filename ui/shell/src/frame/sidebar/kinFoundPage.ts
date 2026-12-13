// Kin (labs.kin, round one hundred and ninety-two): a page an Agent run cited, reached from a pulled thread. The Agent
// publishes what a chat's newest run cited as `found:` rows under the chat (apps/agent/src/ui/sidebar.ts `foundEntries`), each
// with the page's address (http(s), origin and path, no query or fragment) and a `found` link to its chat. On a pulled thread
// such a row is listed as "found by it", but pressing it opens the chat, the very row the thread hangs from, so the page itself
// could not be reached from the thread at all. Now the row offers "Open … in the Browser": on the person's press the shell
// brings forward an open Browser tab that already shows that page (matched by address as `pageKey` does: no `www.`, no
// trailing slash), or else opens the page in Mini's Browser (`openUrl`, the palette's way to open a link; with no Browser
// installed, the system's browser).
//
// Only a live `found:` row of Mini's Agent that is not private (its own mark, a redacted stand-in, or its app's declaration),
// with a web address; never a file the run made or changed (that row carries no path), never another app's row. A tab that
// is private or a stand-in is never the one brought forward. Nothing is stored, sent to an app or asked; the new tab carries
// no Kin link (the Browser trusts a link only from the app the host stamps). Pure helpers plus one press, tested in
// rooms.kinFoundPage.ui.test.ts.
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { announce } from "../../state/announce";
import { pageKey } from "../../state/gravityResurface";
import { AGENT_APP, BROWSER_APP, labKin } from "../../state/labs";
import { surfaceAppFor } from "../../state/layoutModeModel";
import { openUrl } from "../../state/openUrl";
import type { KinRelative } from "../../state/rooms";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById, launchable } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The longest address the press opens (the Browser cuts a row's address at the same length). */
export const KIN_PAGE_URL_MAX = 2000;

/** A row nobody else may see named: its own private mark, a redacted stand-in, or its app's declaration. */
function hidden(e: SbEntry): boolean {
  return !!(e.private || e.redacted) || rowIsPrivate(sidebarRowsPrivate(appById.peek().get(e.appId)?.manifest), e);
}

/**
 * The web address of a relative that is a page an Agent run cited (a live `found:` row of Mini's Agent with an http(s)
 * address), or null: with the lab off, for a closed or private relative, a file the run made or changed, or another app's row.
 */
export function foundPageOf(r: Pick<KinRelative, "entry" | "private">): string | null {
  if (!labKin.peek() || r.private) return null;
  const e = r.entry;
  if (!e || e.appId !== AGENT_APP || e.kind !== "item" || !e.id.startsWith("found:") || hidden(e)) return null;
  const url = typeof e.url === "string" ? e.url.trim() : "";
  return url && url.length <= KIN_PAGE_URL_MAX && pageKey(url) ? url : null;
}

/** The open Browser tab that shows `url` (the most recently used of them), or null. Never a private tab or a stand-in. */
export function tabShowing(url: string, rows: readonly SbEntry[] = entries.peek()): SbEntry | null {
  const want = pageKey(url);
  if (!want) return null;
  let best: SbEntry | null = null;
  for (const e of rows) {
    if (e.appId !== BROWSER_APP || e.kind !== "tab" || hidden(e) || pageKey(e.url) !== want) continue;
    if (!best || (e.lastActiveAt ?? 0) > (best.lastActiveAt ?? 0)) best = e;
  }
  return best;
}

/** Whether a link opens in Mini's own Browser (as `openUrl` decides), rather than the system's browser. */
function inMiniBrowser(): boolean {
  const own = appById.peek().get(BROWSER_APP);
  return !!(own?.enabled || surfaceAppFor("browser", launchable.peek()));
}

/** What the button says and is named: "Open Durable queues in the Browser" (or "in your web browser" with no Browser). */
export function foundPageWords(name: string): string {
  return `Open ${name} ${inMiniBrowser() ? "in the Browser" : "in your web browser"}`;
}

/** The site a found page is on, for the button's tooltip ("example.com"), or "". */
export function foundPageSite(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; }
}

/**
 * The person pressed "Open … in the Browser" on a found page: bring forward the tab that shows it, or open it. `name` is what
 * the thread calls it. Says what happened in the polite status line. False when the relative is not a found page (any more).
 */
export function openFoundPage(r: Pick<KinRelative, "entry" | "private">, name: string): boolean {
  const url = foundPageOf(r);
  if (!url) return false;
  const tab = tabShowing(url);
  if (tab) {
    void sidebarCommand(tab, "activate");
    announce(`${name} is already open, so Mini showed its tab.`);
    return true;
  }
  const mini = inMiniBrowser();
  if (!openUrl(url, BROWSER_APP)) return false;
  announce(mini ? `Opened ${name} in the Browser.` : `Opened ${name} in your web browser.`);
  return true;
}
