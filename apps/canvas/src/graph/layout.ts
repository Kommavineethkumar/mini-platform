// Layered layout for a flowchart: nodes in ranks along the flow direction, ordered
// within a rank to cross few edges, each as near its neighbours as the gaps allow.
// A group is laid out on its own and then stands in its parent as one box, so a
// group's box holds exactly its members and nothing else, at any nesting.
//
// Pure and deterministic: the same graph in the same order gives the same layout.
// Cost is O((V + E + D) log V) per ordering sweep with a fixed number of sweeps,
// D being the points where an edge passes a rank it does not stop at.

import { nodeSize } from "./measure";
import type { Box, Direction, Graph, GraphGroup, GraphNode, Side, Size } from "./types";

export interface LayoutOptions {
  /** Overrides the graph's own direction. */
  direction?: Direction;
  /** Room between neighbours in a rank. */
  nodeGap?: number;
  /** Room between ranks. */
  rankGap?: number;
  /** Room between a group's edge and its content. */
  groupPad?: number;
  /** Extra room at a group's top for its title. */
  groupHeader?: number;
  /** The size of a node with none of its own. Default: measured from its label and shape. */
  sizeOf?: (node: GraphNode) => Size;
}

/** The sides of its two shapes an edge should leave and enter by. */
export interface EdgeSides { fromSide: Side; toSide: Side }

export interface GraphLayout {
  /** Top-left boxes by node id, in one space with the origin at the top-left of `bounds`. */
  nodes: Map<string, Box>;
  groups: Map<string, Box>;
  /** One per edge of the graph, in order. "auto" for a self-loop or an edge with a missing end. */
  edges: EdgeSides[];
  bounds: Box;
}

const SWEEPS = 8;
const SETTLES = 4;
/** Past this many pass-through points, further long edges stop steering the order. */
const MAX_DUMMIES = 20_000;
const EMPTY_GROUP: Size = { w: 120, h: 40 };

interface Layered { x: number[]; y: number[]; rank: number[]; w: number; h: number }

/**
 * Centres as close to the wanted ones as the separations allow, in the least
 * squares sense, keeping the order. `sep[i]` is the least distance from centre
 * i-1 to centre i. Pool-adjacent-violators: linear.
 */
function settle(wanted: number[], sep: number[]): number[] {
  const n = wanted.length;
  const off = new Array<number>(n);
  const sum: number[] = [], count: number[] = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += i ? sep[i] : 0;
    off[i] = acc;
    sum.push(wanted[i] - acc);
    count.push(1);
    while (sum.length > 1 && sum[sum.length - 2] / count[count.length - 2] > sum[sum.length - 1] / count[count.length - 1]) {
      const s = sum.pop() ?? 0, c = count.pop() ?? 0;
      sum[sum.length - 1] += s;
      count[count.length - 1] += c;
    }
  }
  const out = new Array<number>(n);
  let i = 0;
  for (let b = 0; b < sum.length; b++) {
    const mean = sum[b] / count[b];
    for (let k = 0; k < count[b]; k++, i++) out[i] = mean + off[i];
  }
  return out;
}

