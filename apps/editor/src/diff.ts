// Line diff for the Diff view (pure). `a` is the old side (the saved file), `b` the new side (the buffer).

import { digitsMasked } from "./stainNumber";

export type LineRow = { kind: "ctx" | "add" | "del"; /** Line number on the old side. */ a?: number; /** Line number on the new side. */ b?: number; text: string };
export type DiffRow = LineRow | { kind: "gap"; count: number; /** The lines themselves, where the view may show them on a press (`collapse` with `keep`). */ lines?: LineRow[] };

export const splitLines = (text: string): string[] => text.split(/\r\n?|\n/);

/** Above this many cell comparisons a part is shown as "all removed, all added" instead of being aligned. */
const MAX_CELLS = 4_000_000;

/**
 * Every line of both sides in order, marked unchanged, added or removed. The common start and end are skipped first, so
 * the usual case (a few edits in a long file) only aligns the part that changed. Where even that is too much at once, as with an
 * edit near each end of a long file, lines that are in both exactly once hold the two together, and only what lies between is aligned.
 */
export function diffLines(before: string, after: string): LineRow[] {
  const a = splitLines(before), b = splitLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const rows: LineRow[] = [];
  for (let i = 0; i < head; i++) rows.push({ kind: "ctx", a: i + 1, b: i + 1, text: a[i] });

  let i = head, j = head, left = MAX_CELLS;
  const ctx = () => { rows.push({ kind: "ctx", a: i + 1, b: j + 1, text: a[i] }); i++; j++; };
  const del = () => { rows.push({ kind: "del", a: i + 1, text: a[i] }); i++; };
  const add = () => { rows.push({ kind: "add", b: j + 1, text: b[j] }); j++; };
  /** The two sides from (i, j) up to (x1, y1). */
  const align = (x1: number, y1: number) => {
    const x0 = i, y0 = j, n = x1 - x0, m = y1 - y0;
    if (n * m > left) { while (i < x1) del(); while (j < y1) add(); return; }
    left -= n * m;
    // Longest common subsequence, filled from the end so the walk below goes forward. n*m is bounded, so the shorter side is under 2,000 lines and fits 16 bits.
    const w = m + 1, t = new Uint16Array((n + 1) * w);
    for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) t[x * w + y] = a[x0 + x] === b[y0 + y] ? t[(x + 1) * w + y + 1] + 1 : Math.max(t[(x + 1) * w + y], t[x * w + y + 1]);
    while (i < x1 || j < y1) {
      if (i < x1 && j < y1 && a[i] === b[j]) ctx();
      else if (i < x1 && (j === y1 || t[(i - x0 + 1) * w + j - y0] >= t[(i - x0) * w + j - y0 + 1])) del(); // removals before additions, as in a patch
      else add();
    }
  };
  const aEnd = a.length - tail, bEnd = b.length - tail;
  if ((aEnd - head) * (bEnd - head) > MAX_CELLS) for (const [x, y] of held(a, b, head, aEnd, bEnd)) {
    while (i < x && j < y && a[i] === b[j]) ctx();
    let same = 0;
    while (x - same > i && y - same > j && a[x - same - 1] === b[y - same - 1]) same++;
    align(x - same, y - same);
    while (i <= x) ctx();
  }
  align(aEnd, bEnd);
  for (let k = tail; k > 0; k--) rows.push({ kind: "ctx", a: a.length - k + 1, b: b.length - k + 1, text: a[a.length - k] });
  return rows;
}

/**
 * `before` turned into `after`, whole lines at a time and only the ones that differ, for an open document: what stands in the
 * other lines (the cursor, the places Undo puts text back) stays where it is. Places are in `before` with "\n" for every line end.
 */
export function lineChanges(before: string, after: string): { from: number; to: number; insert: string }[] {
  const out: { from: number; to: number; insert: string }[] = [], a = splitLines(before), b = splitLines(after);
  if (a.length === b.length && a.every((line, i) => line === b[i])) return out;
  // The last line has no break of its own, so a break counts with the line after it, and the first line is handled as if one came before.
  let at = -1, open: { from: number; to: number; add: string[] } | null = null;
  const end = a.reduce((n, line) => n + line.length + 1, -1);
  const shut = () => {
    if (!open) return;
    let { from, to } = open, insert = open.add.map((line) => `\n${line}`).join("");
    if (from < 0) { // at the very top: the break goes with the line before it instead
      from = 0;
      if (to < end) { to = Math.max(0, to + 1); insert = insert && `${insert.slice(1)}\n`; } else { insert = insert.slice(1); }
    }
    out.push({ from, to, insert });
    open = null;
  };
  for (const r of diffLines(before, after)) {
    if (r.kind === "ctx") { shut(); at += r.text.length + 1; continue; }
    open ??= { from: at, to: at, add: [] };
    if (r.kind === "del") { at += r.text.length + 1; open.to = at; } else open.add.push(r.text);
  }
  shut();
  return out;
}

