// Labs: Only the lines that match. One command's output as numbered lines, and which of them a filter leaves. Pure: no DOM, no
// SDK, no xterm (OutputFilterPanel.tsx draws it, sessionLog.ts says where the output is).
import type { Rows, Span } from "./cmdLog";

/** The newest rows of an output that are read; the panel says so when there were more. */
export const FILTER_ROWS = 20_000;
/** A line is matched in its first part only: some programs print a whole file on one. */
export const LINE_MATCH_MAX = 10_000;
/** A slow expression stops here, and the panel says how far it got. */
export const FILTER_MS = 300;

export interface OutputLines {
  lines: string[];
  /** Row in the terminal's buffer where each line starts, when it was read. */
  rows: number[];
  /** Number of the first line, counted from the start of what is left of the output. */
  first: number;
  /** Older lines were left out here (`FILTER_ROWS`), or are no longer in the terminal. */
  capped: boolean;
  cut: boolean;
}

/** The lines a program printed, with where each one is: rows that only wrapped are one line. Blank lines at the end are dropped. */
export function readNumbered(buf: Rows, s: Span, max = FILTER_ROWS): OutputLines {
  let from = Math.max(s.from, s.to - max + (s.endCol > 0 ? 1 : 0));
  while (from > s.from && buf.getLine(from)?.isWrapped) from--;
  let first = 1;
  for (let i = s.from; i < from; i++) if (i === s.from || !buf.getLine(i)?.isWrapped) first++;
  const lines: string[] = [], rows: number[] = [];
  for (let i = from; i <= s.to; i++) {
    if (i === s.to && s.endCol <= 0) break;
    const row = buf.getLine(i);
    if (!row) continue;
    const text = i === s.to && Number.isFinite(s.endCol) ? row.translateToString(false, 0, s.endCol) : row.translateToString(!buf.getLine(i + 1)?.isWrapped);
    if (row.isWrapped && lines.length) lines[lines.length - 1] += text; else { lines.push(text); rows.push(i); }
  }
  for (let i = 0; i < lines.length; i++) lines[i] = lines[i]?.replace(/\s+$/, "") ?? "";
  while (lines.length && !lines[lines.length - 1]) { lines.pop(); rows.pop(); }
  return { lines, rows, first, capped: from > s.from, cut: s.cut };
}

export type Around = 0 | 2 | 5;
export interface Filter { query: string; regex: boolean; hide: boolean; around: Around }
export const NO_FILTER: Filter = { query: "", regex: false, hide: false, around: 0 };

/** The expression to look with: null when nothing is asked, `undefined` when it is not a valid one. Capital letters never matter. */
export function pattern(f: Pick<Filter, "query" | "regex">): RegExp | null | undefined {
  if (!f.query) return null;
  try { return new RegExp(f.regex ? f.query : f.query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "gi"); } catch { return undefined; }
}

/** Where a line matches, for marking. Matches of nothing (`x*`) mark nothing. */
export function matches(re: RegExp | null, line: string, max = LINE_MATCH_MAX): [number, number][] {
  if (!re) return [];
  const out: [number, number][] = [];
  re.lastIndex = 0;
  const text = line.slice(0, max);
  for (let m = re.exec(text); m && out.length < 200; m = re.exec(text)) {
    if (m[0]) out.push([m.index, m.index + m[0].length]); else re.lastIndex++;
  }
  return out;
}

export interface ShownLine {
  /** Index into the lines. */
  i: number;
  /** Matched by the filter; false for one that is only around such a line. */
  hit: boolean;
  /** Lines were left out just before it (only said when lines around are shown). */
  gap: boolean;
}

export interface Filtered {
  rows: ShownLine[];
  hits: number;
  /** How many lines were looked at before a slow expression was stopped; null: all of them. */
  stopped: number | null;
}

export function filterLines(lines: readonly string[], re: RegExp | null, f: Pick<Filter, "hide" | "around">, clock: () => number = () => performance.now(), ms = FILTER_MS): Filtered {
  if (!re) return { rows: lines.map((_, i) => ({ i, hit: true, gap: false })), hits: lines.length, stopped: null };
  const rows: ShownLine[] = [], until = clock() + ms;
  const around = f.hide ? 0 : f.around;
  let hits = 0, next = 0, owed = 0;
  for (let i = 0; i < lines.length; i++) {
    if ((i & 15) === 15 && clock() > until) return { rows, hits, stopped: i };
    re.lastIndex = 0;
    if (re.test((lines[i] ?? "").slice(0, LINE_MATCH_MAX)) !== f.hide) {
      const from = Math.max(next, i - around);
      for (let j = from; j <= i; j++) rows.push({ i: j, hit: j === i, gap: around > 0 && j === from && from > next && rows.length > 0 });
      hits++; next = i + 1; owed = around;
    } else if (owed > 0) { rows.push({ i, hit: false, gap: false }); next = i + 1; owed--; }
  }
  return { rows, hits, stopped: null };
}

/** The part of a list that is drawn: the rows in sight and a few more at each end. */
export function windowOf(count: number, top: number, height: number, row: number, extra = 12): { from: number; to: number } {
  const from = Math.max(0, Math.min(count, Math.floor(top / row)) - extra);
  return { from, to: Math.min(count, Math.ceil((top + height) / row) + extra) };
}

/**
 * How to show a line of the terminal beside a panel that covers `covered` of its `rows`: the line to scroll to and the half the
 * panel lies over. `hide`: the pane is too small, or the output too short, to see both.
 */
export function placeLine(line: number, base: number, rows: number, covered: number): { top: number; panel: "bottom" | "top" | "hide" } {
  const free = rows - covered, clamp = (n: number) => Math.max(0, Math.min(base, n)), lead = Math.floor(free / 3);
  if (free >= 4) {
    const a = clamp(line - lead);
    if (line - a < free) return { top: a, panel: "bottom" };
    const b = clamp(line - covered - lead);
    if (line - b >= covered && line - b < rows) return { top: b, panel: "top" };
  }
  return { top: clamp(line - Math.floor(rows / 3)), panel: "hide" };
}
