// Cover details in a PDF: every letter of a page and the place it stands, from pdf.js's own drawing steps. The page's picture is
// made from the same steps, so a cover lands on exactly what is seen. In points from the page's left and top, as it is meant to be
// seen. Pure. A page can hold a million steps; past the bound it says so, and the page counts as one that cannot be read.
import { times, type Matrix, type Operators } from "../fill/drawn";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Glyph extends Rect {
  /** What it reads as; empty when the file does not say. */
  ch: string;
  /** Along its line and across it, in points of the line's own direction. */
  u: number; v: number; along: number; size: number;
  /** The way its line runs, in whole degrees. */
  angle: number;
  /** On a layer that is switched off: never drawn. */
  hidden: boolean;
  space: boolean;
}
export interface FontLook { ascent?: number; descent?: number; vertical?: boolean; fontMatrix?: readonly number[]; isType3Font?: boolean; defaultVMetrics?: readonly number[] }
export interface PageGlyphs { glyphs: Glyph[]; /** Where pictures are. */ pictures: Rect[]; /** Not all of it could be read. */ cut: boolean }

/** pdf.js's own numbers for the steps (`OPS`), the same in every 4.x build. */
export const SET_FONT = 37;
const OP = { gstate: 9, save: 10, restore: 11, transform: 12, charSpace: 33, wordSpace: 34, hScale: 35, leading: 36, rise: 39, move: 40, moveLead: 41, textMatrix: 42, next: 43, begin: 31, showOne: 44, showSpaced: 45, nextShow: 46, nextShowSpaced: 47,
  mark: 69, markProps: 70, markEnd: 71, formBegin: 74, formEnd: 75, groupBegin: 76, groupEnd: 77, annotationBegin: 80, annotationEnd: 81 };
const PICTURES = new Set([83, 84, 85, 86, 87, 88, 89]);
const MOST_STEPS = 400_000, MOST_GLYPHS = 120_000;
/** How far a letter reaches over and under its line, in its own size: the dots on a capital, the tail of a g. */
export const OVER = 0.93, UNDER = 0.25;

const isMatrix = (o: unknown): o is Matrix => (Array.isArray(o) || ArrayBuffer.isView(o)) && (o as ArrayLike<number>).length >= 6 && Array.from(o as ArrayLike<number>).slice(0, 6).every(Number.isFinite);
const n = (v: unknown, or = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : or);
/** The upright box round a box drawn through `m`. */
export function boxOf(m: Matrix, x: number, y: number, w: number, h: number): Rect {
  const xs = [m[0] * x + m[2] * y, m[0] * (x + w) + m[2] * y, m[0] * x + m[2] * (y + h), m[0] * (x + w) + m[2] * (y + h)], ys = [m[1] * x + m[3] * y, m[1] * (x + w) + m[3] * y, m[1] * x + m[3] * (y + h), m[1] * (x + w) + m[3] * (y + h)];
  const left = Math.min(...xs), top = Math.min(...ys);
  return { x: left + m[4], y: top + m[5], w: Math.max(...xs) - left, h: Math.max(...ys) - top };
}

interface State { m: Matrix; tm: Matrix; x: number; y: number; lx: number; ly: number; font: string; size: number; char: number; word: number; scale: number; leading: number; rise: number }

