// Look again (Labs), marks in the page: showing, stepping through and clearing the changed passages on the page itself. The script
// and the pure rules are in core/lookAgainMarks.ts, the state (pageMarks) in src/lookAgain.ts, the controls in ui/LookAgain.tsx.
//
// The current mark counts as seen (markChangesSeen): showing the marks sees the first, each step the one it lands on, and the
// baseline moves forward once every change has been seen (core/lookAgainSeen.ts). The script runs
// in the page through the evaluator the Browser handed Look again for that tab (pages.ts `evalIn`), so the passages go only to the
// page they came from and never leave the device. Each step runs the script again from scratch, so a page that changed under the
// marks is marked afresh; a step whose answer arrives after a newer change is dropped.
import { clearMarksScript, markablePassages, marksScript, readMarksResult, stepIndex, type MarkPassage } from "./core/lookAgainMarks";
import { normalisePageUrl } from "./core/lookAgain";
import { changeIds } from "./core/lookAgainSeen";
import { changeNotes, dropMarks, evaluatorFor, lookAgainOn, markChangesSeen, pageMarks, type PageMarks } from "./lookAgain";
import { tabs } from "./state";

let seq = 0;
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);

/** Still the same marks on the same page, with nothing newer started since `s`. */
const stillCurrent = (s: number, tabId: string, url: string): boolean => {
  const m = pageMarks.peek();
  const tab = tabOf(tabId);
  return !!m && m.seq === s && m.tabId === tabId && m.url === url && !!tab && normalisePageUrl(tab.url) === url && lookAgainOn.peek();
};

/** The passages of a tab's note that can be marked (empty when there is no note or nothing on the page to mark). */
export function passagesFor(tabId: string): MarkPassage[] {
  const n = changeNotes.peek()[tabId];
  return n ? markablePassages(n.entries) : [];
}

async function run(next: Omit<PageMarks, "seq" | "busy">, send: MarkPassage[], index: number): Promise<boolean> {
  const ev = evaluatorFor(next.tabId);
  const s = ++seq;
  const prev = pageMarks.peek();
  // Another tab's marks go from its page first: one set at a time.
  if (prev && prev.tabId !== next.tabId) dropMarks(prev.tabId, true);
  pageMarks.value = { ...next, busy: true, seq: s };
  if (!ev) { pageMarks.value = { ...next, passages: [], index: 0, busy: false, problem: "unsupported", seq: s }; return false; }
  let raw: unknown;
  try { raw = await ev(marksScript(send.map((p) => p.text), index)); } catch { raw = null; }
  if (!stillCurrent(s, next.tabId, next.url)) return false;
  const r = readMarksResult(raw, send.length);
  if (!r) { pageMarks.value = { ...next, passages: [], index: 0, busy: false, problem: "unsupported", seq: s }; return false; }
  const found = send.filter((_, i) => r.found[i]);
  if (!found.length) {
    pageMarks.value = { ...next, passages: [], index: 0, busy: false, problem: "not-found", seq: s };
    return false;
  }
  pageMarks.value = { tabId: next.tabId, url: next.url, total: next.total, passages: found, index: r.index, busy: false, seq: s };
  // The mark that is current now, scrolled into view, has been seen.
  const note = changeNotes.peek()[next.tabId];
  const cur = found[r.index];
  if (note && note.url === next.url && cur) { const id = changeIds(note.entries)[cur.entry]; if (id) markChangesSeen(next.tabId, [id]); }
  return true;
}

/**
 * Mark a tab's changed passages in its page and make the first one current (scrolled into view); that one counts as seen.
 * Answers whether anything was marked.
 */
export async function showMarks(tabId: string): Promise<boolean> {
  const tab = tabOf(tabId);
  const url = tab ? normalisePageUrl(tab.url) : null;
  const note = changeNotes.peek()[tabId];
  if (!tab || !url || !note || note.url !== url || !lookAgainOn.peek()) return false;
  const passages = markablePassages(note.entries);
  if (!passages.length) return false;
  return run({ tabId, url, passages, index: 0, total: passages.length }, passages, 0);
}

/** Make the mark `to` (an index among the marked passages) current and scroll it into view. */
export async function goToMark(tabId: string, to: number): Promise<boolean> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId || !m.passages.length) return false;
  const index = stepIndex(to, 0, m.passages.length);
  return run({ tabId, url: m.url, passages: m.passages, index, total: m.total }, m.passages, index);
}

/** The next (1) or previous (-1) mark, wrapping round. */
export function stepMarks(tabId: string, d: 1 | -1): Promise<boolean> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId || !m.passages.length) return Promise.resolve(false);
  return goToMark(tabId, stepIndex(m.index, d, m.passages.length));
}

/** Take the marks off the page and forget them (Escape, "Clear marks"). */
export async function clearMarks(tabId: string): Promise<void> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId) return;
  seq++;
  pageMarks.value = null;
  const ev = evaluatorFor(tabId);
  if (ev) await ev(clearMarksScript).catch(() => {});
}
