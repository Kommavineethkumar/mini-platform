// Look again (Labs), marks in the page: showing, stepping through and clearing the changed passages on the page itself. The script
// and the pure rules are in core/lookAgainMarks.ts, the state (pageMarks) in src/lookAgain.ts, the controls in ui/LookAgain.tsx.
//
// The current mark counts as seen (markChangesSeen): showing the marks sees the first, each step the one it lands on, and the
// baseline moves forward once every change has been seen (core/lookAgainSeen.ts). The script runs
// in the page through the evaluator the Browser handed Look again for that tab (pages.ts `evalIn`), so the passages go only to the
// page they came from and never leave the device. Each step runs the script again from scratch, so a page that changed under the
// marks is marked afresh; a step whose answer arrives after a newer change is dropped.
//
// Marks kept until every change is seen (browse.html#look-again: "until then the marks stay"; "leaving a page with unseen changes
// keeps the old baseline and the marks"). When the person leaves a page whose marks they put up (a load, another address, the tab
// closing or sleeping, marks shown in another tab) while some of its changes are still unseen, the page is remembered here
// (`keptMarks`, in memory for this Browser view only, at most MAX_KEPT_MARKS pages). The next time that page is the active tab's and
// its reading holds unseen changes, its marks are drawn again quietly: all alike, none current, the page not scrolled, and nothing
// counts as seen until the person steps (Next starts at the first change not seen yet). Only pages where the person put marks up
// themselves, since a page can read its own highlights. "Clear marks" or Escape, every change seen, forgetting, "Never keep this
// site" and the switch going off all end it.
import { effect, signal } from "@preact/signals";
import { clearMarksScript, markablePassages, marksScript, readMarksResult, stepIndex, unseenMarkIndex, type MarkPassage } from "./core/lookAgainMarks";
import { mayKeep, normalisePageUrl } from "./core/lookAgain";
import { changeIds } from "./core/lookAgainSeen";
import {
  changeNotes, dropMarks, evaluatorFor, lookAgainListeners, lookAgainOn, lookingAgain, markChangesSeen, neverHosts, pageMarks, type ChangeNote, type PageMarks,
} from "./lookAgain";
import { tabs } from "./state";

let seq = 0;
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
/** The tab in front in this Browser view (read from `tabs`, so it is tracked inside an effect). */
const frontTab = (peek = false) => { const s = peek ? tabs.peek() : tabs.value; return s.tabs.find((t) => t.id === s.activeId) ?? null; };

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
  const quiet = next.quiet === true;
  // Another tab's marks go from its page first: one set at a time (the person left that page, so they may be kept for it).
  if (prev && prev.tabId !== next.tabId) dropMarks(prev.tabId, true, true);
  pageMarks.value = { ...next, busy: true, seq: s };
  // Kept marks that cannot be drawn again end quietly: no problem line for something the person did not just ask for.
  const fail = (problem: "unsupported" | "not-found") => {
    if (quiet) { pageMarks.value = null; forgetKept(next.url, changeNotes.peek()[next.tabId]?.profile); }
    else pageMarks.value = { ...next, passages: [], index: 0, busy: false, problem, seq: s };
    return false;
  };
  if (!ev) return fail("unsupported");
  let raw: unknown;
  try { raw = await ev(marksScript(send.map((p) => p.text), index, quiet)); } catch { raw = null; }
  if (!stillCurrent(s, next.tabId, next.url)) return false;
  const r = readMarksResult(raw, send.length);
  if (!r) return fail("unsupported");
  const found = send.filter((_, i) => r.found[i]);
  if (!found.length) return fail("not-found");
  pageMarks.value = { tabId: next.tabId, url: next.url, total: next.total, passages: found, index: r.index, busy: false, seq: s, ...(quiet ? { quiet: true } : {}) };
  if (quiet) return true;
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

/** The next (1) or previous (-1) mark, wrapping round. From kept marks (none current): the first or last change not seen yet. */
export function stepMarks(tabId: string, d: 1 | -1): Promise<boolean> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId || !m.passages.length) return Promise.resolve(false);
  if (m.quiet) {
    const note = changeNotes.peek()[tabId];
    const ids = note && note.url === m.url ? changeIds(note.entries) : [];
    const seen = new Set(note?.seenIds ?? []);
    return goToMark(tabId, unseenMarkIndex(m.passages, (entry) => { const id = ids[entry]; return !!id && !seen.has(id); }, d));
  }
  return goToMark(tabId, stepIndex(m.index, d, m.passages.length));
}

