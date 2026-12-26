// A Markdown table as rows and columns: read from its lines, changed, and written back with its columns in line. What is a
// table is what the preview draws as one (markdown.ts). No CodeMirror here.
import { rowCells, TABLE_SEP } from "../markdown";

export type Align = "" | "left" | "center" | "right";
/** `lead`: what stands before each line (a quote's marks, an item's spaces). `rows[0]` is the heading row. */
export interface Table { lead: string; rows: string[][]; align: Align[] }
/** A cell: the row from 0, the heading row being 0, and the column. */
export interface Cell { row: number; col: number }

const LEAD = /^(?:[ \t]|>)*/;
const leadOf = (line: string): string => LEAD.exec(line)?.[0] ?? "";
const bare = (line: string): string => line.slice(leadOf(line).length);
const piped = (line: string | undefined): line is string => !!line?.includes("|") && bare(line).trim() !== "";

/** The first and last line of the table that line `at` is in, or null. `line` gives a line's text, undefined past the ends and in code. */
export function tableLines(line: (n: number) => string | undefined, at: number): { from: number; to: number } | null {
  if (!piped(line(at))) return null;
  let top = at;
  while (piped(line(top - 1)) && at - top < 5_000) top--;
  for (let i = top; i <= at; i++) {
    const head = line(i), sep = line(i + 1);
    if (!piped(head) || sep === undefined || !sep.includes("-") || !TABLE_SEP.test(bare(sep)) || rowCells(bare(sep)).length !== rowCells(bare(head)).length) continue;
    let to = i + 1;
    while (piped(line(to + 1)) && to - i < 5_000) to++;
    return at <= to ? { from: i, to } : null;
  }
  return null;
}

export function readTable(lines: readonly string[]): Table {
  const [head = "", sep = "", ...body] = lines, first = rowCells(bare(head)), under = body.map((l) => rowCells(bare(l)));
  // A row with more cells than the heading row: the preview leaves them out, and here they get a column rather than be lost.
  const n = Math.max(first.length, ...under.map((r) => r.length));
  const signs = rowCells(bare(sep)), align = Array.from({ length: n }, (_, i): Align => { const c = signs[i] ?? ""; return c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : c.startsWith(":") ? "left" : ""; });
  const rows = [first, ...under].map((r) => Array.from({ length: n }, (_, i) => r[i] ?? ""));
  return { lead: leadOf(head), rows, align };
}

/** Letters that take two places in a fixed-width type, and marks that take none. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u;
export function widthOf(text: string): number {
  let n = 0;
  for (const c of text) n += /\p{Mn}|\p{Cf}/u.test(c) ? 0 : WIDE.test(c) ? 2 : 1;
  return n;
}
/** A column is never drawn wider than this: one long cell would push every other row off the page. */
const WIDEST = 48;

const pad = (text: string, width: number, align: Align): string => {
  const room = Math.max(0, width - widthOf(text)), before = align === "right" ? room : align === "center" ? Math.floor(room / 2) : 0;
  return " ".repeat(before) + text + " ".repeat(room - before);
};

export function writeTable(table: Table): string[] {
  const t = { ...table, rows: table.rows.map((r) => r.map((c) => c.replace(/\|/g, "\\|"))) };
  const wide = t.align.map((_, i) => Math.min(WIDEST, Math.max(3, ...t.rows.map((r) => widthOf(r[i] ?? "")))));
  const line = (cells: string[]) => `${t.lead}| ${cells.join(" | ")} |`;
  const [head = [], ...body] = t.rows.map((r) => line(t.align.map((a, i) => pad(r[i] ?? "", wide[i] ?? 3, a))));
  const sep = line(t.align.map((a, i) => { const n = wide[i] ?? 3; return a === "center" ? `:${"-".repeat(n - 2)}:` : a === "right" ? `${"-".repeat(n - 1)}:` : a === "left" ? `:${"-".repeat(n - 1)}` : "-".repeat(n); }));
  return [String(head), sep, ...body.map(String)];
}

