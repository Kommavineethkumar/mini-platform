// Fill in and sign: where a page that has no form fields asks for something: the free part of a ruled line, an empty box, a row of
// little boxes for one letter each, a small square to tick. And what each one is called, from the words beside it. Pure.
import type { Drawn, Frame, HLine } from "./drawn";
import { widthOf } from "./helvetica";

/** Words as they stand (labs/tables.ts `Piece`): `y` is the line their letters stand on, `h` how tall they are set. */
export interface Words { x0: number; x1: number; y: number; h: number; text: string }
export type BlankKind = "line" | "box" | "comb" | "square";
export interface Blank {
  kind: BlankKind;
  /** Where the answer goes. For a line, `y + h` is the line itself. */
  x: number; y: number; w: number; h: number;
  label: string;
  /** Left edges and one width for each little box of a comb. */
  cells?: { x: number; w: number }[];
  /** How a date is asked for beside it: "DD MM YYYY". */
  hint?: string;
  /** The size the words around it are set in. */
  near: number;
  /** One of several stacked lines that share a label: 2 for the second, and so on. */
  row?: number;
}

const TOL = 1.8, MIN_LINE = 26, MAX_BLANKS = 600;
const NOT_WORDS = /_{3,}|\.{5,}|…{2,}|(?:\. ){4,}/g;
/** Characters that draw a square to tick. */
const SQUARES = /^[☐□❏❐❑❒▢◻⬜○◯]/;

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
const median = (v: number[]) => { const s = v.sort((a, b) => a - b); return s[s.length >> 1] ?? 0; };

/** Lines typed as underscores or dots, taken out of the words they stand in. */
function typedLines(pieces: readonly Words[]): { words: Words[]; lines: HLine[]; squares: Frame[] } {
  const words: Words[] = [], lines: HLine[] = [], squares: Frame[] = [];
  for (const p of pieces) {
    if (!p.text.trim()) continue;
    if (SQUARES.test(p.text)) {
      const w = Math.min(p.x1 - p.x0, p.h * 0.95);
      squares.push({ x: p.x0, y: p.y - p.h * 0.8, w, h: p.h * 0.95 });
      const rest = p.text.slice(1).trim();
      if (rest) words.push({ ...p, x0: p.x0 + w, text: rest });
      continue;
    }
    const all = widthOf(p.text) || 1, at = (i: number) => p.x0 + ((p.x1 - p.x0) * widthOf(p.text.slice(0, i))) / all;
    let from = 0, found = false;
    for (const m of p.text.matchAll(NOT_WORDS)) {
      found = true;
      lines.push({ x0: at(m.index), x1: at(m.index + m[0].length), y: p.y + 1.2 });
      const before = p.text.slice(from, m.index);
      if (before.trim()) words.push({ ...p, x0: at(from), x1: at(m.index), text: before });
      from = m.index + m[0].length;
    }
    if (!found) words.push(p);
    else if (p.text.slice(from).trim()) words.push({ ...p, x0: at(from), text: p.text.slice(from) });
  }
  // A long row of underscores often comes in several pieces.
  const joined: HLine[] = [];
  for (const l of lines.sort((a, b) => a.y - b.y || a.x0 - b.x0)) { const last = joined.at(-1); if (last && Math.abs(last.y - l.y) < 1 && l.x0 - last.x1 < 4) last.x1 = Math.max(last.x1, l.x1); else joined.push({ ...l }); }
  return { words, lines: joined, squares };
}

