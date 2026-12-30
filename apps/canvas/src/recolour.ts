// The colour bar's own logic, with nothing on screen: which colours it offers, what the selection's colour is now,
// the one edit a pick makes, and where the bar sits over the selection. ColourBar.tsx lays it out (named apart from it so the two files differ by more than letter case).
import { isBox, isConnector, type BoxShape, type Doc, type DocOp, type Fill, type Shape, type ShapeId } from "./model";
import { apply, type Mat } from "./transform";
import type { Viewport } from "./tools";

/** The colours the bar offers, in the order the Inspect panel lists them; "None" stays in Inspect. */
export const BAR_FILLS = ["neutral", "accent", "ok", "progress", "danger", "private"] as const satisfies readonly Fill[];
export type BarFill = (typeof BAR_FILLS)[number];

/** Whether the bar can colour this shape: boxes (but not plain text, which has no colour of its own, nor a sticker, which keeps its own) and connectors. */
export const colourable = (s: Shape | undefined): boolean =>
  !!s && (isConnector(s) || (isBox(s) && s.kind !== "text" && s.kind !== "sticker"));

/** A shape's colour as a person sees it: a box's fill (its outline when it has no fill), a connector's line. */
function colourOf(s: Shape): Fill {
  if (isConnector(s)) return s.stroke;
  const b = s as BoxShape;
  return b.fill !== "none" ? b.fill : b.stroke;
}

/** The colour every colourable selected shape shares, else null (mixed, or nothing to colour). */
export function currentColour(doc: Doc, ids: readonly ShapeId[]): Fill | null {
  let found: Fill | null = null;
  for (const id of ids) {
    const s = doc.get(id);
    if (!colourable(s)) continue;
    const c = colourOf(s as Shape);
    if (found !== null && found !== c) return null;
    found = c;
  }
  return found;
}

/**
 * The updates that give every colourable selected shape `fill`, as one edit. A box's fill and outline both take it,
 * except a part that is "none" (a sticky has no outline, and keeps none); a connector's line takes it. Shapes that
 * already have it are left alone.
 */
export function colourOps(doc: Doc, ids: readonly ShapeId[], fill: BarFill): DocOp[] {
  const ops: DocOp[] = [];
  for (const id of new Set(ids)) {
    const s = doc.get(id);
    if (!s || !colourable(s)) continue;
    if (isConnector(s)) {
      if (s.stroke !== fill) ops.push({ op: "update", id, patch: { stroke: fill } as Partial<Shape> });
      continue;
    }
    const b = s as BoxShape;
    const patch: { fill?: Fill; stroke?: Fill } = {};
    if (b.fill !== "none" && b.fill !== fill) patch.fill = fill;
    if (b.stroke !== "none" && b.stroke !== fill) patch.stroke = fill;
    if (b.fill === "none" && b.stroke === "none") patch.fill = fill;
    if (Object.keys(patch).length) ops.push({ op: "update", id, patch: patch as Partial<Shape> });
  }
  return ops;
}

export interface ScreenRect { x: number; y: number; w: number; h: number }

/** From board coordinates to stage pixels, as the canvas draws the viewport. */
export const viewMatrix = (vp: Viewport): Mat => [vp.zoom, 0, 0, vp.zoom, -vp.x * vp.zoom, -vp.y * vp.zoom];

