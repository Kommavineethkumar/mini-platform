// The sums behind the grid (Grid.tsx), with nothing of the page in them: which cells are in view, how wide a column wants to
// be, and how a very tall table fits in the height a browser will draw.
import type { Column, Sheet } from "../types";

export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

export const MIN_W = 56, MAX_W = 320, WIDE_W = 560;

/** The tallest box the grid asks a browser for. WebKit and Chrome stop near 33 million px, Firefox near 17 million. */
export const TALLEST = 15_000_000;

/**
 * Where a table taller than TALLEST is scrolled to. The box is as tall as is allowed; `off` is how much further down the
 * table is than the box says. A small step (a wheel, a key) moves the table by just that step, so rows never jump under
 * the pointer; a long one (the scroll bar's thumb) goes to the same share of the table as of the box.
 */
export interface Tall { top: number; off: number }
export function tallScroll(was: Tall, top: number, view: number, real: number, most = TALLEST): Tall {
  if (real <= most) return { top, off: 0 };
  const end = most - view, last = real - view;
  if (top <= 0) return { top, off: 0 };
  if (top >= end) return { top, off: last - end };
  const step = top - was.top;
  const at = Math.abs(step) <= view ? was.top + was.off + step : (top / end) * last;
  // Never past an end of the table while the box still has some way to go.
  return { top, off: clamp(at, 0, last) - top };
}
/** Where to put the box so that `at` px down the table is at the top of the view. */
export function tallPlace(at: number, view: number, real: number, most = TALLEST): Tall {
  if (real <= most) return { top: at, off: 0 };
  const last = real - view, end = most - view, want = clamp(at, 0, last), top = Math.round((want / last) * end);
  return { top, off: want - top };
}

/** Left edges: `edges[c]` is where column c starts, and the last entry is the width of them all. */
export function edgesOf(widths: readonly number[]): number[] {
  const out = [0];
  for (let i = 0, x = 0; i < widths.length; i++) { x += widths[i] ?? 0; out.push(x); }
  return out;
}
/** The column that holds `x`: the last one that starts at or before it. */
export function colAt(edges: readonly number[], x: number): number {
  let lo = 0, hi = Math.max(0, edges.length - 2);
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((edges[mid] ?? 0) <= x) lo = mid; else hi = mid - 1; }
  return lo;
}

/** A cell's text on one line. Long ones are cut: nobody reads a page in a cell, and each one costs a layout. */
export const oneLine = (text: string, most = 300): string => {
  const cut = text.length > most ? `${text.slice(0, most)}…` : text;
  return /[\r\n\t]/.test(cut) ? cut.replace(/\s*[\r\n]+\s*/g, " ↵ ").replaceAll("\t", " ") : cut;
};

/** The rows looked at to judge a column: the first ones, and some from all over the sheet, where numbers have grown. */
export function sampleRows(rows: number, near = 120, far = 60): number[] {
  if (rows <= near + far) return Array.from({ length: rows }, (_, i) => i);
  const step = (rows - near - 1) / (far - 1);
  return [...Array.from({ length: near }, (_, i) => i), ...Array.from({ length: far }, (_, i) => Math.round(near + i * step))];
}

export interface Pen { cell(text: string): number; head(text: string): number }

/** What figures are written with. Where digits all have one width, a font may give these signs that width too, and a canvas never does. */
export const FIGURE_SIGNS = [..."0-\u2212\u2013+.,:/ ()"];
/** The width a canvas measured for `text`, as the page draws it: `wider` says how much more room a digit (as 0) and each sign take there. */
export function drawnWidth(text: string, measured: number, wider: ReadonlyMap<string, number>): number {
  let w = measured;
  for (const ch of text) w += wider.get(ch >= "0" && ch <= "9" ? "0" : ch) ?? 0;
  return w;
}

