// The chat map as data: the tree of a chat's messages and answers (run/branches.ts) laid out in rows and columns, with long
// straight stretches folded, and the moves the arrow keys make in it. Pure; ChatMap.tsx draws it.
import type { ThreadNode, ThreadTree } from "../run/branches";

export const CARD_W = 224;
export const CARD_H = 68;
export const GAP_X = 32;
export const GAP_Y = 30;
export const PAD = 48;
/** A folded stretch is a smaller card in the middle of its place. */
export const FOLD_IN = { x: 44, y: 18 };
/** A straight stretch with more than this between its ends folds, once the chat has `FOLD_FROM` messages or more. */
const FOLD_OVER = 3;
export const FOLD_FROM = 16;

export interface MapNode {
  id: string;
  /** A message or answer; messages folded into one card; or a direction that has nothing after this yet. */
  kind: "item" | "fold" | "open";
  node?: ThreadNode;
  hidden?: ThreadNode[];
  /** The direction it opens, for `open`. */
  direction?: string;
  parent?: MapNode;
  children: MapNode[];
  row: number;
  col: number;
  /** On the thread that is open now. */
  onPath: boolean;
}

export interface MapLayout {
  nodes: MapNode[];
  byId: Map<string, MapNode>;
  rows: number;
  cols: number;
  width: number;
  height: number;
  /** Where the open thread stops. */
  here?: MapNode;
  /** Stretches that could fold, whether or not they are open now. */
  folds: number;
}

export const xOf = (n: Pick<MapNode, "col">) => PAD + n.col * (CARD_W + GAP_X);
export const yOf = (n: Pick<MapNode, "row">) => PAD + n.row * (CARD_H + GAP_Y);

export interface LayoutOptions {
  /** Folds the person opened (by id), or every one of them. */
  open?: ReadonlySet<string>;
  openAll?: boolean;
  /** Messages that must stay in sight (what was searched for, the one picked). */
  show?: ReadonlySet<string>;
}

/** Lay the tree out: a row down for each message, a column across for each way on. The first way on stays in its column. */
export function layoutMap(tree: ThreadTree, o: LayoutOptions = {}): MapLayout {
  const out: MapLayout = { nodes: [], byId: new Map(), rows: 0, cols: 0, width: 0, height: 0, folds: 0 };
  let total = 0;
  for (const walk = [...tree.roots]; walk.length; total++) walk.push(...walk.pop()!.children);
  const folding = total >= FOLD_FROM;
  let cols = 0;
  const add = (n: Omit<MapNode, "children" | "row" | "col">, col: number | undefined): MapNode => {
    const made: MapNode = { ...n, children: [], row: n.parent ? n.parent.row + 1 : 0, col: col ?? cols };
    cols = Math.max(cols, made.col + 1);
    out.rows = Math.max(out.rows, made.row + 1);
    n.parent?.children.push(made);
    out.nodes.push(made);
    out.byId.set(made.id, made);
    return made;
  };
  type Todo = { node: ThreadNode; parent?: MapNode } | { direction: string; parent?: MapNode };
  const ways = (kids: readonly ThreadNode[], ends: readonly string[], parent?: MapNode): Todo[] =>
    [...kids.map((node) => ({ node, ...(parent ? { parent } : {}) })), ...(kids.length || !parent ? ends.map((direction) => ({ direction, ...(parent ? { parent } : {}) })) : [])];
  const stack: Todo[] = ways(tree.roots, tree.ends).reverse();
  while (stack.length) {
    const todo = stack.pop()!;
    let parent = todo.parent;
    // The first way on goes straight down; each other one takes a column of its own.
    const col = parent && !parent.children.length ? parent.col : undefined;
    if ("direction" in todo) {
      const made = add({ id: `open:${todo.direction}`, kind: "open", direction: todo.direction, ...(parent ? { parent } : {}), onPath: todo.direction === tree.activeId }, col);
      if (made.onPath) out.here = made;
      continue;
    }
    // Go down while there is one way on, so a stretch is seen whole.
    const run = [todo.node];
    for (let n = todo.node; n.children.length === 1 && !n.ends.length; ) { n = n.children[0]!; run.push(n); }
    const pieces: (ThreadNode | ThreadNode[])[] = [];
    const inner = run.slice(1, -1);
    if (folding && inner.length > FOLD_OVER) {
      pieces.push(run[0]!);
      // What has to stay in sight cuts the stretch in shorter ones.
      let part: ThreadNode[] = [];
      const flush = () => {
        if (part.length > FOLD_OVER) {
          out.folds++;
          if (o.openAll || o.open?.has(`fold:${part[0]!.key}`)) pieces.push(...part);
          else pieces.push(part);
        } else pieces.push(...part);
        part = [];
      };
      for (const n of inner) { if (o.show?.has(n.key)) { flush(); pieces.push(n); } else part.push(n); }
      flush();
      pieces.push(run[run.length - 1]!);
    } else pieces.push(...run);
    let first = true;
    for (const p of pieces) {
      const many = Array.isArray(p);
      const node = many ? p[0]! : p;
      parent = add({ id: many ? `fold:${node.key}` : node.key, kind: many ? "fold" : "item", ...(many ? { hidden: p } : { node }), ...(parent ? { parent } : {}), onPath: node.branches.includes(tree.activeId) }, first ? col : parent?.col);
      first = false;
      if (parent.onPath && (many ? p[p.length - 1]! : p).ends.includes(tree.activeId)) out.here = parent;
    }
    const last = run[run.length - 1]!;
    // A direction that stops where others go on is a way of its own; reversed, so the oldest is laid out first.
    stack.push(...ways(last.children, last.ends, parent).reverse());
  }
  // A direction with nothing after a shared message stands in its own card, which is where the open thread is.
  for (const n of out.nodes) if (n.kind === "open" && n.onPath) out.here = n;
  out.cols = cols;
  out.width = PAD * 2 + Math.max(1, cols) * (CARD_W + GAP_X) - GAP_X;
  out.height = PAD * 2 + Math.max(1, out.rows) * (CARD_H + GAP_Y) - GAP_Y;
  return out;
}

