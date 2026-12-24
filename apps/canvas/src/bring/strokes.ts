// Lines drawn by hand in another tool. Canvas has no pen, so the strokes that stand together become one picture, drawn on this device from
// numbers alone. Pure: it writes the drawing, and boardPictures.ts makes the small copy of it.
import type { ParentId, Rect } from "../model";
import type { Pt } from "../transform";

export interface Stroke { points: Pt[]; colour: string; width: number; /** The inside of a closed line, when it is filled. */ fill?: string | undefined; parent: ParentId }

/** Strokes nearer than this belong to one drawing, as the letters of a word do. */
const NEAR = 24, PAD = 8, SIDE = 720;
/** Most points kept of all strokes together. */
export const POINTS_MAX = 200_000;

const boxOf = (s: Stroke): Rect => {
  let x0 = Number.POSITIVE_INFINITY, y0 = x0, x1 = Number.NEGATIVE_INFINITY, y1 = x1;
  for (const p of s.points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
const near = (a: Rect, b: Rect): boolean => a.x - NEAR <= b.x + b.w && b.x - NEAR <= a.x + a.w && a.y - NEAR <= b.y + b.h && b.y - NEAR <= a.y + a.h;
const join = (a: Rect, b: Rect): Rect => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

interface Drawing { parent: ParentId; box: Rect; strokes: Stroke[] }
/** The most drawings of one file: each becomes a picture, and a board holds only so many bytes of them. */
export const DRAWINGS_MAX = 200;

/** The strokes as drawings: those in one frame that stand together, with the box they fill. `dropped`: strokes past the most there can be. */
export function drawingsOf(strokes: readonly Stroke[]): { drawings: Drawing[]; dropped: number } {
  const out: Drawing[] = [];
  let dropped = 0;
  for (const s of strokes) {
    if (!s.points.length) continue;
    let mine: Drawing = { parent: s.parent, box: boxOf(s), strokes: [s] };
    // Joining two drawings can bring a third near, so it is looked at again until nothing joins.
    for (let i = 0; i < out.length; ) {
      const o = out[i];
      if (!o || o.parent !== mine.parent || !near(o.box, mine.box)) { i++; continue; }
      for (const m of mine.strokes) o.strokes.push(m);
      mine = { parent: o.parent, box: join(o.box, mine.box), strokes: o.strokes };
      out.splice(i, 1);
      i = 0;
    }
    if (out.length < DRAWINGS_MAX) out.push(mine); else dropped++;
  }
  return { drawings: out.map((d) => ({ ...d, box: { x: d.box.x - PAD, y: d.box.y - PAD, w: d.box.w + 2 * PAD, h: d.box.h + 2 * PAD } })), dropped };
}

const n = (v: number): string => String(Math.round(v * 10) / 10);
/** One drawing as an SVG: paths of numbers and plain colours, nothing else of the file. */
export function drawingSvg(d: { box: Rect; strokes: readonly Stroke[] }): string {
  const { box } = d, k = Math.min(2, SIDE / Math.max(box.w, box.h, 1));
  const path = (s: Stroke): string => {
    const [first, ...rest] = s.points;
    if (!first) return "";
    // A dot is a line to itself: the round end draws it.
    const to = rest.length ? rest : [first];
    return `<path d="M${n(first.x - box.x)} ${n(first.y - box.y)}${to.map((p) => `L${n(p.x - box.x)} ${n(p.y - box.y)}`).join("")}" fill="${s.fill ?? "none"}" stroke="${s.colour}" stroke-width="${n(Math.max(0.5, Math.min(60, s.width)))}"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(box.w * k))}" height="${Math.max(1, Math.round(box.h * k))}" viewBox="0 0 ${n(box.w)} ${n(box.h)}" stroke-linecap="round" stroke-linejoin="round">${d.strokes.map(path).join("")}</svg>`;
}