/** The smallest frames the lines make where they cross. */
export function cellsOf({ h, v, frames }: Drawn): Frame[] {
  const cells: Frame[] = [], rows = [...h].sort((a, b) => a.y - b.y), posts = [...v].sort((a, b) => a.x - b.x);
  let work = 0;
  rows.forEach((top, i) => {
    const down = posts.filter((p) => p.x >= top.x0 - TOL && p.x <= top.x1 + TOL && p.y0 <= top.y + TOL && p.y1 > top.y + 4);
    for (let k = 1; k < down.length; k++) {
      const a = down[k - 1] as typeof posts[number], b = down[k] as typeof posts[number];
      if (b.x - a.x < 4) continue;
      for (let j = i + 1; j < rows.length && work < 3_000_000; j++, work++) {
        const under = rows[j] as HLine;
        if (under.y - top.y < 4) continue;
        if (under.y > Math.min(a.y1, b.y1) + TOL) break;
        if (under.x0 <= a.x + TOL && under.x1 >= b.x - TOL) { cells.push({ x: a.x, y: top.y, w: b.x - a.x, h: under.y - top.y }); break; }
      }
    }
  });
  // A frame drawn as one shape and again as lines is one frame.
  for (const f of frames) if (!cells.some((c) => Math.abs(c.x - f.x) < 3 && Math.abs(c.y - f.y) < 3 && Math.abs(c.w - f.w) < 5 && Math.abs(c.h - f.h) < 5)) cells.push(f);
  return cells;
}

/** The words beside something, joined: what stands on one line with small gaps. */
function chunkAt(words: readonly Words[], seed: Words): string {
  const row = words.filter((w) => Math.abs(w.y - seed.y) <= 0.4 * seed.h).sort((a, b) => a.x0 - b.x0);
  let i = row.indexOf(seed), j = i;
  const near = (a: Words, b: Words) => b.x0 - a.x1 < 1.1 * seed.h;
  while (i > 0 && near(row[i - 1] as Words, row[i] as Words)) i--;
  while (j < row.length - 1 && near(row[j] as Words, row[j + 1] as Words)) j++;
  return row.slice(i, j + 1).map((w) => w.text).join(" ");
}
/** A label as said aloud: one line, no colon, no star, not a paragraph. */
export const tidyLabel = (s: string): string => {
  const t = s.replace(NOT_WORDS, " ").replace(/\s+/g, " ").replace(/^[\s(]*(?:\d+[a-z]?[\s.)]+)*(?=\p{L})/u, "").replace(/[\s:*.;,]+$/, "").trim();
  return [...t].length > 90 ? `${[...t].slice(-88).join("").replace(/^\S*\s/, "")}` : t;
};

function labelFor(b: { x: number; y: number; w: number; h: number }, words: readonly Words[], kind: BlankKind, walls: readonly number[], sheet = Number.POSITIVE_INFINITY): string {
  const foot = b.y + b.h, mid = b.y + b.h / 2;
  const row = (w: Words) => (kind === "line" ? Math.abs(w.y - foot) <= 7 : w.y > b.y + 1 && w.y - w.h * 0.8 < foot);
  const left = words.filter((w) => row(w) && w.x1 <= b.x + 4 && b.x - w.x1 < 170 && !walls.some((x) => x > w.x1 && x < b.x - 6)).sort((a, c) => c.x1 - a.x1)[0];
  const right = words.filter((w) => Math.abs(w.y - w.h * 0.35 - mid) < Math.max(7, b.h * 0.6) && w.x0 >= b.x + b.w - 3 && w.x0 - (b.x + b.w) < 26).sort((a, c) => a.x0 - c.x0)[0];
  const across = (w: Words) => overlap(w.x0, w.x1, b.x - 4, b.x + b.w + 4) > 0;
  const above = words.filter((w) => across(w) && w.y <= b.y + 3 && b.y - w.y < (kind === "comb" || kind === "box" ? 20 : 14)).sort((a, c) => c.y - a.y || a.x0 - c.x0)[0];
  const below = words.filter((w) => across(w) && w.y - w.h * 0.8 >= foot - 2 && w.y - foot < 17).sort((a, c) => a.y - c.y || a.x0 - c.x0)[0];
  const pick = kind === "square" ? [right, left] : kind === "line" ? [left, below, above] : [left, above, below], first = pick.find(Boolean);
  // A rule across the page under a heading parts it from what follows, unless the words over it ask something.
  if (first && first === above && kind === "line" && b.w > 0.55 * sheet && !/[:?]\s*$/.test(chunkAt(words, first))) return "";
  return first ? tidyLabel(chunkAt(words, first)) : "";
}

