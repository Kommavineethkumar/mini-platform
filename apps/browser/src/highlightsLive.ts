// Labs: Gathered highlights on the live page. While the switch is on, each web page whose address has highlights shows them in
// place, drawn by the engine's page layer (`marks`, CONTRACT § 3.1.1) for pages the engine draws in place: never in a private
// or Agent tab, and nothing is sent to a page with no highlights. A new document is marked again once it has loaded, and a
// change in Reader (or in another view, through the store) redraws them. Off, every page's marks are cleared. A click on a
// mark (the engine's `marksPressed`) opens Reader on that page at the passage.
import { effect } from "@preact/signals";
import { highlightOfMark, liveMarks, type LiveMark } from "./core/highlightsLive";
import { pageKey } from "./core/highlights";
import { captureGatheredJumpVisit, gatheredOn, highlightStore, isGatheredJumpVisit, loadHighlights, readerJump, requestJump } from "./highlights";
import { pages } from "./pages";
import { activeTab, tabs } from "./state";
import { wv } from "./webview";

let started = false;
/** Each view's latest mark operation and its document. A failed replacement or clear can be retried on the next update. */
const sent = new Map<string, { sig: string; failed?: true }>();

function send(wvId: string, marks: LiveMark[], delivery: { sig: string; failed?: true }): void {
  void wv.marks(wvId, marks.length ? { set: marks, presses: true } : { clear: true }).catch(() => {
    if (sent.get(wvId) === delivery) delivery.failed = true;
  });
}

/** Start drawing highlights on live pages as the switch, the store, the tabs and their loads change. */
export function startHighlightsLive(): void {
  if (started) return;
  started = true;
  effect(() => {
    const on = gatheredOn.value;
    if (on) void loadHighlights();
    const store = highlightStore.value;
    const ps = pages.value;
    const seen = new Set<string>();
    for (const tab of tabs.value.tabs) {
      const p = ps[tab.id];
      if (!p?.wvId || p.loading) continue;
      seen.add(p.wvId);
      const key = on && !tab.private && !tab.agent ? pageKey(tab.url) : null;
      const marks = key ? liveMarks(store[key]) : [];
      const sig = `${p.loadCompletion ?? 0}|${JSON.stringify(marks)}`;
      const last = sent.get(p.wvId);
      if (last?.sig === sig && !last.failed) continue;
      // A fresh document with nothing to mark needs nothing. A failed clear in the same document may have left old marks.
      const sameDoc = last?.sig.split("|")[0] === String(p.loadCompletion ?? 0);
      const delivery = { sig };
      sent.set(p.wvId, delivery);
      if (marks.length || (sameDoc && last && (last.failed || !last.sig.endsWith("|[]")))) send(p.wvId, marks, delivery);
    }
    for (const id of [...sent.keys()]) if (!seen.has(id)) sent.delete(id);
  });
}

/**
 * The engine says the person clicked one of their marks on this page (`marksPressed`): ask which (`take`) and open Reader
 * there at that passage. Only for the tab in front, a web page that is neither private nor the Agent's, with the switch on.
 */
export async function onMarkPressed(wvId: string, tabId: string): Promise<void> {
  const target = () => {
    const tab = activeTab.peek();
    const page = pages.peek()[tabId];
    if (!gatheredOn.peek() || !tab || tab.id !== tabId || tab.private || tab.agent
        || page?.wvId !== wvId || page.loading || page.failed) return;
    return { tab, load: page.loadCompletion };
  };
  const visit = captureGatheredJumpVisit();
  const before = target();
  if (!visit || !before) return;
  const url = before.tab.url;
  const r = await wv.marks(wvId, { take: true }).catch(() => null);
  const id = highlightOfMark(r?.key);
  const after = target();
  if (!id || !after || !isGatheredJumpVisit(visit) || after.tab.url !== url || after.load !== before.load) return;
  const { tab } = after;
  const key = pageKey(url);
  if (!key || !highlightStore.peek()[key]?.items.some((h) => h.id === id)) return;
  if (!requestJump(tab.url, id)) return;
  readerJump.value = { tabId, url: tab.url, started: false, at: Date.now() };
}

/** Tests: start over. */
export function resetHighlightsLiveForTests(): void { started = false; sent.clear(); }
