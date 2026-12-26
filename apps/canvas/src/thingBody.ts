// What a large card shows between its title and its foot (thingInside.ts): words with the boxes of their to-dos, or a table with
// hairlines and its numbers to the right. It fills the room it is given and says how much it took, which is also how the size a card
// is given by "Show more" is found (`goodSize`).
import type { Palette } from "./render";
import { wrapLines } from "./textLayout";
import { THING_CARD, type ThingFace } from "./things";
import type { Inside, InsideLine, InsideTable, InsideWords } from "./thingInside";
import { box, cutLines, fitted, icon, ink, textAt, type Measure } from "./thingPen";
import { toneFill } from "./workCards";

/** The measures of a whole card: its padding, its title, the muted line under it, and its foot. */
export const PAD = 14, TITLE = { px: 15, line: 20, weight: 600, most: 2 }, LINE = { px: 12.5, line: 18, most: 2 }, FOOT = 20;
/** The space over what is inside, and under it. */
export const OVER = 8;
/** Round a picture, and under it: its name and the foot. */
export const FRAME = 8, UNDER_PICTURE = 8 + TITLE.line + 2 + FOOT + PAD - 2;
const SMALL = 11.5, MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

interface Room { x: number; y: number; w: number; h: number }
export interface Body { svg: string; /** How much of the room it took. */ h: number }

// ------------------------------------------------------------------ words

