// Loading pages before the person looks at them (which ones: core/loadAhead.ts). One at a time, and each gets as long as a page in the
// background may take (core/backgroundLimits.ts). A page loaded ahead makes no sound until it is looked at.
//
// Needs a Browser view open somewhere: a tab's page belongs to a view. With none open, a page that is back loads when it is opened, and
// what changed on it is there all the same, since the worker read it (snoozeWatch.ts).
import { effect } from "@preact/signals";
import { aheadTabs, inTurn, resetTurn } from "./aheadTabs";
import { BACKGROUND_LIMITS } from "./core/backgroundLimits";
import { LEAD_MS, pickAhead, soonBack } from "./core/loadAhead";
import { beingReadied } from "./core/pageSets";
import { ownerOf } from "./core/ownership";
import type { Tab } from "./core/types";
import { viewInstance } from "./mini";
import { ensurePage, owners, pages, waitLoaded } from "./pages";
import { tabs } from "./state";
import { setQuiet } from "./unseen";

const find = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
/** Loaded ahead, silent, and not looked at yet. */
const unseen = new Set<string>();
const note = (id: string): void => { unseen.add(id); setQuiet(id, true); };
const forget = (id: string): void => { if (unseen.delete(id)) setQuiet(id, false); };
const queue: string[] = [];
/** The page that is being loaded now. */
let running: string | null = null;

/** Load these pages out of sight, as far as there is room. Tabs still away are let load; the caller brings them back in time. */
export function loadAhead(list: readonly Tab[]): void {
  for (const id of unseen) if (!find(id) || (id !== running && !pages.peek()[id]?.wvId)) forget(id);
  const me = viewInstance(), now = Date.now();
  const fresh = list.filter((t) => t.id !== tabs.peek().activeId && !pages.peek()[t.id]?.wvId && !unseen.has(t.id) && !queue.includes(t.id) && [undefined, null, me].includes(ownerOf(owners.peek(), t.id, now)));
  queue.push(...pickAhead(fresh, unseen.size + queue.length));
  if (running === null) void run();
}

async function run(): Promise<void> {
  try {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      running = id;
      const tab = find(id);
      if (!tab) continue;
      if (tab.snoozedUntil) aheadTabs.value = new Set([...aheadTabs.peek(), id]);
      // Before the page is made, so that it starts without sound (pageAudio.ts).
      if (tabs.peek().activeId !== id) note(id);
      try {
        await inTurn(async () => {
          await ensurePage(tab);
          if (!pages.peek()[id]?.wvId) { forget(id); return; }
          await waitLoaded(id, BACKGROUND_LIMITS.loadMs);
        });
      } catch { forget(id); /* it loads when it is opened, like any other */ }
    }
  } finally { running = null; }
}

/** The snoozed tabs that are due within a minute. Those of a set of pages load earlier, by its own rules (pageSets.ts). */
export const loadSoonBack = (now = Date.now()): void => { const s = tabs.peek(), soon = soonBack(s.tabs, now).filter((t) => !beingReadied(s, t)); if (soon.length) loadAhead(soon); };

/** Tabs the worker brought back because their pages changed: their pages load now, so that they are ready too. */
const RECENT_MS = 5 * 60_000;

export function startLoadAhead(): () => void {
  const seenBack = new Set<string>();
  const stops = [
    effect(() => {
      const { tabs: list, activeId } = tabs.value, now = Date.now();
      // Looked at: its sound is the person's again.
      if (activeId) forget(activeId);
      const back = list.filter((t) => t.snoozeBack && !t.snoozedUntil && now - t.snoozeBack.at < RECENT_MS && !seenBack.has(`${t.id} ${t.snoozeBack.at}`));
      for (const t of back) seenBack.add(`${t.id} ${t.snoozeBack?.at}`);
      if (back.length) loadAhead(back);
      // A tab that is back, gone or put off again is no longer ahead of its time.
      const still = [...aheadTabs.peek()].filter((id) => { const t = list.find((x) => x.id === id); return !!t?.snoozedUntil && t.snoozedUntil - now <= LEAD_MS + 30_000; });
      if (still.length !== aheadTabs.peek().size) aheadTabs.value = new Set(still);
    }),
  ];
  return () => { for (const stop of stops) stop(); };
}
/** For tests: as after a start. */
export function resetLoadAhead(): void { for (const id of unseen) forget(id); queue.length = 0; running = null; resetTurn(); aheadTabs.value = new Set(); }