export function blanksOn(drawn: Drawn, pieces: readonly Words[], page: { width: number; height: number }): Blank[] {
  const typed = typedLines(pieces), { words } = typed, out: Blank[] = [];
  const sizes = words.filter((w) => w.h > 4 && w.h < 40).map((w) => w.h), usual = Math.min(13, Math.max(8, median(sizes) || 10));
  const nearSize = (x: number, y: number) => { const c = words.filter((w) => Math.abs(w.y - y) < 24 && w.x1 > x - 200 && w.x0 < x + 260).map((w) => w.h); return Math.min(13, Math.max(8, median(c) || usual)); };
  const all = cellsOf(drawn).concat(typed.squares).filter((c) => c.w >= 4.5 && c.h >= 4.5 && !(c.w > page.width * 0.97) && c.h < page.height * 0.8);
  const inCell = (w: Words, c: Frame) => (w.x0 + w.x1) / 2 > c.x && (w.x0 + w.x1) / 2 < c.x + c.w && w.y - w.h * 0.35 > c.y && w.y - w.h * 0.35 < c.y + c.h;
  const letters = (x0: number, x1: number, c: Frame) => words.some((w) => overlap(w.x0, w.x1, x0, x1) > 1 && w.y > c.y && w.y - w.h * 0.7 < c.y + c.h && /[\p{L}\p{N}]/u.test(w.text));

  // A box with colour in it is a bar of a chart or a picture of something.
  const painted = (c: Frame) => (drawn.ink ?? []).some((i) => i.x >= c.x - TOL && i.y >= c.y - TOL && i.x + i.w <= c.x + c.w + TOL && i.y + i.h <= c.y + c.h + TOL);

  // ---- rows of little boxes, one for each letter
  const small = all.filter((c) => c.w >= 8 && c.w <= 34 && c.h >= 9 && c.h <= 36 && c.w < c.h * 2.2).sort((a, b) => a.y - b.y || a.x - b.x);
  const used = new Set<Frame>();
  for (const seed of small) {
    if (used.has(seed)) continue;
    const row = [seed];
    for (const c of small.filter((s) => Math.abs(s.y - seed.y) < 1.6 && Math.abs(s.h - seed.h) < 1.6 && s.x > seed.x).sort((a, b) => a.x - b.x)) {
      const last = row.at(-1) as Frame, gap = c.x - last.x - last.w;
      if (used.has(c) || Math.abs(c.w - seed.w) > seed.w * 0.3 || gap < -1.5) continue;
      if (gap > seed.w * 0.95 || (gap > 1 && letters(last.x + last.w, c.x, c))) break;
      row.push(c);
    }
    const tight = row.length >= 3 && row.filter((c) => !words.some((w) => inCell(w, c))).length >= row.length - 1;
    if (!tight) continue;
    for (const c of row) used.add(c);
    const last = row.at(-1) as Frame, b = { x: seed.x, y: seed.y, w: last.x + last.w - seed.x, h: seed.h };
    if (!words.some((w) => row.some((c) => inCell(w, c))) && !row.some(painted)) out.push({ kind: "comb", ...b, cells: row.map((c) => ({ x: c.x, w: c.w })), label: "", near: Math.min(14, seed.h * 0.72) });
  }
  // The same drawn as one line with ticks standing on it.
  for (const l of drawn.h) {
    const ticks = drawn.v.filter((p) => Math.abs(p.y1 - l.y) < 1.8 && p.y1 - p.y0 >= 3 && p.y1 - p.y0 <= 22 && p.x >= l.x0 - TOL && p.x <= l.x1 + TOL).sort((a, b) => a.x - b.x);
    if (ticks.length < 4) continue;
    const gaps = ticks.slice(1).map((t, i) => t.x - (ticks[i] as typeof t).x), g = median([...gaps]);
    const tall = Math.max(14, g);
    if (g < 8 || g > 34 || !gaps.every((x) => Math.abs(x - g) < 1.5) || out.some((b) => b.kind === "comb" && Math.abs(b.y + b.h - l.y) < 3 && overlap(b.x, b.x + b.w, l.x0, l.x1) > 8)) continue;
    const x = (ticks[0] as { x: number }).x;
    out.push({ kind: "comb", x, y: l.y - tall, w: g * gaps.length, h: tall, cells: gaps.map((w, i) => ({ x: (ticks[i] as { x: number }).x, w })), label: "", near: Math.min(13, g * 0.9) });
  }

  // ---- squares and boxes
  const rest = all.filter((c) => !used.has(c) && !out.some((b) => overlap(b.x, b.x + b.w, c.x, c.x + c.w) > c.w * 0.7 && overlap(b.y, b.y + b.h, c.y, c.y + c.h) > c.h * 0.7));
  for (const c of rest) {
    const has = words.filter((w) => inCell(w, c));
    if (c.w <= 24 && c.h <= 24 && c.w / c.h > 0.7 && c.w / c.h < 1.45) {
      if (!has.length && !painted(c)) out.push({ kind: "square", x: c.x, y: c.y, w: c.w, h: c.h, label: "", near: usual });
      continue;
    }
    // A frame around other blanks, or around a paragraph, is decoration.
    if (c.w < 20 || c.h < 9 || c.round && c.w < 26 || has.length > 14 || rest.some((o) => o !== c && o.x >= c.x - 1 && o.y >= c.y - 1 && o.x + o.w <= c.x + c.w + 1 && o.y + o.h <= c.y + c.h + 1 && o.w * o.h < c.w * c.h * 0.95)) continue;
    let { x, y, w, h } = c, inner = "";
    if (has.length) {
      const first = has.reduce((a, b) => (b.y < a.y - 2 || (Math.abs(b.y - a.y) <= 2 && b.x0 < a.x0) ? b : a)), lastY = Math.max(...has.map((t) => t.y)), foot = lastY + 0.25 * Math.max(...has.map((t) => t.h));
      const right = Math.max(...has.map((t) => t.x1));
      if (c.y + c.h - foot >= 9) { h = c.y + c.h - foot; y = foot; }
      else if (lastY - first.y < 3 && c.x + c.w - right >= 40) { x = right + 2; w = c.x + c.w - x; }
      else continue;
      // The first cell of a table's row, or its head, is not a question.
      if (first.y - first.h > c.y + c.h * 0.6 && h < 14) continue;
      inner = tidyLabel(chunkAt(has, first));
    }
    if (drawn.h.some((l) => l.y > c.y + 5 && l.y < c.y + c.h - 5 && overlap(l.x0, l.x1, c.x, c.x + c.w) > c.w * 0.5)) continue; // ruled inside: its lines are the blanks
    out.push({ kind: "box", x, y, w, h, label: inner, near: nearSize(x, y + h) });
  }

  // ---- ruled lines
  const edge = (l: HLine) => all.some((c) => (Math.abs(c.y - l.y) < 2 || Math.abs(c.y + c.h - l.y) < 2) && overlap(c.x, c.x + c.w, l.x0, l.x1) > 0.6 * Math.min(c.w, l.x1 - l.x0));
  const lines = [...drawn.h.filter((l) => l.x1 - l.x0 >= MIN_LINE && !edge(l)), ...typed.lines.filter((l) => l.x1 - l.x0 >= MIN_LINE)].filter((l) => l.y > 20 && l.y < page.height + 1).sort((a, b) => a.y - b.y || a.x0 - b.x0);
  for (const l of lines) {
    if (out.length >= MAX_BLANKS) break;
    if (out.some((b) => b.kind === "comb" && Math.abs(b.y + b.h - l.y) < 3 && overlap(b.x, b.x + b.w, l.x0, l.x1) > 8)) continue;
    // The part of the line no words stand on. Words over most of it make it an underline.
    const on = words.filter((w) => w.y > l.y - 6 && w.y < l.y + 2.4 && overlap(w.x0, w.x1, l.x0, l.x1) > 1).sort((a, b) => a.x0 - b.x0);
    let x0 = l.x0, best: [number, number] = [0, 0];
    for (const w of [...on, null]) {
      const to = w ? w.x0 : l.x1;
      if (to - x0 > best[1] - best[0]) best = [x0, to];
      if (w) x0 = Math.max(x0, w.x1 + 2);
    }
    if (best[1] - best[0] < MIN_LINE || best[1] - best[0] < 0.4 * (l.x1 - l.x0)) continue;
    const [a, b] = best;
    const over = words.filter((w) => !on.includes(w) && w.y <= l.y && w.y > l.y - 60 && overlap(w.x0, w.x1, a, b) > 2).map((w) => w.y + 0.25 * w.h);
    const higher = lines.filter((o) => o !== l && o.y < l.y - 3 && overlap(o.x0, o.x1, a, b) > 6).map((o) => o.y);
    const ceiling = Math.max(0, l.y - 34, ...over, ...higher, ...drawn.h.filter((o) => o.y < l.y - 3 && overlap(o.x0, o.x1, a, b) > 6).map((o) => o.y));
    const room = l.y - ceiling;
    if (room < 8) continue;
    const box = { x: a, y: l.y - Math.min(room, 24), w: b - a, h: Math.min(room, 24) };
    out.push({ kind: "line", ...box, label: "", near: nearSize(a, l.y) });
  }

  // ---- what each is called
  const walls = drawn.v.filter((p) => p.y1 - p.y0 > 8).map((p) => p.x);
  const dates = words.filter((w) => /\b(d{1,2}|m{1,2}|y{2,4})[ ./-]*(d{1,2}|m{1,2})[ ./-]*(y{2,4}|d{1,2})\b/i.test(w.text));
  for (const b of out) { const d = dates.find((w) => w.x0 < b.x + b.w + 90 && w.x1 > b.x - 90 && w.y > b.y - 16 && w.y - w.h < b.y + b.h + 14); if (d) b.hint = d.text.trim(); }
  for (const b of out) if (!b.label) b.label = labelFor(b, words, b.kind, b.kind === "square" || b.kind === "comb" ? [] : walls, page.width);
  // A page-wide rule with nothing said about it parts sections; one under a line that is a question goes on with its answer.
  const kept: Blank[] = [];
  for (const b of out.sort((p, q) => p.y + p.h - q.y - q.h || p.x - q.x)) {
    if (b.kind === "line") {
      const over = [...kept].reverse().find((o) => o.kind === "line" && overlap(o.x, o.x + o.w, b.x, b.x + b.w) > 0.8 * Math.min(o.w, b.w) && b.w > 90 && b.y + b.h - o.y - o.h < 36);
      const own = b.label !== "" && words.some((w) => Math.abs(w.y - b.y - b.h) <= 7 && w.x1 <= b.x + 4);
      if (over && !own && Math.abs(over.x + over.w - b.x - b.w) < 12 && !words.some((w) => w.y - w.h > b.y + b.h - 4 && w.y < b.y + b.h + 14 && overlap(w.x0, w.x1, b.x, b.x + b.w) > 0 && b.label === tidyLabel(chunkAt(words, w)))) { b.label = over.label; b.row = (over.row ?? 1) + 1; }
      else if (!b.label && b.w > 0.55 * page.width) continue;
    }
    kept.push(b);
  }
  return readingOrder(kept).slice(0, MAX_BLANKS);
}