/** The box around board rects `rects`, in stage pixels; null for none. */
export function screenBounds(rects: readonly ScreenRect[], vp: Viewport): ScreenRect | null {
  if (!rects.length) return null;
  const m = viewMatrix(vp);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    const a = apply(m, { x: r.x, y: r.y }), b = apply(m, { x: r.x + r.w, y: r.y + r.h });
    x0 = Math.min(x0, a.x, b.x); y0 = Math.min(y0, a.y, b.y);
    x1 = Math.max(x1, a.x, b.x); y1 = Math.max(y1, a.y, b.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Whether any of the selection shows on the stage: with all of it scrolled away, a bar would float over shapes it is not about. */
export const inSight = (sel: ScreenRect, stage: { w: number; h: number }): boolean =>
  !stage.w || !stage.h || (sel.x + sel.w > 0 && sel.x < stage.w && sel.y + sel.h > 0 && sel.y < stage.h);

/** The room at the foot of the stage that the agent's pill takes (boardDock.css --dock-h): the bar stays above it. */
export const dockRoom = (stage: Element): number => (stage.querySelector(".board-dock") ? 60 : 0);

/** The box with `by` pixels of room on each side: what stands round a selection, for a bar to keep clear of. */
export const roomRound = (r: ScreenRect, by: number): ScreenRect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/** Space between the bar and the selection, and between the bar and the stage's edge. */
export const BAR_GAP = 10, BAR_MARGIN = 8;

/**
 * Where the bar goes: centred above the selection, below it when there is no room above, beside it when it reaches past
 * both the top and the foot of the stage, and always inside the stage (a selection reaching past every edge has the bar
 * at its foot, in sight). Of the places with room, above, below, right and left, the first one that hides no shape next to the
 * selection is taken; with none clear, the
 * one that covers least by `covers` (how much of the shapes there a place hides), and of equals the first, as above is where
 * the eye looks first.
 */
export function placeBar(sel: ScreenRect, bar: { w: number; h: number }, stage: { w: number; h: number }, covers?: (r: ScreenRect) => number): { x: number; y: number; below: boolean } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const x = clamp(sel.x + sel.w / 2 - bar.w / 2, BAR_MARGIN, stage.w - bar.w - BAR_MARGIN);
  // Beside the selection it is level with the middle of the part that shows.
  const top = Math.max(0, sel.y), foot = Math.min(stage.h, sel.y + sel.h);
  const level = clamp((top + foot) / 2 - bar.h / 2, BAR_MARGIN, stage.h - bar.h - BAR_MARGIN);
  const above = sel.y - BAR_GAP - bar.h, under = sel.y + sel.h + BAR_GAP, right = sel.x + sel.w + BAR_GAP, left = sel.x - BAR_GAP - bar.w;
  // A place off the far side of the stage has no room either: the selection is scrolled out of sight that way.
  const fits = (y: number) => y >= BAR_MARGIN && y + bar.h <= stage.h - BAR_MARGIN;
  const over = [...(fits(above) ? [{ x, y: above, below: false }] : []), ...(fits(under) ? [{ x, y: under, below: true }] : [])];
  const beside = [...(right >= BAR_MARGIN && right + bar.w <= stage.w - BAR_MARGIN ? [right] : []), ...(left >= BAR_MARGIN && left + bar.w <= stage.w - BAR_MARGIN ? [left] : [])]
    .map((at) => ({ x: at, y: level, below: false }));
  const spots = covers || !over.length ? [...over, ...beside] : over;
  const roomAbove = above >= BAR_MARGIN;
  let least = Infinity, best: (typeof spots)[number] | undefined;
  for (const p of spots) {
    const n = covers?.({ x: p.x, y: p.y, w: bar.w, h: bar.h }) ?? 0;
    if (n < least) { least = n; best = p; }
    if (!n) break;
  }
  const at = best
    ?? { x, y: clamp(roomAbove ? above : under, BAR_MARGIN, stage.h - bar.h - BAR_MARGIN), below: !roomAbove };
  return { x: Math.round(at.x), y: Math.round(at.y), below: at.below };
}

/** The bar's size in pixels, as styles.css draws it: six 28px swatches 2px apart inside 4px of padding. */
export const BAR_SIZE = { w: BAR_FILLS.length * 28 + (BAR_FILLS.length - 1) * 2 + 8, h: 36 } as const;
/** The same under a finger (pointer: coarse in styles.css): each swatch is a 44px target (--hit there). */
export const BAR_TOUCH_SIZE = { w: BAR_FILLS.length * 44 + (BAR_FILLS.length - 1) * 2 + 8, h: 52 } as const;
/** The size of a bar of `n` buttons, each as large as a swatch: the colours, the text size, or both. */
export const barSize = (n: number, touch: boolean): { w: number; h: number } => ({ w: n * (touch ? 44 : 28) + (n - 1) * 2 + 8, h: (touch ? BAR_TOUCH_SIZE : BAR_SIZE).h });

/** Whether a bar placed here covers the Add pill (Labs, pour), which rests at the top middle of the board: about 80 by 40 pixels there. */
export const overAdd = (x: number, y: number, w: number, stageW: number): boolean => y < 40 && x < stageW / 2 + 40 && x + w > stageW / 2 - 40;

/** Whether styles.css gives the bar its finger-sized swatches: a coarse pointer, unless the host marked it fine. */
export function fingerSized(win: { matchMedia?: (q: string) => { matches: boolean }; document?: Document } | undefined = globalThis as never): boolean {
  try {
    if (win?.document?.documentElement?.getAttribute("data-pointer") === "fine") return false;
    return win?.matchMedia?.("(pointer: coarse)").matches ?? false;
  } catch { return false; }
}
