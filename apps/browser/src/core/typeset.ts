// Typeset Reader (Labs): Reader sets the article as a typeset page instead of a plain column. A measure of about 66 characters,
// one leading for the whole page so every line sits on the same rhythm, a real modular type scale for headings, the article's
// footnotes and sidenotes moved into the margin beside the passage that references them, figures kept, and your own margin
// notes (the thought beside a highlight) shown next to their passage.
//
// This file is the pure part: the scale, when to justify, how a block's text splits into marked runs and note references, and
// which notes sit beside which block. No DOM, no storage, no `mini`. The view is ui/Typeset.tsx; extraction (notes moved out,
// figures kept) is core/reader.ts with `typeset: true`.

import type { Article, ArticleNote, Block, NoteRef } from "./reader";
import type { HighlightColor } from "./highlights";

/** A size and the line height that keeps it on the page's rhythm, both in px. */
export interface Step { size: number; lh: number }

export interface Scale {
  /** The body size and the rhythm unit (its line height): every block's height is a multiple of `unit`. */
  base: number;
  unit: number;
  ratio: number;
  title: Step;
  h2: Step;
  h3: Step;
  h4: Step;
  /** Notes, captions and the byline: one step below the body. */
  small: Step;
}

/** The leading of body text, and the ratio between steps of the scale (a major third). */
export const LEADING = 1.5;
export const RATIO = 1.25;
/** The most characters on a line of body text, the classic 45 to 75 range's comfortable middle. */
export const MEASURE_CH = 66;

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A modular type scale on one rhythm. The body line height is the unit; a heading's line height is the smallest whole number
 * of units that gives it at least 1.1 times its size, so headings never crowd and the page keeps its rhythm. Small text (notes,
 * captions) has a line height of a whole number of half units, so it comes back onto the rhythm every other line.
 */
export function typeScale(base: number, ratio = RATIO, leading = LEADING): Scale {
  return scaleAt(Math.max(10, Math.min(40, Number.isFinite(base) ? base : 19)), ratio, leading);
}

/** The Browser's page zoom, as `setZoom` keeps it (pages.ts): 30 to 300 percent. */
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 3;
const zoomOf = (zoom: number | undefined) => (typeof zoom === "number" && Number.isFinite(zoom) ? Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom)) : 1);

/**
 * The scale at the tab's zoom (Cmd + and Cmd −, the Zoom row): the Reader's text size, clamped as `typeScale` clamps it, times
 * the zoom. Every step, the rhythm, the measure (in `ch`) and the margin (in body sizes) grow and shrink together, so zoom changes
 * the size of the page and never its proportions.
 */
export function zoomedScale(size: number, zoom?: number, ratio = RATIO, leading = LEADING): Scale {
  const s = typeScale(size, ratio, leading);
  const z = zoomOf(zoom);
  return z === 1 ? s : scaleAt(round(s.base * z), ratio, leading);
}

function scaleAt(b: number, ratio: number, leading: number): Scale {
  const unit = round(b * leading);
  const step = (power: number): Step => {
    const size = round(b * ratio ** power);
    return { size, lh: round(Math.max(1, Math.ceil((size * 1.1) / unit - 1e-9)) * unit) };
  };
  const smallSize = round(b / ratio);
  return {
    base: b, unit, ratio,
    title: step(4), h2: step(2), h3: step(1), h4: { size: b, lh: unit },
    small: { size: smallSize, lh: round(Math.max(0.5, Math.ceil((smallSize * 1.3) / (unit / 2) - 1e-9) / 2) * unit) },
  };
}

/** The scale as the CSS custom properties the typeset view reads. */
export function scaleVars(s: Scale): Record<string, string> {
  const px = (n: number) => `${n}px`;
  return {
    "--ts-base": px(s.base), "--ts-lh": px(s.unit),
    "--ts-title": px(s.title.size), "--ts-title-lh": px(s.title.lh),
    "--ts-h2": px(s.h2.size), "--ts-h2-lh": px(s.h2.lh),
    "--ts-h3": px(s.h3.size), "--ts-h3-lh": px(s.h3.lh),
    "--ts-h4": px(s.h4.size), "--ts-h4-lh": px(s.h4.lh),
    "--ts-small": px(s.small.size), "--ts-small-lh": px(s.small.lh),
    "--ts-measure": `${MEASURE_CH}ch`,
  };
}

/** About how wide one `ch` of body text is, in body sizes: the zero of a book serif is about half an em. */
export const CH_EM = 0.5;
/** The fewest characters a line keeps when the margin opens beside it; below this the notes go under their paragraph instead. */
export const MIN_MEASURE_CH = 45;
/** The margin's width and the gutter before it, in body sizes (`--ts-margin` and `--ts-gutter` in styles.css). */
export const MARGIN_EM = 12;
export const GUTTER_EM = 2;
/** The page's side padding (`--sp-6`), on each side of the text and again after the margin. */
export const PAGE_PAD = 24;

/**
 * Whether a page `width` px wide has room for the margin beside the text at this scale: the text keeps at least
 * `MIN_MEASURE_CH` characters a line next to a margin of `MARGIN_EM` body sizes. At 100 percent and a 19 px body that is about
 * 770 px, close to where the margin always opened; zoomed in, a pane needs to be wider in step, and until it is the notes sit
 * under their paragraph, so a zoom never crushes the text into a sliver or pushes notes over it.
 */
