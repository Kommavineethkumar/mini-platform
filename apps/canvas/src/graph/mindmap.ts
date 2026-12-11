// Mind maps: edits to a tree, moving through it by keyboard, and its layout.
//
// Edits are pure: each returns a new tree sharing every untouched branch, or the
// same tree when it would change nothing, so a caller can compare with `===`.
// Nothing here recurses, so a tree of any depth is safe.
//
// Layout is linear in the nodes. `layoutMindMap` is the tidy layout; `relayoutMindMap`
// starts from boxes already on the board and moves only what has to make room.

import { nodeSize } from "./measure";
import type { Box, Size, TreeNode } from "./types";

// ---------------------------------------------------------------- reading

interface Flat { nodes: TreeNode[]; parent: number[]; depth: number[] }

/** The tree in reading order (parents first, siblings in order) with each node's parent index. */
function flatten(tree: TreeNode, visibleOnly: boolean): Flat {
  const nodes: TreeNode[] = [], parent: number[] = [], depth: number[] = [];
  const stack: [TreeNode, number][] = [[tree, -1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, p] = top;
    const i = nodes.length;
    nodes.push(n); parent.push(p); depth.push(p < 0 ? 0 : depth[p] + 1);
    if (visibleOnly && n.collapsed) continue;
    for (let k = n.children.length - 1; k >= 0; k--) stack.push([n.children[k], i]);
  }
  return { nodes, parent, depth };
}

/** The nodes from the root down to `id`, or null when it is not in the tree. */
export function pathTo(tree: TreeNode, id: string): TreeNode[] | null {
  const { nodes, parent } = flatten(tree, false);
  let i = nodes.findIndex((n) => n.id === id);
  if (i < 0) return null;
  const path: TreeNode[] = [];
  for (; i >= 0; i = parent[i]) path.push(nodes[i]);
  return path.reverse();
}

export function findNode(tree: TreeNode, id: string): TreeNode | null {
  const path = pathTo(tree, id);
  return path ? path[path.length - 1] : null;
}

/** The parent of `id`; null for the root or an id not in the tree. */
export function parentOf(tree: TreeNode, id: string): TreeNode | null {
  const path = pathTo(tree, id);
  return path && path.length > 1 ? path[path.length - 2] : null;
}

export const countNodes = (tree: TreeNode) => flatten(tree, false).nodes.length;

// ---------------------------------------------------------------- edits

/** The tree with the last node of `path` swapped for `next`, or cut out when `next` is null (the root stays). */
function rebuild(path: TreeNode[], next: TreeNode | null): TreeNode {
  let cur = next;
  for (let i = path.length - 2; i >= 0; i--) {
    const old = path[i + 1], swap = cur;
    const children = swap ? path[i].children.map((c) => (c === old ? swap : c)) : path[i].children.filter((c) => c !== old);
    cur = { ...path[i], children };
  }
  return cur ?? path[0];
}

function insertAt(parent: TreeNode, node: TreeNode, index: number | undefined): TreeNode {
  const at = Math.max(0, Math.min(parent.children.length, index ?? parent.children.length));
  const children = [...parent.children.slice(0, at), node, ...parent.children.slice(at)];
  // A new child has to be seen: adding into a collapsed node opens it.
  const { collapsed: _, ...open } = parent;
  return { ...open, children };
}

const clashes = (tree: TreeNode, node: TreeNode) => {
  const ids = new Set(flatten(tree, false).nodes.map((n) => n.id));
  return flatten(node, false).nodes.some((n) => ids.has(n.id));
};

/** Add `node` (with any children of its own) under `parentId`, last or at `index`. Same tree when the parent is missing or an id is taken. */
export function addChild(tree: TreeNode, parentId: string, node: TreeNode, index?: number): TreeNode {
  const path = pathTo(tree, parentId);
  if (!path || clashes(tree, node)) return tree;
  return rebuild(path, insertAt(path[path.length - 1], node, index));
}

/** Add `node` next to `id`, after it or before. The root has no siblings: same tree. */
export function addSibling(tree: TreeNode, id: string, node: TreeNode, where: "after" | "before" = "after"): TreeNode {
  const path = pathTo(tree, id);
  if (!path || path.length < 2 || clashes(tree, node)) return tree;
  const parent = path[path.length - 2];
  const at = parent.children.indexOf(path[path.length - 1]) + (where === "after" ? 1 : 0);
  return rebuild(path.slice(0, -1), insertAt(parent, node, at));
}