/** The lines that stand exactly once on both sides between `head` and the ends, in an order both keep, as pairs of places from 0. */
export function held(a: readonly string[], b: readonly string[], head: number, aEnd: number, bEnd: number): [number, number][] {
  const once = new Map<string, number>();
  for (let x = head; x < aEnd; x++) { const l = a[x] ?? ""; if (l.trim()) once.set(l, once.has(l) ? -1 : x); }
  const here = new Map<string, number>();
  for (let y = head; y < bEnd; y++) { const l = b[y] ?? ""; if (l.trim() && (once.get(l) ?? -1) >= 0) here.set(l, here.has(l) ? -1 : y); }
  // The longest run of pairs that go down on both sides (`here` keeps the order of `b`).
  const pairs: { x: number; y: number; prev: number }[] = [], tops: number[] = [];
  for (const [l, y] of here) {
    const x = once.get(l) ?? -1;
    if (y < 0 || x < 0) continue;
    let lo = 0, hi = tops.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((pairs[tops[mid] ?? 0]?.x ?? 0) < x) lo = mid + 1; else hi = mid; }
    pairs.push({ x, y, prev: lo ? tops[lo - 1] ?? -1 : -1 });
    tops[lo] = pairs.length - 1;
  }
  const out: [number, number][] = [];
  for (let k = tops[tops.length - 1] ?? -1; k >= 0;) { const p = pairs[k]; if (!p) break; out.push([p.x, p.y]); k = p.prev; }
  return out.reverse();
}

export function diffStats(rows: DiffRow[]): { added: number; removed: number } {
  let added = 0, removed = 0;
  for (const r of rows) { if (r.kind === "add") added++; else if (r.kind === "del") removed++; }
  return { added, removed };
}

/**
 * Keep `context` unchanged lines around each change and fold the rest into "N unchanged lines" rows. Empty when nothing changed.
 * `hold`: the folded lines stay with their row, for the person's own files; a change shown with numbers masked never holds them.
 */
export function collapse(rows: LineRow[], context = 3, hold = false): DiffRow[] {
  const keep = new Uint8Array(rows.length);
  let any = false;
  rows.forEach((r, i) => {
    if (r.kind === "ctx") return;
    any = true;
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) keep[k] = 1;
  });
  if (!any) return [];
  const out: DiffRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (keep[i]) { out.push(rows[i]); continue; }
    let k = i;
    while (k < rows.length && !keep[k]) k++;
    out.push({ kind: "gap", count: k - i, ...(hold ? { lines: rows.slice(i, k) } : {}) });
    i = k - 1;
  }
  return out;
}

/**
 * What changed inside a line, for a removed line and the added line that took its place: the stretch between what the two
 * share at the start and at the end, widened to whole words, by row. Lines are paired in order when a run of removed lines is
 * followed by as many added ones. A line that shares too little with its pair is a new line, not a changed one: no mark.
 */
export function changedParts(rows: readonly DiffRow[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  const word = /[\p{L}\p{N}_]/u;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== "del") continue;
    let mid = i;
    while (rows[mid]?.kind === "del") mid++;
    let end = mid;
    while (rows[end]?.kind === "add") end++;
    if (end - mid === mid - i) for (let k = 0; k < mid - i; k++) {
      const a = (rows[i + k] as LineRow).text, b = (rows[mid + k] as LineRow).text;
      const most = Math.min(a.length, b.length);
      let head = 0, tail = 0;
      while (head < most && a[head] === b[head]) head++;
      while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
      // Two emoji can share a half (🔴 and 🟢 the first one): the mark takes the whole of each, or both would be drawn broken.
      if (/[\ud800-\udbff]/.test(a[head - 1] ?? "")) head--;
      if (tail > 0 && /[\udc00-\udfff]/.test(a[a.length - tail] ?? "")) tail--;
      const shared = a.slice(0, head).trim().length + a.slice(a.length - tail).trim().length;
      if (a === b || shared * 3 < Math.max(a.trim().length, b.trim().length)) continue;
      // Back to the start of a word and on to its end, so a mark never begins inside one.
      while (head > 0 && word.test(a[head - 1]) && (word.test(a[head] ?? "") || word.test(b[head] ?? ""))) head--;
      while (tail > 0 && word.test(a[a.length - tail]) && (word.test(a[a.length - tail - 1] ?? "") || word.test(b[b.length - tail - 1] ?? ""))) tail--;
      if (a.length - tail > head) out.set(i + k, [head, a.length - tail]);
      if (b.length - tail > head) out.set(mid + k, [head, b.length - tail]);
    }
    i = Math.max(i, end - 1);
  }
  return out;
}