/** Top-to-bottom layered layout of boxes `w` by `h` joined by index pairs. Top-left positions from (0, 0). */
function layered(w: number[], h: number[], edges: readonly (readonly [number, number])[], nodeGap: number, rankGap: number): Layered {
  const n = w.length;
  if (n === 0) return { x: [], y: [], rank: [], w: 0, h: 0 };

  // Distinct edges, no self-loops.
  const out: number[][] = Array.from({ length: n }, () => []);
  const seen = new Set<number>();
  for (const [a, b] of edges) {
    const key = a * n + b;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    out[a].push(b);
  }

  // Break cycles: a depth-first walk in node order, turning round each edge that leads back up the walk.
  const succ: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Array<number>(n).fill(0);
  const dag = new Set<number>();
  const link = (a: number, b: number) => {
    const key = a * n + b;
    if (dag.has(key)) return;
    dag.add(key);
    succ[a].push(b);
    indeg[b]++;
  };
  const state = new Uint8Array(n);
  const stack: number[] = [], at: number[] = [];
  for (let s = 0; s < n; s++) {
    if (state[s]) continue;
    state[s] = 1;
    stack.push(s); at.push(0);
    while (stack.length) {
      const v = stack[stack.length - 1];
      const k = at[at.length - 1]++;
      if (k >= out[v].length) { state[v] = 2; stack.pop(); at.pop(); continue; }
      const u = out[v][k];
      if (state[u] === 1) link(u, v);
      else {
        link(v, u);
        if (state[u] === 0) { state[u] = 1; stack.push(u); at.push(0); }
      }
    }
  }

  // Rank: the longest path from a source, then each source pulled down next to what it feeds.
  const rank = new Array<number>(n).fill(0);
  const sources = indeg.map((d) => d === 0);
  const left = indeg.slice();
  const order: number[] = [];
  for (let v = 0; v < n; v++) if (left[v] === 0) order.push(v);
  for (let i = 0; i < order.length; i++) {
    const v = order[i];
    for (const u of succ[v]) {
      rank[u] = Math.max(rank[u], rank[v] + 1);
      if (--left[u] === 0) order.push(u);
    }
  }
  let lowest = Infinity;
  for (let v = 0; v < n; v++) {
    if (sources[v] && succ[v].length) rank[v] = Math.min(...succ[v].map((u) => rank[u])) - 1;
    lowest = Math.min(lowest, rank[v]);
  }
  let ranks = 0;
  for (let v = 0; v < n; v++) { rank[v] -= lowest; ranks = Math.max(ranks, rank[v] + 1); }

  // Layers, with a zero-width point wherever an edge passes a rank, so order and position see long edges.
  const width = w.slice();
  const up: number[][] = Array.from({ length: n }, () => []);
  const down: number[][] = Array.from({ length: n }, () => []);
  const layers: number[][] = Array.from({ length: ranks }, () => []);
  for (let v = 0; v < n; v++) layers[rank[v]].push(v);
  let dummies = 0;
  for (let a = 0; a < n; a++) {
    for (const b of succ[a]) {
      const span = rank[b] - rank[a];
      if (span > 1 && dummies + span - 1 > MAX_DUMMIES) continue;
      let prev = a;
      for (let r = rank[a] + 1; r < rank[b]; r++) {
        const d = width.length;
        width.push(0); up.push([prev]); down.push([]);
        down[prev].push(d);
        layers[r].push(d);
        prev = d;
        dummies++;
      }
      down[prev].push(b);
      up[b].push(prev);
    }
  }
  const total = width.length;
  const pos = new Array<number>(total);
  const index = () => { for (const layer of layers) layer.forEach((v, i) => { pos[v] = i; }); };
  index();

  // Order within ranks: barycentre sweeps down and up, keeping the order with the fewest crossings seen.
  const crossings = () => {
    let count = 0;
    for (let r = 0; r + 1 < ranks; r++) {
      const size = layers[r + 1].length;
      const tree = new Array<number>(size + 1).fill(0);
      let placed = 0;
      for (const u of layers[r]) {
        const targets = down[u].map((v) => pos[v]).sort((a, b) => a - b);
        for (const t of targets) {
          let below = 0;
          for (let i = t + 1; i > 0; i -= i & -i) below += tree[i];
          count += placed - below;
        }
        for (const t of targets) {
          for (let i = t + 1; i <= size; i += i & -i) tree[i]++;
          placed++;
        }
      }
    }
    return count;
  };
  const key = new Array<number>(total);
  const reorder = (layer: number[], toward: number[][]) => {
    for (const v of layer) {
      const near = toward[v];
      let sum = 0;
      for (const u of near) sum += pos[u];
      key[v] = near.length ? sum / near.length : pos[v];
    }
    layer.sort((a, b) => key[a] - key[b] || pos[a] - pos[b]);
    layer.forEach((v, i) => { pos[v] = i; });
  };
  let best = layers.map((l) => l.slice());
  let fewest = crossings();
  for (let sweep = 0; sweep < SWEEPS && fewest > 0; sweep++) {
    if (sweep % 2 === 0) for (let r = 1; r < ranks; r++) reorder(layers[r], up);
    else for (let r = ranks - 2; r >= 0; r--) reorder(layers[r], down);
    const now = crossings();
    if (now < fewest) { fewest = now; best = layers.map((l) => l.slice()); }
  }
  for (let r = 0; r < ranks; r++) layers[r] = best[r];
  index();

  // Position within ranks: packed, then pulled toward the mean of the neighbours a few times.
  const centre = new Array<number>(total).fill(0);
  const seps = layers.map((layer) => layer.map((v, i) => {
    if (i === 0) return 0;
    const u = layer[i - 1];
    return (width[u] + width[v]) / 2 + (u < n && v < n ? nodeGap : nodeGap / 2);
  }));
  layers.forEach((layer, r) => {
    let c = 0;
    layer.forEach((v, i) => { c += seps[r][i]; centre[v] = c; });
  });
  const pull = (r: number, a: number[][], b: number[][] | null) => {
    const layer = layers[r];
    const wanted = layer.map((v) => {
      let sum = 0, count = 0;
      for (const u of a[v]) { sum += centre[u]; count++; }
      if (b) for (const u of b[v]) { sum += centre[u]; count++; }
      return count ? sum / count : centre[v];
    });
    const settled = settle(wanted, seps[r]);
    layer.forEach((v, i) => { centre[v] = settled[i]; });
  };
  for (let round = 0; round < SETTLES; round++) {
    for (let r = 1; r < ranks; r++) pull(r, up, null);
    for (let r = ranks - 2; r >= 0; r--) pull(r, down, null);
  }
  for (let r = 0; r < ranks; r++) pull(r, up, down);

  let minX = Infinity;
  for (let v = 0; v < n; v++) minX = Math.min(minX, centre[v] - w[v] / 2);
  const x = new Array<number>(n), y = new Array<number>(n);
  let top = 0, right = 0, bottom = 0;
  for (let r = 0; r < ranks; r++) {
    let tall = 0;
    for (const v of layers[r]) if (v < n) tall = Math.max(tall, h[v]);
    for (const v of layers[r]) {
      if (v >= n) continue;
      x[v] = Math.round(centre[v] - w[v] / 2 - minX);
      y[v] = Math.round(top + (tall - h[v]) / 2);
      right = Math.max(right, x[v] + w[v]);
      bottom = Math.max(bottom, y[v] + h[v]);
    }
    top += tall + rankGap;
  }
  return { x, y, rank, w: right, h: bottom };
}