export function marginFits(width: number, s: Pick<Scale, "base">): boolean {
  if (!Number.isFinite(width) || width <= 0) return false;
  const text = width - PAGE_PAD * 3 - (MARGIN_EM + GUTTER_EM) * s.base;
  return text >= MIN_MEASURE_CH * CH_EM * s.base;
}

/**
 * Whether text in `lang` may be justified. Justified text needs hyphenation to avoid rivers, and hyphenation needs the language,
 * so text in an unknown language stays ragged. Chinese, Japanese, Korean and Thai are not hyphenated, so they stay as the page set them.
 */
export function canJustify(lang: string | undefined): boolean {
  if (!lang) return false;
  const primary = lang.toLowerCase().split("-")[0] ?? "";
  return /^[a-z]{2,3}$/.test(primary) && !["zh", "ja", "ko", "th", "lo", "km", "my"].includes(primary);
}

/** A piece of a block, for drawing: text (marked by a highlight or not), or a note reference between two characters. */
export type Piece =
  | { kind: "text"; text: string; id?: string; color?: HighlightColor }
  | { kind: "ref"; note: string };

/**
 * A block's text split into pieces: the highlight marks' runs, cut again wherever a note is referenced, with the reference
 * between them. References keep their order; one past the end of the text goes last. Text pieces joined give the text back
 * exactly, so offsets taken from the drawn text (the selection) still match the block.
 */
export function piecesOf(text: string, runs: readonly { text: string; id?: string; color?: HighlightColor }[], refs: readonly NoteRef[] = []): Piece[] {
  const sorted = [...refs].map((r) => ({ ...r, at: Math.max(0, Math.min(text.length, r.at)) })).sort((a, b) => a.at - b.at);
  const out: Piece[] = [];
  let pos = 0;
  let k = 0;
  const textPiece = (t: string, r: { id?: string; color?: HighlightColor }): Piece => ({ kind: "text", text: t, ...(r.id ? { id: r.id, color: r.color } : {}) });
  for (const run of runs) {
    const end = pos + run.text.length;
    let from = pos;
    while (k < sorted.length && sorted[k]!.at < end) {
      const at = sorted[k]!.at;
      if (at > from) out.push(textPiece(run.text.slice(from - pos, at - pos), run));
      out.push({ kind: "ref", note: sorted[k]!.note });
      from = Math.max(from, at);
      k++;
    }
    if (end > from) out.push(textPiece(run.text.slice(from - pos), run));
    pos = end;
  }
  while (k < sorted.length) out.push({ kind: "ref", note: sorted[k++]!.note });
  return out.filter((p) => p.kind === "ref" || p.text.length > 0);
}

/** Each note beside the block that first references it, in order. A note referenced again later stays where it first was. */
export function notesByBlock(blocks: readonly Block[], notes: readonly ArticleNote[] = []): Map<number, ArticleNote[]> {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const placed = new Set<string>();
  const out = new Map<number, ArticleNote[]>();
  blocks.forEach((b, i) => {
    if (b.t === "code" || !b.refs) return;
    for (const r of [...b.refs].sort((x, y) => x.at - y.at)) {
      const n = byId.get(r.note);
      if (!n || placed.has(n.id)) continue;
      placed.add(n.id);
      out.set(i, [...(out.get(i) ?? []), n]);
    }
  });
  return out;
}

/** One of your margin notes: the thought beside a highlight, with the passage it speaks about. */
export interface MarginNote { id: string; color: HighlightColor; note: string; quote: string; editing?: boolean }

/**
 * Your margin notes beside the block where their passage starts. A highlight is a margin note once it carries a thought, or
 * while one is being written for it (`editing`). Highlights whose passage is no longer in the article have no place in the margin.
 */
export function marginNotesByBlock(
  anchored: readonly { highlight: { id: string; color: HighlightColor; note?: string }; parts: readonly { block: number; start: number; text: string }[]; found: boolean }[],
  editing: string | null = null,
): Map<number, MarginNote[]> {
  const out = new Map<number, MarginNote[]>();
  const sorted = [...anchored].filter((a) => a.found && a.parts.length && (a.highlight.note || a.highlight.id === editing))
    .sort((a, b) => a.parts[0]!.block - b.parts[0]!.block || a.parts[0]!.start - b.parts[0]!.start);
  for (const a of sorted) {
    const block = a.parts[0]!.block;
    const m: MarginNote = { id: a.highlight.id, color: a.highlight.color, note: a.highlight.note ?? "", quote: a.parts.map((p) => p.text).join(" "), ...(a.highlight.id === editing ? { editing: true } : {}) };
    out.set(block, [...(out.get(block) ?? []), m]);
  }
  return out;
}

/** The first paragraph of the article: it opens with a drop cap when it starts with a letter. */
export function dropCapBlock(blocks: readonly Block[]): number {
  const i = blocks.findIndex((b) => b.t === "p");
  if (i < 0) return -1;
  const b = blocks[i]!;
  return /^\p{L}/u.test(b.text) && b.text.length >= 80 ? i : -1;
}

/** A figure is set wide (across the text and the margin) when it is clearly landscape. */
export const wideFigure = (b: Extract<Block, { t: "figure" }>): boolean => !!(b.w && b.h && b.w >= b.h * 1.6 && b.w >= 900);

/** Plain words for a note reference, for screen readers: "Note 3" or "Margin note". */
export function refLabel(note: ArticleNote | undefined): string {
  if (!note) return "Note";
  return note.label ? `Note ${note.label}` : "Margin note";
}

/** True when the article was read for typesetting (it may still have no notes or figures). */
export const isTypeset = (a: Pick<Article, "typeset">): boolean => a.typeset === true;