/** Row by row, left to right within one. */
export function readingOrder<T extends { x: number; y: number; h: number }>(all: readonly T[]): T[] {
  const rows: { foot: number; items: T[] }[] = [];
  for (const b of [...all].sort((p, q) => p.y + p.h - q.y - q.h)) { const row = rows.at(-1), foot = b.y + b.h; if (row && foot - row.foot < 7) row.items.push(b); else rows.push({ foot, items: [b] }); }
  return rows.flatMap((r) => r.items.sort((a, b) => a.x - b.x));
}

/** Whether the pages read so far ask to be filled in: a few blanks with names, not a table or a drawing. */
export function looksLikeForm(pages: readonly (readonly Blank[])[]): boolean {
  const all = pages.flat(), named = all.filter((b) => b.label && b.label.length < 60);
  const lines = named.filter((b) => b.kind === "line" && !b.row).length, squares = named.filter((b) => b.kind === "square").length, combs = named.filter((b) => b.kind === "comb").length;
  const signs = named.filter((b) => b.kind === "line" && /\b(sign(ed|ature)?|initials|unterschrift|firma|assinatura)\b/i.test(b.label)).length;
  return lines + squares + 2 * combs + 2 * signs >= 4;
}

/** What a form field is called when the file does not say: the words beside it. */
export const labelBeside = (b: { x: number; y: number; w: number; h: number }, words: readonly Words[], kind: BlankKind): string => labelFor(b, words, kind, []);