/** A bar under a line, with the space round it. */
const WAY = 9;
const HEAD = { px: 13, line: 20, weight: 600 }, TODO = 12, INDENT = 19, BULLET = 12, LABEL = { h: 20, apart: 6 };
function wordsBody(inside: InsideWords, room: Room, pal: Palette, measure: Measure): Body {
  const out: string[] = [], bottom = room.y + room.h, wide = (t: string) => measure(t, LINE.px, 400);
  let y = room.y;
  if (inside.labels?.length && y + LABEL.h <= bottom) {
    let x = room.x, left = inside.labels.length;
    for (const l of inside.labels) {
      const words = fitted(l, room.w - 16, (t) => measure(t, SMALL, 500)), w = measure(words, SMALL, 500) + 16;
      if (x > room.x && x + w > room.x + room.w) break;
      out.push(box(x, y, w, LABEL.h, LABEL.h / 2, ink("fill", pal.ink, 0.07)), textAt(pal, words, x + 8, y + 14, SMALL, pal.ink, 500));
      x += w + LABEL.apart; left--;
    }
    const rest = `+${left}`;
    if (left && x + measure(rest, SMALL, 400) <= room.x + room.w) out.push(textAt(pal, rest, x, y + 14, SMALL, pal.muted));
    y += LABEL.h + (inside.lines.length ? OVER : 0);
  }
  interface Row { text: string; x: number; y: number; w: number; as: string; done: boolean; first: boolean; quiet: boolean; l: InsideLine; right?: string }
  const rows: Row[] = [];
  let full = false, under = 0;
  for (const l of inside.lines) {
    const head = l.as === "head", inset = l.as === "todo" || l.as === "people" ? INDENT : l.as === "item" ? BULLET : 0, high = head ? HEAD.line : LINE.line;
    // The word at the right end keeps its room; the line wraps beside it.
    const right = l.right ? fitted(l.right, room.w * 0.6, (t) => measure(t, SMALL, 500)) : "", w = room.w - inset - (right ? measure(right, SMALL, 500) + 16 + 8 : 0);
    const of = head ? (t: string) => measure(t, HEAD.px, HEAD.weight) : wide, parts = l.as === "code" ? [l.text] : wrapLines(l.text, w, of, w);
    if (rows.length && (l.gap || head)) y += head ? 8 : 6;
    for (const [i, text] of parts.entries()) {
      if (y + high > bottom) { full = true; break; }
      rows.push({ text, x: room.x + inset, y, w, as: l.as, done: l.done === true, first: i === 0, quiet: l.quiet === true, l, ...(right && i === 0 ? { right } : {}) });
      y += high;
    }
    if (!full && l.way !== undefined && y + WAY <= bottom) {
      out.push(box(room.x, y + 2, room.w, 4, 2, ink("fill", pal.ink, 0.1)), ...(l.way > 0 ? [box(room.x, y + 2, Math.max(4, room.w * l.way), 4, 2, ink("fill", pal.fills.ok.stroke))] : []));
      y += WAY; under = y;
    }
    if (full) break;
  }
  if (full || inside.cut) {
    full = true;
    // A heading with nothing under it says nothing: the words end before it.
    while (rows.length > 1 && rows[rows.length - 1]?.as === "head") rows.pop();
  }
  for (const [i, r] of rows.entries()) {
    const head = r.as === "head", more = full && i === rows.length - 1, base = r.y + (head ? 15 : 13.5);
    if (r.first && r.as === "todo") {
      const top = r.y + 3;
      if (r.done) out.push(box(r.x - INDENT + 0.5, top + 0.5, TODO - 1, TODO - 1, 3, `${ink("fill", pal.fills.ok.fill)} ${ink("stroke", pal.fills.ok.stroke, 0.7)} stroke-width="1.2"`), icon("check", r.x - INDENT + 2, top + 2, TODO - 4, pal.fills.ok.stroke, 3.6));
      else out.push(box(r.x - INDENT + 0.5, top + 0.5, TODO - 1, TODO - 1, 3, `fill="none" ${ink("stroke", pal.muted, 0.8)} stroke-width="1.2"`));
    } else if (r.first && r.as === "item") out.push(box(r.x - BULLET + 1, r.y + 7.5, 3.5, 3.5, 2, ink("fill", pal.muted)));
    else if (r.first && r.as === "people") out.push(icon("users", r.x - INDENT, r.y + 2.5, 13, pal.muted));
    if (r.right) {
      const wide = measure(r.right, SMALL, 500) + 16, x = room.x + room.w - wide, tone = toneFill(pal, r.l.tone);
      out.push(box(x, r.y, wide, LINE.line, LINE.line / 2, tone ? ink("fill", tone) : ink("fill", pal.ink, 0.07)), textAt(pal, r.right, x + 8, r.y + 13, SMALL, pal.ink, 500));
    }
    const code = r.as === "code", px = head ? HEAD.px : code ? SMALL : LINE.px, weight = head ? HEAD.weight : 400;
    // A canvas cannot say beforehand how wide the letters of code are drawn, but they are all as wide: three fifths of their size.
    const said = fitted(r.text, r.w, code ? (t) => [...t].length * px * 0.62 : (t) => measure(t, px, weight), more);
    if (said) out.push(textAt(pal, said, r.x, base, px, r.done || r.quiet ? pal.muted : pal.ink, weight, code ? MONO : pal.font));
  }
  const last = rows[rows.length - 1];
  return { svg: out.join(""), h: Math.max(under, last ? last.y + (last.as === "head" ? HEAD.line : LINE.line) : y) - room.y };
}

// ------------------------------------------------------------------ a table