/** Remove `id` and everything under it. The root stays: same tree. */
export function removeNode(tree: TreeNode, id: string): TreeNode {
  const path = pathTo(tree, id);
  return path && path.length > 1 ? rebuild(path, null) : tree;
}

/** Change a node's own fields (label, shape, colour, size, collapsed, side). An undefined value clears the field. */
export function updateNode(tree: TreeNode, id: string, patch: Partial<Omit<TreeNode, "id" | "children">>): TreeNode {
  const path = pathTo(tree, id);
  if (!path) return tree;
  const node = path[path.length - 1];
  const next: TreeNode = { ...node, ...patch };
  let same = true;
  for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
    if (next[key] === undefined) delete next[key];
    if (next[key] !== node[key]) same = false;
  }
  return same ? tree : rebuild(path, next);
}

/** Fold or unfold a node's children. A node without children has nothing to fold: same tree. */
export function toggleCollapsed(tree: TreeNode, id: string): TreeNode {
  const node = findNode(tree, id);
  if (!node?.children.length) return tree;
  return updateNode(tree, id, { collapsed: node.collapsed ? undefined : true });
}

/**
 * Move `id` with its subtree under `parentId`, last or at `index` (counted without
 * the moved node). Same tree for the root, for a move into its own subtree, and
 * for a move to where it already is.
 */
export function moveNode(tree: TreeNode, id: string, parentId: string, index?: number): TreeNode {
  const path = pathTo(tree, id);
  if (!path || path.length < 2) return tree;
  const node = path[path.length - 1], from = path[path.length - 2];
  if (findNode(node, parentId)) return tree;
  const without = rebuild(path, null);
  const target = pathTo(without, parentId);
  if (!target) return tree;
  const to = target[target.length - 1];
  const at = Math.max(0, Math.min(to.children.length, index ?? to.children.length));
  if (from.id === parentId && from.children.indexOf(node) === at) return tree;
  return rebuild(target, insertAt(to, node, at));
}

/** Move `id` among its siblings by `delta` places (-1 is one earlier), stopping at the ends. */
export function moveSibling(tree: TreeNode, id: string, delta: number): TreeNode {
  const parent = parentOf(tree, id);
  if (!parent || !Number.isFinite(delta)) return tree;
  const from = parent.children.findIndex((c) => c.id === id);
  return moveNode(tree, id, parent.id, Math.max(0, Math.min(parent.children.length - 1, from + Math.trunc(delta))));
}

/** Make `id` the last child of the sibling before it. Same tree for a first child. */
export function indent(tree: TreeNode, id: string): TreeNode {
  const parent = parentOf(tree, id);
  const at = parent ? parent.children.findIndex((c) => c.id === id) : 0;
  return parent && at > 0 ? moveNode(tree, id, parent.children[at - 1].id) : tree;
}

/** Make `id` the sibling just after its parent. Same tree for the root and its children. */
export function outdent(tree: TreeNode, id: string): TreeNode {
  const path = pathTo(tree, id);
  if (!path || path.length < 3) return tree;
  const parent = path[path.length - 2], grand = path[path.length - 3];
  return moveNode(tree, id, grand.id, grand.children.indexOf(parent) + 1);
}

// ---------------------------------------------------------------- moving through

export type MindMapDirection = "right" | "left" | "both" | "down" | "up";

/**
 * Which way each visible node grows from its parent along the layout axis: 1 with
 * the axis (right, down), -1 against it, 0 for the root. In a two-sided map a
 * child of the root goes where its `side` says, else alternately right and left.
 */
function signs(flat: Flat, direction: MindMapDirection): Int8Array {
  const sign = new Int8Array(flat.nodes.length);
  const fixed = direction === "both" ? 0 : direction === "left" || direction === "up" ? -1 : 1;
  let rootChild = 0;
  for (let i = 1; i < sign.length; i++) {
    if (flat.parent[i] !== 0) sign[i] = sign[flat.parent[i]];
    else {
      const side = flat.nodes[i].side;
      sign[i] = fixed || (side ? (side === "left" ? -1 : 1) : rootChild % 2 === 0 ? 1 : -1);
      rootChild++;
    }
  }
  return sign;
}

