// "Tables that are easy to fill in" (labs): the Markdown table the caret is in, and the edit each button and Tab makes. Pure
// logic on the note's text. A cell's words are never changed: only rows, columns and the spaces around the words are.
import type { Edit } from "../insert/rules";

export type Align = "left" | "center" | "right" | null;
interface Span { from: number; to: number }
/** One written line: where it is in the note and where each cell's words are. */
interface Line { from: number; to: number; cells: Span[] }
export interface Table {
  from: number; to: number;
  /** What stands before every row, as the first one has it. */
  indent: string;
  /** The heading row, then the rows under it; the ruled line between them is not one of them. */
  rows: string[][];
  aligns: Align[];
  lines: Line[];
}
export interface Spot { table: Table; /** 0 is the heading row; the ruled line counts as the heading. */ row: number; col: number; onRule: boolean }
export type TableAct = "add-row" | "add-column" | "line-up" | "delete-row" | "delete-column";
/** How wide some text is drawn, in any unit. */
export type Measure = (text: string) => number;

const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
export const byLetters: Measure = (s) => [...s].length;

// Before the first letter there is nothing to look at: asked for -1, `lastIndexOf` looks at 0 and would find a line break there.
const lineStart = (text: string, at: number) => (at > 0 ? text.lastIndexOf("\n", at - 1) + 1 : 0);
const lineEnd = (text: string, at: number) => { const i = text.indexOf("\n", at); return i < 0 ? text.length : i; };

/** A line's cells, split as the preview splits them; for an empty cell, the place to write in it. */
function readLine(text: string, from: number, to: number): Line {
  let a = from, b = text[to - 1] === "\r" ? to - 1 : to;
  while (a < b && /\s/.test(text[a] ?? "")) a++;
  while (b > a && /\s/.test(text[b - 1] ?? "")) b--;
  if (text[a] === "|") a++;
  if (b > a && text[b - 1] === "|" && text[b - 2] !== "\\") b--;
  const cells: Span[] = [];
  for (let i = a, start = a; i <= b; i++) {
    if (i < b && !(text[i] === "|" && text[i - 1] !== "\\")) continue;
    let s = start, e = i;
    while (s < e && /\s/.test(text[s] ?? "")) s++;
    while (e > s && /\s/.test(text[e - 1] ?? "")) e--;
    if (s === e) s = e = Math.min(start + 1, i);
    cells.push({ from: s, to: e });
    start = i + 1;
  }
  return { from, to, cells };
}

const alignOf = (rule: string): Align => (rule.startsWith(":") ? (rule.endsWith(":") && rule.length > 1 ? "center" : "left") : rule.endsWith(":") ? "right" : null);

/** Whether the line at `at` is inside a block of code, where a table is only text. */
function inCode(text: string, at: number): boolean {
  let fence: string | null = null;
  for (const line of text.slice(0, at).split("\n")) {
    const m = line.match(FENCE), mark = m?.[1];
    if (!mark) continue;
    if (!fence) fence = mark;
    else if (mark[0] === fence[0] && mark.length >= fence.length && !(m?.[2] ?? "").trim()) fence = null;
  }
  return fence !== null;
}

/** The table `at` is in, and which cell; null outside one. Reads only the lines around the caret unless they hold a table. */
export function spotAt(text: string, at: number): Spot | null {
  const here = lineStart(text, at);
  const piped = (from: number) => { const l = text.slice(from, lineEnd(text, from)); return l.includes("|") && !!l.trim(); };
  if (!piped(here)) return null;
  let top = here;
  while (top > 0 && piped(lineStart(text, top - 1))) top = lineStart(text, top - 1);
  // A line with "|" can stand right above the heading row, so the first pair that makes a table is where it starts.
  const lines: Line[] = [];
  for (let from = top; ;) {
    const to = lineEnd(text, from), line = readLine(text, from, to);
    if (!text.slice(from, to).includes("|")) break;
    lines.push(line);
    if (to >= text.length) break;
    from = to + 1;
  }
  const start = lines.findIndex((l, i) => { const r = lines[i + 1]; return !!r && RULE.test(text.slice(r.from, r.to)) && r.cells.length === l.cells.length; });
  const head = lines[start], ruled = lines[start + 1];
  if (!head || !ruled || here < head.from || inCode(text, head.from)) return null;
  const own = lines.slice(start), last = own[own.length - 1] ?? ruled;
  const words = (l: Line) => l.cells.map((c) => text.slice(c.from, c.to));
  const n = own.findIndex((l) => l.from === here), line = own[n] ?? head;
  let col = line.cells.findIndex((_c, i) => { const next = line.cells[i + 1]; return !next || at < text.lastIndexOf("|", next.from - 1) + 1; });
  if (col < 0) col = 0;
  return {
    table: { from: head.from, to: last.to, indent: text.slice(head.from, head.to).match(/^\s*/)?.[0] ?? "", rows: own.filter((_l, i) => i !== 1).map(words), aligns: words(ruled).map(alignOf), lines: own },
    row: n <= 1 ? 0 : n - 1, col, onRule: n === 1,
  };
}

