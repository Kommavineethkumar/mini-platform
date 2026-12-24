// Look again (Labs): a sign-in on the page's own form puts the site on the signed-in list, like one through Mini's own controls
// (lookAgain.ts noteSignedIn). The rule is in core/lookAgainPageSignIn.ts; this is the live half.
//
// With the switch of either on, while the Browser is on screen and the tab in front shows a web page that is neither private nor the Agent's,
// it asks that page every PAGE_SIGN_IN_POLL_MS whether a password box holds text (PASSWORD_STATE_SCRIPT: a number, never what is
// typed). pages.ts says when a tab's page moves on and who sent it: the Browser's own Back, Forward, Reload and address bar
// (`pageLeftBy(tabId, "browser")`, before the engine is sent on) or a load the page started itself (`"page"`). A page that went on by
// itself while a box held text, or a box that held text gone from the page, is a sign-in: only the site's host goes on the list,
// and what was kept of it is forgotten. A new load or the tab going starts over (lookAgainListeners `loaded`).
import { effect } from "@preact/signals";
import { normalisePageUrl } from "./core/lookAgain";
import { PASSWORD_STATE_SCRIPT, leave, observe, readPasswordState, type LeftBy, type PageSignInWatch } from "./core/lookAgainPageSignIn";
import { signedInEntryFor } from "./core/lookAgainSignedIn";
import { hostOf } from "./core/url";
import { evaluatorFor, lookAgainListeners, lookAgainOn, noteSignedIn, signedInSites, type LookAgainListener } from "./lookAgain";
import { pageWordsOn } from "./pageWordsLab";
import { signedInOnPage } from "./signIns";
import { tabs } from "./state";

/** Look again and Find pages by what they said (pageWords.ts) both keep out sites a person signs in to. */
const wanted = (): boolean => lookAgainOn.peek() || pageWordsOn.peek();

/** How often the page in front is asked about its password boxes. */
export const PAGE_SIGN_IN_POLL_MS = 700;

const watches = new Map<string, PageSignInWatch>();
/** Loads seen per tab, so an answer from a page that has since gone is not taken for the next one's. */
const loads = new Map<string, number>();
const loadOf = (tabId: string): number => loads.get(tabId) ?? 0;

export interface PageSignInDeps {
  /** The tab in front. */
  tab(): { id: string; url: string; private?: boolean; agent?: boolean } | null;
  /** Whether the Browser is on screen, so the person can be typing into the page in front. */
  shown(): boolean;
  /** Ask the tab's page; undefined when it cannot be asked (not loaded yet, gone). */
  ask(tabId: string, script: string): Promise<unknown> | undefined;
  /** A sign-in was seen on the tab's page at `host`. */
  signedIn(tabId: string, host: string): void;
}

const live = (shown: () => boolean): PageSignInDeps => ({
  tab: () => { const s = tabs.peek(); return s.tabs.find((t) => t.id === s.activeId) ?? null; },
  shown: () => shown() && (typeof document === "undefined" || document.visibilityState !== "hidden"),
  ask: (tabId, script) => evaluatorFor(tabId)?.(script),
  signedIn: (tabId, host) => { void noteSignedIn(tabId, host, "page").catch(() => null); signedInOnPage(tabId, host); },
});
let deps: PageSignInDeps = live(() => true);

/** Whether the tab's page is one a sign-in on it would be noted for: on a web page, not private or the Agent's, site not listed yet. */
function watchable(tab: { url: string; private?: boolean; agent?: boolean } | null | undefined): string | null {
  if (!tab || tab.private || tab.agent || !wanted() || !normalisePageUrl(tab.url)) return null;
  const host = hostOf(tab.url);
  if (!host || signedInEntryFor(signedInSites.peek(), host)) return null;
  return host;
}

function noted(tabId: string, host: string | null): void {
  if (!host) return;
  watches.delete(tabId);
  deps.signedIn(tabId, host);
}

/** One look at the page in front. Exported for tests. */
export async function checkPageSignIn(): Promise<void> {
  if (!wanted()) { watches.clear(); return; }
  const tab = deps.tab();
  if (!tab || !deps.shown() || !watchable(tab)) return;
  const load = loadOf(tab.id);
  let state = null;
  try { state = readPasswordState(await deps.ask(tab.id, PASSWORD_STATE_SCRIPT)); } catch { state = null; }
  // The page may have moved on, or the tab gone, while it answered: that answer is not this page's.
  const now = deps.tab();
  const host = watchable(now);
  if (state === null || !now || now.id !== tab.id || loadOf(tab.id) !== load || !host) return;
  const step = observe(watches.get(tab.id), load, host, state);
  if (step.watch) watches.set(tab.id, step.watch); else watches.delete(tab.id);
  noted(tab.id, step.signedIn);
}

/**
 * A tab's page is moving on (pages.ts): `"browser"` when the person sent it on with the Browser's own controls, before the engine
 * is told; `"page"` when the engine says a load started that the Browser did not ask for. Only the second, after a password box
 * held text, is a sign-in.
 */
export function pageLeftBy(tabId: string, by: LeftBy): void {
  const w = watches.get(tabId);
  if (!w) return;
  watches.delete(tabId);
  if (!wanted() || w.load !== loadOf(tabId)) return;
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || tab.private || tab.agent) return;
  noted(tabId, leave(w, by));
}

const listener: LookAgainListener = {
  // A new load, or the tab going: what was watched of the page before is over.
  loaded(tabId) { watches.delete(tabId); loads.set(tabId, loadOf(tabId) + 1); if (!tabs.peek().tabs.some((t) => t.id === tabId)) loads.delete(tabId); },
  // The switch going off forgets everything; nothing is watched from then on.
  forgot() { if (!wanted()) watches.clear(); },
};

/**
 * Start watching (once per view). `shown` says whether the Browser is on screen (pages.ts `visible`). Returns the stop. `d` and
 * `every` are for tests.
 */
export function startPageSignIns(shown: () => boolean, d?: PageSignInDeps, every: (fn: () => void, ms: number) => () => void = (fn, ms) => { const h = setInterval(fn, ms); return () => clearInterval(h); }): () => void {
  deps = d ?? live(shown);
  lookAgainListeners.add(listener);
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    void checkPageSignIn().finally(() => { busy = false; });
  };
  // The page is asked only while the switch is on (and, through pages.ts, only while the Browser is shown): off, nothing wakes.
  let stopTimer: (() => void) | null = null;
  const stopSwitch = effect(() => {
    const on = lookAgainOn.value || pageWordsOn.value;
    if (on && !stopTimer) stopTimer = every(tick, PAGE_SIGN_IN_POLL_MS);
    else if (!on && stopTimer) { stopTimer(); stopTimer = null; watches.clear(); }
  });
  return () => {
    stopSwitch(); stopTimer?.(); stopTimer = null;
    lookAgainListeners.delete(listener); watches.clear(); loads.clear(); deps = live(() => true);
  };
}

/** Tests: start over. */
export function resetPageSignIns(): void { watches.clear(); loads.clear(); }
