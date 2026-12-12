// Line diff for the Diff view (pure). `a` is the old side (the saved file), `b` the new side (the buffer).

export type LineRow = { kind: "ctx" | "add" | "del"; /** Line number on the old side. */ a?: number; /** Line number on the new side. */ b?: number; text: string };
export type DiffRow = LineRow | { kind: "gap"; count: number };

export const splitLines = (text: string): string[] => text.split(/\r\n?|\n/);

/** Above this many cell comparisons the changed middle is shown as "all removed, all added" instead of being aligned. */
const MAX_CELLS = 4_000_000;

/**
 * Every line of both sides in order, marked unchanged, added or removed. The common start and end are skipped first, so
 * the usual case (a few edits in a long file) only aligns the part that changed.
 */
export function diffLines(before: string, after: string): LineRow[] {
  const a = splitLines(before), b = splitLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const rows: LineRow[] = [];
  for (let i = 0; i < head; i++) rows.push({ kind: "ctx", a: i + 1, b: i + 1, text: a[i]! });

  const n = a.length - head - tail, m = b.length - head - tail;
  let i = 0, j = 0;
  const del = () => { rows.push({ kind: "del", a: head + i + 1, text: a[head + i]! }); i++; };
  const add = () => { rows.push({ kind: "add", b: head + j + 1, text: b[head + j]! }); j++; };
  if (n * m > MAX_CELLS) { while (i < n) del(); while (j < m) add(); }
  else {
    // Longest common subsequence, filled from the end so the walk below goes forward. n*m is bounded, so the shorter side is under 2,000 lines and fits 16 bits.
    const w = m + 1, t = new Uint16Array((n + 1) * w);
    for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) t[x * w + y] = a[head + x] === b[head + y] ? t[(x + 1) * w + y + 1]! + 1 : Math.max(t[(x + 1) * w + y]!, t[x * w + y + 1]!);
    while (i < n || j < m) {
      if (i < n && j < m && a[head + i] === b[head + j]) { rows.push({ kind: "ctx", a: head + i + 1, b: head + j + 1, text: a[head + i]! }); i++; j++; }
      else if (i < n && (j === m || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) del(); // removals before additions, as in a patch
      else add();
    }
  }
  for (let k = tail; k > 0; k--) rows.push({ kind: "ctx", a: a.length - k + 1, b: b.length - k + 1, text: a[a.length - k]! });
  return rows;
}

export function diffStats(rows: DiffRow[]): { added: number; removed: number } {
  let added = 0, removed = 0;
  for (const r of rows) { if (r.kind === "add") added++; else if (r.kind === "del") removed++; }
  return { added, removed };
}

/** Keep `context` unchanged lines around each change and fold the rest into "N unchanged lines" rows. Empty when nothing changed. */
export function collapse(rows: LineRow[], context = 3): DiffRow[] {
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
    if (keep[i]) { out.push(rows[i]!); continue; }
    let k = i;
    while (k < rows.length && !keep[k]) k++;
    out.push({ kind: "gap", count: k - i });
    i = k - 1;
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