/** The words of the heading row: which table this is, while the text around it moves. */
export const tableName = (t: Table): string => (t.rows[0] ?? []).join("|");

const spaces = (n: number) => " ".repeat(Math.max(0, n));

/**
 * The table as text, and where each cell's words are in it. `lined` puts the lines between the cells under each other as they
 * are drawn, `measure` saying how wide text is: each cell is filled to the nearest space, and what is left over is made good
 * in the next one.
 */
export function drawTable(t: Pick<Table, "rows" | "aligns" | "indent">, lined: boolean, measure: Measure = byLetters): { text: string; cells: Span[][] } {
  const columns = t.aligns.length;
  const space = measure(" ") || 1, dash = measure("-") || 1;
  const wide = t.aligns.map((_a, c) => (lined ? Math.max(3 * dash, ...t.rows.map((r) => (r[c] ? measure(r[c]) : 0))) : 0));
  const out: string[] = [], cells: Span[][] = [];
  let at = 0;
  const put = (line: string) => { out.push(line); at += line.length + 1; };
  const row = (words: readonly string[]) => {
    let line = `${t.indent}|`, drawn = 0, wanted = 0;
    const spans: Span[] = [];
    for (let c = 0; c < Math.max(columns, words.length); c++) {
      const word = words[c] ?? "", room = wide[c];
      let left = 0, right = 0;
      if (lined && room !== undefined) {
        const own = word ? measure(word) : 0;
        wanted += room;
        const fill = Math.max(0, Math.round((wanted - drawn - own) / space));
        drawn += own + fill * space;
        left = t.aligns[c] === "right" ? fill : t.aligns[c] === "center" ? Math.floor(fill / 2) : 0;
        right = fill - left;
      }
      // An empty cell is written in at its start, so its place comes before the filling.
      const from = at + line.length + 1 + (word ? left : 0);
      spans.push({ from, to: from + word.length });
      line += ` ${spaces(left)}${word}${spaces(right)} |`;
    }
    cells.push(spans);
    put(line);
  };
  const rule = () => {
    let line = `${t.indent}|`, drawn = 0, wanted = 0;
    t.aligns.forEach((a, c) => {
      const marks = (a === "left" || a === "center" ? 1 : 0) + (a === "right" || a === "center" ? 1 : 0), colon = marks * measure(":");
      let dashes = 3 - (lined ? marks : 0), fill = 0;
      if (lined) {
        wanted += wide[c] ?? 0;
        dashes = Math.max(1, Math.floor((wanted - drawn - colon) / dash + 0.01));
        fill = Math.max(0, Math.round((wanted - drawn - colon - dashes * dash) / space));
        drawn += colon + dashes * dash + fill * space;
      }
      line += ` ${a === "left" || a === "center" ? ":" : ""}${"-".repeat(dashes)}${a === "right" || a === "center" ? ":" : ""}${spaces(fill)} |`;
    });
    put(line);
  };
  t.rows.forEach((r, i) => { row(r); if (i === 0) rule(); });
  return { text: out.join("\n"), cells };
}

/** Whether the person keeps this table's columns lined up: some words have more than one space before the next line. */
const isLined = (text: string, t: Table) => /[^|\s] {2,}\||\| {2,}[^|\s]/.test(text.slice(t.from, t.to));

