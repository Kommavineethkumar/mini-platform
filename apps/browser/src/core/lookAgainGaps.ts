// Look again (Labs, browse.html#look-again), a step for removed paragraphs: the pure part. A paragraph that was removed and replaced
// nothing (not a rewrite, core/lookAgainBefore.ts `rewritePairs`) is no longer on the page, so it can never be marked there, and until
// now only its row in the diff panel or "Mark all as seen" could count it as seen. The hub's rule is that the baseline moves once
// every change has been seen, by stepping to it among others. So each such paragraph becomes a stop among the marks, in reading
// order: stepping to it scrolls the page to where it stood (by the paragraph that is on the page next to it now) and Mini says, in
// its own controls, what was removed there. The removed text itself is never sent to the page; only the neighbouring paragraph,
// which the page shows now, is looked for, and nothing is drawn for it.
import { diffParagraphs, paragraphsOf, type DiffEntry } from "./lookAgain";
import type { MarkPassage } from "./lookAgainMarks";
import { markablePassages, passageGist } from "./lookAgainMarks";

/** Most removed paragraphs given a stop of their own; the rest stay in the panel's list. */
export const MAX_GAPS = 40;
/** Fewest words a neighbouring paragraph needs to be looked for on the page (a shorter one may stand in many places). */
export const MIN_NEAR_WORDS = 4;
/** Longest neighbouring text sent to the page; a longer one is found by its start and end, as marks are. */
export const MAX_NEAR_CHARS = 4000;

/** Where a removed paragraph stood: a paragraph on the page now, and whether the removed text came after it (`end`) or before it. */
export interface GapNear { text: string; end: boolean }
/** A removed paragraph that replaced nothing: which diff entry it is, and the paragraph next to where it stood, if one can be found. */
export interface GapStop { entry: number; near?: GapNear }

const words = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
const fold = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The removed entries that replaced nothing, in reading order, each with the paragraph of the new text closest to where it stood:
 * the nearest one before it (`end` true: it stood after that paragraph), else the nearest after it. `prev` and `latest` are the
 * two texts `entries` was worked out from (core/lookAgain.ts `meaningfulChanges`), `replaces` the rewrites, which "Show what it
 * said before" already covers.
 */
export function gapStops(prev: string, latest: string, entries: readonly DiffEntry[], replaces: Readonly<Record<number, number>> = {}, max = MAX_GAPS): GapStop[] {
  const rewritten = new Set(Object.values(replaces));
  const lone = entries.flatMap((e, i) => (e.kind === "removed" && !rewritten.has(i) ? [i] : []));
  if (!lone.length) return [];
  const steps = diffParagraphs(paragraphsOf(prev), paragraphsOf(latest));
  // Each removed entry's place among the steps, found in order as rewritePairs does.
  const placeOf = new Map<number, number>();
  let at = 0;
  entries.forEach((e, i) => {
    const kind = e.kind === "removed" ? "removed" : "added";
    while (at < steps.length && !(steps[at].kind === kind && steps[at].text === e.text)) at++;
    if (at >= steps.length) return;
    if (e.kind === "removed") placeOf.set(i, at);
    at++;
  });
  const onPage = (k: number) => steps[k].kind !== "removed" && words(steps[k].text) >= MIN_NEAR_WORDS;
  const out: GapStop[] = [];
  for (const entry of lone) {
    if (out.length >= max) break;
    const k = placeOf.get(entry);
    if (k === undefined) { out.push({ entry }); continue; }
    let near: GapNear | undefined;
    for (let j = k - 1; j >= 0 && !near; j--) if (onPage(j)) near = { text: fold(steps[j].text).slice(0, MAX_NEAR_CHARS), end: true };
    for (let j = k + 1; j < steps.length && !near; j++) if (onPage(j)) near = { text: fold(steps[j].text).slice(0, MAX_NEAR_CHARS), end: false };
    out.push(near ? { entry, near } : { entry });
  }
  return out;
}

/**
 * Whether stepping through a page's changes has anything to stop at: a passage to mark, or a removed paragraph that replaced
 * nothing. A page whose only changes are removals has no marks but still has stops, so it gets Show in page too.
 */
export function hasStops(entries: readonly DiffEntry[], gaps?: readonly GapStop[]): boolean {
  return markablePassages(entries, 1).length > 0 || !!gaps?.length;
}

