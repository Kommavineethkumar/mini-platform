// Refining a mind map, or one branch of it, that is already on the board, and suggesting children for one of its nodes
// (Labs: `labsDiagram`). A mind map is not a flowchart: its tree is read from marked boxes (mindTree.ts) and written back
// only through the mind map's own edits (mindOps.ts), so the marks, the sides, the colours of the branches and the
// connectors that Tab, Enter and the arrow keys rely on come out right. This module reads the selection, writes the map
// as a Mermaid `mindmap`, pairs the tree that comes back with the one that went out, and hands the pairing to
// `replaceMapOps`. A branch is refined the same way with its top node as the root of what is sent: the rest of the map
// is neither sent nor changed in anything but where the layout puts it.
//
// A Mermaid mind map has no ids, so a node of the answer is matched to a node of the map by its text, among the children
// of a node that was matched; the ones left over on both sides are matched in order, as a rename. A matched node keeps
// its shape, its colour, whether it is folded and its connector. The rest of the old map is deleted and the rest of the
// new one made. Before any of it, the map is compared with what it was when the request went out: if a teammate changed
// it meanwhile, nothing is written and the person is told. Pure, no DOM.
import { parseMindmap, serializeMindmap } from "./graph/mermaid";
import { validTree, walkTree, type TreeNode } from "./graph/types";
import { refusalFor } from "./graphBoard";
import type { Changes, RefineResult } from "./diagramRefine";
import { addChildrenOps, replaceMapOps, type MindCtx, type MindPlan } from "./mindOps";
import { isMindNode, mindForest, mindTree, subtreeOf, type Forest } from "./mindTree";
import { attached, isBox, isConnector, type BoxShape, type Doc, type DocOp, type ShapeId } from "./model";

/**
 * The root of the mind map that `ids` are, or null when they are something else. The rule: every selected box is a node
 * of one mind map, every node of that map that is in view is selected (so the map is chosen as a whole, and a branch
 * folded away comes with it), and every selected connector joins two nodes of it. Anything else, such as a node of a
 * map and a sticky note, two maps, one branch of a map or a frame, is not a mind map and keeps the flowchart path.
 */
export function mindSelection(doc: Doc, ids: readonly ShapeId[]): ShapeId | null {
  const forest = mindForest(doc), picked = new Set<ShapeId>();
  let root: ShapeId | null = null;
  for (const id of ids) {
    const s = doc.get(id);
    if (!s || isConnector(s)) continue;
    const n = forest.nodes.get(id);
    if (!n || !isMindNode(s) || (root !== null && n.root !== root)) return null;
    root = n.root;
    picked.add(id);
  }
  if (root === null) return null;
  for (const [id, n] of forest.nodes) if (n.root === root && !forest.hidden.has(id) && !picked.has(id)) return null;
  for (const id of ids) {
    const s = doc.get(id);
    if (!isConnector(s)) continue;
    const ends = [s.from, s.to].map((e) => (attached(e) ? forest.nodes.get(e.shape)?.root : undefined));
    if (ends.some((r) => r !== root)) return null;
  }
  return root;
}

/** What a refine is of: a whole mind map (`root` is the map's root) or one branch of it (`root` is the branch's top node). */
export interface MindTarget {
  root: ShapeId;
  path: "map" | "branch";
  /** Set when the selection was several branches and `root` is the node above them, which was not itself selected. */
  several?: true;
}

/**
 * The mind map, or the branch of one, that `ids` are, or null when they are something else (the flowchart path). Either
 * the whole map (`mindSelection`), or: every selected box is a node of one map, one of them is above all the others (the
 * branch root: the selection is one connected subtree under it, so two siblings are not), and every selected connector
 * joins two nodes under it. The branch is that node and everything under it, folded nodes and nodes that are not selected
 * included, so a node picked alone is its own branch with what hangs from it. When the branch root is the map's root the
 * branch is the whole map and the path is "map", however much of it was selected. When no selected node is above the
 * rest (several branches of one map: two siblings, or nodes in different subtrees) the branch root is their nearest common
 * ancestor, which is not selected: its whole branch is refined, unselected branches under it included, and `several` says
 * so. Nodes of two maps, or a box that is not a mind-map node, are not a target at all.
 */