/** The new table in place of the old one, changing only the part that differs, with `sel` selected. */
function swap(text: string, t: Table, made: string, sel: Span): Edit {
  const old = text.slice(t.from, t.to);
  let a = 0, b = 0;
  const most = Math.min(old.length, made.length);
  while (a < most && old[a] === made[a]) a++;
  while (b < most - a && old[old.length - 1 - b] === made[made.length - 1 - b]) b++;
  // Taking text away still puts something in, since that is what a text box can undo.
  if (a + b === made.length && a > 0) a--;
  return { from: t.from + a, to: t.to - b, insert: made.slice(a, made.length - b), selFrom: t.from + sel.from, selTo: t.from + sel.to };
}

const cellIn = (cells: Span[][], row: number, col: number): Span => { const r = cells[row] ?? cells[0] ?? []; return r[Math.min(col, r.length - 1)] ?? { from: 0, to: 0 }; };

/** Whether `act` can be done where the caret is: the heading row and the last column are what make it a table. */
export const can = (act: TableAct, s: Spot): boolean => (act === "delete-row" ? s.row > 0 : act === "delete-column" ? s.table.aligns.length > 1 && s.col < s.table.aligns.length : true);

/** The edit for `act` at the caret `at`, or null when it cannot be done or changes nothing. */
export function editFor(act: TableAct, text: string, at: number, s: Spot, measure?: Measure): Edit | null {
  if (!can(act, s)) return null;
  const { table: t, row, col } = s;
  const rows = t.rows.map((r) => Array.from({ length: Math.max(r.length, t.aligns.length) }, (_x, c) => r[c] ?? "")), aligns = [...t.aligns];
  let next = { row, col };
  if (act === "add-row") { rows.splice(row + 1, 0, aligns.map(() => "")); next = { row: row + 1, col: 0 }; }
  else if (act === "add-column") {
    const c = Math.min(col, aligns.length - 1) + 1;
    rows.forEach((r, i) => { r.splice(c, 0, i ? "" : `Column ${aligns.length + 1}`); });
    aligns.splice(c, 0, null);
    next = { row: 0, col: c };
  } else if (act === "delete-row") { rows.splice(row, 1); next = { row: Math.min(row, rows.length - 1), col }; }
  else if (act === "delete-column") { for (const r of rows) r.splice(col, 1); aligns.splice(col, 1); next = { row, col: Math.min(col, aligns.length - 1) }; }
  const made = drawTable({ rows, aligns, indent: t.indent }, act === "line-up" || isLined(text, t), measure);
  let sel = cellIn(made.cells, next.row, next.col);
  if (act === "line-up") {
    // The caret stays at the same letter of the same cell.
    const was = t.lines[row ? row + 1 : 0]?.cells[col], into = was && !s.onRule ? Math.max(0, Math.min(at - was.from, sel.to - sel.from)) : 0;
    sel = { from: sel.from + into, to: sel.from + into };
    if (made.text === text.slice(t.from, t.to)) return null;
  } else if (act !== "add-column") sel = act === "add-row" ? sel : { from: sel.to, to: sel.to };
  return swap(text, t, made.text, sel);
}

/** Where Tab (or Shift+Tab) goes: a cell to select; "add" past the last one; null before the first. */
export function step(s: Spot, back: boolean): { row: number; col: number; at: Span } | "add" | null {
  const { table: t } = s, columns = t.aligns.length;
  let { row, col } = s;
  if (s.onRule) { if (back) col = columns - 1; else { row = 1; col = 0; } }
  else if (back) { if (--col < 0) { row--; col = columns - 1; } }
  else if (++col >= columns) { row++; col = 0; }
  if (row < 0) return null;
  const line = t.lines[row ? row + 1 : 0];
  if (!line) return "add";
  // A row written with fewer cells than the heading: its last cell stands for the missing ones going back; going on, the next row.
  const cell = line.cells[col];
  if (cell) return { row, col, at: cell };
  if (back) { const last = line.cells.length - 1, span = line.cells[last]; return span ? { row, col: last, at: span } : null; }
  const under = t.lines[row + 2]?.cells[0];
  return row > 0 && under ? { row: row + 1, col: 0, at: under } : "add";
}