/** Where the pipes of a line are, but for the ones written as `\|`. */
function pipes(line: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < line.length; i++) { if (line[i] === "\\") i++; else if (line[i] === "|") out.push(i); }
  return out;
}
/** Where a cell's words are in its line: from and to, the spaces around them left out. */
export function cellSpan(line: string, col: number): { from: number; to: number } {
  const lead = leadOf(line).length, all = pipes(line), open = all[0] === lead, start = open ? all[col] : col ? all[col - 1] : lead - 1, end = all[open ? col + 1 : col] ?? line.length;
  let from = (start ?? line.length - 1) + 1, to = Math.max(from, end);
  while (to > from && line[to - 1] === " ") to--;
  while (from < to && line[from] === " ") from++;
  // An empty cell: a space in from its edge, where its words go.
  if (from === to) from = to = Math.min(end, (start ?? line.length - 1) + 2);
  return { from, to };
}
/** Which column the place `ch` of a line is in. */
export function columnAt(line: string, ch: number, columns: number): number {
  const all = pipes(line), before = all.filter((p) => p < ch).length;
  return Math.max(0, Math.min(columns - 1, all[0] === leadOf(line).length ? before - 1 : before));
}

export type TableStep =
  | "tidy" | "remove"
  | "rowAbove" | "rowBelow" | "rowUp" | "rowDown" | "rowRemove"
  | "colBefore" | "colAfter" | "colLeft" | "colRight" | "colRemove"
  | "alignNone" | "alignLeft" | "alignCenter" | "alignRight";

/** Whether a step can be taken from this cell. */
export function canStep(step: TableStep, at: Cell, rows: number, cols: number): boolean {
  switch (step) {
    case "rowAbove": case "rowRemove": return at.row > 0;
    case "rowUp": return at.row > 1;
    case "rowDown": return at.row > 0 && at.row < rows - 1;
    case "colLeft": return at.col > 0;
    case "colRight": return at.col < cols - 1;
    default: return true;
  }
}

const swap = <T,>(list: readonly T[], a: number, b: number): T[] => { const out = [...list], x = out[a] as T; out[a] = out[b] as T; out[b] = x; return out; };
const put = <T,>(list: readonly T[], at: number, x: T): T[] => [...list.slice(0, at), x, ...list.slice(at)];
const less = <T,>(list: readonly T[], at: number): T[] => list.filter((_, i) => i !== at);

/** The table after a step, and the cell to be in; null when nothing of it is left. */
export function stepTable(t: Table, at: Cell, step: TableStep): { table: Table; at: Cell } | null {
  const { rows, align } = t, { row, col } = at, empty = () => align.map(() => "");
  if (!canStep(step, at, rows.length, align.length)) return { table: t, at };
  const cols = (f: <T>(list: readonly T[], blank: T) => T[], to: number) => ({ table: { ...t, rows: rows.map((r) => f(r, "")), align: f<Align>(align, "") }, at: { row, col: to } });
  const aligned = (a: Align) => ({ table: { ...t, align: align.map((x, i) => (i === col ? a : x)) }, at });
  switch (step) {
    case "tidy": return { table: t, at };
    case "remove": return null;
    case "rowAbove": return { table: { ...t, rows: put(rows, row, empty()) }, at };
    case "rowBelow": return { table: { ...t, rows: put(rows, row + 1, empty()) }, at: { row: row + 1, col } };
    case "rowUp": return { table: { ...t, rows: swap(rows, row, row - 1) }, at: { row: row - 1, col } };
    case "rowDown": return { table: { ...t, rows: swap(rows, row, row + 1) }, at: { row: row + 1, col } };
    case "rowRemove": return { table: { ...t, rows: less(rows, row) }, at: { row: Math.min(row, rows.length - 2), col } };
    case "colBefore": return cols((l, blank) => put(l, col, blank), col);
    case "colAfter": return cols((l, blank) => put(l, col + 1, blank), col + 1);
    case "colLeft": return cols((l) => swap(l, col, col - 1), col - 1);
    case "colRight": return cols((l) => swap(l, col, col + 1), col + 1);
    case "colRemove": return align.length < 2 ? null : cols((l) => less(l, col), Math.min(col, align.length - 2));
    case "alignNone": return aligned("");
    case "alignLeft": return aligned("left");
    case "alignCenter": return aligned("center");
    case "alignRight": return aligned("right");
  }
}

export const newTable = (cols: number, body: number, lead = ""): Table => ({ lead, align: Array.from({ length: cols }, () => ""), rows: Array.from({ length: body + 1 }, () => Array.from({ length: cols }, () => "")) });
