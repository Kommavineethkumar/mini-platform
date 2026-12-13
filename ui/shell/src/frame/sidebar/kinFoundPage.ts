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
// is private or a stand-in is never the one brought forward. Nothing is stored, sent to an app or asked; the new tab carried
// no Kin link until round two hundred and twenty-five (below). Pure helpers plus one press, tested in
// rooms.kinFoundPage.ui.test.ts.
//
// Round one hundred and ninety-five: the same press in the found row's own menu (right-click, the context menu key or
// Shift+F10 on the row, in every sidebar layout that lists it), `foundPageMenu`, so the page is reached without pulling the
// chat's thread first. Same rules: only while Kin is on, only for a live, non-private `found:` row of Mini's Agent with a web
// address; tested in rooms.kinFoundPageMenu.ui.test.ts.
//
// Round one hundred and ninety-eight: the same press from the palette (⌘K), for the pages the chat in front cited,
// `foundPagesOf` (frame/roomsCommands.ts lists one row each). Same rules, plus the chat itself must be a live, non-private chat
// of Mini's Agent; tested in rooms.kinFoundPagePalette.ui.test.ts.
//
// Round two hundred and twenty-five: a page the press opens joins its chat's thread. The new tab used to carry no Kin link, so
// it read as unrelated, away from the chat that cited it. Now, when the page opens in Mini's own Browser, the press names the
// chat it was found by (`foundChatOf`: a live chat of Mini's Agent nobody hides) as the row it was opened from, in the view
// params the shell stamps (`kinFrom: { id, appId }`, ids only), and the Browser keeps it on the tab (apps/browser/src/
// viewHandoff.ts, core/kinOpened.ts `openedByOfParams`), which then reads "opened from it" under the chat. Never for a
// private, stand-in or missing chat, never to another browser app, never on a private tab (the Browser drops it there), and
// a tab brought forward keeps what it had. Tested in rooms.kinFoundPageJoins.ui.test.ts.
//
// Round two hundred and twenty-eight: a found page already open in another window. The press used to "show its tab" when the
// tab that showed the page was in a Browser view of another Mini window, so it focused (or opened) a Browser view here, asked
// it for a tab it does not hold, and said "already open, so Mini showed its tab" while nothing the person could see changed.
// Now `foundPageTab` prefers a tab held here, and otherwise takes one whose window the shell can bring forward (kinBeside.ts
// `tabAwayOf`); the words say so ("Show Durable queues in the window Queues", by the title the window switcher shows, or "in
// another window" when that title would not say which), and the press brings that window forward (`showTabWindow`), as the
// thread's window button does. A tab in another window the shell cannot name is passed over, so the page opens here as
// before. Tested in rooms.kinFoundPageAway.ui.test.ts.
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { announce } from "../../state/announce";
import { pageKey } from "../../state/gravityResurface";
import { AGENT_APP, BROWSER_APP, labKin } from "../../state/labs";
import { surfaceAppFor } from "../../state/layoutModeModel";
import { openUrl, type OpenedFrom } from "../../state/openUrl";
import type { KinRelative } from "../../state/rooms";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById, launchable } from "../../state/store";
import { sidebarCommand } from "./commands";
import { showTabWindow, tabAwayOf, type TabAway } from "./kinBeside";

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

/** Where a found page's press goes when a tab already shows it (round two hundred and twenty-eight). */
export interface FoundPageTab {
  /** The open Browser tab that shows the page. */
  tab: SbEntry;
  /** Where that tab is when its Browser view is in another window the shell can bring forward (`tabAwayOf`), else null. */
  away: TabAway | null;
}

/**
 * The open tab a found page's press brings forward (round two hundred and twenty-eight), or null when the page should open:
 * the most recently used tab held here that shows `url` (as `tabShowing`, so never a private tab or a stand-in); with none
 * here, the most recently used one in another window that the shell can bring forward. A tab in another window that the shell
 * cannot name is passed over. Reads the other windows only with the lab on.
 */
export function foundPageTab(url: string, rows: readonly SbEntry[] = entries.peek()): FoundPageTab | null {
  const want = pageKey(url);
  if (!want) return null;
  const on = labKin.peek();
  let here: SbEntry | null = null;
  let far: FoundPageTab | null = null;
  for (const e of rows) {
    if (e.appId !== BROWSER_APP || e.kind !== "tab" || hidden(e) || pageKey(e.url) !== want) continue;
    const away = on ? tabAwayOf(e) : null;
    if (!away) { if (!here || (e.lastActiveAt ?? 0) > (here.lastActiveAt ?? 0)) here = e; continue; }
    if (!away.window) continue;
    if (!far || (e.lastActiveAt ?? 0) > (far.tab.lastActiveAt ?? 0)) far = { tab: e, away };
  }
  return here ? { tab: here, away: null } : far;
}

/** Round two hundred and twenty-eight: the other window that holds the tab a found page's press would bring forward, or null. */
export const foundPageAway = (url: string): TabAway | null => foundPageTab(url)?.away ?? null;

