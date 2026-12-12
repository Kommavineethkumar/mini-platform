// Which shapes on the board are mind maps, and the tree each one is. Nothing about the tree is stored: a node is a box
// that carries the `mind` mark (model.ts), and its parent is the marked box a connector comes to it from. Two people
// editing one map therefore write only shapes and connectors, which the room merges field by field, and every client
// reads the same forest from the same doc whatever order the shapes arrived in:
//
//   - a node with several connectors coming in takes the one with the smallest id as its parent's;
//   - a loop (two people each moved a node under the other's) is cut at its smallest id, which becomes a root;
//   - a node whose parent is gone, or was never there, is the root of a map of its own. No node is ever left out.
//
// The order of siblings and the side of the root they grow on are read from where the boxes are, so they are not stored
// either. The forest is kept per doc (a doc is never changed in place), so a key press does not rebuild it.
import type { TreeNode } from "./graph/types";
import { attached, effectiveParents, isBox, isConnector, type BoxShape, type Doc, type MindDir, MIND_DIRS, type Shape, type ShapeId } from "./model";

export interface MindNode {
  id: ShapeId;
  /** The node this one hangs from, and the connector that says so. Both null on a root. */
  parent: ShapeId | null;
  line: ShapeId | null;
  /** In reading order: top to bottom, or left to right in a map that grows down or up. */
  children: ShapeId[];
  root: ShapeId;
  /** On a child of the root of a two-sided map: the side of the root it sits on. */
  side?: "left" | "right";
}

export interface Forest {
  nodes: ReadonlyMap<ShapeId, MindNode>;
  /** Sorted by id. */
  roots: readonly ShapeId[];
  /** What a folded node hides: the nodes under it and every connector with an end on one of them. */
  hidden: ReadonlySet<ShapeId>;
}

const EMPTY: Forest = { nodes: new Map(), roots: [], hidden: new Set() };

/** A box that is a node of a mind map. A frame never is: it holds shapes, it is not one of them. */
export const isMindNode = (s: Shape | undefined): s is BoxShape =>
  isBox(s) && s.kind !== "frame" && typeof s.mind === "object" && s.mind !== null;

/** Where a map grows, as its root says. Anything else, or nothing, is both sides. */
export const dirOfRoot = (s: Shape | undefined): MindDir => {
  const dir = isBox(s) ? s.mind?.dir : undefined;
  return dir && MIND_DIRS.includes(dir) ? dir : "both";
};

const upright = (dir: MindDir) => dir === "down" || dir === "up";