const SIDES: Record<Direction, [Side, Side]> = {
  TB: ["bottom", "top"], BT: ["top", "bottom"], LR: ["right", "left"], RL: ["left", "right"],
};

/**
 * Lay a graph out. Every node and group gets a box; boxes of nodes never overlap,
 * and a group's box holds its members and no one else's. Takes any `Graph`
 * without throwing: a repeated id keeps its first node, an unknown group or a
 * group loop counts as the top level, an edge with a missing end is ignored.
 */
export function layoutGraph(graph: Graph, opts: LayoutOptions = {}): GraphLayout {
  // Positions are rounded to whole units, so a gap under two could close.
  const nodeGap = Math.max(2, opts.nodeGap ?? 40), rankGap = Math.max(2, opts.rankGap ?? 60);
  const pad = opts.groupPad ?? 24, header = opts.groupHeader ?? 28;

  // Scopes: 0 is the top level, then one per group.
  const groups: GraphGroup[] = [];
  const scopeOf = new Map<string, number>();
  for (const g of graph.groups ?? []) {
    if (scopeOf.has(g.id)) continue;
    groups.push(g);
    scopeOf.set(g.id, groups.length);
  }
  const S = groups.length + 1;
  const parent = new Array<number>(S).fill(0);
  groups.forEach((g, i) => { parent[i + 1] = (g.parent !== undefined && scopeOf.get(g.parent)) || 0; });
  const depth = new Array<number>(S).fill(-1);
  depth[0] = 0;
  for (let s = 1; s < S; s++) {
    // Walk up to a scope of known depth; a walk that comes back on itself is a loop, cut at this group.
    const chain: number[] = [];
    let p = s;
    while (depth[p] < 0 && !chain.includes(p)) { chain.push(p); p = parent[p]; }
    if (depth[p] < 0) { parent[chain[chain.length - 1]] = 0; p = 0; }
    for (let i = chain.length - 1; i >= 0; i--) depth[chain[i]] = depth[parent[chain[i]]] + 1;
  }
  const dir = new Array<Direction>(S);
  dir[0] = opts.direction ?? graph.direction ?? "TB";
  const byDepth = Array.from({ length: S }, (_, s) => s).sort((a, b) => depth[a] - depth[b] || a - b);
  for (const s of byDepth) if (s) dir[s] = groups[s - 1].direction ?? dir[parent[s]];

  // Items: nodes first (index i), then groups (index N + scope - 1). Each lives in one scope.
  const nodes: GraphNode[] = [];
  const nodeIndex = new Map<string, number>();
  for (const node of graph.nodes) {
    if (nodeIndex.has(node.id) || scopeOf.has(node.id)) continue;
    nodeIndex.set(node.id, nodes.length);
    nodes.push(node);
  }
  const N = nodes.length;
  const items = N + S - 1;
  const home = new Array<number>(items);
  const w = new Array<number>(items), h = new Array<number>(items);
  const members: number[][] = Array.from({ length: S }, () => []);
  nodes.forEach((node, i) => {
    home[i] = (node.group !== undefined && scopeOf.get(node.group)) || 0;
    const size = node.size ?? opts.sizeOf?.(node) ?? nodeSize(node.label, node.shape);
    w[i] = Math.max(1, size.w);
    h[i] = Math.max(1, size.h);
    members[home[i]].push(i);
  });
  for (let s = 1; s < S; s++) { home[N + s - 1] = parent[s]; members[parent[s]].push(N + s - 1); }

  // Each edge belongs to the innermost scope holding both ends, joining the two members there that hold them.
  const local: [number, number][][] = Array.from({ length: S }, () => []);
  const lifted: ([number, number] | null)[] = graph.edges.map((e) => {
    let a = nodeIndex.get(e.from), b = nodeIndex.get(e.to);
    if (a === undefined || b === undefined || a === b) return null;
    while (home[a] !== home[b]) {
      if (depth[home[a]] >= depth[home[b]]) a = N + home[a] - 1;
      else b = N + home[b] - 1;
    }
    local[home[a]].push([a, b]);
    return [a, b];
  });

  // Inside out: lay each scope out in its own space; a group's size is its content plus padding.
  const lx = new Array<number>(items).fill(0), ly = new Array<number>(items).fill(0);
  const rank = new Array<number>(items).fill(0);
  let bounds: Size = { w: 0, h: 0 };
  for (let k = S - 1; k >= 0; k--) {
    const s = byDepth[k];
    const own = members[s];
    const slot = new Map<number, number>();
    for (let i = 0; i < own.length; i++) slot.set(own[i], i);
    const flat = dir[s] === "LR" || dir[s] === "RL";
    const result = layered(
      own.map((i) => (flat ? h[i] : w[i])),
      own.map((i) => (flat ? w[i] : h[i])),
      local[s].map(([a, b]) => [slot.get(a) ?? 0, slot.get(b) ?? 0] as const),
      nodeGap, rankGap,
    );
    const back = dir[s] === "BT" || dir[s] === "RL";
    const size: Size = flat ? { w: result.h, h: result.w } : { w: result.w, h: result.h };
    own.forEach((item, i) => {
      const along = back ? result.h - result.y[i] - (flat ? w[item] : h[item]) : result.y[i];
      lx[item] = flat ? along : result.x[i];
      ly[item] = flat ? result.x[i] : along;
      rank[item] = result.rank[i];
    });
    if (s === 0) bounds = size;
    else {
      const content = own.length ? size : EMPTY_GROUP;
      w[N + s - 1] = content.w + pad * 2;
      h[N + s - 1] = content.h + pad * 2 + header;
    }
  }

  // Outside in: a scope's content starts inside its group's padding.
  const ox = new Array<number>(S).fill(0), oy = new Array<number>(S).fill(0);
  const out: GraphLayout = { nodes: new Map(), groups: new Map(), edges: [], bounds: { x: 0, y: 0, ...bounds } };
  for (const s of byDepth) {
    if (s === 0) continue;
    const item = N + s - 1;
    const box = { x: ox[parent[s]] + lx[item], y: oy[parent[s]] + ly[item], w: w[item], h: h[item] };
    out.groups.set(groups[s - 1].id, box);
    ox[s] = box.x + pad;
    oy[s] = box.y + pad + header;
  }
  for (let i = 0; i < N; i++) out.nodes.set(nodes[i].id, { x: ox[home[i]] + lx[i], y: oy[home[i]] + ly[i], w: w[i], h: h[i] });
  out.edges = lifted.map((pair) => {
    if (!pair) return { fromSide: "auto", toSide: "auto" };
    const [a, b] = pair;
    const [leave, enter] = SIDES[dir[home[a]]];
    return rank[a] < rank[b] ? { fromSide: leave, toSide: enter } : { fromSide: enter, toSide: leave };
  });
  return out;
}