/**
 * The node an outline step leads to, among those not folded away: the parent, the
 * first child, or the node before or after at the same depth (a sibling, else
 * the nearest cousin). Null when there is none.
 */
export function neighbor(tree: TreeNode, id: string, to: "parent" | "child" | "prev" | "next"): string | null {
  const flat = flatten(tree, true);
  const i = flat.nodes.findIndex((n) => n.id === id);
  if (i < 0) return null;
  if (to === "parent") return i ? flat.nodes[flat.parent[i]].id : null;
  if (to === "child") return flat.parent[i + 1] === i ? flat.nodes[i + 1].id : null;
  const step = to === "next" ? 1 : -1;
  for (let k = i + step; k >= 0 && k < flat.nodes.length; k += step) if (flat.depth[k] === flat.depth[i]) return flat.nodes[k].id;
  return null;
}

/**
 * The node an arrow key leads to in a map laid out in `direction`: along the
 * growth axis toward the children or back to the parent, across it to the node
 * above or below on the same side. Null when there is nothing that way.
 */
export function step(tree: TreeNode, id: string, arrow: "left" | "right" | "up" | "down", direction: MindMapDirection = "right"): string | null {
  const flat = flatten(tree, true);
  const i = flat.nodes.findIndex((n) => n.id === id);
  if (i < 0) return null;
  const sign = signs(flat, direction);
  const upright = direction === "down" || direction === "up";
  const along = upright ? arrow === "up" || arrow === "down" : arrow === "left" || arrow === "right";
  const forward = arrow === "right" || arrow === "down" ? 1 : -1;
  if (!along) {
    for (let k = i + forward; k >= 0 && k < flat.nodes.length; k += forward) {
      if (flat.depth[k] === flat.depth[i] && sign[k] === sign[i]) return flat.nodes[k].id;
    }
    return null;
  }
  if (i === 0) {
    const k = flat.parent.findIndex((p, c) => p === 0 && sign[c] === forward);
    return k < 0 ? null : flat.nodes[k].id;
  }
  if (sign[i] !== forward) return flat.nodes[flat.parent[i]].id;
  return flat.parent[i + 1] === i ? flat.nodes[i + 1].id : null;
}

// ---------------------------------------------------------------- layout

export interface MindMapOptions {
  /** Where children grow from the root. Default "right". */
  direction?: MindMapDirection;
  /** Room between a parent and its children. */
  levelGap?: number;
  /** Room between neighbouring branches. */
  siblingGap?: number;
  /** The root's top-left corner when nothing says otherwise. */
  origin?: { x: number; y: number };
  /** The size of a node with none of its own. Default: measured from its label and shape. */
  sizeOf?: (node: TreeNode) => Size;
}

export interface MindMapLayout {
  /** Top-left boxes by id, for every node not folded away. */
  boxes: Map<string, Box>;
  bounds: Box;
  /** Ids that had a box before and now have a different one. Empty for a fresh layout. */
  moved: string[];
}

/**
 * The tidy layout: children stacked beside their parent, each branch in a band of
 * its own, each parent level with the middle of its children. Boxes never overlap.
 */
export function layoutMindMap(tree: TreeNode, opts: MindMapOptions = {}): MindMapLayout {
  return arrange(tree, null, opts);
}

/**
 * Lay a map out again after an edit, from the boxes on the board. Every node that
 * has a box in `prev` keeps its place relative to its parent; a node without one
 * is placed after the sibling before it (a first child: level with its parent);
 * then a branch that would overlap the one before it is pushed along, and only
 * then. So adding a node moves the branches after it at each level, as far as they
 * are in the way, and nothing before it in reading order; removing one moves nothing. Leave out of `prev` whatever should be placed afresh (a node
 * that is new, or was moved to another parent). Boxes never overlap, whatever
 * `prev` holds. `moved` lists what changed place.
 */
export function relayoutMindMap(tree: TreeNode, prev: ReadonlyMap<string, Box>, opts: MindMapOptions = {}): MindMapLayout {
  return arrange(tree, prev, opts);
}

