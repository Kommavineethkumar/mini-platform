// The lines of a map of code (docs/design/cross-app-flow.md, "Code from the Editor"): a connector that keeps the points it goes
// through, `via`, in the space of its parent, so it runs between the cards in place of over them. Drawn as one soft line, straight up or
// down at each point; Editor's own preview draws the same (apps/editor/src/codemap/way.ts). A card that was moved takes its end along,
// and points that are no longer on the way are passed over. A build that does not know the field draws the plain connector.
import { apply, type Mat, type Pt } from "../transform";

export const MAX_VIA = 80;
const STEPS = 10;
const read = new WeakMap<object, Pt[] | null>();
/** The points a connector goes through, or null when it has none that read. */
export function viaOf(v: unknown): readonly Pt[] | null {
  if (!Array.isArray(v)) return null;
  let pts = read.get(v);
  if (pts === undefined) {
    const list: unknown[] = v;
    pts = list.length <= MAX_VIA && list.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n))) ? (list as [number, number][]).map(([x, y]) => ({ x, y })) : null;
    read.set(v, pts);
  }
  return pts;
}

/** The line from `from` to `to`, or null when it can't run that way now: then it is drawn as any connector. `down`: whether it leaves downwards. */
export function codeWay(from: Pt, to: Pt, down: boolean, via: readonly Pt[], space: Mat): Pt[] | null {
  const on = down ? 1 : -1;
  if ((to.y - from.y) * on < 8) return null;
  const stops: Pt[] = [from];
  for (const v of via) { const p = apply(space, v), last = stops[stops.length - 1] ?? from; if ((p.y - last.y) * on > -0.5 && (to.y - p.y) * on > 0.5) stops.push(p); }
  stops.push(to);
  const out: Pt[] = [from];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1] ?? from, b = stops[i] ?? to, m = (a.y + b.y) / 2;
    if (Math.abs(a.x - b.x) < 0.5) { out.push(b); continue; }
    for (let k = 1; k <= STEPS; k++) {
      const t = k / STEPS, u = 1 - t;
      out.push({ x: u * u * (u + 3 * t) * a.x + t * t * (t + 3 * u) * b.x, y: u ** 3 * a.y + 3 * u * t * m + t ** 3 * b.y });
    }
  }
  return out;
}