/**
 * What the button says and is named: "Open Durable queues in the Browser" (or "in your web browser" with no Browser). Round
 * two hundred and twenty-eight: with `url`, when the tab that shows the page is in another window, "Show Durable queues in
 * the window Queues" (or "in another window" when its title would not say which).
 */
export function foundPageWords(name: string, url?: string): string {
  const away = url ? foundPageAway(url) : null;
  if (away) return `Show ${name} ${away.name ? `in the window ${away.name}` : "in another window"}`;
  return `Open ${name} ${inMiniBrowser() ? "in the Browser" : "in your web browser"}`;
}

/** The site a found page is on, for the button's tooltip ("example.com"), or "". */
export function foundPageSite(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; }
}

/**
 * The chat a found page was found by, as the row a tab opened from it names (round two hundred and twenty-five): the chat its
 * `found` link names, only while that chat is a live row of Mini's Agent that nobody hides (its own mark, a stand-in, or its
 * app's declaration), else null. Ids only.
 */
export function foundChatOf(e: SbEntry, rows: readonly SbEntry[] = entries.peek()): OpenedFrom | null {
  for (const l of e.from ?? []) {
    if (l.rel !== "found" || (l.appId ?? e.appId) !== AGENT_APP) continue;
    const chat = rows.find((c) => c.appId === AGENT_APP && c.kind === "chat" && c.id === l.id);
    if (chat && !hidden(chat)) return { appId: AGENT_APP, id: chat.id };
  }
  return null;
}

/**
 * The person pressed "Open … in the Browser" on a found page: bring forward the tab that shows it, or open it. `name` is what
 * the thread calls it. Says what happened in the polite status line. False when the relative is not a found page (any more).
 */
export function openFoundPage(r: Pick<KinRelative, "entry" | "private">, name: string): boolean {
  const url = foundPageOf(r);
  if (!url) return false;
  const found = foundPageTab(url);
  // Round two hundred and twenty-eight: open in another window, so that window comes forward, as the thread's window button does.
  if (found?.away) return showTabWindow(found.tab, name);
  const tab = found?.tab;
  if (tab) {
    void sidebarCommand(tab, "activate");
    announce(`${name} is already open, so Mini showed its tab.`);
    return true;
  }
  const mini = inMiniBrowser();
  // Only Mini's own Browser keeps the chat on the new tab; the system's browser or another app gets the address alone.
  const from = r.entry && appById.peek().get(BROWSER_APP)?.enabled ? foundChatOf(r.entry) : null;
  if (!(from ? openUrl(url, BROWSER_APP, from) : openUrl(url, BROWSER_APP))) return false;
  announce(mini ? `Opened ${name} in the Browser.` : `Opened ${name} in your web browser.`);
  return true;
}

/**
 * What the row's menu offers for a found page: the item's words, the site it goes to, and the press. `away` (round two hundred
 * and twenty-eight): the tab that shows it is in another window, which the press brings forward.
 */
export interface FoundPageMenu { words: string; site: string; away: boolean; open: () => boolean }

/**
 * The row's own menu entry for a page an Agent run cited (round one hundred and ninety-five), or null for any other row, a
 * private or stand-in one, or with the lab off. The row is named by its own title, or by its site when it has none.
 */
export function foundPageMenu(e: SbEntry): FoundPageMenu | null {
  const r = { entry: e, private: false };
  const url = foundPageOf(r);
  if (!url) return null;
  const site = foundPageSite(url);
  const name = (typeof e.title === "string" ? e.title.trim() : "") || site || "this page";
  return { words: foundPageWords(name, url), site, away: !!foundPageAway(url), open: () => openFoundPage(r, name) };
}

/** The most pages the palette lists for the chat in front (the Agent publishes at most 3 per chat; this keeps the palette short). */
export const KIN_PAGES_PALETTE_MAX = 3;

/**
 * The pages a chat's run cited, for the palette (round one hundred and ninety-eight): the live `found:` rows of `rows` whose
 * `found` link names `chat`, each one `foundPageMenu` would offer, in the sidebar's order, at most `KIN_PAGES_PALETTE_MAX`.
 * Empty with the lab off, or when `chat` is not a chat of Mini's Agent, or is private or a stand-in.
 */
export function foundPagesOf(chat: SbEntry | null, rows: readonly SbEntry[] = entries.peek()): SbEntry[] {
  if (!chat || !labKin.peek() || chat.appId !== AGENT_APP || chat.kind !== "chat" || hidden(chat)) return [];
  const out: SbEntry[] = [];
  for (const e of rows) {
    if (out.length >= KIN_PAGES_PALETTE_MAX) break;
    const byChat = (e.from ?? []).some((l) => l.rel === "found" && l.id === chat.id && (l.appId ?? e.appId) === chat.appId);
    if (byChat && foundPageMenu(e)) out.push(e);
  }
  return out;
}
