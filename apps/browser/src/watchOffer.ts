// The Browser offers to watch the page in front (core/watchOffer.ts has the rules; docs/design/watch-offers.md). One line under the page
// (ui/WatchOffer.tsx), a few seconds after somebody settled on it, once a day at most and nearly always not at all.
//
// All of it happens on this device. Nothing is counted: how often somebody came back is read from History when it is needed, and only
// while an offer may be made at all. The page is asked once per visit and answers with a few fixed words (core/watchOfferPage.ts). What is
// kept is when Mini last asked and marks of pages not to ask about, which say no address. Never a private or an agent's tab, an
// account page, or a site on the list of banks, health, mail and sign-in pages or of the person's own (core/lookAgain.ts).
//
// The watching itself is the page watcher's. Until it hands itself over with `offerWatches`, nothing here reads or shows anything.
import { effect, signal } from "@preact/signals";
import { NO_OFFERS, parseOffers, saidYes, withOffersOn, type OfferState } from "./core/cardOffer";
import { historyUrlKey } from "./core/history";
import { snapshotKey } from "./core/lookAgain";
import { KV, type Tab } from "./core/types";
import { checksOf, mayAskWatch, mayWatchOffer, watchAsked, watchRefused, whyWatch } from "./core/watchOffer";
import { parseWatchPage, watchPageScript } from "./core/watchOfferPage";
import { createLinkNotice, type LinkNoticeAction } from "./linkNotice";
import { loadNeverList } from "./lookAgain";
import { loginOffer } from "./loginOffer";
import { mini } from "./mini";
import { cover, evalIn, pages, visible } from "./pages";
import { activeTab, history } from "./state";
import { tabsNoteOffer } from "./tabsNoteOffer";
import { watchOffer, type WatchAsk, type WatchOfferNow } from "./watchOfferNow";

/** What the page watcher gives (watchOfferLink.ts): whether it is there, whether a page is watched already, and a way to watch it. */
export interface PageWatcher {
  on(): boolean;
  has(url: string): boolean | Promise<boolean>;
  /** Only ever called on the person's own press. */
  start(ask: WatchAsk): void;
}

/** Whether Mini offers at all, for the switch beside the person's watches. */
export const watchOffersOn = signal(true);

/** The person has looked at the page for this long: somebody who is only passing gets nothing. */
export const SETTLE_MS = 6_000;
/** A page kept in front this long at a time is read or used, not checked. In memory only. */
export const LONG_MS = 5 * 60_000;
const ANSWER_MS = 1_500;

const workspaceNow = (): string | undefined => mini.context?.workspace;
const markOf = (t: Pick<Tab, "url" | "profile">): string => snapshotKey(historyUrlKey(t.url), t.profile);

// ---------------------------------------------------------------- what is kept

async function load(): Promise<OfferState> {
  // Not readable is not "never asked": nothing is offered then.
  let next: OfferState = { ...NO_OFFERS, off: true };
  const workspace = workspaceNow();
  try { next = parseOffers(await mini.kv.get<unknown>(KV.watchOffers)); } catch { return next; }
  if (workspace === workspaceNow()) watchOffersOn.value = !next.off;
  return next;
}
export const loadWatchOffers = async (): Promise<void> => { await load(); };

let writes: Promise<unknown> = Promise.resolve();
function change(fn: (s: OfferState) => OfferState): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let i = 0; i < 3 && workspace === workspaceNow(); i++) {
        const raw = await mini.kv.get<unknown>(KV.watchOffers), next = fn(parseOffers(raw));
        if (workspace !== workspaceNow()) return false;
        const swapped = await mini.kv.compareExchange?.(KV.watchOffers, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.watchOffers, next);
        watchOffersOn.value = !next.off;
        return true;
      }
    } catch { /* not kept */ }
    return false;
  });
  writes = run;
  return run;
}

// ---------------------------------------------------------------- when it looks

let watcher: PageWatcher | null = null;
/** Pages that were kept in front for long, by mark. */
const long = new Set<string>();

/** The page in front as it stands, or "" while there is nothing to look at: loading, asleep, covered, or another view's. */
function spotNow(): string {
  const tab = activeTab.value, page = tab ? pages.value[tab.id] : undefined;
  if (!tab || !page?.wvId || page.loading || page.failed || !visible.value || cover.value) return "";
  return `${tab.id} ${page.wvId} ${page.loadStart ?? 0} ${tab.url}`;
}
const here = (o: Pick<WatchOfferNow, "tabId" | "url" | "workspace">): boolean => {
  const tab = activeTab.peek();
  return !!tab && tab.id === o.tabId && historyUrlKey(tab.url) === historyUrlKey(o.url) && o.workspace === workspaceNow();
};

