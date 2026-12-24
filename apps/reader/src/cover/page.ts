// Cover details in a PDF: the words of a page, put together from where its letters stand and never from the order they are drawn
// in. A name whose letters come in six pieces, or back to front, is one name here. Pure.
import type { Glyph, PageGlyphs, Rect } from "./glyphs";

export interface Word extends Rect { i: number; text: string; glyphs: Glyph[]; angle: number; /** Its line's piece. */ piece: number }
/** A run of words on one line, up to a gap as wide as between columns. */
export interface Piece { i: number; words: Word[]; row: number; size: number; angle: number; u0: number; u1: number; v: number }
/** Text to look through, and the letter behind each sign of it (null for what stands between words). */
export interface Run { text: string; at: (Glyph | null)[] }
export interface PageWords {
  page: number; width: number; height: number;
  words: Word[]; pieces: Piece[];
  /** Whole lines across the page, and every piece with the two that follow under it. */
  rows: Run[]; flows: Run[];
  pictures: Rect[];
  /** Letters the file does not say the meaning of. */
  unread: number;
  /** Has a picture and hardly a word: a scan. */
  scan: boolean;
  /** Holds more than is looked through. */
  cut: boolean;
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/, RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const right = (g: Glyph) => g.u + g.along;
export const union = (all: readonly Rect[]): Rect => {
  const x = Math.min(...all.map((r) => r.x)), y = Math.min(...all.map((r) => r.y));
  return { x, y, w: Math.max(...all.map((r) => r.x + r.w)) - x, h: Math.max(...all.map((r) => r.y + r.h)) - y };
};
export const touches = (a: Rect, b: Rect, by = 0): boolean => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > by && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > by;

/** Letters into lines: those that stand at the same height, whoever drew them when. */
function linesOf(glyphs: readonly Glyph[]): Glyph[][] {
  const out: Glyph[][] = [], sorted = [...glyphs].sort((a, b) => a.v - b.v);
  let line: Glyph[] = [], at = 0;
  for (const g of sorted) {
    if (line.length && g.v - at > 0.3 * Math.min(g.size, line[0]?.size ?? g.size)) { out.push(line); line = []; }
    // A raised figure belongs to its line; the line itself does not creep down with each letter.
    if (!line.length) at = g.v;
    line.push(g);
  }
  if (line.length) out.push(line);
  return out;
}

export function wordsOf(page: number, size: { width: number; height: number }, { glyphs, pictures, cut }: PageGlyphs): PageWords {
  const seen = glyphs.filter((g) => !g.hidden), words: Word[] = [], pieces: Piece[] = [], angles = new Map<number, Glyph[]>();
  for (const g of seen) { const a = angles.get(g.angle); if (a) a.push(g); else angles.set(g.angle, [g]); }
  let row = 0;
  for (const [angle, all] of [...angles].sort((a, b) => b[1].length - a[1].length)) for (const line of linesOf(all)) {
    line.sort((a, b) => a.u - b.u);
    // Bold made by drawing a letter twice is one letter to read, and two to cover.
    const kept: { g: Glyph; twins: Glyph[] }[] = [];
    for (const g of line) { const last = kept.slice(-3).find((k) => k.g.ch === g.ch && !g.space && Math.abs(k.g.u - g.u) < 0.12 * g.size); if (last) last.twins.push(g); else kept.push({ g, twins: [] }); }
    const letters = kept.filter((k) => !k.g.space), gaps = letters.slice(1).map((k, i) => k.g.u - right((letters[i] as typeof k).g)).sort((a, b) => a - b), usual = gaps[gaps.length >> 1] ?? 0;
    const own: Word[] = [];
    let word: Glyph[] = [], text = "", end = 0, spaced = false, piece: Word[] = [];
    const close = () => { if (word.length) { const w = { i: words.length, text, glyphs: word, ...union(word), angle, piece: pieces.length }; words.push(w); piece.push(w); own.push(w); } word = []; text = ""; };
    const finish = () => {
      close();
      if (piece.length) { const g = piece.flatMap((w) => w.glyphs); pieces.push({ i: pieces.length, words: piece, row, size: Math.max(...g.map((x) => x.size)), angle, u0: Math.min(...g.map((x) => x.u)), u1: Math.max(...g.map(right)), v: g[0]?.v ?? 0 }); }
      piece = [];
    };
    for (const { g, twins } of kept) {
      if (g.space) { spaced = true; continue; }
      const gap = g.u - end, em = g.size;
      if (word.length || piece.length) {
        if (gap > 1.7 * em) finish();
        else if (spaced && gap > -0.5 * em || gap > Math.max(0.17 * em, usual > 0.1 * em ? usual * 1.7 : 0) || CJK.test(g.ch) || CJK.test(text.slice(-1))) close();
      }
      word.push(g, ...twins);
      text += g.ch;
      end = Math.max(right(g), word.length === 1 ? right(g) : end);
      spaced = false;
    }
    finish();
    if (own.length) row++;
  }
  // What is written from right to left reads that way.
  for (const w of words) if (RTL.test(w.text)) { w.glyphs.reverse(); w.text = w.glyphs.map((g) => g.ch).join(""); }
  for (const p of pieces) if (p.words.some((w) => RTL.test(w.text))) p.words.reverse();

  const runOf = (all: readonly Piece[], between: string): Run => {
    let text = "";
    const at: (Glyph | null)[] = [];
    const add = (s: string, g: Glyph | null) => { text += s; for (let i = 0; i < s.length; i++) at.push(g); };
    all.forEach((p, k) => { if (k) add(between, null); p.words.forEach((w, j) => { if (j && !(CJK.test(w.text) && CJK.test(p.words[j - 1]?.text ?? ""))) add(" ", null); let was: Glyph | undefined; for (const g of w.glyphs) { if (was && was.ch === g.ch && Math.abs(was.u - g.u) < 0.12 * g.size) continue; add(g.ch, g); was = g; } }); });
    return { text, at };
  };
  const rows: Run[] = [], byRow = new Map<number, Piece[]>();
  for (const p of pieces) { const r = byRow.get(p.row); if (r) r.push(p); else byRow.set(p.row, [p]); }
  for (const r of byRow.values()) rows.push(runOf(r, " "));
  const under = (p: Piece): Piece | undefined => {
    let best: Piece | undefined;
    for (const q of pieces) if (q.row !== p.row && q.angle === p.angle && q.v > p.v + 0.4 * p.size && q.v - p.v < 2.4 * Math.max(p.size, q.size) && Math.min(p.u1, q.u1) - Math.max(p.u0, q.u0) > 0 && (!best || q.v < best.v - 1 || (Math.abs(q.v - best.v) <= 1 && Math.abs(q.u0 - p.u0) < Math.abs(best.u0 - p.u0)))) best = q;
    return best;
  };
  const flows = pieces.map((p) => { const chain = [p]; for (let q = under(p); q && chain.length < 4; q = under(q)) chain.push(q); return runOf(chain, "\n"); });
  const letters = seen.filter((g) => !g.space), unread = letters.filter((g) => !/[\p{L}\p{N}\p{P}\p{S}\p{M}]/u.test(g.ch)).length;
  const covered = pictures.reduce((most, r) => Math.max(most, (r.w * r.h) / (size.width * size.height || 1)), 0);
  return { page, ...size, words, pieces, rows, flows, pictures, unread, scan: letters.length < 12 && covered > 0.4, cut };
}