/** How wide a column wants to be to show what it holds, before any limit. Digits are measured as 0, which is how they are drawn. */
export function wantWidth(sheet: Sheet, col: number, pen: Pen, rows: readonly number[] = sampleRows(sheet.rows)): number {
  let long: string[] = [];
  const cut = (n: number): void => { long = long.sort((a, b) => b.length - a.length).slice(0, n); };
  for (const r of rows) {
    const text = sheet.text(r, col);
    if (text) long.push(oneLine(text, 90));
    if (long.length > 60) cut(6);
  }
  cut(6);
  const cell = long.reduce((w, t) => Math.max(w, pen.cell(t.replace(/[-\d]/g, "0"))), 0); // Among figures of one width a hyphen is as wide as a figure too: without it a date and its time lost their end.
  // Beside its name a heading keeps room for the arrow and the menu button, so that neither ever covers the name.
  return Math.ceil(Math.max(cell + 26, Math.min(pen.head(sheet.columns[col]?.name ?? ""), 200) + 52));
}

/**
 * The width of every column in a pane this wide. Each gets what it wants up to a limit; if that leaves the pane partly
 * empty, columns whose text is cut share what is left, for that is where it does some good.
 */
export function fitWidths(want: readonly number[], hand: readonly (number | undefined)[], pane: number): number[] {
  const most = pane ? clamp(pane * 0.62, 150, MAX_W) : MAX_W;
  const out = want.map((w, c) => hand[c] ?? Math.round(clamp(w, MIN_W, most)));
  let spare = pane - out.reduce((a, b) => a + b, 0);
  for (let turn = 0; turn < 4 && spare > 8; turn++) {
    const short = out.flatMap((w, c) => (hand[c] === undefined && w < Math.min(want[c] ?? 0, WIDE_W) ? [c] : []));
    if (!short.length) break;
    const each = Math.floor(spare / short.length);
    if (!each) break;
    for (const c of short) { const more = Math.min(each, Math.round(Math.min(want[c] ?? 0, WIDE_W)) - (out[c] ?? 0)); out[c] = (out[c] ?? 0) + more; spare -= more; }
  }
  return out;
}

/** How sorting this column up or down is put into words. */
export function sortWords(column: Pick<Column, "kind"> | undefined, down: boolean): string {
  if (column?.kind === "number") return down ? "Largest first" : "Smallest first";
  if (column?.kind === "date") return down ? "Newest first" : "Oldest first";
  if (column?.kind === "yesno") return down ? "Yes first" : "No first";
  return down ? "Z to A" : "A to Z";
}

/** The found words as one pattern, or null when there is nothing to mark. */
export function wordsPattern(words: string | undefined): RegExp | null {
  const all = [...new Set((words ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length).slice(0, 12);
  return all.length ? new RegExp(`(${all.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu") : null;
}

const safe = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
/** Cells as other programs take them: tabs and lines (a cell that holds either is quoted), and a plain HTML table. */
export function forms(lines: readonly (readonly string[])[], heading = false): { text: string; html: string } {
  const cell = (s: string): string => (/[\t\r\n"]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const row = (line: readonly string[], tag: string): string => `<tr>${line.map((s) => `<${tag}>${safe(s).replace(/\r?\n/g, "<br>")}</${tag}>`).join("")}</tr>`;
  return { text: lines.map((l) => l.map(cell).join("\t")).join("\n"), html: `<table>${lines.map((l, i) => row(l, heading && i === 0 ? "th" : "td")).join("")}</table>` };
}
/** Whether the quote at `at` goes round the whole cell. One that never closes, or closes in the middle as in "Big" Tom, is a character like any other. */
function closes(body: string, at: number, between: string): boolean {
  let q = body.indexOf('"', at + 1);
  while (q >= 0 && body[q + 1] === '"') q = body.indexOf('"', q + 2);
  return q >= 0 && (q + 1 === body.length || body[q + 1] === between || body[q + 1] === "\n");
}
/** The first cells of what was pasted: tabs (or `between`) between cells, lines between rows, quotes round a cell that holds either. */
export function pasted(text: string, most = 200_000, between = "\t"): string[][] {
  const out: string[][] = [[]];
  let cell = "", quoted = false, count = 0;
  const end = (): void => { out[out.length - 1]?.push(cell); cell = ""; count++; };
  const body = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < body.length && count < most; i++) {
    const ch = body[i] as string;
    if (quoted) { if (ch !== '"') cell += ch; else if (body[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"' && !cell && closes(body, i, between)) quoted = true;
    else if (ch === between) end();
    else if (ch === "\n") { end(); out.push([]); }
    else cell += ch;
  }
  if (count < most) end();
  return out.filter((l) => l.length);
}
