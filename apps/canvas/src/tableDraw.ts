// How a table (table.ts) looks, once for everybody who draws it: the board and a PNG (render.ts), an SVG (exportSvg.ts) and a slide
// (exportSlides.ts) all paint the same few parts, worked out here in the shape's own box. Colours are names of the theme until the
// moment something paints them.
import type { BoxShape, Fill, Rect } from "./model";
import type { Palette } from "./render";
import { CELL_LINE, CELL_PAD, cellFill, layoutOf, tableOf, TITLE_H, type CellAlign, type Table } from "./table";
import { runsLeftward } from "./textLayout";

/** How round a table's corners are. */
export const TABLE_ROUND = 8;

export interface TableWords { text: string; /** Where the line starts, stands in the middle or ends, by `align`; `y` is the middle of the line. */ x: number; y: number; align: CellAlign; px: number; bold: boolean; /** The room it has across; `cut`: past it the words end in "…". */ room: number; cut?: true }
export interface TableParts {
  /** Coloured cells under the lines. */
  fills: readonly { rect: Rect; fill: Fill }[];
  /** The lines between cells, and those a little stronger: under the name, under the headings. */
  lines: readonly { x1: number; y1: number; x2: number; y2: number; strong: boolean }[];
  words: readonly TableWords[];
  w: number; h: number;
}

const made = new WeakMap<Table, Map<string, TableParts>>();
/** The parts of a table, back to front; null for a shape that is not one that reads. */
export function tableParts(s: BoxShape): TableParts | null {
  const t = tableOf(s);
  if (!t) return null;
  const name = s.text?.trim().replace(/\s+/g, " ") ?? "", l = layoutOf(s, t), key = `${l.px}|${s.fill}|${name}`, mine = made.get(t) ?? new Map<string, TableParts>();
  const had = mine.get(key);
  if (had) return had;
  const fills: { rect: Rect; fill: Fill }[] = [], lines: { x1: number; y1: number; x2: number; y2: number; strong: boolean }[] = [], words: TableWords[] = [];
  const rect = (c: number, r: number): Rect => ({ x: l.xs[c]!, y: l.ys[r]!, w: l.xs[c + 1]! - l.xs[c]!, h: l.ys[r + 1]! - l.ys[r]! });
  if (t.head && s.fill !== "none") fills.push({ rect: { x: 0, y: l.ys[0]!, w: l.w, h: l.ys[1]! - l.ys[0]! }, fill: s.fill });
  if (t.side && s.fill !== "none") { const from = l.ys[t.head ? 1 : 0]!; if (l.h > from) fills.push({ rect: { x: 0, y: from, w: l.xs[1]!, h: l.h - from }, fill: s.fill }); }
  t.rows.forEach((row, r) => {
    if (r) lines.push({ x1: 0, y1: l.ys[r]!, x2: l.w, y2: l.ys[r]!, strong: r === 1 && t.head });
    t.cols.forEach((col, c) => {
      const own = cellFill(t, row.id, col.id), b = rect(c, r), said = l.lines(r, c);
      if (own) fills.push({ rect: b, fill: own });
      const step = l.px * CELL_LINE, bold = (t.head && r === 0) || (t.side && c === 0);
      const x = col.align === "right" ? b.x + b.w - CELL_PAD.x : col.align === "center" ? b.x + b.w / 2 : b.x + CELL_PAD.x;
      said.forEach((text, i) => { if (text.trim()) words.push({ text, x, y: b.y + b.h / 2 + (i - (said.length - 1) / 2) * step, align: col.align, px: l.px, bold, room: b.w - CELL_PAD.x }); });
    });
  });
  for (let c = 1; c < t.cols.length; c++) lines.push({ x1: l.xs[c]!, y1: l.top, x2: l.xs[c]!, y2: l.h, strong: c === 1 && t.side });
  if (l.top) {
    lines.push({ x1: 0, y1: l.top, x2: l.w, y2: l.top, strong: true });
    words.push({ text: name, x: CELL_PAD.x, y: TITLE_H / 2, align: "left", px: l.px + 1, bold: true, room: l.w - CELL_PAD.x * 2, cut: true });
  }
  const out: TableParts = { fills, lines, words, w: l.w, h: l.h };
  mine.set(key, out); made.set(t, mine);
  return out;
}