function arrange(tree: TreeNode, prev: ReadonlyMap<string, Box> | null, opts: MindMapOptions): MindMapLayout {
  const direction = opts.direction ?? "right";
  const gapOut = Math.max(1, opts.levelGap ?? 64), gapAcross = Math.max(1, opts.siblingGap ?? 16);
  // Work as if the map grew along x; an upright map swaps the axes on the way in and out.
  const upright = direction === "down" || direction === "up";
  const turn = (b: Box): Box => (upright ? { x: b.y, y: b.x, w: b.h, h: b.w } : b);

  const flat = flatten(tree, true);
  const n = flat.nodes.length;
  const sign = signs(flat, direction);
  const kids: number[][] = Array.from({ length: n }, () => []);
  for (let i = 1; i < n; i++) kids[flat.parent[i]].push(i);
  const size = flat.nodes.map((node) => {
    const s = node.size ?? opts.sizeOf?.(node) ?? nodeSize(node.label, node.shape ?? "rect");
    return turn({ x: 0, y: 0, w: Math.max(1, s.w), h: Math.max(1, s.h) });
  });
  const old = flat.nodes.map((node) => {
    const b = prev?.get(node.id);
    return b ? turn(b) : undefined;
  });

  // Leaves first: where each child sits relative to its parent, and the band (top to bottom,
  // relative to the node's own top) that its whole branch takes up.
  const out = new Array<number>(n).fill(gapOut), across = new Array<number>(n).fill(0);
  const top = new Array<number>(n).fill(0), bottom = size.map((s) => s.h);
  for (let i = n - 1; i >= 0; i--) {
    const mine = old[i];
    for (const s of [1, -1]) {
      const group = kids[i].filter((c) => sign[c] === s);
      if (!group.length) continue;
      const kept = group.map((c) => {
        const b = old[c];
        if (!mine || !b) return null;
        const gap = s > 0 ? b.x - (mine.x + mine.w) : mine.x - (b.x + b.w);
        // A box on the wrong side of its parent is not a place to keep.
        return gap >= 0 ? { gap, y: b.y - mine.y } : null;
      });
      const fresh = kept.every((k) => !k);
      let cursor = -Infinity;
      group.forEach((c, k) => {
        const keep = kept[k];
        // A new first child takes the place of the first one that was there.
        const wanted = keep ? keep.y : !fresh && k === 0 ? (kept.find((x) => x)?.y ?? -Infinity) : -Infinity;
        const least = cursor + gapAcross - top[c];
        if (keep) out[c] = keep.gap;
        across[c] = Math.max(wanted, least);
        if (across[c] === -Infinity) across[c] = 0;
        cursor = across[c] + bottom[c];
      });
      if (fresh) {
        const first = group[0], last = group[group.length - 1];
        const middle = (across[first] + size[first].h / 2 + across[last] + size[last].h / 2) / 2;
        let shift = Math.round(size[i].h / 2 - middle);
        // Under a node already on the board, first children may not reach above it: its
        // branch would need more room on both sides, and room is only ever made after.
        if (mine) shift -= Math.min(0, ...group.map((c) => across[c] + shift + top[c]));
        for (const c of group) across[c] += shift;
      }
      for (const c of group) {
        top[i] = Math.min(top[i], across[c] + top[c]);
        bottom[i] = Math.max(bottom[i], across[c] + bottom[c]);
      }
    }
  }

  // Root first: absolute places.
  const x = new Array<number>(n), y = new Array<number>(n);
  const origin = turn({ x: opts.origin?.x ?? 0, y: opts.origin?.y ?? 0, w: 0, h: 0 });
  x[0] = old[0]?.x ?? origin.x;
  y[0] = old[0]?.y ?? origin.y;
  for (let i = 1; i < n; i++) {
    const p = flat.parent[i];
    y[i] = y[p] + across[i];
    x[i] = sign[i] > 0 ? x[p] + size[p].w + out[i] : x[p] - out[i] - size[i].w;
  }

  const boxes = new Map<string, Box>();
  const moved: string[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const box = turn({ x: x[i], y: y[i], w: size[i].w, h: size[i].h });
    boxes.set(flat.nodes[i].id, box);
    const was = prev?.get(flat.nodes[i].id);
    if (was && (was.x !== box.x || was.y !== box.y)) moved.push(flat.nodes[i].id);
    x0 = Math.min(x0, box.x); y0 = Math.min(y0, box.y);
    x1 = Math.max(x1, box.x + box.w); y1 = Math.max(y1, box.y + box.h);
  }
  return { boxes, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, moved };
}
