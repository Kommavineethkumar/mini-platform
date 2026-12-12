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
//
// Across a restart: the same fact is written onto the page's kept reading (core/lookAgain.ts `Snapshot.marksKept`, through
// `keepMarks`), so after Mini restarts, or in another Browser view, the page's change note says `marksKept` and its marks are drawn
// again quietly in the same way. Only a flag beside the text Mini already keeps; it goes with the baseline (every change seen,
// Clear marks) and with the reading itself (Forget, Never keep this site, 30 days, the switch going off).
//
// Removal stops are kept too. On a page whose only changes are removed paragraphs there are no marks to draw, so after the person
// stepped through some of them and left, the next look brings back only Mini's controls ("2 not seen"), quietly, and the page is
// asked nothing; Next goes to the first removed paragraph not seen yet (`keepQuietGaps`). On a mixed page the controls count the
// unseen removed paragraphs beside the marks ("3 marked, 1 removed"), and if its marked passages are no longer on the page, the
// unseen removals still come back as controls only.
import { effect, signal } from "@preact/signals";
import { clearMarksScript, markablePassages, marksScript, readMarksResult, stepIndex, unseenMarkIndex, type MarkPassage } from "./core/lookAgainMarks";
import { mayKeep, normalisePageUrl } from "./core/lookAgain";
import { changeIds } from "./core/lookAgainSeen";
import { hasStops, stopIndex, stopsOf, unseenGapCount, unseenStopIndex, type GapStop } from "./core/lookAgainGaps";
import {
  changeNotes, dropMarks, evaluatorFor, lookAgainListeners, lookAgainOn, lookingAgain, markChangesSeen, neverHosts, pageMarks, snapshots, type ChangeNote,
  type PageMarks,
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
  // A step to a removed paragraph: every mark drawn alike, the page scrolled to where it stood (core/lookAgainGaps.ts).
  const gap = next.gap !== undefined ? next.gaps?.[next.gap] : undefined;
  const gaps = next.gaps?.length ? { gaps: next.gaps } : {};
  // Another tab's marks go from its page first: one set at a time (the person left that page, so they may be kept for it).
  if (prev && prev.tabId !== next.tabId) dropMarks(prev.tabId, true, true);
  pageMarks.value = { ...next, busy: true, seq: s };
  // Kept marks that cannot be drawn again end quietly: no problem line for something the person did not just ask for. On a mixed
  // page whose marked passages are no longer found, removed paragraphs not seen yet still stand: they come back as controls only.
  const fail = (problem: "unsupported" | "not-found") => {
    const note = changeNotes.peek()[next.tabId];
    if (quiet && problem === "not-found" && note && note.url === next.url && unseenGapsOf(note, next.gaps)) {
      pageMarks.value = { tabId: next.tabId, url: next.url, passages: [], index: 0, total: 0, busy: false, seq: s, quiet: true, gaps: next.gaps ?? [] };
    } else if (quiet) { pageMarks.value = null; forgetKept(next.url, note?.profile); }
    else pageMarks.value = { ...next, passages: [], index: 0, busy: false, problem, seq: s };
    return false;
  };
  if (!ev) return fail("unsupported");
  let raw: unknown;
  try { raw = await ev(marksScript(send.map((p) => p.text), index, quiet || !!gap, gap ? gap.near ?? null : null)); } catch { raw = null; }
  if (!stillCurrent(s, next.tabId, next.url)) return false;
  const r = readMarksResult(raw, send.length);
  if (!r) return fail("unsupported");
  const found = send.filter((_, i) => r.found[i]);
  // A step to a removed paragraph needs no mark: on a page whose only changes are removals there is none to draw.
  if (!found.length && !gap) return fail("not-found");
  const index2 = gap ? Math.min(Math.max(0, next.index), Math.max(0, found.length - 1)) : r.index;
  pageMarks.value = {
    tabId: next.tabId, url: next.url, total: next.total, passages: found, index: index2, busy: false, seq: s, ...(quiet ? { quiet: true } : {}),
    ...gaps, ...(gap ? { gap: next.gap } : {}),
  };
  if (quiet) return true;
  // The stop that is current now has been seen: the mark scrolled into view, or the removed paragraph Mini now shows in its controls.
  const note = changeNotes.peek()[next.tabId];
  const entry = gap ? gap.entry : found[r.index]?.entry;
  if (note && note.url === next.url && entry !== undefined) { const id = changeIds(note.entries)[entry]; if (id) markChangesSeen(next.tabId, [id]); }
  return true;
}

