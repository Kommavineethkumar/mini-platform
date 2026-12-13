// Line diffs for write previews and checkpoints: a Myers diff (shortest edit script) rendered as a unified diff with
// `@@ -a,b +c,d @@` hunks. Large inputs stay bounded: the common head and tail are trimmed before diffing, the edit
// search gives up past a fixed distance (the middle is then shown as replaced), and the text is capped. Pure, no I/O.
import type { StepDiff } from "./types";

export const DEFAULT_CONTEXT_LINES = 3;
export const DEFAULT_MAX_DIFF_CHARS = 20_000;
/** What a step or checkpoint keeps of the text before and after, for inspection. */
export const MAX_SNAPSHOT_CHARS = 16_000;
/** Past this many edits the search stops and the changed middle is shown as one replacement. */
const MAX_EDIT_DISTANCE = 1_000;
const MAX_LINES = 50_000;

export type DiffOp = { kind: "equal" | "delete" | "insert"; line: string; /** 0-based index in before (equal/delete) */ a: number; /** 0-based index in after (equal/insert) */ b: number };

export function splitLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** Myers' O(ND) diff of `a` and `b` (between `lo` and the ends); undefined when it would exceed `maxD` edits. */
function myers(a: string[], b: string[], aLo: number, aHi: number, bLo: number, bHi: number, maxD: number, out: DiffOp[]): boolean {
  const n = aHi - aLo;
  const m = bHi - bLo;
  if (n === 0 && m === 0) return true;
  if (n === 0) {
    for (let j = 0; j < m; j++) out.push({ kind: "insert", line: b[bLo + j], a: aLo, b: bLo + j });
    return true;
  }
  if (m === 0) {
    for (let i = 0; i < n; i++) out.push({ kind: "delete", line: a[aLo + i], a: aLo + i, b: bLo });
    return true;
  }
  const max = Math.min(n + m, maxD);
  const offset = max + 1;
  let v = new Int32Array(2 * max + 3);
  let next = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[aLo + x] === b[bLo + y]) {
        x++;
        y++;
      }
      next[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
    const tmp = v;
    v = next;
    next = tmp;
  }
  if (found < 0) return false;
  const ops: DiffOp[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const pv = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && pv[d + k - 1] < pv[d + k + 1]) ? k + 1 : k - 1;
    const prevX = pv[d + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      ops.push({ kind: "equal", line: a[aLo + x], a: aLo + x, b: bLo + y });
    }
    if (x === prevX) {
      y--;
      ops.push({ kind: "insert", line: b[bLo + y], a: aLo + x, b: bLo + y });
    } else {
      x--;
      ops.push({ kind: "delete", line: a[aLo + x], a: aLo + x, b: bLo + y });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({ kind: "equal", line: a[aLo + x], a: aLo + x, b: bLo + y });
  }
  for (let i = ops.length - 1; i >= 0; i--) out.push(ops[i]);
  return true;
}

/**
 * Patience unique-line anchors: find lines that appear exactly once in `a[aLo..aHi)` and once in `b[bLo..bHi)`
 * and compute their Longest Increasing Subsequence in O(K log K), breaking large O(D^2) diffs into tiny O(1) gaps.
 */
function diffRange(a: string[], b: string[], aLo: number, aHi: number, bLo: number, bHi: number, maxD: number, out: DiffOp[]): void {
  // Trim common prefix and suffix of this range.
  const headStartA = aLo;
  while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
    out.push({ kind: "equal", line: a[aLo], a: aLo, b: bLo });
    aLo++;
    bLo++;
  }
  let tail = 0;
  while (aHi - 1 - tail >= aLo && bHi - 1 - tail >= bLo && a[aHi - 1 - tail] === b[bHi - 1 - tail]) tail++;
  const midAHi = aHi - tail;
  const midBHi = bHi - tail;
  const n = midAHi - aLo;
  const m = midBHi - bLo;

  if (n === 0) {
    for (let j = bLo; j < midBHi; j++) out.push({ kind: "insert", line: b[j], a: aLo, b: j });
  } else if (m === 0) {
    for (let i = aLo; i < midAHi; i++) out.push({ kind: "delete", line: a[i], a: i, b: bLo });
  } else if (n + m > 64) {
    // Map unique lines in `a` to their index (-1 marks duplicates).
    const aPos = new Map<string, number>();
    for (let i = aLo; i < midAHi; i++) {
      const line = a[i];
      aPos.set(line, aPos.has(line) ? -1 : i);
    }
    const bPos = new Map<string, number>();
    for (let j = bLo; j < midBHi; j++) {
      const line = b[j];
      const ai = aPos.get(line);
      if (ai === undefined || ai < 0) continue;
      bPos.set(line, bPos.has(line) ? -1 : j);
    }
    // Collect matching unique pairs in `a` order and find LIS on their `b` indices.
    const pairA: number[] = [];
    const pairB: number[] = [];
    for (let i = aLo; i < midAHi; i++) {
      const line = a[i];
      const ai = aPos.get(line);
      if (ai !== i) continue;
      const bj = bPos.get(line);
      if (bj !== undefined && bj >= 0) {
        pairA.push(i);
        pairB.push(bj);
      }
    }
    const kLen = pairA.length;
    if (kLen > 0) {
      const tails = new Int32Array(kLen);
      const prev = new Int32Array(kLen);
      let len = 0;
      for (let idx = 0; idx < kLen; idx++) {
        const bj = pairB[idx];
        let lo = 0;
        let hi = len;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (pairB[tails[mid]] < bj) lo = mid + 1;
          else hi = mid;
        }
        prev[idx] = lo > 0 ? tails[lo - 1] : -1;
        tails[lo] = idx;
        if (lo === len) len++;
      }
      const lisA = new Int32Array(len);
      const lisB = new Int32Array(len);
      let cur = tails[len - 1];
      for (let p = len - 1; p >= 0; p--) {
        lisA[p] = pairA[cur];
        lisB[p] = pairB[cur];
        cur = prev[cur];
      }
      let curA = aLo;
      let curB = bLo;
      for (let p = 0; p < len; p++) {
        const ancA = lisA[p];
        const ancB = lisB[p];
        if (curA < ancA || curB < ancB) diffRange(a, b, curA, ancA, curB, ancB, maxD, out);
        out.push({ kind: "equal", line: a[ancA], a: ancA, b: ancB });
        curA = ancA + 1;
        curB = ancB + 1;
      }
      if (curA < midAHi || curB < midBHi) diffRange(a, b, curA, midAHi, curB, midBHi, maxD, out);
    } else if (!myers(a, b, aLo, midAHi, bLo, midBHi, maxD, out)) {
      for (let i = aLo; i < midAHi; i++) out.push({ kind: "delete", line: a[i], a: i, b: bLo });
      for (let j = bLo; j < midBHi; j++) out.push({ kind: "insert", line: b[j], a: midAHi, b: j });
    }
  } else if (!myers(a, b, aLo, midAHi, bLo, midBHi, maxD, out)) {
    for (let i = aLo; i < midAHi; i++) out.push({ kind: "delete", line: a[i], a: i, b: bLo });
    for (let j = bLo; j < midBHi; j++) out.push({ kind: "insert", line: b[j], a: midAHi, b: j });
  }

  for (let t = tail; t > 0; t--) {
    out.push({ kind: "equal", line: a[aHi - t], a: aHi - t, b: bHi - t });
  }
  void headStartA;
}

