// Where the cards stand: so many beside each other, all of one height, under headings or without. All of it is counted and nothing is
// measured, so that of 200,000 cards only the ones near the screen are drawn and any of them can be gone to. Pure.
import type { Deck } from "../cardParts";

export type Size = "small" | "medium" | "large";
export const SIZES: readonly Size[] = ["small", "medium", "large"];
export const GAP = 10, SIDE = 14, HEAD = 40;
/** Per size: the least width of a card, the lines of its name and how high one is, and the line of the large figure. cards.css has the same type sizes. */
const OF: Record<Size, { wide: number; lines: number; line: number; figure: number }> = {
  small: { wide: 156, lines: 1, line: 17, figure: 23 }, medium: { wide: 232, lines: 2, line: 17, figure: 26 }, large: { wide: 330, lines: 3, line: 20, figure: 36 },
};
const PAD = 20, BETWEEN = 6, FIELD = 21, SORT = 18;
export const titleLines = (size: Size): number => OF[size].lines;
/** The height of every card, before the person's text size. */
export function heightOf(size: Size, deck: Pick<Deck, "show" | "figure" | "tells">): number {
  const s = OF[size];
  return PAD + s.lines * s.line + (deck.tells ? SORT + BETWEEN : 0) + (deck.figure >= 0 ? s.figure + BETWEEN : 0) + (deck.show.length ? BETWEEN + deck.show.length * FIELD : 0);
}
export const across = (width: number, size: Size, scale = 1): number => Math.max(1, Math.floor((width - 2 * SIDE + GAP) / (OF[size].wide * scale + GAP)));

export interface Block { top: number; height: number; /** Where its cards begin, under its heading. */ cards: number; lines: number; rows: readonly number[] }
export interface Plan { blocks: Block[]; height: number; cols: number; step: number }
/** `step`: from one line of cards to the next. `head`: the height of a heading, 0 for none. A folded group has its heading only. */
export function planOf(groups: readonly { rows: readonly number[]; shut?: boolean }[], cols: number, step: number, head: number): Plan {
  let top = 0;
  const blocks = groups.map((g): Block => { const rows = g.shut ? [] : g.rows, lines = Math.ceil(rows.length / cols), height = head + lines * step, b = { top, height, cards: top + head, lines, rows }; top += height; return b; });
  return { blocks, height: top, cols, step };
}
/** The lines of a block that are near what is seen, from and up to. */
export function near(p: Plan, b: Block, top: number, bottom: number, over = 2): readonly [from: number, to: number] {
  const from = Math.max(0, Math.floor((top - b.cards) / p.step) - over), to = Math.min(b.lines, Math.ceil((bottom - b.cards) / p.step) + over);
  return from < to ? [from, to] : [0, 0];
}
export interface Spot { block: number; at: number }
export function spotOf(p: Plan, row: number): Spot | null {
  for (let block = 0; block < p.blocks.length; block++) { const at = p.blocks[block].rows.indexOf(row); if (at >= 0) return { block, at }; }
  return null;
}
/** Where a line would have to be scrolled to for a card to be seen whole, or null when it is. */
export function scrollFor(p: Plan, s: Spot, top: number, room: number, head: number): number | null {
  const y = p.blocks[s.block].cards + Math.floor(s.at / p.cols) * p.step;
  return y - head < top ? Math.max(0, y - head) : y + p.step > top + room ? y + p.step - room : null;
}
const open = (p: Plan, from: number, by: number): number => { for (let i = from + by; i >= 0 && i < p.blocks.length; i += by) if (p.blocks[i].rows.length) return i; return -1; };
/** The card beside, above or under another one: along a line and on to the next, or in the same place of the line above or below. Null at the end. */
export function step(p: Plan, s: Spot, x: number, y: number): Spot | null {
  const { cols } = p, n = p.blocks[s.block].rows.length;
  if (x) {
    const at = s.at + x;
    if (at >= 0 && at < n) return { block: s.block, at };
    const block = open(p, s.block, x);
    return block < 0 ? null : { block, at: x > 0 ? 0 : p.blocks[block].rows.length - 1 };
  }
  const at = s.at + y * cols, last = Math.ceil(n / cols) - 1, line = Math.floor(s.at / cols);
  if (at >= 0 && at < n) return { block: s.block, at };
  if (y > 0 && line < last) return { block: s.block, at: n - 1 };
  if (Math.abs(y) > 1) return { block: s.block, at: y > 0 ? n - 1 : 0 };
  const block = open(p, s.block, y);
  if (block < 0) return null;
  const m = p.blocks[block].rows.length, col = s.at % cols;
  return { block, at: Math.min(m - 1, y > 0 ? col : (Math.ceil(m / cols) - 1) * cols + col) };
}
