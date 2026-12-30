// Typing into a box on the board: where the editor's words sit so they line up with the words the board draws (render.ts
// `label` for a shape's centred label, the top-left lines of a text shape), how tall a sticky or text box must be to hold
// what is typed, the height it is drawn at while it grows there, and where the caret lands when a double-click opens
// the editor. The layout is pure, with the width of a piece of text from whoever calls; the growth is one small piece
// of shared state, read by the draw loop (useDrawLoop.ts) and written by the editor (BoardView.tsx).
import { canvasTextMeasure } from "./exportImage";
import { fitEase } from "./motion";
import type { Pt } from "./tools";
import { isMoreKind, wordShare } from "./moreShapes";
import { LINE, TEXT_SIZE, labelPad, runsLeftward, wholeLetters, wrapLines } from "./textLayout";
import type { ShapeId } from "./model";
import { fontCss, laidHere, layWords, letterAt, type Face, type Measure } from "./wordLayout";
import type { WordLook } from "./wordStyle";

/** The width of a piece of text at the size the shape's words are drawn at: the board's text size unless `px` says another. */
export type { Measure } from "./wordLayout";

/** Room under the last line of a text shape, as the text tool has always left. */
const TEXT_TAIL = 8;

/** Whether typing into this kind of box grows it: only a sticky note and a text shape. */
export const grows = (kind: string | undefined): kind is "sticky" | "text" => kind === "sticky" || kind === "text";

/** How far a centred label sits in from the sides of its box (textLayout.ts, shared with render.ts and the SVG export). */
export { labelPad };

/**
 * Where the editor's words go in a `w` by `h` box of `kind`, in board units: the side padding, the padding above the
 * first line and the alignment. A text shape's lines start at its top-left corner; the canvas's "top" baseline sits half
 * a line's leading higher than a text field's first line, so `top` is that much above the box. Any other box centres
 * its label both ways, as render.ts `label` does.
 */
export function editorLayout(kind: string, text: string, w: number, h: number, measure: Measure, px = TEXT_SIZE, look?: WordLook | null): { side: number; top: number; centre: boolean } {
  if (laidHere(kind, text, look)) { const l = layWords(kind, text, w, h, look, measure, px); return { side: l.side, top: l.top - (kind === "text" ? ((LINE - 1) / 2) * px : 0), centre: kind !== "text" }; }
  if (kind === "text") return { side: 0, top: -((LINE - 1) / 2) * px, centre: false };
  const n = Math.max(1, linesOf(kind, text, w, measure).length);
  return { side: labelPad(w), top: Math.max(0, (h - n * px * LINE) / 2), centre: true };
}

/** The lines `text` wraps to in a box of `kind` that is `w` wide, as the board draws them. */
export function linesOf(kind: string, text: string, w: number, measure: Measure): string[] {
  const room = w * wordShare(kind)[2];
  return wrapLines(text, kind === "text" ? w : Math.max(1, room - labelPad(room) * 2), measure, room);
}

/** How many lines `text` takes in a box of `kind` that is `w` wide, whatever it looks like (`look`, wordStyle.ts). */
const linesIn = (kind: string, text: string, w: number, h: number, measure: Measure, px: number, look?: WordLook | null): number =>
  laidHere(kind, text, look) ? layWords(kind, text, w, h, look, measure, px).total : linesOf(kind, text, w, measure).length;

/** How tall a sticky or text box `w` wide and `h` tall must be to hold `text`: never less than `h`. */
export function heightFor(kind: string, text: string, w: number, h: number, measure: Measure, px = TEXT_SIZE, look?: WordLook | null): number {
  if (!grows(kind)) return h;
  const n = linesIn(kind, text, w, h, measure, px, look), step = px * LINE;
  const need = kind === "text" ? Math.ceil(n * step) + TEXT_TAIL : Math.ceil(n * step + labelPad(w) * 2);
  return Math.max(h, need);
}

/** Room over and under a shape's words together, when it grows to hold them. */
const AIR = 12;
/** How much of its height a shape's words can take before they stand over its outline: a diamond is as wide as its words only near its middle. */
const SHARE: Readonly<Record<string, number>> = { diamond: 0.5, ellipse: 0.7, cylinder: 0.7 };

/**
 * How tall a shape with a label in its middle (a rectangle, a diamond) is once `text` is typed into it: it makes room for
 * every line, and is never shorter than `h`. It grows by the same whole number over and under, so its middle, where
 * connectors meet it, stays where it is.
 */
export function shapeHeightFor(kind: string, text: string, w: number, h: number, measure: Measure, px = TEXT_SIZE, look?: WordLook | null): number {
  if (!text.trim()) return h;
  const words = linesIn(kind, text, w, h, measure, px, look) * px * LINE, share = SHARE[kind] ?? (isMoreKind(kind) ? wordShare(kind)[3] : undefined);
  const need = share ? words / share : words + AIR;
  return need <= h ? h : h + 2 * Math.ceil((need - h) / 2);
}

/**
 * Where in `text` the caret goes for a press at `at`, in board units from the box's top-left corner: on the line under
 * the press, between the two letters nearest it. Lines are laid out as `linesOf` and `editorLayout` place them.
 */