export function mindTarget(doc: Doc, ids: readonly ShapeId[]): MindTarget | null {
  const whole = mindSelection(doc, ids);
  if (whole) return { root: whole, path: "map" };
  const forest = mindForest(doc), picked: ShapeId[] = [];
  for (const id of ids) {
    const s = doc.get(id);
    if (!s || isConnector(s)) continue;
    if (!forest.nodes.has(id) || !isMindNode(s)) return null;
    picked.push(id);
  }
  const top = picked.find((id) => { const under = new Set(subtreeOf(forest, id)); return picked.every((p) => under.has(p)); });
  const above = top ?? commonAncestor(forest, picked);
  if (above === null) return null;
  const inside = new Set(subtreeOf(forest, above));
  for (const id of ids) {
    const s = doc.get(id);
    if (isConnector(s) && [s.from, s.to].some((e) => !attached(e) || !inside.has(e.shape))) return null;
  }
  const map = forest.nodes.get(above)?.root;
  return { root: above, path: above === map ? "map" : "branch", ...(top === undefined ? { several: true as const } : {}) };
}

/** The lowest node that is, or is above, every one of `nodes`; null for none, or when they are nodes of different maps. */
function commonAncestor(forest: Forest, nodes: readonly ShapeId[]): ShapeId | null {
  const [first, ...rest] = nodes;
  if (first === undefined) return null;
  const climb = (id: ShapeId): ShapeId[] => {
    const chain: ShapeId[] = [];
    for (let at: ShapeId | null = id; at !== null && !chain.includes(at); at = forest.nodes.get(at)?.parent ?? null) chain.push(at);
    return chain;
  };
  const others = rest.map((id) => new Set(climb(id)));
  return climb(first).find((id) => others.every((up) => up.has(id))) ?? null;
}

/** The node `ids` is, when it is one node of a mind map and nothing else: the node "Suggest children" adds to. */
export function mindNodeOf(doc: Doc, ids: readonly ShapeId[]): ShapeId | null {
  const [id] = ids;
  return ids.length === 1 && id !== undefined && mindForest(doc).nodes.has(id) ? id : null;
}

/** A mind map, or a branch of one, as it was on the board when a refine was asked for. */
export interface MindBase {
  /** The map's root, or the top node of the branch. */
  root: ShapeId;
  /** `root` and everything under it, folded branches too. Ids are shape ids. */
  tree: TreeNode;
  /** The Mermaid that is sent. */
  text: string;
  /** What that Mermaid reads back as, with the shape ids: what the model was shown, so what its answer is compared with. */
  seen: TreeNode;
  /** What of `tree` a teammate's edit can change under a refine: its nodes, their text and marks, and the order of each node’s children. */
  stamp: string;
  nodes: number;
}