const ROW = 25, HEADER = 22, BETWEEN = 18, NOTE = 22, WIDEST = 190, CELL = 12.5;
/** A cell that reads as an amount: digits with their signs, separators and currency, or nothing in it that says otherwise. */
const NUMBER = /^[-+−(]?\s*(?:[\p{Sc}]|[A-Z]{3}\s)?\s*[-+−]?\d[\d.,\s'’]*\s*(?:%|[\p{Sc}]|[A-Z]{3}|[kKmM])?\)?$/u;
const numeric = (rows: readonly (readonly string[])[], c: number): boolean => { const said = rows.flatMap((r) => (r[c] ? [r[c]] : [])); return said.length > 0 && said.every((v) => NUMBER.test(v)); };
/** Digits all as wide as a zero, so the figures of a column stand under each other in a font whose own are not. */
function figures(t: string, right: number, base: number, px: number, color: string, pal: Palette, measure: Measure): { svg: string; w: number } {
  const zero = measure("0", px, 400), even = Math.abs(measure("1", px, 400) - zero) < 0.01;
  if (even) { const w = measure(t, px, 400); return { svg: textAt(pal, t, right - w, base, px, color), w }; }
  const out: string[] = [];
  let x = right;
  for (const part of (t.match(/\d|[^\d]+/g) ?? []).reverse()) {
    const own = measure(part, px, 400), w = /\d/.test(part) ? zero : own;
    x -= w;
    out.push(textAt(pal, part, x + (w - own) / 2, base, px, color));
  }
  return { svg: out.reverse().join(""), w: right - x };
}
const widths = (t: InsideTable, rows: number, measure: Measure): number[] => Array.from({ length: Math.min(t.wide, t.head.length || t.wide) }, (_, c) =>
  Math.min(WIDEST, Math.max(24, measure(t.head[c] ?? "", SMALL, 500), ...t.rows.slice(0, rows).map((r) => measure(r[c] ?? "", CELL, 400) * 1.02))));
const plural = (count: number, word: string): string => `${count} more ${word}${count === 1 ? "" : "s"}`;

function tableBody(t: InsideTable, room: Room, pal: Palette, measure: Measure): Body {
  const all = t.total ?? t.rows.length, fit = Math.max(1, Math.floor((room.h - HEADER) / ROW)), every = t.total !== undefined && all <= fit;
  const count = Math.min(t.rows.length, every ? all : Math.max(1, Math.floor((room.h - HEADER - NOTE) / ROW))), rows = t.rows.slice(0, count);
  // Rows that go on below the card share what is left over, so the table reaches its last line.
  const row = count < all || t.total === undefined ? Math.min(ROW + 5, Math.max(ROW, (room.h - HEADER - NOTE) / Math.max(1, count))) : ROW;
  const natural = widths(t, count, measure), columns: number[] = [];
  let used = 0;
  for (const w of natural) {
    const from = used ? used + BETWEEN : 0, left = room.w - from;
    if (w <= left) { columns.push(w); used = from + w; continue; }
    // One more, cut, where a few letters of it still say something.
    if (left >= 56 || !columns.length) { columns.push(left); used = room.w; }
    break;
  }
  const spare = Math.max(0, room.w - used) / columns.length, out: string[] = [];
  const line = (y: number, share: number) => box(room.x, y, room.w, 1, 0, ink("fill", pal.ink, share));
  let x = room.x;
  for (const [c, own] of columns.entries()) {
    const w = own + spare, right = numeric(rows, c), head = fitted(t.head[c] ?? "", w, (s) => measure(s, SMALL, 500));
    if (head) out.push(textAt(pal, head, right ? x + w - measure(head, SMALL, 500) : x, room.y + 12, SMALL, pal.muted, 500));
    for (const [i, r] of rows.entries()) {
      const base = room.y + HEADER + row * i + row / 2 + 4, cell = r[c] ?? "", said = fitted(cell, w, (s) => measure(s, CELL, 400));
      if (!said) continue;
      out.push(right && said === cell ? figures(cell, x + w, base, CELL, pal.ink, pal, measure).svg : textAt(pal, said, right ? x + w - measure(said, CELL, 400) : x, base, CELL, pal.ink));
    }
    x += w + BETWEEN;
  }
  if (rows.length) out.push(line(room.y + HEADER - 3, 0.18));
  for (let i = 1; i < rows.length; i++) out.push(line(Math.round(room.y + HEADER + row * i) - 1, 0.07));
  let h = HEADER + row * rows.length;
  const hidden = [...(t.total === undefined ? ["More rows in the file"] : all > count ? [plural(all - count, "row")] : []), ...(t.wide > columns.length ? [plural(t.wide - columns.length, "column")] : [])].join(" · ");
  if (hidden && h + NOTE <= room.h + 4) { out.push(textAt(pal, fitted(hidden, room.w, (s) => measure(s, SMALL, 400)), room.x, room.y + h + 14, SMALL, pal.muted)); h += NOTE; }
  return { svg: out.join(""), h };
}

/** What is inside from too far to read: a bar for each line, as long as the line is beside the others, or one for each of a table's first cells. */
export function barsSvg(inside: Inside, room: Room, px: number, pal: Palette): string {
  const step = px * 0.95, thick = px * 0.34, most = Math.max(0, Math.floor(room.h / step));
  const bar = (at: number, i: number, share: number) => box(room.x + room.w * at, room.y + step * i + (step - thick) / 2, room.w * share, thick, thick / 2, ink("fill", pal.ink, 0.1));
  if (inside.is === "words") return inside.lines.slice(0, most).map((l, i) => bar(0, i, l.as === "head" ? 0.4 : Math.min(1, 0.25 + l.text.length / 60))).join("");
  if (inside.is !== "table") return "";
  const columns = Math.min(4, inside.wide);
  return [inside.head, ...inside.rows].slice(0, most).map((r, i) => Array.from({ length: columns }, (_, c) => (r[c] ? bar(c / columns, i, (c ? 0.45 : 0.7) / columns) : "")).join("")).join("");
}

/** What is inside, in this room. A picture is not words: thingDraw.ts puts it in its place. */
export function bodySvg(inside: Inside, room: Room, pal: Palette, measure: Measure): Body {
  if (inside.is === "words") return wordsBody(inside, room, pal, measure);
  if (inside.is === "table") return tableBody(inside, room, pal, measure);
  return inside.is === "none" && inside.why ? wordsWhy(inside.why, room, pal, measure) : { svg: "", h: 0 };
}
const wordsWhy = (why: string, room: Room, pal: Palette, measure: Measure): Body => ({ svg: textAt(pal, fitted(why, room.w, (t) => measure(t, LINE.px, 400)), room.x, room.y + 13.5, LINE.px, pal.muted), h: LINE.line });

// ------------------------------------------------------------------ a good size

/** Large enough to read and small enough to stand on a board with others. */
const MOST = { w: 560, h: 480 };
/** The size at which a card shows what its thing holds: a picture in its own shape, a table as wide as its columns, words as long as they are. */
export function goodSize(face: ThingFace, inside: Inside | undefined, pal: Palette, measure: Measure): { w: number; h: number } {
  const usual = { w: 320, h: 256 }, up = (v: number, least: number, most: number) => Math.round(Math.min(most, Math.max(least, v)));
  if (!inside || inside.is === "none" || inside.is === "coming") return usual;
  if (inside.is === "picture") {
    const across = Math.min(400, 340 * (inside.w / inside.h)), w = up(across, 200, 400), shown = Math.min((w - FRAME * 2) / inside.w, 340 / inside.h, 2);
    return { w, h: up(inside.h * shown, 90, 340) + FRAME + UNDER_PICTURE };
  }
  const w = inside.is === "table" ? up(widths(inside, 12, measure).reduce((sum, c) => sum + c + BETWEEN, -BETWEEN) + PAD * 2, 280, MOST.w) : 320, inner = w - PAD * 2;
  const title = cutLines(face.title, TITLE.most, inner, (t) => measure(t, TITLE.px, TITLE.weight)).length * TITLE.line, top = PAD + title + (face.line ? LINE.line : 0) + OVER, foot = OVER + FOOT + PAD - 2;
  const room = (inside.is === "table" ? HEADER + ROW * 12 + NOTE : MOST.h - top - foot);
  return { w, h: up(top + bodySvg(inside, { x: PAD, y: 0, w: inner, h: room }, pal, measure).h + foot, 156 + 4, MOST.h) };
}
/** Whether a card is still about as it was put there, so "Show less" would change nothing. */
export const isUsual = (s: { w: number; h: number }): boolean => s.w <= THING_CARD.w && s.h <= THING_CARD.h;