export function glyphsOf(ops: Operators, base: Matrix, page: { width: number; height: number }, fontOf: (name: string) => FontLook | undefined, shown: (group: unknown) => boolean = () => true): PageGlyphs {
  const glyphs: Glyph[] = [], pictures: Rect[] = [], stack: State[] = [], marks: boolean[] = [], drawn = { cut: false };
  let s: State = { m: base, tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0, font: "", size: 0, char: 0, word: 0, scale: 1, leading: 0, rise: 0 }, off = 0;
  const push = () => { if (stack.length < 2000) stack.push(s); s = { ...s }; }, pop = () => { const was = stack.pop(); if (was) s = was; };
  const go = (dx: number, dy: number) => { s.x = s.lx += dx; s.y = s.ly += dy; };
  const show = (items: unknown) => {
    if (!Array.isArray(items) || !s.size) return;
    const font = fontOf(s.font) ?? {}, type3 = !!font.isType3Font, vertical = !!font.vertical && !type3, back = s.size < 0 ? -1 : 1, size = Math.abs(s.size);
    // One thousandth of the size to a unit of width, but for fonts that say otherwise.
    const unit = size * Math.abs(type3 || font.fontMatrix ? n(font.fontMatrix?.[0], 0.001) : 0.001) * (type3 ? Math.sign(n(font.fontMatrix?.[0], 0.001)) || 1 : 1);
    const over = Math.min(1.12, Math.max(OVER, n(font.ascent, OVER))) * size, under = Math.min(0.42, Math.max(UNDER, Math.abs(n(font.descent, UNDER)))) * size;
    for (const g of items as unknown[]) {
      if (typeof g === "number") { const by = (g * size) / 1000; if (vertical) s.y -= by; else s.x -= by * s.scale * back; continue; }
      if (!g || typeof g !== "object") continue;
      if (glyphs.length >= MOST_GLYPHS) { drawn.cut = true; return; }
      const { width, unicode, isSpace, vmetric } = g as { width?: unknown; unicode?: unknown; isSpace?: unknown; vmetric?: unknown }, w = n(width) * unit, more = (isSpace ? s.word : 0) + s.char;
      const at = times(times(s.m, s.tm), [1, 0, 0, 1, s.x, s.y + s.rise]);
      // `isSpace` only says that the code is 32: many programs give that number to a letter.
      const metric = vertical ? ((Array.isArray(vmetric) ? vmetric : font.defaultVMetrics) as number[] | undefined) : undefined, tall = metric ? Math.abs(n(metric[0], 1000)) * unit : 0;
      const wide = w * s.scale * back, box = vertical ? boxOf(at, -w / 2, -tall, w, tall) : type3 ? boxOf(at, 0, -under, wide, over + under) : boxOf(at, 0, back > 0 ? -under : -over, wide, over + under);
      const len = Math.hypot(at[0], at[1]) || 1, cos = at[0] / len, sin = at[1] / len, ox = at[4], oy = at[5];
      const ch = typeof unicode === "string" ? unicode : "";
      if (Number.isFinite(box.x + box.y + box.w + box.h)) glyphs.push({ ch, ...box, u: ox * cos + oy * sin + Math.min(0, wide * len), v: -ox * sin + oy * cos, along: Math.abs(vertical ? 0 : wide * len), size: size * (Math.hypot(at[2], at[3]) || 1), angle: vertical ? 90 : Math.round((Math.atan2(sin, cos) * 180) / Math.PI), hidden: off > 0, space: ch ? !ch.trim() : !!isSpace });
      if (vertical) s.y -= tall + more; else s.x += (w * back + more) * s.scale;
    }
  };
  const steps = Math.min(ops.fnArray.length, MOST_STEPS);
  if (ops.fnArray.length > MOST_STEPS) drawn.cut = true;
  for (let i = 0; i < steps; i++) {
    const fn = ops.fnArray[i] as number, raw = ops.argsArray[i], a = Array.isArray(raw) ? raw as unknown[] : raw && typeof raw === "object" && "length" in raw ? Array.from(raw as ArrayLike<unknown>) : [];
    switch (fn) {
      case OP.save: push(); break;
      case OP.restore: case OP.formEnd: case OP.groupEnd: pop(); break;
      case OP.transform: if (isMatrix(a)) s.m = times(s.m, a); break;
      case OP.formBegin: push(); if (isMatrix(a[0])) s.m = times(s.m, a[0]); break;
      case OP.groupBegin: { push(); const m = (a[0] as { matrix?: unknown } | undefined)?.matrix; if (isMatrix(m)) s.m = times(s.m, m); break; }
      case OP.annotationBegin: push(); s.m = base; for (const m of [a[2], a[3]]) if (isMatrix(m)) s.m = times(s.m, m); break;
      case OP.annotationEnd: pop(); break;
      case OP.begin: s.tm = [1, 0, 0, 1, 0, 0]; s.x = s.y = s.lx = s.ly = 0; break;
      case OP.charSpace: s.char = n(a[0]); break;
      case OP.wordSpace: s.word = n(a[0]); break;
      case OP.hScale: s.scale = n(a[0], 100) / 100; break;
      case OP.leading: s.leading = -n(a[0]); break;
      case OP.rise: s.rise = n(a[0]); break;
      case SET_FONT: s.font = String(a[0] ?? ""); s.size = n(a[1]); break;
      case OP.gstate: for (const one of Array.isArray(a[0]) ? a[0] as unknown[] : []) if (Array.isArray(one) && one[0] === "Font" && Array.isArray(one[1])) { s.font = String(one[1][0] ?? ""); s.size = n(one[1][1]); } break;
      case OP.move: go(n(a[0]), n(a[1])); break;
      case OP.moveLead: s.leading = n(a[1]); go(n(a[0]), n(a[1])); break;
      case OP.textMatrix: if (isMatrix(a)) { s.tm = a; s.x = s.y = s.lx = s.ly = 0; } break;
      case OP.next: go(0, s.leading); break;
      case OP.showOne: case OP.showSpaced: show(a[0]); break;
      case OP.nextShow: go(0, s.leading); show(a[0]); break;
      case OP.nextShowSpaced: s.word = n(a[0]); s.char = n(a[1]); go(0, s.leading); show(a[2]); break;
      case OP.mark: marks.push(false); break;
      case OP.markProps: { const gone = a[0] === "OC" && !shown(a[1]); marks.push(gone); if (gone) off++; break; }
      case OP.markEnd: if (marks.pop()) off--; break;
      default: if (PICTURES.has(fn) && !off && pictures.length < 5000) pictures.push(boxOf(s.m, 0, 0, 1, 1));
    }
  }
  const { width: W, height: H } = page;
  const inside = pictures.filter((r) => r.w > 6 && r.h > 6 && r.x < W && r.y < H && r.x + r.w > 0 && r.y + r.h > 0);
  return { glyphs, pictures: inside, cut: drawn.cut };
}