async function askPage(tabId: string): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([evalIn<unknown>(tabId, watchPageScript), new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); })]); }
  catch { return null; } finally { clearTimeout(timer); }
}

/** The person settled on the page in front: offer to watch it, or nearly always not. Answers whether it did. */
export async function considerWatch(now = Date.now()): Promise<boolean> {
  const tab = activeTab.peek(), w = watcher;
  if (!tab || !w?.on() || watchOffer.peek() || !mayWatchOffer(tab, [])) return false;
  const { id: tabId, url, title, profile } = tab, workspace = workspaceNow(), mark = markOf(tab);
  const still = () => watcher === w && w.on() && here({ tabId, url, workspace }) && visible.peek() && !cover.peek() && !tabsNoteOffer.peek() && !loginOffer.peek();
  // Its limits come first: on a day that Mini may not ask, no page is looked at.
  const state = await load();
  let cardAskedAt = 0;
  try { cardAskedAt = parseOffers(await mini.kv.get<unknown>(KV.cardOffers)).last; } catch { return false; }
  if (!mayAskWatch(state, mark, now, cardAskedAt) || !mayWatchOffer(tab, await loadNeverList()) || !still()) return false;
  const facts = parseWatchPage(await askPage(tabId));
  if (!facts || !still()) return false;
  const why = whyWatch(url, facts, checksOf(history.peek(), { url, profile }, now));
  if (!why || (why === "checking" && long.has(mark))) return false;
  // A watcher that cannot say is not a page without a watch.
  if (await Promise.resolve(w.has(url)).catch(() => true)) return false;
  // Written down before it shows, so that no two views ask on one day. Another one may have asked meanwhile.
  let free = false;
  const kept = still() && await change((s) => { free = mayAskWatch(s, mark, now, cardAskedAt); return free ? watchAsked(s, mark, now) : s; });
  if (!kept || !free || !still()) return false;
  watchOffer.value = { tabId, url, title, why, ...(facts.words && why !== "checking" ? { words: facts.words } : {}), mark, workspace };
  return true;
}

/** The page watcher hands itself over, once per view. Answers a way to stop. */
export function offerWatches(w: PageWatcher): () => void {
  watcher = w;
  let spot = "", since = 0, mark = "", timer: ReturnType<typeof setTimeout> | undefined;
  const left = () => { if (mark && Date.now() - since >= LONG_MS) { long.add(mark); if (long.size > 200) long.delete(long.values().next().value as string); } };
  const stop = effect(() => {
    const next = w.on() ? spotNow() : "";
    const offer = watchOffer.peek();
    if (offer && (!w.on() || !here(offer))) watchOffer.value = null;
    if (next === spot) return;
    left();
    clearTimeout(timer);
    spot = next; since = Date.now();
    const tab = activeTab.peek();
    mark = next && tab && !tab.private && !tab.agent ? markOf(tab) : "";
    if (mark) timer = setTimeout(() => { void considerWatch(); }, SETTLE_MS);
  });
  return () => { stop(); clearTimeout(timer); if (watcher === w) watcher = null; watchOffer.value = null; long.clear(); };
}

// ---------------------------------------------------------------- the answers

let notice: ReturnType<typeof createLinkNotice> | undefined;
/** On Mini's own toast: a page in the desktop app lies over what the Browser draws there. The button's label must be one no other notice uses. */
export function sayWatch(text: string, action?: LinkNoticeAction): void {
  notice ??= createLinkNotice({ toast: (t, a) => mini.ui.toast(t, a), on: (fn) => mini.on("command", fn) });
  notice.say(text, action);
}

const take = (): WatchOfferNow | null => { const o = watchOffer.peek(); watchOffer.value = null; return o; };
/** "Tell me": the page is watched from here on. */
export function takeWatchOffer(): void {
  const o = take();
  if (!o) return;
  void change(saidYes);
  watcher?.start({ tabId: o.tabId, url: o.url, title: o.title, why: o.why, ...(o.words ? { words: o.words } : {}) });
}
/** "Not for this page": it is never asked about again. */
export function refuseWatchOffer(): void {
  const o = take();
  if (o) void change((s) => watchRefused(s, o.mark, Date.now()));
}
export const setWatchOffersOn = (on: boolean): Promise<boolean> => change((s) => withOffersOn(s, on));
/** "Stop offering": all of them, at once. The toast can take it back. */
export async function stopWatchOffers(): Promise<void> {
  take();
  if (await setWatchOffersOn(false)) sayWatch("Mini won't offer to watch pages anymore.", { label: "Keep offering", run: () => { void setWatchOffersOn(true); } });
  else mini.ui.toastError("That couldn't be saved. Try again.");
}
