// Loops (Labs, `labsLoops`, off by default): in a diagram, the line that closes a loop (a step that goes back to an
// earlier one: "try again", "needs changes", a feedback loop) is drawn differently from the lines that move the work
// forward: dashed, a little quieter, its corners softened, with a small turning-arrow mark at its middle. The forward
// path then reads at a glance, and every way back is easy to find. Nothing on the board changes: it is how a line is
// drawn, worked out from the arrows already there, never printed or exported.
//
// Which line closes a loop is decided the way a reader would: walk the diagram from where it starts (the shape no arrow
// leads into, top left first), along the arrows, nearer shapes first; a line that leads back to a shape still on the
// walk's path is the one that goes back. Every board works it out the same way from the same doc, so collaborators see
// the same lines marked.
import { hopsOf } from "./flow";
import { attached, isBox, isConnector, type Doc, type Rect, type ShapeId } from "./model";
import type { Pt } from "./transform";

/** The Canvas app's own Labs switch (manifest setting `labsLoops`): only an explicit `true` turns it on. */
export const loopsLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsLoops === true;

/** How much quieter a line that goes back is drawn than the forward lines. */
export const LOOP_ALPHA = 0.72;
/** The radius its corners are softened to, and the size of the turning-arrow mark, in screen pixels. */
export const LOOP_ROUND = 14;
export const LOOP_MARK = 6;
/** How far beside the forward line its answer is drawn, in canvas units, when both would run over the same way. */
export const LOOP_BESIDE = 12;
/** Boards with more arrowed lines than this are not looked at: the walk is quick, but such a board is not one diagram. */
export const LOOP_MAX_LINES = 2000;

interface Edge { line: ShapeId; to: ShapeId }

/**
 * The lines that close a loop in `doc`. Only lines with one arrowhead count (a line with none, or one at each end, says
 * nothing about which way the work goes), and only between two different box shapes. `where` gives a shape's box, to
 * walk the diagram in reading order; a shape it has no box for is walked last, by id.
 */
export function loopBacks(doc: Doc, where: (id: ShapeId) => Rect | undefined): Set<ShapeId> {
  const out = new Map<ShapeId, Edge[]>(), into = new Map<ShapeId, number>();
  let lines = 0;
  for (const [id, s] of doc) {
    if (!isConnector(s) || (s.toHead === "arrow") === (s.fromHead === "arrow")) continue;
    for (const h of hopsOf(id, s)) {
      if (!isBox(doc.get(h.from)) || !isBox(doc.get(h.to))) continue;
      if (++lines > LOOP_MAX_LINES) return new Set();
      out.set(h.from, [...(out.get(h.from) ?? []), { line: h.line, to: h.to }]);
      into.set(h.to, (into.get(h.to) ?? 0) + 1);
      if (!out.has(h.to)) out.set(h.to, []);
    }
  }
  // Reading order: top to bottom, then left to right, then by id, so every board agrees.
  const key = (id: ShapeId): [number, number, string] => { const r = where(id); return r ? [r.y, r.x, id] : [Infinity, Infinity, id]; };
  const before = (a: ShapeId, b: ShapeId) => {
    const p = key(a), q = key(b);
    return p[0] - q[0] || p[1] - q[1] || (p[2] < q[2] ? -1 : p[2] > q[2] ? 1 : 0);
  };
  for (const list of out.values()) list.sort((a, b) => before(a.to, b.to) || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0));
  const nodes = [...out.keys()].sort(before);
  // Starts first (nothing leads into them), then whatever a loop with no start leaves unvisited.
  const order = [...nodes.filter((n) => !into.get(n)), ...nodes.filter((n) => into.get(n))];
  const state = new Map<ShapeId, 1 | 2>(), backs = new Set<ShapeId>();
  for (const root of order) {
    if (state.has(root)) continue;
    // A walk kept by hand, not by recursion, so a long chain cannot run out of stack.
    const stack: { node: ShapeId; next: number }[] = [{ node: root, next: 0 }];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const edges = top ? out.get(top.node) : undefined;
      if (!top || !edges || top.next >= edges.length) { if (top) state.set(top.node, 2); stack.pop(); continue; }
      const e = edges[top.next++];
      if (!e) continue;
      const seen = state.get(e.to);
      if (seen === 1) backs.add(e.line);
      else if (seen === undefined) { state.set(e.to, 1); stack.push({ node: e.to, next: 0 }); }
    }
  }
  return backs;
}

/**
 * The lines of `backs` that would lie right over another line between the same two shapes, and how far to the side to draw
 * each: two shapes that point at each other are the smallest loop, and the way back has to be seen beside the way there.
 */
export function backsOver(doc: Doc, backs: ReadonlySet<ShapeId>, path: (id: ShapeId) => { points: readonly Pt[] } | undefined, where: (id: ShapeId) => Rect | undefined): Map<ShapeId, number> {
  const out = new Map<ShapeId, number>();
  if (!backs.size) return out;
  const ends = (id: ShapeId): [ShapeId, ShapeId] | null => {
    const s = doc.get(id);
    return isConnector(s) && attached(s.from) && attached(s.to) ? [s.from.shape, s.to.shape] : null;
  };
  const pair = ([a, b]: [ShapeId, ShapeId]) => (a < b ? `${a} ${b}` : `${b} ${a}`);
  const wanted = new Set([...backs].flatMap((id) => { const e = ends(id); return e ? [pair(e)] : []; })), forward = new Map<string, ShapeId[]>();
  for (const [id] of doc) { const e = ends(id), k = e && pair(e); if (k && wanted.has(k) && !backs.has(id)) forward.set(k, [...(forward.get(k) ?? []), id]); }
  const over = (a: readonly Pt[], b: readonly Pt[]) => a.length === b.length && a.every((p, i) => { const q = b[i]; return !!q && Math.hypot(p.x - q.x, p.y - q.y) < 1; });
  for (const id of backs) {
    const e = ends(id), mine = path(id)?.points;
    if (!e || !mine) continue;
    if (!(forward.get(pair(e)) ?? []).some((f) => { const p = path(f)?.points; return !!p && (over(mine, p) || over(mine, [...p].reverse())); })) continue;
    // Never past the edge of a small shape.
    const sides = e.flatMap((s) => { const r = where(s); return r ? [r.w, r.h] : []; });
    out.set(id, Math.min(LOOP_BESIDE, Math.min(...sides) / 4));
  }
  return out;
}