/** The edit script turning `a` into `b`, line by line. */
export function diffLines(a: string[], b: string[]): DiffOp[] {
  const ops: DiffOp[] = [];
  diffRange(a, b, 0, a.length, 0, b.length, MAX_EDIT_DISTANCE, ops);
  return ops;
}

/** Group an edit script into hunks with `context` unchanged lines around each change. */
export function hunks(ops: DiffOp[], context = DEFAULT_CONTEXT_LINES): string[] {
  const changes: number[] = [];
  ops.forEach((op, i) => op.kind !== "equal" && changes.push(i));
  if (!changes.length) return [];
  const ranges: [number, number][] = [];
  for (const i of changes) {
    const lo = Math.max(0, i - context);
    const hi = Math.min(ops.length - 1, i + context);
    const last = ranges[ranges.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else ranges.push([lo, hi]);
  }
  return ranges.map(([lo, hi]) => {
    const slice = ops.slice(lo, hi + 1);
    const aCount = slice.filter((o) => o.kind !== "insert").length;
    const bCount = slice.filter((o) => o.kind !== "delete").length;
    const first = slice[0];
    // 1-based starts; an empty side starts at the line before it (the unified diff convention).
    const aStart = aCount ? first.a + 1 : first.a;
    const bStart = bCount ? first.b + 1 : first.b;
    const body = slice.map((o) => `${o.kind === "equal" ? " " : o.kind === "delete" ? "-" : "+"}${o.line}`);
    return [`@@ -${aStart},${aCount} +${bStart},${bCount} @@`, ...body].join("\n");
  });
}

/** Text cut to at most `max` characters, ending with a marker saying how much was left out. */
export function capText(text: string, max = MAX_SNAPSHOT_CHARS): string {
  if (text.length <= max) return text;
  const keep = Math.max(0, max - 40);
  return `${text.slice(0, keep)}\n…[${text.length - keep} more characters]`;
}

export interface UnifiedDiffOptions {
  contextLines?: number;
  maxChars?: number;
  title?: string;
  isNew?: boolean;
}

/** A write's change as a unified diff, with counts, and the text before and after (capped) for checkpoints. */
export function computeUnifiedDiff(path: string, beforeText: string, afterText: string, opts: UnifiedDiffOptions = {}): StepDiff {
  const before = String(beforeText ?? "");
  const after = String(afterText ?? "");
  const fileLines = (text: string) => {
    const lines = splitLines(text);
    if (lines.at(-1) === "") lines.pop();
    else if (lines.length) lines[lines.length - 1] += "\n\\ No newline at end of file";
    return lines;
  };
  const beforeLines = fileLines(before);
  const afterLines = fileLines(after);
  let complete = beforeLines.length <= MAX_LINES && afterLines.length <= MAX_LINES;
  const ops = diffLines(beforeLines.slice(0, MAX_LINES), afterLines.slice(0, MAX_LINES));
  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.kind === "insert") additions++;
    else if (op.kind === "delete") deletions++;
  }
  const context = Math.max(0, Math.floor(opts.contextLines ?? DEFAULT_CONTEXT_LINES));
  const maxChars = Math.max(200, Math.floor(opts.maxChars ?? DEFAULT_MAX_DIFF_CHARS));
  const header = [`--- ${opts.isNew ? "/dev/null" : `a/${path}`}`, `+++ b/${path}`];
  const lines = [...header, ...hunks(ops, context)].join("\n").split("\n");
  let unified = "";
  let used = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (used + line.length + 1 > maxChars) {
      complete = false;
      unified += `… diff truncated (${lines.length - i} more line${lines.length - i === 1 ? "" : "s"})`;
      break;
    }
    unified += `${line}\n`;
    used += line.length + 1;
  }
  return {
    path,
    ...(opts.title ? { title: opts.title } : {}),
    additions,
    deletions,
    complete,
    unified: unified.replace(/\n$/, ""),
    ...(opts.isNew ? { isNew: true } : {}),
    beforeText: capText(before),
    afterText: capText(after),
  };
}
