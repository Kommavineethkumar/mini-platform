// A live card for a tab that is asleep (Labs, `labs.sitecards`; docs/design/live-cards.md, "While a tab is asleep"). By default such a
// card shows what its page said last. For a site the person allowed, once, in the card's dialog, the tab's own page is opened in the
// background instead: only while somebody looks at the card, one page at a time, without sound, and it goes back to sleep after.
//
// It is the tab they already have, with the sign-in it already has, so nothing new is granted to the Browser and no other address is
// ever opened. The site does see a visit, which is why it is asked. Never a private tab, an agent's tab or a snoozed one.
import { setOpenForCard } from "./cardInSight";
import { cardHost } from "./core/siteCards";
import type { Tab } from "./core/types";
import { ensurePage, pages, setTabMuted, sleepTab } from "./pages";
import { dispatch, tabs } from "./state";

/** How long the card has been looked at before a page is opened for it: a pointer passing over the row opens nothing. */
export const LOOKED_MS = 2_500;
/** How long after the last look the page goes back to sleep. */
export const REST_MS = 30_000;
/** A page is opened again for its card at most this often. */
export const AGAIN_MS = 5 * 60_000;

interface Woken { tabId: string; muted: boolean | undefined; seen: number; timer: ReturnType<typeof setTimeout> | undefined }
/** The page that is open only for its card. */
let woken: Woken | null = null;
const hold = (w: Woken | null): void => { woken = w; setOpenForCard(w?.tabId ?? null); };
const looks = new Map<string, { from: number; last: number }>();
const opened = new Map<string, number>();
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);

/** The person's own way to the tab, or a close, ends it: the page is theirs, with its sound as it was. */
async function release(w: Woken, sleep: boolean): Promise<void> {
  if (woken !== w) return;
  hold(null);
  clearTimeout(w.timer);
  if (!tabOf(w.tabId)) return;
  if (sleep) await sleepTab(w.tabId, () => tabs.peek().activeId !== w.tabId);
  if (!w.muted && tabOf(w.tabId)?.muted) await setTabMuted(w.tabId, false);
}
function rest(w: Woken): void {
  clearTimeout(w.timer);
  w.timer = setTimeout(() => {
    if (tabs.peek().activeId === w.tabId) void release(w, false);
    else if (Date.now() - w.seen >= REST_MS) void release(w, true);
    else rest(w);
  }, Math.max(1_000, REST_MS - (Date.now() - w.seen)));
}
/** The person went to this tab: from now on it is an ordinary open tab. */
export const cardTabShown = (tabId: string): void => { const w = woken; if (w?.tabId === tabId) void release(w, false); };

/**
 * Somebody looks at the card of this tab. True while its page is being opened for it, or is open for it. Opens nothing unless the site
 * is allowed and the look has lasted.
 */
export function lookAtAsleep(tabId: string, allowed: readonly string[], now = Date.now()): boolean {
  const w = woken;
  if (w?.tabId === tabId) { w.seen = now; return true; }
  const tab = tabOf(tabId), host = tab && cardHost(tab.url);
  if (!tab || !host || !allowed.includes(host) || tab.private || tab.agent || tab.snoozedUntil) return false;
  const was = looks.get(tabId), from = was && now - was.last < 10_000 ? was.from : now;
  looks.set(tabId, { from, last: now });
  if (now - from < LOOKED_MS || w || now - (opened.get(tabId) ?? -AGAIN_MS) < AGAIN_MS) return false;
  opened.set(tabId, now);
  for (const m of [looks, opened]) if (m.size > 200) m.delete(m.keys().next().value as string);
  const next: Woken = { tabId, muted: tab.muted, seen: now, timer: undefined };
  hold(next);
  void (async () => {
    try {
      // Before the page is made, so that it starts without sound.
      if (!tab.muted) await setTabMuted(tabId, true);
      await dispatch({ type: "wake", id: tabId });
      const t = tabOf(tabId);
      if (t) await ensurePage(t);
      if (!pages.peek()[tabId]?.wvId) { await release(next, true); return; }
      rest(next);
    } catch { await release(next, true).catch(() => {}); }
  })();
  return true;
}

/** Tests, and the switch going off: put it back to sleep now. */
export async function stopCardRefresh(): Promise<void> { const w = woken; looks.clear(); opened.clear(); if (w) await release(w, tabs.peek().activeId !== w.tabId); }