function build(doc: Doc): Forest {
  const nodes = new Map<ShapeId, MindNode>();
  for (const [id, s] of doc) if (isMindNode(s)) nodes.set(id, { id, parent: null, line: null, children: [], root: id });
  if (!nodes.size) return EMPTY;

  // The connectors that touch a node: all of them can be hidden, and the ones between two nodes in one frame are branches.
  const touching: { id: ShapeId; ends: ShapeId[] }[] = [];
  let displayedParents: ReturnType<typeof effectiveParents> | undefined;
  for (const [id, s] of doc) {
    if (!isConnector(s)) continue;
    const from = attached(s.from) ? s.from.shape : null, to = attached(s.to) ? s.to.shape : null;
    const ends = [from, to].filter((e): e is ShapeId => !!e && nodes.has(e));
    if (!ends.length) continue;
    touching.push({ id, ends });
    const child = to ? nodes.get(to) : undefined;
    if (ends.length < 2 || from === to || !from || !to || !child) continue;
    // A concurrent frame removal can leave a surviving node declaring a missing parent. Use the same root fallback
    // as the board's layout, without treating a connector across two actual frames as a mind-map branch.
    if ((doc.get(from) as BoxShape).parent.id !== (doc.get(to) as BoxShape).parent.id) {
      displayedParents ??= effectiveParents(doc);
      if (displayedParents.get(from) !== displayedParents.get(to)) continue;
    }
    if (!child.line || id < child.line) { child.line = id; child.parent = from; }
  }

  // Every node now has at most one parent, so a walk up either ends at a root or comes back on itself.
  const done = new Map<ShapeId, boolean>();
  for (const start of nodes.keys()) {
    if (done.has(start)) continue;
    const path: ShapeId[] = [];
    let at: ShapeId | null = start;
    while (at && !done.has(at)) { done.set(at, false); path.push(at); at = nodes.get(at)?.parent ?? null; }
    if (at && done.get(at) === false) {
      let cut = at;
      for (const id of path.slice(path.indexOf(at))) if (id < cut) cut = id;
      const n = nodes.get(cut);
      if (n) { n.parent = null; n.line = null; }
    }
    for (const id of path) done.set(id, true);
  }

  const roots: ShapeId[] = [];
  for (const n of nodes.values()) { if (n.parent) nodes.get(n.parent)?.children.push(n.id); else roots.push(n.id); }
  roots.sort();

  const hidden = new Set<ShapeId>();
  const middle = (id: ShapeId, across: boolean) => { const s = doc.get(id) as BoxShape; return across ? s.x + s.w / 2 : s.y + s.h / 2; };
  for (const root of roots) {
    const dir = dirOfRoot(doc.get(root)), wide = upright(dir), rootX = middle(root, true);
    const stack: { id: ShapeId; hide: boolean }[] = [{ id: root, hide: false }];
    for (let top = stack.pop(); top; top = stack.pop()) {
      const n = nodes.get(top.id);
      if (!n) continue;
      n.root = root;
      if (top.hide) hidden.add(n.id);
      const key = new Map(n.children.map((c) => [c, middle(c, wide)] as const)), where = (c: ShapeId) => key.get(c) ?? 0;
      n.children.sort((a, b) => where(a) - where(b) || (a < b ? -1 : 1));
      const hide = top.hide || (doc.get(n.id) as BoxShape).mind?.folded === true;
      for (const c of n.children) {
        const child = nodes.get(c);
        if (child && n.id === root && dir === "both") child.side = middle(c, true) < rootX ? "left" : "right";
        stack.push({ id: c, hide });
      }
    }
  }
  if (hidden.size) for (const t of touching) if (t.ends.some((e) => hidden.has(e))) hidden.add(t.id);
  return { nodes, roots, hidden };
}

const forests = new WeakMap<Doc, Forest>();

/** Every mind map on the board. Worked out once per doc. */
export function mindForest(doc: Doc): Forest {
  const have = forests.get(doc);
  if (have) return have;
  const made = build(doc);
  forests.set(doc, made);
  return made;
}

/** A node and everything under it, the node first, folded branches included. */
export function subtreeOf(forest: Forest, id: ShapeId): ShapeId[] {
  const out: ShapeId[] = [], stack = [id];
  for (let at = stack.pop(); at; at = stack.pop()) {
    const n = forest.nodes.get(at);
    if (!n) continue;
    out.push(at);
    stack.push(...[...n.children].reverse());
  }
  return out;
}

const trees = new WeakMap<Doc, Map<ShapeId, TreeNode>>();

/**
 * The map under `root` as the layout engine reads one (graph/mindmap.ts): ids are shape ids, a node's size is its box's,
 * a folded node is collapsed. Shared between callers: copy it before changing it.
 */
export function mindTree(doc: Doc, root: ShapeId): TreeNode | null {
  const forest = mindForest(doc);
  if (!forest.nodes.has(root)) return null;
  const made = trees.get(doc) ?? new Map<ShapeId, TreeNode>();
  trees.set(doc, made);
  const have = made.get(root);
  if (have) return have;
  const node = (id: ShapeId): TreeNode => {
    const s = doc.get(id) as BoxShape, side = forest.nodes.get(id)?.side;
    return { id, label: s.text ?? "", size: { w: Math.max(1, s.w), h: Math.max(1, s.h) }, ...(s.mind?.folded === true ? { collapsed: true } : {}), ...(side ? { side } : {}), children: [] };
  };
  const tree = node(root), stack: TreeNode[] = [tree];
  for (let at = stack.pop(); at; at = stack.pop()) {
    for (const c of forest.nodes.get(at.id as ShapeId)?.children ?? []) { const child = node(c); at.children.push(child); stack.push(child); }
  }
  made.set(root, tree);
  return tree;
}