/**
 * Rows from a unified diff as text (what `files.checkpoint.diff.v1` returns: two header lines, then every line prefixed
 * with a space, `+` or `-`). A line that is none of those is a note from the producer ("Diff too large…", "… diff truncated").
 */
export function parseUnified(diff: string): { rows: LineRow[]; note?: string } {
  const rows: LineRow[] = [];
  let a = 0, b = 0, note: string | undefined;
  const lines = splitLines(diff);
  // Skip only the leading file-header pair; hunk-first comparisons can have real content in line two.
  const hasFileHeader = lines[0]?.startsWith("--- ") && lines[1]?.startsWith("+++ ");
  lines.forEach((line, i) => {
    if (hasFileHeader && i < 2) return;
    // A hunk header (the Agent's diffs, a Replay rewind's included) only moves the line numbers on; it is not a note.
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) { a = Number(h[1]) - (h[2] === "0" ? 0 : 1); b = Number(h[3]) - (h[4] === "0" ? 0 : 1); return; }
    if (line.startsWith("\\")) return; // "\ No newline at end of file"
    const text = line.slice(1);
    if (line[0] === " ") rows.push({ kind: "ctx", a: ++a, b: ++b, text });
    else if (line[0] === "+") rows.push({ kind: "add", b: ++b, text });
    else if (line[0] === "-") rows.push({ kind: "del", a: ++a, text });
    else if (line.trim()) note = line.trim();
  });
  return note ? { rows, note } : { rows };
}

/**
 * Round two hundred and eighty-seven: the rows of the Diff view's "Last checkpoint" as they are shown. Files keeps a
 * checkpoint only when a file is overwritten through it (`files.write.v1`, which the Agent's writes and other apps use, or a
 * restore), never when the Editor saves, so this diff, which Files works out, is what came into the file from elsewhere. Each
 * added line is shown with the digits of a card or routing number hidden in place but the last four (a routing number's last
 * three), as the Agent's request card and the review panel (`ReviewPanel.tsx` `rowsShown`) show the same write, so a line keeps
 * its characters, its line numbers and its place. Removed lines (what the file held before, the person's own text) and
 * unchanged lines (the file as the Editor shows it) are as written; "Unsaved changes" (the saved file and the person's own
 * edits) is not passed through here. The rows given are never changed, and the counts are of them.
 */
export const checkpointShown = (rows: readonly DiffRow[]): DiffRow[] => rows.map((r) => (r.kind === "add" ? { ...r, text: digitsMasked(r.text) } : r));

/**
 * Round two hundred and ninety: the disk version in Compare versions as it is shown. That dialog opens only when the file
 * changed on disk while the person had unsaved edits, so the change came from elsewhere (a write through Files, the Agent's
 * among them, or another app). `own` is the text the Editor last loaded or saved for the file, which the person had as theirs
 * (their draft where the Editor holds none). Each line of `disk` that `own` does not have (an added line of `diffLines(own,
 * disk)`) is shown with the digits of a card or routing number hidden in place but the last four (a routing number's last
 * three), as `checkpointShown` shows the lines a write through Files brought in; every other line, and every line break as
 * read, is as written, so the text keeps its length and its lines. The person's draft is not passed through here. Only for
 * what is shown: the disk text, the draft and what a save or a reload writes are untouched.
 */
export function diskShown(disk: string, own: string): string {
  const parts = disk.split(/(\r\n?|\n)/);
  let changed = false;
  for (const r of diffLines(own, disk)) {
    if (r.kind !== "add" || r.b === undefined) continue;
    const at = (r.b - 1) * 2, line = parts[at];
    if (line === undefined) continue;
    const shown = digitsMasked(line);
    if (shown !== line) { parts[at] = shown; changed = true; }
  }
  return changed ? parts.join("") : disk;
}
