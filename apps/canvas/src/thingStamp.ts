// Cards of other apps' things as kept pictures: words, hairlines and a soft shadow take long to paint, and a board that is being moved
// paints them again in every frame. A card that is painted a second time at the same size on the screen is painted once more into a
// picture of its own, and from then on that picture is laid down. While the board is zoomed each frame has another size, so nothing is
// kept then. The pictures are held up to a little more than the board's own canvas, and those not seen for a while are let go.
interface Stamp { canvas: HTMLCanvasElement | null; scale: number; rests: boolean; seen: number }
type Paint = (g: CanvasRenderingContext2D) => void;

const stamps = new Map<Paint, Stamp>();
let frame = 0, held = 0, most = 0;
/** Frames a picture is kept for without being laid down. */
const IDLE = 240;
/** Room round a card for its shadow, in screen pixels. */
const EDGE = 28;

const drop = (p: Paint, s: Stamp) => { stamps.delete(p); if (s.canvas) { held -= s.canvas.width * s.canvas.height; s.canvas.width = 0; s.canvas.height = 0; } };
/** Called before each frame of the board, with how many pixels it has. */
export function stampFrame(pixels: number): void {
  frame++; most = Math.max(4e6, pixels * 3);
  if (frame % 60 === 0) for (const [p, s] of stamps) if (frame - s.seen > IDLE) drop(p, s);
}

/**
 * Lays down the picture of a card, with its corner at `x`, `y` in pixels of the canvas, moved to a whole one; false when there is none yet
 * and the card is to be painted itself. `paint` is the card's own drawing (it is another function once the card changed), `whole` paints it with what
 * lies under it, and `rests` is whether that is a shadow.
 */
export function stampThing(g: CanvasRenderingContext2D, paint: Paint, whole: Paint, size: { w: number; h: number }, at: { x: number; y: number; scale: number; dpr: number }, rests: boolean): boolean {
  let s = stamps.get(paint);
  if (!s || s.scale !== at.scale || s.rests !== rests) {
    if (s) drop(paint, s);
    stamps.set(paint, { canvas: null, scale: at.scale, rests, seen: frame });
    return false;
  }
  const edge = Math.ceil(EDGE * at.dpr);
  if (!s.canvas) {
    const w = Math.ceil(size.w * at.scale) + edge * 2, h = Math.ceil(size.h * at.scale) + edge * 2;
    if (w * h > most / 4) return false;
    // The ones seen longest ago make room, and never one that is on the board now.
    for (const [p, old] of stamps) { if (held + w * h <= most) break; if (old.canvas && old.seen < frame - 1) drop(p, old); }
    if (held + w * h > most) return false;
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const into = canvas.getContext("2d");
    if (!into) return false;
    into.setTransform(at.scale, 0, 0, at.scale, edge, edge);
    whole(into);
    s = { ...s, canvas };
    held += w * h;
  }
  s.seen = frame;
  stamps.delete(paint); stamps.set(paint, s);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(s.canvas as HTMLCanvasElement, Math.round(at.x) - edge, Math.round(at.y) - edge);
  g.restore();
  return true;
}
