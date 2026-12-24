// Make a table from these files (Labs): which words belong to which label. A value stands after its label, to the right of it, or under it;
// a label that has another label beside it (a row of headings) has its value under it. Pure.
import { LABELS, type LabelName } from "./labels";
import { fold, placeOf, type Cell, type Line, type Paper, type Place } from "./paper";

export interface Seen extends Line { folded: string[] }
export interface Spot { line: Seen; at: number; cell: Cell; /** The letters of the cell that count. */ from: number; to: number }
export interface Hit<N extends LabelName = LabelName> { from: number; to: number; name: N }

export const look = (paper: Paper): Seen[] => paper.lines.map((line) => ({ ...line, folded: line.cells.map((c) => fold(c.text)) }));

/** The first label in a cell from letter `after` on: the one that starts first, and of those the longest. */
export function labelIn<N extends LabelName>(folded: string, names: readonly N[], after = 0): Hit<N> | undefined {
  let best: Hit<N> | undefined;
  const text = after ? " ".repeat(after) + folded.slice(after) : folded;
  for (const name of names) {
    const m = LABELS[name].exec(text);
    if (m && (!best || m.index < best.from || (m.index === best.from && m[0].length > best.to - best.from))) best = { from: m.index, to: m.index + m[0].length, name };
  }
  return best;
}
const ALL = Object.keys(LABELS) as LabelName[];
/** A cell that is a label and nothing else: "Invoice date", "Ship to:". */
export function isLabel(folded: string): boolean {
  if (/[:：]$/.test(folded) && folded.length < 40) return true;
  if (folded.length > 34 || /\d{3}/.test(folded)) return false;
  const hit = labelIn(folded, ALL);
  return !!hit && hit.from === 0 && /^[\s:.()%\d-]*$/.test(folded.slice(hit.to).replace(/\((?:eur|gbp|usd|inr|chf)\)/, ""));
}

const overlap = (a: Cell, b: Cell) => Math.min(a.end, b.end) - Math.max(a.x, b.x);
/** The cell under one, no further than two lines of text away, that shares its column. */
export function under(lines: readonly Seen[], index: number, cell: Cell, most = 2): { line: Seen; at: number; index: number } | undefined {
  const start = lines[index];
  if (!start) return undefined;
  for (let i = index + 1, tried = 0; i < lines.length && tried < most; i++) {
    const line = lines[i];
    if (!line || line.page !== start.page || line.base - start.base > Math.max(cell.h, line.h) * (most > 2 ? most * 1.9 : 3.1)) return undefined;
    let at = -1, best = 0;
    for (const [k, c] of line.cells.entries()) { const o = overlap(cell, c); if (o > best) { best = o; at = k; } }
    // A row as wide as the headings: each value belongs to the heading in its place, though one is set left and the other right.
    if (at < 0 && i === index + 1 && start.cells.length > 1 && line.cells.length === start.cells.length) at = start.cells.indexOf(cell);
    // The words of another column do not count as a line between.
    if (at >= 0) return { line, at, index: i };
    if (line.base > start.base + cell.h * 0.8) tried++;
  }
  return undefined;
}

export interface Taken<T> { value: T; spot: Spot; way: "same" | "right" | "under" }
/** What `read` finds for the label that ends at letter `to` of cell `at`: after it, to the right of it, or under it. */
export function valueFor<T>(lines: readonly Seen[], index: number, at: number, to: number, read: (text: string, way: Taken<T>["way"]) => { value: T; from: number; to: number } | undefined, stops: (folded: string) => boolean = isLabel): Taken<T> | undefined {
  const line = lines[index], cell = line?.cells[at];
  if (!line || !cell) return undefined;
  const taken = (l: Seen, k: number, offset: number, way: Taken<T>["way"]): Taken<T> | undefined => {
    const c = l.cells[k], got = c && read(c.text.slice(offset), way);
    return c && got ? { value: got.value, way, spot: { line: l, at: k, cell: c, from: offset + got.from, to: offset + got.to } } : undefined;
  };
  const same = taken(line, at, to, "same");
  if (same) return same;
  // A label with words of its own after it is a sentence, and its value is not somewhere else on the page.
  if (cell.text.slice(to).replace(/\([^)]*\)|[\s:.%\d-]/g, "").length > 14) return undefined;
  const next = line.cells[at + 1], below = () => { const u = under(lines, index, cell); const words = u?.line.folded[u.at] ?? ""; /* "Phone: 0117" below has a label of its own. */ return u && !stops(words) && !/^[a-z][^:\d]{1,30}:\s/.test(words) ? taken(u.line, u.at, 0, "under") : undefined; };
  if (next && !stops(line.folded[at + 1] ?? "")) {
    const right = taken(line, at + 1, 0, "right"), far = next.x - cell.end > cell.h * 7;
    if (right && far) { const u = below(); if (u && Math.abs(u.spot.cell.x - cell.x) < cell.h * 0.4 && u.spot.line.base - line.base < cell.h * 2.2) return u; }
    if (right) return right;
  }
  return below();
}

export const placeAt = (paper: Paper, { line, cell, from, to }: Spot): Place => placeOf(paper, line, cell, from, to);
/** The line a value was read from, short enough to keep and to show. */
export const lineOf = ({ line }: Spot): string => (line.text.length > 140 ? `${line.text.slice(0, 139)}…` : line.text);
