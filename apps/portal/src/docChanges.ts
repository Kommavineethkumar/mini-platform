// What is different between two revisions of a shared document, sentence by sentence, from the page text the Portal keeps. Pure.
// A sentence that only moved to another page is not a change. Pictures and layout are not in the text, and that is said.
import type { RevisionText } from "./docReview";

export interface Change { page: number; was: string; now: string }
export type Changes = { kind: "same" } | { kind: "words"; changes: Change[] } | { kind: "layout" } | { kind: "unknown" };

/** Comparing every pair is slow past this; then only sentences that are nowhere in the other revision are told. */
const PAIRS_MAX = 1_500_000;
interface Line { page: number; text: string; key: string }

const linesOf = (r: RevisionText): Line[] => r.pages.flatMap((p) =>
  p.text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/).filter(Boolean).map((text) => ({ page: p.page, text, key: text })));

/** For each line, whether it stands in both, in the same order. */
function common(a: readonly Line[], b: readonly Line[]): [Uint8Array, Uint8Array] {
  const inA = new Uint8Array(a.length), inB = new Uint8Array(b.length);
  let lo = 0, endA = a.length, endB = b.length;
  while (lo < endA && lo < endB && a[lo]?.key === b[lo]?.key) { inA[lo] = 1; inB[lo] = 1; lo++; }
  while (endA > lo && endB > lo && a[endA - 1]?.key === b[endB - 1]?.key) { inA[--endA] = 1; inB[--endB] = 1; }
  const n = endA - lo, m = endB - lo;
  if (n * m > PAIRS_MAX) {
    const keysA = new Set(a.map((l) => l.key)), keysB = new Set(b.map((l) => l.key));
    for (let i = lo; i < endA; i++) if (keysB.has(a[i]?.key ?? "")) inA[i] = 1;
    for (let j = lo; j < endB; j++) if (keysA.has(b[j]?.key ?? "")) inB[j] = 1;
    return [inA, inB];
  }
  const w = m + 1, len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    len[i * w + j] = a[lo + i]?.key === b[lo + j]?.key ? (len[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(len[(i + 1) * w + j] ?? 0, len[i * w + j + 1] ?? 0);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[lo + i]?.key === b[lo + j]?.key) { inA[lo + i++] = 1; inB[lo + j++] = 1; }
    else if ((len[(i + 1) * w + j] ?? 0) >= (len[i * w + j + 1] ?? 0)) i++; else j++;
  }
  return [inA, inB];
}

/** `sameFile`: both revisions have the same fingerprint. */
export function changesBetween(was: RevisionText, now: RevisionText, sameFile = false): Changes {
  if (sameFile) return { kind: "same" };
  // A scanned page has no words: nobody can say from here what changed on it.
  if ([...was.pages, ...now.pages].some((p) => !p.hasText)) return { kind: "unknown" };
  const a = linesOf(was), b = linesOf(now), [inA, inB] = common(a, b), changes: Change[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (inA[i] && inB[j]) { i++; j++; continue; }
    const out: Line[] = [], put: Line[] = [];
    for (let l = a[i]; l && !inA[i]; l = a[++i]) out.push(l);
    for (let l = b[j]; l && !inB[j]; l = b[++j]) put.push(l);
    // Only the long-document way can leave a line that is matched on one side alone.
    if (!out.length && !put.length) { if (inA[i]) i++; if (inB[j]) j++; continue; }
    changes.push({ page: put[0]?.page ?? b[j]?.page ?? b.at(-1)?.page ?? 1, was: out.map((l) => l.text).join(" "), now: put.map((l) => l.text).join(" ") });
  }
  return changes.length ? { kind: "words", changes } : { kind: "layout" };
}