/** The line from a card to the one after it: straight down, or across under the row and down into the next column. */
export function edgePath(a: MapNode, b: MapNode): string {
  const x1 = xOf(a) + CARD_W / 2, y1 = yOf(a) + CARD_H - (a.kind === "fold" ? FOLD_IN.y : 0), x2 = xOf(b) + CARD_W / 2, y2 = yOf(b) + (b.kind === "fold" ? FOLD_IN.y : 0);
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const mid = yOf(a) + CARD_H + GAP_Y / 2, r = Math.min(10, GAP_Y / 2);
  return `M${x1} ${y1}V${mid - r}Q${x1} ${mid} ${x1 + r} ${mid}H${x2 - r}Q${x2} ${mid} ${x2} ${mid + r}V${y2}`;
}

export type Move = "up" | "down" | "left" | "right" | "start" | "end";

/** Where an arrow key goes: along the thread, or across to the nearest card in the same row, else to the next way on. */
export function moveFrom(map: MapLayout, at: MapNode, to: Move): MapNode {
  if (to === "up") return at.parent ?? at;
  if (to === "down") return at.children.find((n) => n.onPath) ?? at.children[0] ?? at;
  if (to === "start") return map.nodes[0] ?? at;
  if (to === "end") return map.here ?? at;
  const side = to === "left" ? -1 : 1;
  let best: MapNode | undefined, far = Number.POSITIVE_INFINITY;
  for (const n of map.nodes) {
    if ((n.col - at.col) * side <= 0) continue;
    const d = Math.abs(n.col - at.col) + Math.abs(n.row - at.row) * 3;
    if (d < far) { best = n; far = d; }
  }
  return best ?? at;
}

export interface View { x: number; y: number; k: number }
export const MIN_ZOOM = 0.04;
export const MAX_ZOOM = 1.6;
const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** Zoom by `by` around a point of the view, which stays where it is. */
export function zoomAt(v: View, by: number, px: number, py: number): View {
  const k = clampZoom(v.k * by), f = k / v.k;
  return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
}

/** The whole map in the view, never larger than life. */
export function fitView(map: Pick<MapLayout, "width" | "height">, w: number, h: number): View {
  const k = clampZoom(Math.min(1, w / map.width, h / map.height));
  return { k, x: (w - map.width * k) / 2, y: Math.max(0, (h - map.height * k) / 2) };
}

/** The view moved just enough to bring a card into sight, or to put it in the middle. */
export function bringTo(v: View, n: MapNode, w: number, h: number, middle = false): View {
  const x = xOf(n) * v.k + v.x, y = yOf(n) * v.k + v.y, cw = CARD_W * v.k, ch = CARD_H * v.k, m = 24;
  if (middle) return { ...v, x: v.x + w / 2 - (x + cw / 2), y: v.y + h / 2 - (y + ch / 2) };
  const dx = x < m ? m - x : x + cw > w - m ? w - m - x - cw : 0;
  const dy = y < m ? m - y : y + ch > h - m ? h - m - y - ch : 0;
  return dx || dy ? { ...v, x: v.x + dx, y: v.y + dy } : v;
}

/** The view the map opens with: all of it when that can be read, else the place the person is, at a size that can. */
export function firstView(map: MapLayout, w: number, h: number): View {
  const fit = fitView(map, w, h);
  if (fit.k >= 0.72 || !map.here) return fit;
  const v = bringTo({ x: 0, y: 0, k: 0.85 }, map.here, w, h, true);
  // No empty half above the first card or below the last.
  const top = h - map.height * v.k;
  return { ...v, y: top > 0 ? top / 2 : Math.min(0, Math.max(top, v.y)) };
}

/** The cards in sight, with a margin so a small pan shows no gaps. */
export function inSight(map: MapLayout, v: View, w: number, h: number, margin = 240): MapNode[] {
  const l = (-margin - v.x) / v.k, r = (w + margin - v.x) / v.k, t = (-margin - v.y) / v.k, b = (h + margin - v.y) / v.k;
  return map.nodes.filter((n) => { const x = xOf(n), y = yOf(n); return x + CARD_W > l && x < r && y + CARD_H > t && y < b; });
}