/** Take the marks off the page and forget them (Escape, "Clear marks"). */
export async function clearMarks(tabId: string): Promise<void> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId) return;
  // The person took them away: they are not drawn again on a later look.
  forgetKept(m.url, changeNotes.peek()[tabId]?.profile);
  seq++;
  pageMarks.value = null;
  const ev = evaluatorFor(tabId);
  if (ev) await ev(clearMarksScript).catch(() => {});
}

// ---------------------------------------------------------------- marks kept until every change is seen

/** Most pages whose marks are kept for the next look; the oldest goes first. */
export const MAX_KEPT_MARKS = 200;
const keyOf = (url: string, profile?: string) => `${profile ?? ""}\n${url}`;
/** Pages (profile and normalised address) whose marks the person left up with changes unseen. In memory only. */
export const keptMarks = signal<ReadonlySet<string>>(new Set());

function forgetKept(url: string, profile?: string): void {
  const k = keyOf(url, profile);
  if (!keptMarks.peek().has(k)) return;
  const next = new Set(keptMarks.peek());
  next.delete(k);
  keptMarks.value = next;
}

/** Whether a page's marks are kept for the next look. */
export const marksKeptFor = (url: string, profile?: string): boolean => keptMarks.value.has(keyOf(normalisePageUrl(url) ?? url, profile));

const unseenLeft = (n: ChangeNote) => !n.seen && (n.unseen ?? n.entries.length) > 0;

lookAgainListeners.add({
  marksLeft(m, note) {
    // Only marks that were drawn, on the page the note is about, with changes still unseen.
    if (m.problem || !note || note.url !== m.url || !unseenLeft(note) || !lookAgainOn.peek()) return;
    const k = keyOf(m.url, note.profile);
    const next = [...keptMarks.peek()].filter((x) => x !== k);
    next.push(k);
    keptMarks.value = new Set(next.slice(-MAX_KEPT_MARKS));
  },
  forgot(match) {
    const cur = keptMarks.peek();
    const keep = [...cur].filter((k) => { const i = k.indexOf("\n"); return !match(k.slice(i + 1), k.slice(0, i) || undefined); });
    if (keep.length !== cur.size) keptMarks.value = new Set(keep);
  },
});

/** Tests: forget every kept page. */
export function resetKeptMarksForTests(): void { keptMarks.value = new Set(); }

/**
 * Draw a page's kept marks again when it is the active tab's, its reading holds unseen changes and nothing else is marking it (a
 * Look again or opening at the change marks it its own way, and wins). Returns the effect's stop.
 */
export function startKeptMarks(): () => void {
  let pending: ReturnType<typeof setTimeout> | undefined;
  const stop = effect(() => {
    const on = lookAgainOn.value;
    const kept = keptMarks.value;
    const notes = changeNotes.value;
    const tab = frontTab();
    const m = pageMarks.value;
    if (!on) { if (kept.size) keptMarks.value = new Set(); return; }
    if (!tab || !kept.size) return;
    const url = normalisePageUrl(tab.url);
    const note = notes[tab.id];
    if (!url || !note || note.url !== url) return;
    const k = keyOf(url, note.profile);
    if (!kept.has(k)) return;
    // Every change seen: nothing left to keep marked.
    if (!unseenLeft(note)) { forgetKept(url, note.profile); return; }
    if (m && m.tabId === tab.id) return;
    clearTimeout(pending);
    // A moment later, so a Look again or an open at the change that is about to mark this page goes first.
    pending = setTimeout(() => {
      pending = undefined;
      const t = frontTab(true);
      const n = t ? changeNotes.peek()[t.id] : undefined;
      const now = pageMarks.peek();
      if (!t || t.id !== tab.id || !n || n.url !== url || normalisePageUrl(t.url) !== url || !lookAgainOn.peek()) return;
      if (!keptMarks.peek().has(k) || !unseenLeft(n) || (now && now.tabId === t.id) || !evaluatorFor(t.id)) return;
      if (!mayKeep(t, true, neverHosts.peek())) { forgetKept(url, n.profile); return; }
      const look = lookingAgain.peek();
      if (look && look.tabId === t.id && look.state === "reading") return;
      const passages = markablePassages(n.entries);
      if (!passages.length) { forgetKept(url, n.profile); return; }
      void run({ tabId: t.id, url, passages, index: 0, total: passages.length, quiet: true }, passages, 0);
    }, 0);
  });
  return () => { clearTimeout(pending); stop(); };
}
