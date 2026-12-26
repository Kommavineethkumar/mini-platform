// Change code by saying so (Labs, `labsSayEdit`): a proposal as separate changes that can each be kept or left. Pure.
import { diffLines } from "../diff";

/** One stretch of lines that go, come, or both. `at` to `end`: the old lines it is about, from 0; the same for lines that only come. */
export interface Run { at: number; end: number; add: string[] }
/** What is kept or left with one press: runs with no more than one line between them belong together. */
export interface Hunk { runs: Run[] }

/** `still`: the answer is still coming, so old lines after its last one are not gone, only not reached yet. */
export function hunksOf(old: readonly string[], next: readonly string[], o: { write?: boolean; still?: boolean } = {}): Hunk[] {
  // Written at an empty line: that line is only the place.
  if (o.write) return next.length ? [{ runs: [{ at: 0, end: 0, add: [...next] }] }] : [];
  if (!next.length) return o.still ? [] : [{ runs: [{ at: 0, end: old.length, add: [] }] }];
  const runs: Run[] = [];
  let run: Run | null = null, i = 0;
  const seen = o.still ? reached(old, next) : old.length;
  for (const r of diffLines(old.slice(0, seen).join("\n"), next.join("\n"))) {
    if (r.kind === "ctx") { run = null; i++; continue; }
    if (!run) { run = { at: i, end: i, add: [] }; runs.push(run); }
    if (r.kind === "del") { i++; run.end = i; } else run.add.push(r.text);
  }
  const out: Hunk[] = [];
  for (const r of runs) {
    const last = out[out.length - 1], before = last?.runs[last.runs.length - 1];
    if (last && before && r.at - before.end <= 1) last.runs.push(r); else out.push({ runs: [r] });
  }
  return out;
}
/** How many of the old lines an answer that is still coming has got to: up to the last one it has kept, else as many as it has lines. */
function reached(old: readonly string[], next: readonly string[]): number {
  const rows = diffLines(old.join("\n"), next.join("\n"));
  let at = 0, last = 0, after = 0;
  for (const r of rows) { if (r.kind !== "add") at++; if (r.kind === "ctx") { last = at; after = 0; } else if (r.kind === "add") after++; }
  return Math.min(old.length, last + after);
}

export function countOf(hunks: readonly Hunk[], out: ReadonlySet<number> = new Set()): { removed: number; added: number } {
  let removed = 0, added = 0;
  hunks.forEach((h, i) => { if (!out.has(i)) for (const r of h.runs) { removed += r.end - r.at; added += r.add.length; } });
  return { removed, added };
}

const lines = (n: number): string => `${n} ${n === 1 ? "line" : "lines"}`;
/** "3 lines removed, 5 added". */
export function countWords(c: { removed: number; added: number }): string {
  if (!c.removed && !c.added) return "Nothing changes";
  if (!c.removed) return `${lines(c.added)} added`;
  if (!c.added) return `${lines(c.removed)} removed`;
  return `${lines(c.removed)} removed, ${c.added} added`;
}

export interface Edit { from: number; to: number; insert: string }
/**
 * The edits that put the kept changes into the text, one for each run, so everything else keeps its place. `old`: the lines that
 * were asked about, the first starting at `from`. `write`: the first line is an empty one, and what is written takes its place.
 */
export function editsFor(old: readonly string[], hunks: readonly Hunk[], from: number, o: { out?: ReadonlySet<number>; write?: boolean; /** The text goes on after the last line. */ more?: boolean; /** There is a line before the first. */ before?: boolean } = {}): Edit[] {
  const starts: number[] = [];
  let at = from;
  for (const l of old) { starts.push(at); at += l.length + 1; }
  const end = at - 1, edits: Edit[] = [];
  hunks.forEach((h, i) => {
    if (o.out?.has(i)) return;
    for (const r of h.runs) {
      const text = r.add.join("\n");
      if (o.write) { edits.push({ from, to: end, insert: text }); continue; }
      const first = starts[r.at], next = starts[r.end];
      if (r.end > r.at && r.add.length) edits.push({ from: first ?? from, to: (next ?? end + 1) - 1, insert: text });
      else if (r.add.length) edits.push(first === undefined ? { from: end, to: end, insert: `\n${text}` } : { from: first, to: first, insert: `${text}\n` });
      else if (next !== undefined || o.more) edits.push({ from: first ?? from, to: next ?? end + 1, insert: "" });
      else edits.push({ from: Math.max(0, (first ?? from) - (r.at > 0 || o.before ? 1 : 0)), to: end, insert: "" });
    }
  });
  return edits;
}
