// Labs: X-ray, keep on (browse.html#xray, "Keep on (for touch and switch control)"). Holding Option (Alt) needs a
// keyboard, and "Show on the page" goes when site information closes, so a person on touch or switch control could not
// look at the page with the outlines. In a tab they chose to keep (xrayKeepState.ts, a press in site information), the
// engine's page layer keeps outlining what the page loads from other sites (CONTRACT § 3.1.1 `overlay` `xray`). Each new
// document starts without them, so each load in that tab, and a new page view for that tab, asks again. A closed tab is
// forgotten; with the Labs switch off every kept page is told to stop and nothing is kept. Only shows: nothing is cut,
// stored or sent, and it is never offered in an Agent tab (ui/XraySection.tsx).
// Round sixty-seven: the same watch on tabs forgets what a stopped Watch saw (xrayWatchKept.ts) for closed tabs, and all of
// it when the switch goes off.
// The same goes for the notes of loads kept to show what a cut saved (xrayBefore.ts).
import { effect } from "@preact/signals";
import { pages } from "./pages";
import { settings } from "./state";
import { wv, type WebviewEvent } from "./webview";
import { xrayKept } from "./xrayKeepState";
import { pruneWatchKept } from "./xrayWatchKept";
import { pruneLoadsBefore } from "./xrayBefore";

let started = false;
/** Per kept tab, the page view last asked to show the outlines. */
const shownIn = new Map<string, string>();

const send = (id: string, on: boolean) => { void wv.overlay(id, { xray: on }).catch(() => {}); };
const tabOf = (wvId: string) => Object.entries(pages.peek()).find(([, p]) => p.wvId === wvId)?.[0];

function onPageEvent(e: WebviewEvent) {
  if (settings.peek().labsXray !== true) return;
  if (e.event !== "loaded" && !(e.event === "loading" && e.loading === false)) return;
  const tabId = tabOf(e.id);
  if (tabId && xrayKept.peek().has(tabId)) send(e.id, true);
}

/** Follow kept tabs: ask a new page view to show the outlines, forget closed tabs, and stop everything when switched off. */
export function startXrayKeep(): void {
  if (started) return;
  started = true;
  wv.onEvent(onPageEvent);
  effect(() => { pruneWatchKept(settings.value.labsXray === true, pages.value); });
  effect(() => { pruneLoadsBefore(settings.value.labsXray === true, pages.value); });
  effect(() => {
    const on = settings.value.labsXray === true;
    const all = pages.value;
    const kept = xrayKept.value;
    if (!on) {
      if (!kept.size) return;
      for (const tabId of kept) { const id = all[tabId]?.wvId; if (id) send(id, false); }
      shownIn.clear();
      xrayKept.value = new Set();
      return;
    }
    const open = [...kept].filter((tabId) => tabId in all);
    if (open.length !== kept.size) { xrayKept.value = new Set(open); return; }
    for (const tabId of [...shownIn.keys()]) if (!kept.has(tabId)) shownIn.delete(tabId);
    for (const tabId of kept) {
      const id = all[tabId]?.wvId;
      if (!id || shownIn.get(tabId) === id) continue;
      shownIn.set(tabId, id);
      send(id, true);
    }
  });
}

/** Tests: start over. */
export function resetXrayKeepForTests(): void { started = false; shownIn.clear(); }