/** The colour of the lines between cells, and of a table's edge and its stronger lines. */
export const tableInk = (s: BoxShape, pal: Palette): { soft: string; edge: string | null } => {
  const edge = s.stroke === "none" ? null : pal.fills[s.stroke]?.stroke ?? null;
  return { soft: pal.hair ?? pal.fills.neutral.stroke, edge };
};

/** What the board's painter lends: this frame's thin line, its whole pixels, and names cut to a width. */
export interface TablePen { line: number; x(v: number): number; y(v: number): number; within(text: string, room: number): string }

/** Words smaller than this on the screen are not drawn: from far away a table is its lines and colours. */
const LEAST_PX = 4;

/** The table with its corner at (`at.x`, `at.y`), on paper of its own: what lies under it never shows through its words. */
export function drawTable(g: CanvasRenderingContext2D, s: BoxShape, parts: TableParts, at: { x: number; y: number }, pal: Palette, zoom: number, pen: TablePen): void {
  const { soft, edge } = tableInk(s, pal), x0 = pen.x(at.x), y0 = pen.y(at.y), x1 = pen.x(at.x + parts.w), y1 = pen.y(at.y + parts.h);
  const outline = () => { g.beginPath(); if (typeof g.roundRect === "function") g.roundRect(x0, y0, x1 - x0, y1 - y0, TABLE_ROUND); else g.rect(x0, y0, x1 - x0, y1 - y0); };
  // Of a long table only what the screen shows is drawn.
  const m = typeof g.getTransform === "function" ? g.getTransform() : null, tall = g.canvas?.height;
  const flat = m && tall && !m.b && !m.c && m.d > 0 ? { from: -m.f / m.d - at.y, to: (tall - m.f) / m.d - at.y } : null;
  const seen = (y: number, h: number) => !flat || (y + h >= flat.from && y <= flat.to);
  g.save();
  outline();
  g.fillStyle = pal.ground; g.fill();
  g.save();
  g.clip();
  for (const f of parts.fills) {
    if (!seen(f.rect.y, f.rect.h)) continue;
    const fx = pen.x(at.x + f.rect.x), fy = pen.y(at.y + f.rect.y);
    g.fillStyle = pal.fills[f.fill].fill;
    g.fillRect(fx, fy, pen.x(at.x + f.rect.x + f.rect.w) - fx, pen.y(at.y + f.rect.y + f.rect.h) - fy);
  }
  g.lineWidth = pen.line;
  for (const strong of [false, true]) {
    g.strokeStyle = strong ? edge ?? soft : soft;
    g.beginPath();
    for (const l of parts.lines) if (l.strong === strong && (l.y1 !== l.y2 || seen(l.y1, 0))) { g.moveTo(pen.x(at.x + l.x1), pen.y(at.y + l.y1)); g.lineTo(pen.x(at.x + l.x2), pen.y(at.y + l.y2)); }
    g.stroke();
  }
  g.restore();
  if (edge) { outline(); g.lineWidth = pen.line; g.strokeStyle = edge; g.stroke(); }
  g.fillStyle = pal.ink; g.textBaseline = "middle";
  let font = "", back = false;
  for (const w of parts.words) {
    if (w.px * zoom < LEAST_PX || !seen(w.y - w.px, w.px * 2)) continue;
    const f = `${w.bold ? "600 " : ""}${w.px}px ${pal.font}`;
    if (f !== font) { g.font = f; font = f; }
    g.textAlign = w.align;
    const leftward = runsLeftward(w.text);
    if (leftward !== back) { g.direction = leftward ? "rtl" : "ltr"; back = leftward; }
    // The name is one line and is cut; a cell's lines were wrapped to fit, and one in a wider font than most is drawn a little closer.
    if (w.cut) g.fillText(pen.within(w.text, w.room), at.x + w.x, at.y + w.y);
    else g.fillText(w.text, at.x + w.x, at.y + w.y, w.room);
  }
  g.restore();
}