function stampOf(doc: Doc, root: ShapeId): string {
  const forest = mindForest(doc), out: [ShapeId, string, unknown, ShapeId | null, string, readonly ShapeId[]][] = [];
  for (const id of subtreeOf(forest, root)) {
    const s = doc.get(id) as BoxShape, node = forest.nodes.get(id);
    out.push([id, s.text ?? "", s.mind ?? {}, node?.parent ?? null, s.fill, node?.children ?? []]);
  }
  return JSON.stringify(out.sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

/** `back` with the ids of `real`, or null when the two are not the same tree. */
function aligned(real: TreeNode, back: TreeNode): TreeNode | null {
  if (real.children.length !== back.children.length) return null;
  const children: TreeNode[] = [];
  for (const [i, c] of real.children.entries()) {
    const b = back.children[i], k = b && aligned(c, b);
    if (!k) return null;
    children.push(k);
  }
  return { ...back, id: real.id, children };
}

/** The map under `root` (a branch, when `root` is not its map's root) read for a refine, or null when it is not on the board. */
export function mindBase(doc: Doc, root: ShapeId): MindBase | null {
  const tree = mindTree(doc, root);
  if (!tree) return null;
  const text = serializeMindmap(tree), back = parseMindmap(text);
  const seen = (back.ok && aligned(tree, back.value)) || tree;
  return { root, tree, text, seen, stamp: stampOf(doc, root), nodes: walkTree(tree).length };
}

const same = (a: TreeNode, b: TreeNode): boolean => a.label.trim().toLowerCase() === b.label.trim().toLowerCase();
const fresh = (n: TreeNode): MindPlan => ({ id: null, label: n.label, children: n.children.map(fresh) });

/**
 * What the map is to hold, from the answer `next`: each node of it paired with a node of the map it was shown as, or new.
 * A node whose text is the one it was shown with keeps the text it has on the board, so the way Mermaid reads a label
 * back (trimmed, unquoted) is never taken for a change by the person.
 */
export function planOf(base: MindBase, next: TreeNode): MindPlan {
  const real = new Map(walkTree(base.tree).map((n) => [n.id, n.label] as const));
  const pair = (old: TreeNode, n: TreeNode): MindPlan => {
    const free = [...old.children], taken = new Map<TreeNode, TreeNode>();
    for (const c of n.children) {
      const i = free.findIndex((f) => same(f, c));
      if (i >= 0) { taken.set(c, free[i] as TreeNode); free.splice(i, 1); }
    }
    for (const c of n.children) { const f = !taken.has(c) ? free.shift() : undefined; if (f) taken.set(c, f); }
    const unchanged = old.label.trim() === n.label.trim();
    return {
      id: old.id as ShapeId, label: unchanged ? (real.get(old.id) ?? n.label) : n.label,
      children: n.children.map((c) => { const f = taken.get(c); return f ? pair(f, c) : fresh(c); }),
    };
  };
  return pair(base.seen, next);
}

const isCreate = (op: DocOp): op is Extract<DocOp, { op: "create" }> => op.op === "create";

/**
 * The ops that turn the map `base` was read from into `next` (the tree of the answer), or why they are not written: the
 * map changed on the board since, the board has no room for what is new, or `next` is not a tree. One edit of the map's own.
 */
export function mindRefineOps(base: MindBase, next: TreeNode, ctx: MindCtx): RefineResult {
  const bad = validTree(next);
  if (bad) return { ok: false, reason: "invalid", message: `This mind map cannot be drawn: ${bad}.` };
  const { doc } = ctx;
  if (stampOf(doc, base.root) !== base.stamp) {
    return { ok: false, reason: "changed", message: "This mind map was changed on the board while the request was out, so nothing was replaced. Ask again to refine the mind map as it is now." };
  }
  const plan = planOf(base, next), edit = replaceMapOps(ctx, base.root, plan);
  if (!edit) return { ok: false, reason: "invalid", message: "The answer holds nothing to change." };

  const made = edit.ops.filter(isCreate), dropped = edit.ops.filter((op) => op.op === "delete");
  const madeBoxes = made.filter((op) => isBox(op.shape)), droppedBoxes = dropped.filter((op) => isBox(doc.get(op.id)));
  if (made.length) {
    const refused = refusalFor(doc.size - dropped.length, made.length);
    if (refused) return { ok: false, reason: refused.reason, message: refused.message };
  }
  const kept: ShapeId[] = [];
  const stack = [plan];
  for (let p = stack.pop(); p; p = stack.pop()) { if (p.id) kept.push(p.id); stack.push(...p.children); }
  const changes: Changes = {
    kept: kept.length, added: madeBoxes.length, removed: droppedBoxes.length,
    relabelled: edit.ops.filter((op) => op.op === "update" && op.patch.text !== undefined).length, reshaped: 0,
    linesAdded: made.length - madeBoxes.length, linesRemoved: dropped.length - droppedBoxes.length, linesChanged: 0,
  };
  return { ok: true, ops: edit.ops, select: [...kept, ...madeBoxes.map((op) => op.id)], changes };
}

/**
 * "Suggest children" on a mind-map node: the first-level ideas of the mind map `tree` the model answered, as children of
 * `id`. Only their text is taken from the answer, so it cannot rename or remove the node it was asked about.
 */
export function mindChildrenOps(id: ShapeId, tree: TreeNode, max: number, ctx: MindCtx): RefineResult {
  if (!mindForest(ctx.doc).nodes.has(id)) {
    return { ok: false, reason: "changed", message: "The shape was changed on the board while the request was out, so nothing was added. Ask again." };
  }
  const edit = addChildrenOps(ctx, id, tree.children.map((c) => c.label.trim()).filter(Boolean).slice(0, max));
  if (!edit) return { ok: false, reason: "invalid", message: "The answer holds nothing to add." };
  const made = edit.ops.filter(isCreate).length, refused = refusalFor(ctx.doc.size, made);
  if (refused) return { ok: false, reason: refused.reason, message: refused.message };
  const changes: Changes = { kept: 1, added: edit.added.length, removed: 0, relabelled: 0, reshaped: 0, linesAdded: made - edit.added.length, linesRemoved: 0, linesChanged: 0 };
  return { ok: true, ops: edit.ops, select: [id, ...edit.added], changes };
}