/**
 * Mark a tab's changed passages in its page and make the first one current (scrolled into view); that one counts as seen.
 * On a page whose only changes are removed paragraphs there is nothing to mark: the first removed one is the current stop instead,
 * the page scrolled to where it stood, so stepping alone can settle that page too. Answers whether it did either.
 */
export async function showMarks(tabId: string): Promise<boolean> {
  const tab = tabOf(tabId);
  const url = tab ? normalisePageUrl(tab.url) : null;
  const note = changeNotes.peek()[tabId];
  if (!tab || !url || !note || note.url !== url || !lookAgainOn.peek() || !hasStops(note.entries, note.gaps)) return false;
  const passages = markablePassages(note.entries);
  const gaps = note.gaps?.length ? { gaps: note.gaps } : {};
  if (!passages.length) return run({ tabId, url, passages, index: 0, total: 0, ...gaps, gap: 0 }, passages, 0);
  return run({ tabId, url, passages, index: 0, total: passages.length, ...gaps }, passages, 0);
}

/** Make the mark `to` (an index among the marked passages) current and scroll it into view. */
export async function goToMark(tabId: string, to: number): Promise<boolean> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId || !m.passages.length) return false;
  const index = stepIndex(to, 0, m.passages.length);
  return run({ tabId, url: m.url, passages: m.passages, index, total: m.total, ...(m.gaps ? { gaps: m.gaps } : {}) }, m.passages, index);
}

/** Make the removed paragraph `gaps[to]` the current stop: the page scrolls to where it stood, and Mini says what it was. */
export async function goToGap(tabId: string, to: number): Promise<boolean> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId || !m.gaps?.[to]) return false;
  return run({ tabId, url: m.url, passages: m.passages, index: m.index, total: m.total, gaps: m.gaps, gap: to }, m.passages, 0);
}

/**
 * The next (1) or previous (-1) stop, wrapping round: a mark, or a removed paragraph that replaced nothing (core/lookAgainGaps.ts).
 * From kept marks (none current): the first or last change not seen yet.
 */