export function caretAt(kind: string, text: string, w: number, h: number, measure: Measure, at: Pt, px = TEXT_SIZE, look?: WordLook | null): number {
  if (laidHere(kind, text, look)) return letterAt(text, layWords(kind, text, w, h, look, measure, px), look, measure, at);
  const { side, top, centre } = editorLayout(kind, text, w, h, measure, px);
  const inner = kind === "text" ? w : Math.max(1, w - side * 2);
  // Each wrapped line with where it starts in `text`. wrapLines works per paragraph and drops only white space.
  const rows: { line: string; start: number }[] = [];
  let para = 0;
  for (const p of text.split("\n")) {
    let from = 0;
    for (const line of wrapLines(p, inner, measure, w)) {
      const i = line ? p.indexOf(line, from) : from;
      const at0 = i < 0 ? from : i;
      rows.push({ line, start: para + at0 });
      from = at0 + line.length;
    }
    para += p.length + 1;
  }
  if (!rows.length) return 0;
  const row = rows[Math.min(rows.length - 1, Math.max(0, Math.floor((at.y - top) / (px * LINE))))];
  const left = side + (centre ? (inner - measure(row.line)) / 2 : 0);
  const whole = runsLeftward(text) ? measure(row.line) : null;
  let best = 0, gap = Infinity;
  for (let k = 0; k <= row.line.length; k++) {
    if (wholeLetters(row.line, k) !== k) continue;
    const wide = measure(row.line.slice(0, k)), d = Math.abs(left + (whole === null ? wide : whole - wide) - at.x);
    if (d < gap) { gap = d; best = k; }
  }
  return row.start + best;
}

const measures = new Map<string, Measure>();
/** The width of text in `font` at `px`, the board's text size unless another is given, measured on a canvas (estimated where there is none). */
export function measureFor(font: string, px = TEXT_SIZE): Measure {
  const key = `${px}|${font}`;
  let m = measures.get(key);
  if (!m) {
    const t = canvasTextMeasure(font), made: Measure = (text) => t.width(text, px);
    // In bold, in italic or in another face: each its own measure, kept with the others.
    const faces = new Map<string, Measure>();
    made.as = (face: Face) => {
      const css = fontCss(px, face, font), had = faces.get(css), f: Measure = had ?? ((text) => t.width(text, px, face));
      if (!had) faces.set(css, f);
      return f;
    };
    m = made;
    measures.set(key, m);
  }
  return m;
}
/** The font the board draws text in, read from the element's theme. */
export function fontOf(el: Element | null | undefined): string {
  const css = el && typeof getComputedStyle === "function" ? getComputedStyle(el).getPropertyValue("--font").trim() : "";
  return css || "system-ui, sans-serif";
}

// The box being typed into, while it grows: from what height, to what, since when, and for which text. `round`: over and
// under alike, from the height it had when the editor opened.
let live: { id: ShapeId; from: number; to: number; since: number; text: string; round?: number } | null = null;
let field: HTMLElement | null = null;
const listeners = new Set<() => void>();
const tell = () => { for (const f of listeners) f(); };

/**
 * The box `id`, `base` tall when the editor opened, should be `to` tall to hold `text`. It eases there from wherever it
 * is drawn now, or is there at once when `instant` (reduced motion). `middle`: its middle stays where it is (shapeHeightFor).
 */
export function growTo(id: ShapeId, base: number, to: number, text: string, t: number, instant: boolean, middle = false): void {
  const same = live?.id === id;
  keepWordsStill(id);
  if (same && live!.to === to) { live!.text = text; return; }
  const from = instant ? to : same ? (shownHeight(id, t)?.h ?? base) : base;
  live = { id, from, to, since: t, text, ...(middle ? { round: base } : {}) };
  tell();
}
/** The editor closed: the box is drawn from the doc again. */
export function endGrow(): void {
  if (!live) return;
  live = null;
  tell();
}
/** How tall the box being typed into is drawn at `t`, how much higher its top is then, and whether it is still easing; null when it is not growing. */
export function shownHeight(id: ShapeId, t: number): { h: number; up?: number; easing: boolean } | null {
  if (!live || live.id !== id) return null;
  const e = fitEase(live.from, live.to, t - live.since), h = e ?? live.to;
  return { h, ...(live.round === undefined ? {} : { up: (h - live.round) / 2 }), easing: e !== null };
}
/** The height the box ends at when `text` is what was typed into it, as the editor last worked it out. */
export function grownFor(id: ShapeId, text: string): number | null {
  return live && live.id === id && live.text === text ? live.to : null;
}
/** Run `f` whenever the growing box changes, so the board is painted again; returns what stops it. */
export function onGrow(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** The editor's field, so the draw loop can size it with the box it covers. */
export function setEditorField(el: HTMLElement | null): void { field = el; }
/** Size the editor for `id` to `px` tall on screen, keeping its height in step with the box drawn under it. */
export function sizeEditor(id: ShapeId, px: number): void {
  if (field?.isConnected && field.dataset["shape"] === id) { field.style.height = `${px}px`; keepWordsStill(id); }
}
/**
 * A line typed past the bottom of a box that is still easing taller would scroll the field to keep the caret in view,
 * lifting every line above it for a frame or two before the box catches up. The box always grows to hold every line, so
 * the field never needs to scroll: keep it at the top and let the box bring the new line into view.
 */
function keepWordsStill(id: ShapeId): void {
  if (field?.isConnected && field.dataset["shape"] === id && field.scrollTop !== 0) field.scrollTop = 0;
}

// Where a double-click opened the editor, so the caret goes there rather than at the end.
let aimed: { id: ShapeId; at: Pt } | null = null;
/** A double-click at `at` (board units) is opening the editor on `id`. */
export function aimCaret(id: ShapeId, at: Pt): void { aimed = { id, at }; }
/** Where the double-click that opened the editor on `id` was, once; null when it was opened some other way. */
export function takeAim(id: ShapeId): Pt | null {
  const a = aimed;
  aimed = null;
  return a && a.id === id ? a.at : null;
}
