// Open a page at a passage: once the page has loaded, find the quoted words, select them, light their paragraph for a moment and
// bring them into view (the same page script Pins as places and the seams use, core/place.ts). Runs only from a hand-off that
// names the words (`{ url, quote }`, viewHandoff.ts), which another app sends on the person's press.
//
//   the words are there      -> the page scrolls to them, nothing is said
//   they are not (any more)  -> the page stays where it is, and one quiet line says so
//   the page cannot be read  -> another site's page in the browser preview's frame: the page is shown and the line says Mini could not
//                               look (a text fragment does not help: browsers ignore one another site's page puts on a frame)
//   the page never loads     -> nothing: its own error card says why
//
// Every wait is bounded, a second ask for the same tab replaces the first, and moving on to another page ends it silently.
import { MiniApiError } from "@mini/sdk";
import { quoteTries } from "./core/openQuote";
import { restoreSpotScript, samePlace } from "./core/place";
import { isWebUrl } from "./core/url";
import { sayOverPage } from "./pageNotice";
import { evalIn, iframeSrc, pages, visible } from "./pages";
import { readerLeave } from "./readerLeave";
import { activeTab, tabs } from "./state";

export const WORDS_GONE = "These words are not on the page now.";
export const PAGE_CLOSED_TO_US = "Mini can’t look for the words on this page here.";
/** How long a page may take to load before the ask is dropped. */
export const LOAD_WAIT_MS = 60_000;
/** Tries after the load, while the page may still be drawing its text (ms after it loaded). */
export const PASSAGE_TRIES_MS: readonly number[] = [150, 900, 2400, 5000];
const LOOK_MS = 200;
/** A page taken over from another pane never says it loaded here; past this it counts as loaded. */
const SETTLED_MS = 2000;

export type PassageState = { url: string; at: "waiting" | "settling" | "ready" | "stopped"; front: boolean };
export interface PassageDeps {
  /** The tab now, or null when it is closed. */
  look(tabId: string): PassageState | null;
  run(tabId: string, script: string): Promise<unknown>;
  leaveReader(tabId: string): void;
  toast(text: string): void;
  wait(ms: number): Promise<void>;
}
export type PassageResult = "found" | "missing" | "unreadable" | "unread" | "left" | "replaced";

export function createPassageOpener(deps: PassageDeps) {
  const latest = new Map<string, number>();
  let seq = 0;

  async function go(tabId: string, quote: string, quiet: boolean): Promise<PassageResult> {
    const mine = ++seq;
    latest.set(tabId, mine);
    const tries = quoteTries(quote);
    if (!tries.length) return "left";
    deps.leaveReader(tabId);
    /** Until the page has loaded: its address then, or why there is nothing to look in. */
    const loaded = async (): Promise<{ url: string } | PassageResult> => {
      for (let waited = 0; ; waited += LOOK_MS) {
        if (latest.get(tabId) !== mine) return "replaced";
        const s = deps.look(tabId);
        if (!s) return "left";
        if (s.at === "ready" || (s.at === "settling" && waited >= SETTLED_MS)) return isWebUrl(s.url) ? { url: s.url } : "left";
        if (s.at === "stopped" || waited >= LOAD_WAIT_MS) return "unread";
        await deps.wait(LOOK_MS);
      }
    };
    const start = await loaded();
    if (typeof start === "string") return start;
    let read = false;
    for (let i = 0; i < PASSAGE_TRIES_MS.length; i++) {
      await deps.wait((PASSAGE_TRIES_MS[i] ?? 0) - (PASSAGE_TRIES_MS[i - 1] ?? 0));
      if (latest.get(tabId) !== mine) return "replaced";
      const now = deps.look(tabId);
      // A page that moves on by itself (a consent step, a redirect in the page) is not the page the words are from any more.
      if (!now || !samePlace(now.url, start.url)) return "left";
      const last = i === PASSAGE_TRIES_MS.length - 1;
      for (const sel of last ? tries : tries.slice(0, 1)) {
        let raw: unknown;
        try { raw = await deps.run(tabId, restoreSpotScript({ x: 0, y: 0, at: 0, sel }, false, true)); } catch (e) {
          if (!(e instanceof MiniApiError) || e.code !== "unsupported_role") break;
          if (now.front && !quiet) deps.toast(PAGE_CLOSED_TO_US);
          return "unreadable";
        }
        const found = raw && typeof raw === "object" ? (raw as { sel?: unknown }).sel : undefined;
        if (found === "found") return "found";
        if (found === "missing") read = true;
      }
    }
    if (!read) return "unread"; // the page never answered: nothing is known about the words, so nothing is said
    if (!quiet && deps.look(tabId)?.front) deps.toast(WORDS_GONE);
    return "missing";
  }

  return async (tabId: string, quote: string, quiet = false): Promise<PassageResult> => {
    const mine = seq + 1;
    try { return await go(tabId, quote, quiet); } finally { if (latest.get(tabId) === mine) latest.delete(tabId); }
  };
}

function look(tabId: string): PassageState | null {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  const p = pages.peek()[tabId];
  const at = p?.failed || p?.elsewhere || p?.askEngine ? "stopped"
    : !p || p.loading || p.starting || tab.sleeping || !(p.wvId || iframeSrc.peek()[tabId]) ? "waiting"
    : p.loadCompletion ? "ready" : "settling";
  return { url: tab.url, at, front: visible.peek() && activeTab.peek()?.id === tabId };
}

/** Bring the page in `tabId` to `quote`, once it has loaded. Never rejects. `quiet`: the caller says what came of it (pageWordsOpen.ts). */
export const showPassage: (tabId: string, quote: string, quiet?: boolean) => Promise<PassageResult> = createPassageOpener({
  look,
  run: (tabId, script) => evalIn(tabId, script),
  leaveReader: (tabId) => { readerLeave.value = { tabId }; },
  toast: (text) => { sayOverPage(text); },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
});