/** One stop while stepping: a mark in the page (`mark`, an index among the marked passages) or a removed paragraph (`gap`). */
export type Stop = { kind: "mark"; mark: number; entry: number } | { kind: "gap"; gap: number; entry: number };

/** The marks and the gaps as one list of stops, in reading order (by diff entry). */
export function stopsOf(passages: readonly MarkPassage[], gaps: readonly GapStop[] = []): Stop[] {
  const stops: Stop[] = [
    ...passages.map((p, mark) => ({ kind: "mark" as const, mark, entry: p.entry })),
    ...gaps.map((g, gap) => ({ kind: "gap" as const, gap, entry: g.entry })),
  ];
  return stops.sort((a, b) => a.entry - b.entry || (a.kind === b.kind ? 0 : a.kind === "mark" ? -1 : 1));
}

/** Where the current stop is among `stops`: the current gap when there is one, else the current mark. */
export function stopIndex(stops: readonly Stop[], cur: { index: number; gap?: number }): number {
  const i = cur.gap !== undefined
    ? stops.findIndex((s) => s.kind === "gap" && s.gap === cur.gap)
    : stops.findIndex((s) => s.kind === "mark" && s.mark === cur.index);
  return Math.max(0, i);
}

/** Where stepping starts from marks kept quietly (none current): the first (`d` 1) or last (-1) stop not seen yet, else that end. */
export function unseenStopIndex(stops: readonly Stop[], unseen: (entry: number) => boolean, d: 1 | -1): number {
  const n = stops.length;
  if (!n) return 0;
  for (let k = 0; k < n; k++) { const i = d === 1 ? k : n - 1 - k; if (unseen(stops[i].entry)) return i; }
  return d === 1 ? 0 : n - 1;
}

/**
 * How many removal stops are not seen yet: `ids` are the change ids of the note's entries (core/lookAgainSeen.ts `changeIds`),
 * `seenIds` the ones the person has seen.
 */
export function unseenGapCount(gaps: readonly GapStop[] | undefined, ids: readonly (string | undefined)[], seenIds: readonly string[] = []): number {
  if (!gaps?.length) return 0;
  const seen = new Set(seenIds);
  return gaps.filter((g) => { const id = ids[g.entry]; return !!id && !seen.has(id); }).length;
}

/** What quietly kept removal stops say (a page whose only changes are removals, so nothing is marked in it). */
export function keptGapsLine(n: number): string {
  return n === 1
    ? "1 removed paragraph hasn’t been seen yet. Next change shows where it was."
    : `${n} removed paragraphs haven’t been seen yet. Next change shows where they were.`;
}

/**
 * What quietly kept marks say on a mixed page: some changes are drawn in the page again and some removed paragraphs (which are never
 * drawn) have not been seen yet either. Next goes to the first stop not seen yet, a mark or a removed paragraph, in reading order.
 */
export function keptMixedLine(marked: number, removed: number): string {
  const m = marked === 1 ? "1 change is still marked in the page" : `${marked} changes are still marked in the page`;
  const r = removed === 1 ? "1 removed paragraph hasn’t been seen yet" : `${removed} removed paragraphs haven’t been seen yet`;
  return `${m}, and ${r}. Next change goes to the first one you haven’t seen.`;
}

/** The short count beside the step buttons for quietly kept marks: "3 marked", "2 not seen" (removals only) or "3 marked, 1 removed". */
export function keptCountLabel(marked: number, removed: number): string {
  if (!marked) return `${removed} not seen`;
  return removed ? `${marked} marked, ${removed} removed` : `${marked} marked`;
}

/** The words before a removed paragraph's text, in Mini's own controls. */
export const REMOVED_KEY = "Removed here:";
/** Where it stood, in words: "It came after “…”." or "It came before “…”."; empty with no neighbour. */
export function whereLine(near: GapNear | undefined, max = 80): string {
  return near ? `It came ${near.end ? "after" : "before"} “${passageGist(near.text, max)}”.` : "";
}

/** What a screen reader hears on a step to a removed paragraph: "Change 3 of 5, removed: …". */
export function gapStepLine(removed: string, i: number, n: number): string {
  return `Change ${i + 1} of ${n}, removed: ${passageGist(removed)}`;
}
