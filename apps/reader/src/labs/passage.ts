// Where a passage of the reading model stands on the drawn page (the Reader's Labs tools). The model joins words the layout
// cut and drops hyphens at a line's end, and the page's text items hold the words as they were set, so the two are matched on
// letters and figures alone. A passage broken up on the page (a picture or another column between its lines) is found piece
// by piece. Pure: the boxes on screen are MarksLayer's business.
import type { PageItems } from "../pdf";
import type { ItemRange } from "../view/find";

/** A passage to light: its words, the part of them that matters most, and which one it is when the page says it twice. */
export interface Passage { text: string; marks?: readonly (readonly [number, number])[]; nth?: number }

export interface Squashed { s: string; /** For each character of `s`, its item and offsets there. */ item: number[]; start: number[]; end: number[] }
const KEEP = /[\p{L}\p{N}]/u;

/** Letters and figures only, lower case, ligatures opened, with where each came from. */
function squashInto(out: Squashed, text: string, item: number): void {
  let at = 0;
  for (const ch of text) {
    const start = at;
    at += ch.length;
    for (const c of ch.normalize("NFKD").toLowerCase()) {
      if (!KEEP.test(c)) continue;
      out.s += c;
      for (let k = 0; k < c.length; k++) { out.item.push(item); out.start.push(start); out.end.push(at); }
    }
  }
}
/** Letters and figures only, each with its place in `text`. */
export const squash = (text: string): Squashed => { const out: Squashed = { s: "", item: [], start: [], end: [] }; squashInto(out, text, 0); return out; };
/** How many letters and figures a text has: how the model's own page text counts places. */
export const squashedText = (text: string): string => squash(text).s;

/**
 * Where `words` stand in `text` by letters and figures alone, when they are there exactly once: a word that a line's end cut, a hyphen
 * there or a space that one of them does not have keeps nothing from being found.
 */
export function onceIn(text: string, words: string): [start: number, end: number] | null {
  const q = squashedText(words), t = squash(text), at = q ? t.s.indexOf(q) : -1;
  return at < 0 || t.s.indexOf(q, at + 1) >= 0 ? null : [t.start[at] as number, t.end[at + q.length - 1] as number];
}

/** The shortest run of letters taken as a piece of a broken-up passage. */
const PIECE = 14;

/** The passage's places on the page: all of it, and the parts of it to mark apart. Empty when it is not there. */
export function locatePassage(items: PageItems, p: Passage): { text: ItemRange[]; marks: ItemRange[] } {
  const none = { text: [], marks: [] };
  const q = squash(p.text);
  if (!q.s) return none;
  const page: Squashed = { s: "", item: [], start: [], end: [] };
  items.strs.forEach((t, i) => { squashInto(page, t, i); });
  /** For each letter of the passage, its place on the page, or -1. */
  const at = new Int32Array(q.s.length).fill(-1);
  let hit = page.s.indexOf(q.s);
  for (let n = p.nth ?? 0; n > 0 && hit >= 0; n--) { const next = page.s.indexOf(q.s, hit + 1); if (next < 0) break; hit = next; }
  if (hit >= 0) for (let i = 0; i < at.length; i++) at[i] = hit + i;
  else {
    let i = 0, from = 0;
    while (i + PIECE <= q.s.length) {
      const piece = q.s.slice(i, i + PIECE);
      let k = page.s.indexOf(piece, from);
      if (k < 0) k = page.s.indexOf(piece);
      if (k < 0) { i++; continue; }
      let n = PIECE;
      while (i + n < q.s.length && page.s[k + n] === q.s[i + n]) n++;
      for (let j = 0; j < n; j++) at[i + j] = k + j;
      i += n; from = k + n;
    }
    // Too little of it to say it is there.
    if (at.reduce((n, v) => n + (v >= 0 ? 1 : 0), 0) < q.s.length * 0.4) return none;
  }
  const ranges = (want: (i: number) => boolean): ItemRange[] => {
    const out: ItemRange[] = [];
    let last = -2;
    for (let i = 0; i < at.length; i++) {
      const c = at[i] as number;
      if (c < 0 || !want(i)) continue;
      const item = page.item[c] as number, open = out.at(-1);
      if (open && open.item === item && c === last + 1) open.end = page.end[c] as number;
      else out.push({ item, start: page.start[c] as number, end: page.end[c] as number });
      last = c;
    }
    return out;
  };
  const marks = p.marks ?? [];
  return { text: ranges(() => true), marks: marks.length ? ranges((i) => marks.some(([a, b]) => (q.start[i] as number) >= a && (q.end[i] as number) <= b)) : [] };
}

/** Which one of the page's equal passages this is: how many come before it in the page's own order. */
export function nthOnPage(blocks: readonly { id: string; text: string }[], blockId: string, text: string): number {
  const q = squashedText(text);
  if (!q) return 0;
  let n = 0;
  for (const b of blocks) {
    if (b.id === blockId) break;
    const s = squashedText(b.text);
    for (let k = s.indexOf(q); k >= 0; k = s.indexOf(q, k + 1)) n++;
  }
  return n;
}

export interface UnitBox { x: number; y: number; w: number; h: number }
/** Boxes on one line run together, so a passage reads as lines and not as the pieces the page was set in. */
export function joinLines<B extends UnitBox>(boxes: readonly B[]): UnitBox[] {
  const lines: UnitBox[] = [];
  for (const b of [...boxes].sort((a, c) => a.y - c.y || a.x - c.x)) {
    const mid = b.y + b.h / 2;
    // Beside it on the same line, and not across a gutter in the next column.
    const l = lines.find((o) => mid > o.y && mid < o.y + o.h && b.x - (o.x + o.w) < 0.03 && o.x - (b.x + b.w) < 0.03);
    if (!l) { lines.push({ x: b.x, y: b.y, w: b.w, h: b.h }); continue; }
    const r = Math.max(l.x + l.w, b.x + b.w), t = Math.max(l.y + l.h, b.y + b.h);
    l.x = Math.min(l.x, b.x); l.y = Math.min(l.y, b.y); l.w = r - l.x; l.h = t - l.y;
  }
  return lines;
}