export function stepMarks(tabId: string, d: 1 | -1): Promise<boolean> {
  const m = pageMarks.peek();
  if (!m || m.tabId !== tabId || m.problem) return Promise.resolve(false);
  const stops = stopsOf(m.passages, m.gaps);
  if (!stops.length) return Promise.resolve(false);
  let to: number;
  if (m.quiet) {
    const note = changeNotes.peek()[tabId];
    const ids = note && note.url === m.url ? changeIds(note.entries) : [];
    const seen = new Set(note?.seenIds ?? []);
    const unseen = (entry: number) => { const id = ids[entry]; return !!id && !seen.has(id); };
    if (!m.gaps?.length) return goToMark(tabId, unseenMarkIndex(m.passages, unseen, d));
    to = unseenStopIndex(stops, unseen, d);
  } else {
    to = stepIndex(stopIndex(stops, m), d, stops.length);
  }
  const stop = stops[to];
  if (!stop) return Promise.resolve(false);
  return stop.kind === "gap" ? goToGap(tabId, stop.gap) : goToMark(tabId, stop.mark);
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
/**
 * Pages (profile and normalised address) whose marks the person left up with changes unseen, in this Browser view. The device
 * keeps the same fact with each page's reading (`marksKept` on its change note), so it outlasts a restart.
 */
export const keptMarks = signal<ReadonlySet<string>>(new Set());

const sameProfile = (a?: string, b?: string) => (a ?? "") === (b ?? "");
/** Whether a page's change note says its marks were kept on the device (an earlier visit, perhaps before Mini restarted). */
const noteKept = (n: ChangeNote | undefined, url: string, profile?: string) => !!n && n.marksKept === true && n.url === url && sameProfile(n.profile, profile);

/** The page's marks are no longer kept: here, on every change note about it, and on the device. */
function forgetKept(url: string, profile?: string): void {
  const k = keyOf(url, profile);
  const inMemory = keptMarks.peek().has(k);
  if (inMemory) { const next = new Set(keptMarks.peek()); next.delete(k); keptMarks.value = next; }
  const notes = changeNotes.peek();
  const flagged = Object.entries(notes).filter(([, n]) => noteKept(n, url, profile));
  if (flagged.length) {
    const next = { ...notes };
    for (const [id, n] of flagged) { const { marksKept: _m, ...rest } = n; next[id] = rest; }
    changeNotes.value = next;
  }
  if ((inMemory || flagged.length) && lookAgainOn.peek()) void snapshots().keepMarks(url, profile, null, false).catch(() => false);
}

/** Whether a page's marks are kept for the next look. */
export const marksKeptFor = (url: string, profile?: string): boolean => {
  const u = normalisePageUrl(url) ?? url;
  return keptMarks.value.has(keyOf(u, profile)) || Object.values(changeNotes.value).some((n) => noteKept(n, u, profile));
};

const unseenLeft = (n: ChangeNote) => !n.seen && (n.unseen ?? n.entries.length) > 0;

lookAgainListeners.add({
  marksLeft(m, note) {
    // Only marks the person put up, on the page the note is about, with changes still unseen. A page whose only changes are
    // removals has no marks, but its removal stops are kept the same way: they come back as controls only (`keepQuietGaps`).
    if (m.problem || (!m.passages.length && !m.gaps?.length) || !note || note.url !== m.url || !unseenLeft(note) || !lookAgainOn.peek()) return;
    const k = keyOf(m.url, note.profile);
    const next = [...keptMarks.peek()].filter((x) => x !== k);
    next.push(k);
    keptMarks.value = new Set(next.slice(-MAX_KEPT_MARKS));
    // And on the device, with the page's reading, for a look after Mini restarts.
    void snapshots().keepMarks(m.url, note.profile, note.at, true).catch(() => false);
  },
  forgot(match) {
    const cur = keptMarks.peek();
    const keep = [...cur].filter((k) => { const i = k.indexOf("\n"); return !match(k.slice(i + 1), k.slice(0, i) || undefined); });
    if (keep.length !== cur.size) keptMarks.value = new Set(keep);
  },
});

/** How many of a note's removal stops are not seen yet (core/lookAgainGaps.ts `unseenGapCount`). */
export const unseenGapsOf = (note: ChangeNote | undefined, gaps: readonly GapStop[] | undefined): number =>
  note ? unseenGapCount(gaps, changeIds(note.entries), note.seenIds) : 0;

/**
 * Kept marks on a page whose only changes are removals: there is nothing to draw, so the page is not asked anything at all. The
 * controls come back quietly (none current, nothing counted as seen, "2 not seen"), and Next goes to the first removed paragraph
 * not seen yet, which scrolls the page to where it stood as a step does. Answers whether there was a removal stop left to keep.
 */
function keepQuietGaps(tabId: string, url: string, note: ChangeNote): boolean {
  const gaps = note.gaps ?? [];
  if (!unseenGapsOf(note, gaps)) return false;
  const prev = pageMarks.peek();
  if (prev && prev.tabId !== tabId) dropMarks(prev.tabId, true, true);
  pageMarks.value = { tabId, url, passages: [], index: 0, total: 0, busy: false, seq: ++seq, quiet: true, gaps };
  return true;
}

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
    if (!tab) return;
    const url = normalisePageUrl(tab.url);
    const note = notes[tab.id];
    if (!url || !note || note.url !== url) return;
    const k = keyOf(url, note.profile);
    // Kept in this view, or on the device from an earlier visit (after a restart, or in another Browser view).
    if (!kept.has(k) && note.marksKept !== true) return;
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
      if ((!keptMarks.peek().has(k) && n.marksKept !== true) || !unseenLeft(n) || (now && now.tabId === t.id) || !evaluatorFor(t.id)) return;
      if (!mayKeep(t, true, neverHosts.peek())) { forgetKept(url, n.profile); return; }
      const look = lookingAgain.peek();
      if (look && look.tabId === t.id && look.state === "reading") return;
      const passages = markablePassages(n.entries);
      if (!passages.length) { if (!keepQuietGaps(t.id, url, n)) forgetKept(url, n.profile); return; }
      void run({ tabId: t.id, url, passages, index: 0, total: passages.length, quiet: true, ...(n.gaps?.length ? { gaps: n.gaps } : {}) }, passages, 0);
    }, 0);
  });
  return () => { clearTimeout(pending); stop(); };
}
