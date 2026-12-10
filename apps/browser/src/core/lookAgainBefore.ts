// Look again (Labs, browse.html#look-again), "Show what it said before": the pure part. While the person steps through the marks in
// the page, Mini can say what the current passage said when they last looked, in its own controls and never in the page (removed
// text is not sent to a page; src/lookAgainBefore.ts holds the switch, ui/LookAgain.tsx draws it).
//
// What a passage said before:
// - a paragraph whose figure changed ("changed"): the whole paragraph as it was;
// - an added paragraph that took the place of a removed one (a rewrite): that removed paragraph. Two paragraphs count as one
//   rewrite only when they come from the same run of changes in the diff (nothing kept between them, so the removed text stood
//   exactly where the added text stands now), and, when that run holds more than one of either, when their words are alike
//   (`rewritePairs`). Each removed paragraph goes with one added paragraph at most;
// - any other added paragraph: nothing, it is new.
// Showing a removed paragraph this way counts it as seen too, so a rewrite can be settled by stepping alone.
import { diffParagraphs, paragraphsOf, type DiffEntry } from "./lookAgain";

/** How alike two paragraphs' words must be (Dice over their word sets) to pair them when a run holds several of either. */
export const PAIR_MIN_LIKENESS = 0.25;
/** Longest before text shown; the rest is cut on a word. */
export const MAX_BEFORE_CHARS = 600;

const wordsOf = (s: string): Set<string> => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));

/** How alike two paragraphs' words are: 0 (nothing shared) to 1 (the same words). */
export function likeness(a: string, b: string): number {
  const wa = wordsOf(a), wb = wordsOf(b);
  if (!wa.size || !wb.size) return 0;
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  return (2 * both) / (wa.size + wb.size);
}

/**
 * For each added entry that rewrote a removed one, the removed entry's index: `{ [addedIndex]: removedIndex }`. `prev` and
 * `latest` are the two texts `entries` was worked out from (core/lookAgain.ts `meaningfulChanges`); the diff is run again to find
 * which changes stood together. A run with one removed and one added paragraph pairs them; a run with as many of each pairs them
 * in order when every pair is alike, else, as with any other run, the most alike pairs above PAIR_MIN_LIKENESS go together.
 */
export function rewritePairs(prev: string, latest: string, entries: readonly DiffEntry[]): Record<number, number> {
  // Each change in the diff, with the run of changes it belongs to (a kept paragraph ends a run).
  const steps: { kind: "added" | "removed"; text: string; run: number }[] = [];
  let run = -1, inRun = false;
  for (const s of diffParagraphs(paragraphsOf(prev), paragraphsOf(latest))) {
    if (s.kind === "same") { inRun = false; continue; }
    if (!inRun) { run++; inRun = true; }
    steps.push({ kind: s.kind, text: s.text, run });
  }
  // The entries are those changes, in the same order, some dropped as noise ("changed" stands where its new paragraph was added).
  const runs = new Map<number, { removed: number[]; added: number[] }>();
  let at = 0;
  entries.forEach((e, i) => {
    const kind = e.kind === "removed" ? "removed" : "added";
    while (at < steps.length && !(steps[at].kind === kind && steps[at].text === e.text)) at++;
    if (at >= steps.length) return;
    const r = steps[at++].run;
    if (e.kind === "changed") return;
    const g = runs.get(r) ?? { removed: [], added: [] };
    g[e.kind].push(i);
    runs.set(r, g);
  });
  const out: Record<number, number> = {};
  for (const { removed, added } of runs.values()) {
    if (!removed.length || !added.length) continue;
    if (removed.length === 1 && added.length === 1) { out[added[0]] = removed[0]; continue; }
    if (removed.length === added.length && added.every((a, k) => likeness(entries[a].text, entries[removed[k]].text) >= PAIR_MIN_LIKENESS)) {
      added.forEach((a, k) => { out[a] = removed[k]; });
      continue;
    }
    const pairs = added.flatMap((a) => removed.map((r) => ({ a, r, l: likeness(entries[a].text, entries[r].text) })))
      .filter((p) => p.l >= PAIR_MIN_LIKENESS)
      .sort((x, y) => y.l - x.l || x.a - y.a || x.r - y.r);
    const usedA = new Set<number>(), usedR = new Set<number>();
    for (const p of pairs) {
      if (usedA.has(p.a) || usedR.has(p.r)) continue;
      usedA.add(p.a); usedR.add(p.r);
      out[p.a] = p.r;
    }
  }
  return out;
}

/** What a passage said before: its old text (a changed figure's paragraph, or the paragraph it rewrote), or that it is new. */
export type Before =
  | { kind: "changed"; text: string }
  | { kind: "rewrote"; text: string; removed: number }
  | { kind: "new" };

/** What diff entry `entry` said before, with `pairs` from rewritePairs; undefined for a removed entry or one out of range. */
export function beforeOf(entries: readonly DiffEntry[], entry: number, pairs: Readonly<Record<number, number>> | undefined): Before | undefined {
  const e = entries[entry];
  if (!e || e.kind === "removed") return undefined;
  if (e.kind === "changed") return { kind: "changed", text: e.before };
  const r = pairs?.[entry];
  const old = r === undefined ? undefined : entries[r];
  return r !== undefined && old?.kind === "removed" ? { kind: "rewrote", text: old.text, removed: r } : { kind: "new" };
}

/** A before text for the screen: whitespace folded, cut on a word at `max`. */
export function beforeText(text: string, max = MAX_BEFORE_CHARS): string {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.:;-]+$/, "")}…`;
}

/** The words for a new passage. */
export const NEW_LINE = "New: this wasn’t on the page when you last looked.";
/** The words while no mark is current (kept marks, or still marking). */
export const NO_CURRENT_LINE = "Step to a change to see what it said before.";

/** What a screen reader hears after the step line, while the before text is shown: " Before: …" or " It is new." */
export function beforeSaid(b: Before | undefined, max = 160): string {
  if (!b) return "";
  return b.kind === "new" ? " It is new." : ` Before: ${beforeText(b.text, max)}`;
}
