// Sites that wait while you focus (Labs): what happens to a page while it waits. It stays exactly as it is under the card (hidden like
// any covered page: scroll, forms and history are kept); one that was never opened is not asked for until it may show (pages.ts). Its
// sound is paused, except in a tab that already played in the background before the person came to look at it. What the person
// reached for goes to Focus, address and title, unless the tab is private; what they open after all is taken back.
import { computed, effect, signal, untracked } from "@preact/signals";
import { backTo, siteWaiting, withSpot, type Spot, type Wait } from "./core/sitesWait";
import { knownTitle } from "./core/knownTitle";
import { displayUrl, isInternal, isWebUrl } from "./core/url";
import type { Tab } from "./core/types";
import { controlTabMedia } from "./media";
import { mini } from "./mini";
import { audible } from "./pageAudio";
import { control, navigate, pages, visible } from "./pages";
import { focusBlock, followFocusBlock, lookAtClock, openForNow, sitesWaitOn, waitingHere, waitsAt } from "./sitesWait";
import { activeTab, allHistory, bookmarks, tabs } from "./state";
import { activate, switchableTabs } from "./tabActions";

export const KEEP_ACTION = "focus.sites.keep.v1";
/** A page that waits is told to Focus once its address and title have settled. */
const SETTLE_MS = 700;
/** How long Back may take to leave the site before its page is opened by its address instead. */
const BACK_MS = 1500;

/** One time the person reached for a page. */
interface Reach { id: string; tab: string; site: string; quiet: boolean; oldTitle: string | null; private: boolean; told: string }
let reach: Reach | null = null;
let spots: Spot[] = [];
/** The reach whose page Focus says it keeps: only then does the card say so. */
const kept = signal<string | null>(null);
export const isKept = computed(() => !!waitingHere.value && kept.value !== null && kept.value === reach?.id);

function titleFor(t: Tab, oldTitle: string | null): string {
  // Until a page gives its own title, the tab still carries the one of the page before it.
  if (t.title && t.title !== oldTitle) return t.title;
  return knownTitle(t.url, { history: allHistory.peek(), bookmarks: bookmarks.peek(), profile: t.profile });
}

async function tellKept(r: Reach): Promise<void> {
  const t = activeTab.peek();
  if (reach !== r || t?.id !== r.tab || r.private) return;
  const title = titleFor(t, r.oldTitle), word = `${t.url}\n${title}`;
  if (word === r.told) return;
  r.told = word;
  const ok = await mini.call<{ kept?: unknown }>(KEEP_ACTION, { id: r.id, url: t.url, title }).then((a) => a?.kept === true, () => false);
  if (reach === r) { if (ok) kept.value = r.id; else r.told = ""; }
}
function takeBack(r: Reach): void {
  kept.value = null;
  if (!r.private && r.told) void mini.call(KEEP_ACTION, { id: r.id, opened: true }).catch(() => {});
}

/** Follow the tab in front while the switch is on. Returns the stop. */
export function startSitesWait(): () => void {
  let frontId: string | null = null, keepTimer: ReturnType<typeof setTimeout> | undefined;
  const offs = [
    followFocusBlock(),
    effect(() => {
      const t = activeTab.value, wait = waitingHere.value, shown = visible.value;
      if (!sitesWaitOn.value) { reach = null; spots = []; frontId = null; clearTimeout(keepTimer); untracked(() => { kept.value = null; }); return; }
      if (!shown || !t) return;
      const page = pages.value[t.id], playing = audible.value.has(t.id);
      untracked(() => {
        const cameTo = frontId !== t.id;
        frontId = t.id;
        const was = reach;
        if (!wait) {
          // Still in front and open now (the block ended, or it was opened anyway): nothing is left to keep.
          if (was && was.tab === t.id && isWebUrl(t.url) && !leftSite(was, t)) takeBack(was);
          reach = null;
          clearTimeout(keepTimer);
          // A private page is remembered as a place to go back to in this view's memory only, like the rest of `spots`.
          if (!t.agent && (isWebUrl(t.url) || (isInternal(t.url) && !t.url.startsWith("mini://newtab")))) spots = withSpot(spots, { tabId: t.id, url: t.url, title: t.title });
          return;
        }
        let r = was;
        if (!r || r.tab !== t.id || r.site !== wait.site) {
          const before = [...spots].reverse().find((s) => s.tabId === t.id);
          reach = r = {
            id: `${t.id}.${Date.now().toString(36)}`, tab: t.id, site: wait.site, private: t.private, told: "",
            oldTitle: !cameTo && before && before.url !== t.url ? before.title : null,
            quiet: cameTo && playing,
          };
          kept.value = null;
        }
        const now = r;
        // The page's own player is asked now and again once it has loaded or is heard: a page that starts to play under the card.
        if (!now.quiet && page?.wvId && !page.loading) void controlTabMedia(t.id, "pause").catch(() => { /* nothing plays, or it cannot be asked */ });
        clearTimeout(keepTimer);
        if (!now.private) keepTimer = setTimeout(() => { void tellKept(now); }, SETTLE_MS);
      });
    }),
    // While a card shows, its ring and the end of the block follow the clock also after the computer slept.
    effect(() => {
      if (!waitingHere.value || !visible.value) return;
      const t = setInterval(lookAtClock, 30_000);
      return () => clearInterval(t);
    }),
  ];
  return () => { clearTimeout(keepTimer); for (const off of offs) off(); reach = null; spots = []; };
}
/** The tab went on to another site by itself or by the person's hand, so what waited still waits. */
const leftSite = (r: Reach, t: Tab): boolean => { const block = focusBlock.peek(); return !!block && !waitsAtSite(block.sites, t.url, r.site); };
const waitsAtSite = (sites: readonly string[], url: string, site: string) => siteWaiting(sites, url) === site;

/** Open it anyway, for a few minutes. */
export function openNow(wait: Wait): void { openForNow(wait, activeTab.peek()?.private === true); }

export interface WayBack { label: string; title: string; run(): Promise<void> }
/** Where Back leads: the page the person was on, else the tab they used last, else Focus. */
export function wayBack(t: Tab): WayBack {
  // A site on the list is no place to go back to, also in the minutes it is open anyway.
  const sites = focusBlock.value?.sites ?? [], fine = (url: string) => !siteWaiting(sites, url), open = switchableTabs();
  const to = backTo(spots, t.id, open, fine);
  const other = to ? null : [...open].filter((x) => x.id !== t.id && isWebUrl(x.url) && fine(x.url)).sort((a, b) => b.lastActive - a.lastActive)[0];
  const name = (s: { title: string; url: string }) => s.title.trim() || (isInternal(s.url) ? "the last page" : displayUrl(s.url));
  if (to?.how === "page") return { label: name(to.spot), title: to.spot.url, run: () => backInTab(t.id, to.spot.url) };
  const tab = to?.spot.tabId ?? other?.id, words = to?.spot ?? other;
  if (tab && words) return { label: name(words), title: words.url, run: () => activate(tab) };
  return { label: "Focus", title: "Open Focus", run: async () => { await mini.ui.openView({ app: "dev.mini.focus", view: "main" }); } };
}
async function backInTab(tabId: string, url: string): Promise<void> {
  const left = () => { const now = tabs.peek().tabs.find((x) => x.id === tabId); return !now || !waitsAt(now.url); };
  if (pages.peek()[tabId]?.canBack) {
    // The page before is as it was left. A site that sends Back forward again is left by the address.
    await control(tabId, "back").catch(() => {});
    for (const end = Date.now() + BACK_MS; !left() && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
    if (left()) return;
  }
  await navigate(tabId, url);
}
