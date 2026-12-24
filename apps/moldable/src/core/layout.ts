// Layout maths for the graph and treemap views. Pure functions: no DOM, so they are unit-tested and also usable in the worker.
export interface Point { x: number; y: number }
interface Rect { x: number; y: number; w: number; h: number }
interface GraphLayout { positions: Map<string, Point>; width: number; height: number }
const GAP_X = 56;
const GAP_Y = 14;

/**
 * Left-to-right layered layout. Cycles are broken by ignoring edges that point back to a node on the current search path;
 * a node's layer is its longest distance from a source; order inside a layer is improved by barycenter sweeps.
 * `positions` are top-left corners.
 */
export function layeredLayout(ids: string[], edges: { from: string; to: string }[], { nodeW, nodeH }: { nodeW: number; nodeH: number }): GraphLayout {
  const gapX = GAP_X; const gapY = GAP_Y;
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) if (e.from !== e.to && out.has(e.from) && out.has(e.to)) out.get(e.from)!.push(e.to);

  // Depth-first search that drops back edges, giving an acyclic edge set and a reverse post-order.
  const state = new Map<string, 1 | 2>();
  const dag = new Map<string, string[]>(ids.map((id) => [id, []]));
  const order: string[] = [];
  const visit = (root: string) => {
    const stack: [string, number][] = [[root, 0]];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = out.get(top[0])![top[1]++];
      if (next === undefined) { state.set(top[0], 2); order.push(top[0]); stack.pop(); continue; }
      const s = state.get(next);
      if (s === 1) continue;
      dag.get(top[0])!.push(next);
      if (!s) { state.set(next, 1); stack.push([next, 0]); }
    }
  };
  for (const id of ids) if (!state.has(id)) visit(id);

  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of order.slice().reverse()) for (const t of dag.get(id)!) layer.set(t, Math.max(layer.get(t)!, layer.get(id)! + 1));
  const layers: string[][] = [];
  for (const id of ids) (layers[layer.get(id)!] ??= []).push(id);

  const preds = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [a, ts] of dag) for (const t of ts) preds.get(t)!.push(a);
  const index = new Map<string, number>();
  const place = (l: readonly string[]) => { for (const [i, id] of l.entries()) index.set(id, i); };
  const reindex = () => { for (const l of layers) place(l); };
  reindex();
  for (let sweep = 0; sweep < 4; sweep++) {
    for (const l of layers) {
      const bary = (id: string) => { const p = preds.get(id)!; return p.length ? p.reduce((s, x) => s + index.get(x)!, 0) / p.length : index.get(id)!; };
      l.sort((a, b) => bary(a) - bary(b));
      place(l);
    }
  }

  const positions = new Map<string, Point>();
  let height = 0;
  layers.forEach((l, li) => l.forEach((id, i) => { positions.set(id, { x: li * (nodeW + gapX), y: i * (nodeH + gapY) }); height = Math.max(height, (i + 1) * (nodeH + gapY) - gapY); }));
  return { positions, width: Math.max(0, layers.length * (nodeW + gapX) - gapX), height };
}

/** Squarified treemap (Bruls, Huizing, van Wijk). Returns one rect per input, in input order; zero sizes get empty rects. */
export function squarify(sizes: number[], w: number, h: number): Rect[] {
  const result: Rect[] = sizes.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const total = sizes.reduce((s, n) => s + Math.max(0, n), 0);
  if (!total || w <= 0 || h <= 0) return result;
  const items = sizes.map((n, i) => ({ i, area: (Math.max(0, n) / total) * w * h })).filter((x) => x.area > 0).sort((a, b) => b.area - a.area);
  let box: Rect = { x: 0, y: 0, w, h };
  let row: typeof items = [];
  const worst = (r: typeof items, side: number) => {
    const s = r.reduce((a, b) => a + b.area, 0);
    return Math.max(...r.map((x) => Math.max((side * side * x.area) / (s * s), (s * s) / (side * side * x.area))));
  };
  const place = () => {
    const s = row.reduce((a, b) => a + b.area, 0);
    const horizontal = box.w >= box.h;
    const thickness = s / (horizontal ? box.h : box.w);
    let offset = 0;
    for (const it of row) {
      const len = it.area / thickness;
      result[it.i] = horizontal ? { x: box.x, y: box.y + offset, w: thickness, h: len } : { x: box.x + offset, y: box.y, w: len, h: thickness };
      offset += len;
    }
    box = horizontal ? { x: box.x + thickness, y: box.y, w: box.w - thickness, h: box.h } : { x: box.x, y: box.y + thickness, w: box.w, h: box.h - thickness };
    row = [];
  };
  for (const it of items) {
    const side = Math.min(box.w, box.h);
    if (row.length && worst([...row, it], side) > worst(row, side)) place();
    row.push(it);
  }
  if (row.length) place();
  return result;
}
