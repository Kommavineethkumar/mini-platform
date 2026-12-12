// Refining a mind map as a mind map (mindRefine.ts, with replaceMapOps and addChildrenOps of mindOps.ts): the selection
// that counts as one, the Mermaid it is sent as, how the answer is paired with the map, and what comes back on the board:
// boxes that mindTree.ts reads as the one map with the root, direction and folds it had, which Tab, Enter and the other
// mind-map keys still work on, written as one edit that one undo takes back.
import { describe, expect, it } from "vitest";
import { parseMindmap } from "../src/graph/mermaid";
import type { TreeNode } from "../src/graph/types";
import { treeToBoard } from "../src/graphBoard";
import { addChildOps, addChildrenOps, addSiblingOps, arrowTarget, foldOps, removeNodeOps, replaceMapOps, reorderOps, textOps, type MindCtx } from "../src/mindOps";
import { acceptKind } from "../src/diagramAsk";
import { readMermaid } from "../src/mermaidBoard";
import { mindBase, mindChildrenOps, mindNodeOf, mindRefineOps, mindSelection, mindTarget, planOf } from "../src/mindRefine";
import { isMindNode, mindForest, subtreeOf } from "../src/mindTree";
import { buildTree, isBox, isConnector, transact, validShape, type BoxShape, type Doc, type DocOp, type MindDir, type Shape, type ShapeId } from "../src/model";

const must = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
};
const t = (label: string, ...children: TreeNode[]): TreeNode => ({ id: label, label, children });
/** Launch with three branches, one of them with two ideas under it. */
const launch = (): TreeNode => t("Launch", t("Pricing", t("Tiers"), t("Discounts")), t("Press"), t("Docs"));

/** A board of one person: ids count up, every op is checked the way the room checks it, and what each edit undoes is kept. */
class Board {
  doc: Doc = new Map();
  undo: DocOp[][] = [];
  private n = 0;
  constructor(tree?: TreeNode, dir: MindDir = "both") { if (tree) this.put(tree, dir); }
  nextId = (): ShapeId => `1:${++this.n}` as ShapeId;
  get ctx(): MindCtx { return { doc: this.doc, tree: buildTree(this.doc), nextId: this.nextId }; }
  put(tree: TreeNode, dir: MindDir, at = { x: 0, y: 0 }): void {
    const placed = treeToBoard(tree, { doc: this.doc, tree: buildTree(this.doc), parent: "root", anchor: at, nextId: this.nextId }, { direction: dir });
    if (!placed.ok) throw new Error(placed.message);
    this.apply(placed.ops);
  }
  apply(ops: DocOp[]): void {
    for (const op of ops) if (op.op === "create") expect(validShape(op.id, op.shape), `create ${op.id}`).toBeNull();
    const done = transact(this.doc, ops);
    for (const op of done.applied) if (op.op !== "delete") expect(validShape(op.id, done.doc.get(op.id)), `${op.op} ${op.id}`).toBeNull();
    this.doc = done.doc;
    this.undo.push(done.inverse);
  }
  back(): void { this.doc = transact(this.doc, must(this.undo.pop())).doc; }
  id(text: string): ShapeId {
    return must([...this.doc].find(([, s]) => isBox(s) && s.text === text)?.[0]);
  }
  box(text: string): BoxShape { return this.doc.get(this.id(text)) as BoxShape; }
  /** Everything on the board, as the room would hold it. */
  get all(): ShapeId[] { return [...this.doc.keys()]; }
  get texts(): string[] { return [...this.doc.values()].filter(isBox).map((s) => s.text ?? "").sort(); }
}

/** The map as the forest reads it: "Parent > Child, Child" lines, sorted. */
const outline = (doc: Doc): string[] => {
  const forest = mindForest(doc), text = (id: ShapeId) => (doc.get(id) as BoxShape).text ?? "";
  return [...forest.nodes.values()].filter((n) => n.children.length).map((n) => `${text(n.id)} > ${n.children.map(text).join(", ")}`).sort();
};

describe("what counts as a mind map selection", () => {
  it("is every node of one map in view and the connectors between them, folded branches coming with it", () => {
    const b = new Board(launch());
    expect(mindSelection(b.doc, b.all)).toBe(b.id("Launch"));
    expect(mindSelection(b.doc, b.all.filter((id) => isBox(b.doc.get(id))))).toBe(b.id("Launch"));
    // Folded: the nodes under it are out of view and need not be selected.
    b.apply(must(foldOps(b.ctx, b.id("Pricing"))).ops);
    const hidden = mindForest(b.doc).hidden;
    expect(hidden.size).toBeGreaterThan(0);
    expect(mindSelection(b.doc, b.all.filter((id) => !hidden.has(id)))).toBe(b.id("Launch"));
  });

  it("is not one for a branch, an empty selection, a map with a note, two maps, or a connector that leaves the map", () => {
    const b = new Board(launch());
    expect(mindSelection(b.doc, [])).toBeNull();
    expect(mindSelection(b.doc, [b.id("Pricing"), b.id("Tiers"), b.id("Discounts")])).toBeNull();
    expect(mindSelection(b.doc, [b.id("Launch")])).toBeNull();
    const note = "n:1" as ShapeId;
    const withNote = new Map(b.doc).set(note, { kind: "rect", parent: { id: "root", pos: "Z" }, x: 900, y: 0, w: 80, h: 40, rot: 0, fill: "accent", stroke: "accent", text: "note" });
    expect(mindSelection(withNote, [...b.all, note])).toBeNull();

    const two = new Board(launch());
    two.put(t("Hiring", t("Roles")), "both", { x: 0, y: 900 });
    expect(mindSelection(two.doc, two.all)).toBeNull();

    const loose = new Map(b.doc).set("c:1" as ShapeId, { kind: "connector", parent: { id: "root", pos: "Z" }, from: { shape: b.id("Docs"), side: "right" }, to: { shape: note, side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" });
    loose.set(note, withNote.get(note) as Shape);
    expect(mindSelection(loose, [...b.all, "c:1" as ShapeId])).toBeNull();
  });

  it("leaves a flowchart's boxes alone, and finds the one node suggest-children is for", () => {
    const b = new Board(launch());
    const flow: Doc = new Map([["f:1" as ShapeId, { kind: "rect", parent: { id: "root", pos: "A" }, x: 0, y: 0, w: 80, h: 40, rot: 0, fill: "accent", stroke: "accent", text: "Start" } as Shape]]);
    expect(mindSelection(flow, ["f:1" as ShapeId])).toBeNull();
    expect(mindNodeOf(flow, ["f:1" as ShapeId])).toBeNull();
    expect(mindNodeOf(b.doc, [b.id("Press")])).toBe(b.id("Press"));
    expect(mindNodeOf(b.doc, [b.id("Press"), b.id("Docs")])).toBeNull();
  });
});

describe("the map as it is sent", () => {
  it("is a Mermaid mind map that reads back as the same tree, folded branches included, with the shape ids kept for pairing", () => {
    const b = new Board(launch());
    b.apply(must(foldOps(b.ctx, b.id("Pricing"))).ops);
    const base = must(mindBase(b.doc, b.id("Launch")));
    expect(base.text.startsWith("mindmap\n")).toBe(true);
    const back = must(parseMindmap(base.text).ok ? parseMindmap(base.text) : null);
    expect(back.ok && back.value.children.map((c) => c.label)).toEqual(["Pricing", "Press", "Docs"]);
    expect(base.text).toContain("Tiers");
    expect(base.nodes).toBe(6);
    expect(base.seen.id).toBe(b.id("Launch"));
    expect(base.seen.children[0]?.children.map((c) => c.id)).toEqual([b.id("Tiers"), b.id("Discounts")]);
  });
});

describe("pairing the answer with the map", () => {
  it("matches by text under a matched parent, then in order as a rename, and keeps the text the board has when the answer did not change it", () => {
    const b = new Board(t("Say \"hi\"", t("Plain"), t("Old name"), t("Gone")));
    const base = must(mindBase(b.doc, b.id("Say \"hi\"")));
    const root = base.seen;
    const plan = planOf(base, t("Say \"hi\"", t("plain"), t("New name"), t("Extra", t("Deeper"))));
    expect(plan.id).toBe(root.id);
    expect(plan.label).toBe("Say \"hi\"");
    expect(plan.children.map((c) => [c.id, c.label])).toEqual([[root.children[0]?.id, "plain"], [root.children[1]?.id, "New name"], [root.children[2]?.id, "Extra"]]);
    expect(plan.children[2]?.children).toEqual([{ id: null, label: "Deeper", children: [] }]);
  });

  it("never pairs a node with a node of another parent", () => {
    const b = new Board(launch());
    const base = must(mindBase(b.doc, b.id("Launch")));
    // Tiers moved up under Launch, and Press and Docs went under Pricing: nothing under another parent is matched.
    const plan = planOf(base, t("Launch", t("Pricing", t("Press"), t("Docs")), t("Tiers")));
    const ids = (p: typeof plan): (string | null)[] => [p.id, ...p.children.flatMap(ids)];
    expect(plan.children[0]?.children.map((c) => c.id)).toEqual([b.id("Tiers"), b.id("Discounts")]);
    expect(plan.children[1]?.id).toBe(b.id("Press"));
    expect(new Set(ids(plan).filter(Boolean)).size).toBe(ids(plan).filter(Boolean).length);
  });
});

/** The answer's tree, as the parser reads it from the Mermaid the model wrote. */
const answered = (src: string): TreeNode => {
  const r = parseMindmap(src);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("replacing a map with the answer", () => {
  it("adds and removes nodes, renames in place, and leaves one map with the same root, the same direction and the same folds", () => {
    const b = new Board(launch(), "down");
    b.apply(must(foldOps(b.ctx, b.id("Pricing"))).ops);
    const rootBefore = b.box("Launch"), pricing = b.id("Pricing"), press = b.id("Press"), docs = b.id("Docs");
    const base = must(mindBase(b.doc, b.id("Launch")));
    const next = answered("mindmap\n  Launch\n    Pricing\n      Tiers\n      Discounts\n    Media\n      Interviews\n    Docs\n      Guides\n");
    const out = mindRefineOps(base, next, b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);

    const forest = mindForest(b.doc);
    expect(forest.roots).toEqual([b.id("Launch")]);
    expect([...forest.nodes.values()].every((n) => n.root === b.id("Launch"))).toBe(true);
    expect(outline(b.doc)).toEqual(["Docs > Guides", "Launch > Pricing, Media, Docs", "Media > Interviews", "Pricing > Tiers, Discounts"].sort());
    // The root did not move and still grows down; the folded node is still folded, its branch still hidden.
    expect(b.box("Launch")).toMatchObject({ x: rootBefore.x, y: rootBefore.y, mind: { dir: "down" } });
    expect(b.box("Pricing").mind).toEqual({ folded: true });
    expect(forest.hidden.has(b.id("Tiers"))).toBe(true);
    // Press became Media in the same shape; Docs stayed; Press's text is gone.
    expect(b.id("Media")).toBe(press);
    expect(b.id("Docs")).toBe(docs);
    expect(b.id("Pricing")).toBe(pricing);
    expect(b.texts).not.toContain("Press");
    // New nodes are marked and hang from their parent by a connector; the rest of the shapes are all in the map.
    for (const text of ["Interviews", "Guides"]) {
      const id = b.id(text), s = b.box(text);
      expect(isMindNode(s)).toBe(true);
      expect(s.mind).toEqual({});
      expect(forest.nodes.get(id)?.line).not.toBeNull();
    }
    const lines = [...b.doc.values()].filter(isConnector);
    expect(lines).toHaveLength(forest.nodes.size - 1);
    expect(out.select).toHaveLength(forest.nodes.size);
    expect(out.changes).toMatchObject({ added: 2, removed: 0, relabelled: 1, linesAdded: 2, linesRemoved: 0 });
  });

  it("deletes the nodes left out with their connectors and what is under them, and is one undo step", () => {
    const b = new Board(launch());
    const before = new Map(b.doc);
    const base = must(mindBase(b.doc, b.id("Launch")));
    const out = mindRefineOps(base, answered("mindmap\n  Launch\n    Press\n    Docs\n"), b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.texts).toEqual(["Docs", "Launch", "Press"]);
    expect([...b.doc.values()].filter(isConnector)).toHaveLength(2);
    expect(out.changes).toMatchObject({ removed: 3, linesRemoved: 3, added: 0 });
    b.back();
    expect(b.doc).toEqual(before);
  });

  it("writes nothing for an answer that changes nothing", () => {
    const b = new Board(launch());
    const base = must(mindBase(b.doc, b.id("Launch")));
    const out = mindRefineOps(base, answered(base.text), b.ctx);
    expect(out.ok && out.ops).toEqual([]);
  });

  it("splits new top-level branches over the two sides of a two-sided root and gives each its own colour", () => {
    const b = new Board(launch());
    const base = must(mindBase(b.doc, b.id("Launch")));
    const out = mindRefineOps(base, answered("mindmap\n  Launch\n    Pricing\n    Press\n    Docs\n    A\n    B\n    C\n"), b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    const sides = [...mindForest(b.doc).nodes.values()].filter((n) => n.parent === b.id("Launch")).map((n) => n.side);
    expect(sides.filter((s) => s === "left").length).toBeGreaterThanOrEqual(2);
    expect(sides.filter((s) => s === "right").length).toBeGreaterThanOrEqual(2);
    const fills = ["A", "B", "C"].map((x) => b.box(x).fill);
    expect(new Set(fills).size).toBe(3);
    for (const x of ["Pricing", "Press", "Docs"]) expect(fills).not.toContain(b.box(x).fill);
  });

  it("unfolds a folded node that gets a new child, so the child is seen", () => {
    const b = new Board(launch());
    b.apply(must(foldOps(b.ctx, b.id("Pricing"))).ops);
    const base = must(mindBase(b.doc, b.id("Launch")));
    const out = mindRefineOps(base, answered("mindmap\n  Launch\n    Pricing\n      Tiers\n      Discounts\n      Trials\n    Press\n    Docs\n"), b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.box("Pricing").mind).toEqual({});
    expect(mindForest(b.doc).hidden.size).toBe(0);
  });

  it("refuses an answer that is not a tree, and one that arrives after a teammate changed the map", () => {
    const b = new Board(launch());
    const base = must(mindBase(b.doc, b.id("Launch")));
    const wide = t("Launch", { id: "x", label: 5 as unknown as string, children: [] });
    const bad = mindRefineOps(base, wide, b.ctx);
    expect(bad).toMatchObject({ ok: false, reason: "invalid" });

    const edited = new Board();
    edited.doc = new Map(b.doc).set(b.id("Press"), { ...b.box("Press"), text: "Press kit" });
    const late = mindRefineOps(base, answered("mindmap\n  Launch\n    Pricing\n"), { ...b.ctx, doc: edited.doc, tree: buildTree(edited.doc) });
    expect(late).toMatchObject({ ok: false, reason: "changed" });
    expect(late.ok ? "" : late.message).toMatch(/changed on the board while the request was out/);
    const gone = mindRefineOps(base, answered(base.text), { ...b.ctx, doc: new Map(), tree: buildTree(new Map()) });
    expect(gone).toMatchObject({ ok: false, reason: "changed" });
  });

  it("keeps a teammate's sibling order when a refinement answer was based on the old order", () => {
    const b = new Board(launch(), "right");
    const root = b.id("Launch"), tiers = b.id("Tiers"), discounts = b.id("Discounts"), pricing = b.id("Pricing");
    const base = must(mindBase(b.doc, root));
    const answer = answered(base.text.replace("Press", "Press kit"));
    expect(mindRefineOps(base, answer, b.ctx)).toMatchObject({ ok: true });
    expect(mindForest(b.doc).nodes.get(pricing)?.children).toEqual([tiers, discounts]);

    b.apply(must(reorderOps(b.ctx, discounts, -1)).ops);
    expect(mindForest(b.doc).nodes.get(pricing)?.children).toEqual([discounts, tiers]);
    expect(mindRefineOps(base, answer, b.ctx)).toMatchObject({ ok: false, reason: "changed" });
  });

  it("refuses a plan that moves a node to another parent or names one twice", () => {
    const b = new Board(launch());
    const [root, pricing, press] = [b.id("Launch"), b.id("Pricing"), b.id("Press")];
    const kid = (id: ShapeId | null, label: string) => ({ id, label, children: [] });
    expect(replaceMapOps(b.ctx, root, { id: root, label: "Launch", children: [kid(pricing, "Pricing"), kid(pricing, "Pricing")] })).toBeNull();
    expect(replaceMapOps(b.ctx, root, { id: root, label: "Launch", children: [{ id: pricing, label: "Pricing", children: [{ id: press, label: "Press", children: [] }] }] })).toBeNull();
    expect(replaceMapOps(b.ctx, root, { id: pricing, label: "x", children: [] })).toBeNull();
  });

  it("leaves a map that Tab, Enter, the arrows, fold, delete and text edits still work on", () => {
    const b = new Board(launch());
    const base = must(mindBase(b.doc, b.id("Launch")));
    const out = mindRefineOps(base, answered("mindmap\n  Launch\n    Pricing\n      Tiers\n    Press\n    Docs\n    Hiring\n      Roles\n"), b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    // Tab: a child of a new node.
    const roles = b.id("Roles");
    const child = must(addChildOps(b.ctx, roles));
    b.apply(child.ops);
    expect(mindForest(b.doc).nodes.get(must(child.select))?.parent).toBe(roles);
    // Enter: a sibling of a kept node.
    const sib = must(addSiblingOps(b.ctx, b.id("Press"), "after"));
    b.apply(sib.ops);
    expect(mindForest(b.doc).nodes.get(must(sib.select))?.parent).toBe(b.id("Launch"));
    // Arrows from the root reach a child, and from a child lead back.
    const down = must(arrowTarget(b.doc, b.id("Launch"), "right") ?? arrowTarget(b.doc, b.id("Launch"), "left"));
    expect(mindForest(b.doc).nodes.get(down)?.parent).toBe(b.id("Launch"));
    // Fold and unfold the new branch, rename a node, and delete a branch.
    b.apply(must(foldOps(b.ctx, b.id("Hiring"))).ops);
    expect(b.box("Hiring").mind).toMatchObject({ folded: true });
    b.apply(must(foldOps(b.ctx, b.id("Hiring"))).ops);
    b.apply(must(textOps(b.ctx, b.id("Roles"), "Open roles")).ops);
    expect(b.texts).toContain("Open roles");
    b.apply(must(removeNodeOps(b.ctx, [b.id("Hiring")])).ops);
    expect(b.texts).not.toContain("Open roles");
    // Nothing is left that is not in the one map, and every connector joins two nodes of it.
    const forest = mindForest(b.doc);
    expect(forest.roots).toHaveLength(1);
    for (const s of b.doc.values()) if (isConnector(s)) expect(subtreeOf(forest, b.id("Launch"))).toContain((s.to as { shape: ShapeId }).shape);
  });
});

describe("children of a mind-map node", () => {
  it("are marked, connected to the node and laid out as addChildOps lays one out", () => {
    const b = new Board(launch());
    const one = new Board(launch());
    const press = b.id("Press");
    const out = mindChildrenOps(press, t("Press", t("Embargo"), t("  Kit  "), t(""), t("Briefing")), 8, b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    const forest = mindForest(b.doc);
    const kids = forest.nodes.get(press)?.children.map((id) => (b.doc.get(id) as BoxShape).text);
    expect(kids?.sort()).toEqual(["Briefing", "Embargo", "Kit"]);
    for (const id of must(forest.nodes.get(press)).children) {
      expect(forest.nodes.get(id)).toMatchObject({ parent: press, root: b.id("Launch") });
      expect((b.doc.get(id) as BoxShape).mind).toEqual({});
      // The same colour and kind a child made with Tab has.
      const made = must(addChildOps(one.ctx, one.id("Press")));
      one.apply(made.ops);
      expect((b.doc.get(id) as BoxShape).fill).toBe((one.doc.get(must(made.select)) as BoxShape).fill);
      expect((b.doc.get(id) as BoxShape).kind).toBe((one.doc.get(must(made.select)) as BoxShape).kind);
    }
    expect([...b.doc.values()].filter(isConnector)).toHaveLength(forest.nodes.size - 1);
    expect(out.select[0]).toBe(press);
    expect(out.changes).toMatchObject({ added: 3, linesAdded: 3 });
  });

  it("are capped, never rename the node, unfold it, and never overlap what is there", () => {
    const b = new Board(launch());
    b.apply(must(foldOps(b.ctx, b.id("Pricing"))).ops);
    const out = mindChildrenOps(b.id("Pricing"), t("Something else", ...Array.from({ length: 12 }, (_, i) => t(`Idea ${i}`))), 8, b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.box("Pricing").text).toBe("Pricing");
    expect(b.box("Pricing").mind).toEqual({});
    expect(b.texts.filter((x) => x.startsWith("Idea"))).toHaveLength(8);
    const boxes = [...b.doc.values()].filter(isBox);
    for (const [i, a] of boxes.entries()) for (const c of boxes.slice(i + 1)) expect(a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h, `${a.text} on ${c.text}`).toBe(false);
  });

  it("add nothing for an answer with no idea, or for a node that is gone", () => {
    const b = new Board(launch());
    expect(mindChildrenOps(b.id("Press"), t("Press", t(" ")), 8, b.ctx)).toMatchObject({ ok: false });
    expect(mindChildrenOps(b.id("Press"), t("Press", t("x")), 8, { ...b.ctx, doc: new Map(), tree: buildTree(new Map()) })).toMatchObject({ ok: false, reason: "changed" });
    expect(addChildrenOps(b.ctx, b.id("Press"), [])).toBeNull();
  });
});

// ---------------------------------------------------------------- one branch of a map

/** Launch with three branches, each with something under it: a branch has a root, a place among its siblings and neighbours to make room for. */
const wide = (): TreeNode => t("Launch", t("Pricing", t("Tiers"), t("Discounts")), t("Press", t("Embargo")), t("Docs", t("API")));
const boxesOf = (doc: Doc): BoxShape[] => [...doc.values()].filter(isBox);
const parentOf = (doc: Doc, id: ShapeId) => mindForest(doc).nodes.get(id)?.parent ?? null;
const siblingsOf = (doc: Doc, id: ShapeId) => mindForest(doc).nodes.get(parentOf(doc, id) as ShapeId)?.children ?? [];
const textsUnder = (doc: Doc, id: ShapeId) => subtreeOf(mindForest(doc), id).map((x) => (doc.get(x) as BoxShape).text);

describe("which branch a selection is", () => {
  it("is the node picked alone, with everything that hangs from it, whether or not that is selected", () => {
    const b = new Board(wide());
    expect(mindTarget(b.doc, [b.id("Pricing")])).toEqual({ root: b.id("Pricing"), path: "branch" });
    expect(mindTarget(b.doc, [b.id("Tiers")])).toEqual({ root: b.id("Tiers"), path: "branch" });
    expect(mindTarget(b.doc, [b.id("Pricing"), b.id("Tiers")])).toEqual({ root: b.id("Pricing"), path: "branch" });
    expect(mindTarget(b.doc, [b.id("Tiers"), b.id("Pricing")])).toEqual({ root: b.id("Pricing"), path: "branch" });
    const lines = [...mindForest(b.doc).nodes.values()].filter((n) => n.parent === b.id("Pricing")).map((n) => n.line as ShapeId);
    expect(mindTarget(b.doc, [b.id("Pricing"), b.id("Tiers"), b.id("Discounts"), ...lines])).toEqual({ root: b.id("Pricing"), path: "branch" });
  });

  it("is a folded node too, and the node above the rest when the selection reaches down several levels", () => {
    const b = new Board(wide());
    b.apply(must(foldOps(b.ctx, b.id("Pricing"))).ops);
    expect(mindTarget(b.doc, [b.id("Pricing")])).toEqual({ root: b.id("Pricing"), path: "branch" });
    const c = new Board(t("A", t("B", t("C", t("D")))));
    expect(mindTarget(c.doc, [c.id("D"), c.id("B")])).toEqual({ root: c.id("B"), path: "branch" });
  });

  it("is the whole map when its root is the node above, however little of the map is selected; the whole selection is the same", () => {
    const b = new Board(wide());
    expect(mindTarget(b.doc, [b.id("Launch")])).toEqual({ root: b.id("Launch"), path: "map" });
    expect(mindTarget(b.doc, [b.id("Launch"), b.id("Docs")])).toEqual({ root: b.id("Launch"), path: "map" });
    expect(mindTarget(b.doc, b.all)).toEqual({ root: b.id("Launch"), path: "map" });
  });

  it("is the branch of the nearest common parent for nodes that are not one subtree, marked as several branches", () => {
    const b = new Board(wide());
    // Two siblings without their parent: the parent's branch; under the root that is the whole map.
    expect(mindTarget(b.doc, [b.id("Tiers"), b.id("Discounts")])).toEqual({ root: b.id("Pricing"), path: "branch", several: true });
    expect(mindTarget(b.doc, [b.id("Pricing"), b.id("Press")])).toEqual({ root: b.id("Launch"), path: "map", several: true });
    // Nodes in different subtrees: the lowest node above both, however deep.
    expect(mindTarget(b.doc, [b.id("Pricing"), b.id("Embargo")])).toEqual({ root: b.id("Launch"), path: "map", several: true });
    const deep = new Board(t("A", t("B", t("C", t("D")), t("E", t("F"))), t("G")));
    expect(mindTarget(deep.doc, [deep.id("D"), deep.id("F")])).toEqual({ root: deep.id("B"), path: "branch", several: true });
    expect(mindTarget(deep.doc, [deep.id("D"), deep.id("E")])).toEqual({ root: deep.id("B"), path: "branch", several: true });
    expect(mindTarget(deep.doc, [deep.id("D"), deep.id("G")])).toEqual({ root: deep.id("A"), path: "map", several: true });
    // The common node itself selected is the single-branch case, not several.
    expect(mindTarget(deep.doc, [deep.id("B"), deep.id("D"), deep.id("F")])).toEqual({ root: deep.id("B"), path: "branch" });
    // All of a map but its root: still not the whole selection, but the root is the common parent.
    const rest = b.all.filter((id) => id !== b.id("Launch") && !isConnector(b.doc.get(id)));
    expect(mindTarget(b.doc, rest)).toEqual({ root: b.id("Launch"), path: "map", several: true });
  });

  it("takes selected connectors the same way for several branches: inside the common branch they change nothing", () => {
    const b = new Board(wide());
    const lines = [...mindForest(b.doc).nodes.values()].filter((n) => n.parent === b.id("Pricing")).map((n) => n.line as ShapeId);
    expect(mindTarget(b.doc, [b.id("Tiers"), b.id("Discounts"), ...lines])).toEqual({ root: b.id("Pricing"), path: "branch", several: true });
    // The line that holds Pricing to the root is outside the Pricing branch.
    const above = must(mindForest(b.doc).nodes.get(b.id("Pricing"))?.line);
    expect(mindTarget(b.doc, [b.id("Tiers"), b.id("Discounts"), above])).toBeNull();
    expect(mindTarget(b.doc, [b.id("Pricing"), b.id("Press"), above])).toEqual({ root: b.id("Launch"), path: "map", several: true });
  });

  it("is not one for a selection with something else in it, two maps, a connector that leaves the branch, or nothing", () => {
    const b = new Board(wide());
    expect(mindTarget(b.doc, [])).toBeNull();
    const note = "n:1" as ShapeId;
    const withNote = new Map(b.doc).set(note, { kind: "rect", parent: { id: "root", pos: "Z" }, x: 900, y: 0, w: 80, h: 40, rot: 0, fill: "accent", stroke: "accent", text: "note" });
    expect(mindTarget(withNote, [b.id("Pricing"), note])).toBeNull();
    expect(mindTarget(withNote, [note])).toBeNull();
    // Several branches of a map plus a note, or across two maps, stay the flowchart path.
    expect(mindTarget(withNote, [b.id("Tiers"), b.id("Discounts"), note])).toBeNull();

    const two = new Board(wide());
    two.put(t("Hiring", t("Roles")), "both", { x: 0, y: 900 });
    expect(mindTarget(two.doc, [two.id("Pricing"), two.id("Roles")])).toBeNull();
    expect(mindTarget(two.doc, [two.id("Launch"), two.id("Hiring")])).toBeNull();
    expect(mindTarget(two.doc, [two.id("Pricing"), two.id("Press"), two.id("Roles")])).toBeNull();

    // The line that holds Pricing to the root is not inside the branch; one tied to a note is not either.
    const above = must(mindForest(b.doc).nodes.get(b.id("Pricing"))?.line);
    expect(mindTarget(b.doc, [b.id("Pricing"), above])).toBeNull();
    const loose = new Map(withNote).set("c:1" as ShapeId, { kind: "connector", parent: { id: "root", pos: "Z" }, from: { shape: b.id("Tiers"), side: "right" }, to: { shape: note, side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" });
    expect(mindTarget(loose, [b.id("Pricing"), b.id("Tiers"), "c:1" as ShapeId])).toBeNull();
  });
});

describe("the branch as it is sent", () => {
  it("is the branch alone as a Mermaid mind map rooted at its top node: nothing of the rest of the map", () => {
    const b = new Board(wide());
    const base = must(mindBase(b.doc, b.id("Pricing")));
    expect(base.root).toBe(b.id("Pricing"));
    expect(base.text).toBe("mindmap\n  Pricing\n    Tiers\n    Discounts\n");
    expect(base.nodes).toBe(3);
    for (const other of ["Launch", "Press", "Embargo", "Docs", "API"]) expect(base.text).not.toContain(other);
  });
});

describe("refining a branch", () => {
  const ask = (b: Board, top: string, answer: string) => mindRefineOps(must(mindBase(b.doc, b.id(top))), answered(answer), b.ctx);

  it("adds, removes and renames inside the branch only, and is one undo step", () => {
    const b = new Board(wide());
    const before = new Map(b.doc);
    const out = ask(b, "Pricing", "mindmap\n  Pricing\n    Tiers\n      Free\n    Trials\n");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    // Discounts was renamed Trials (the one left over, in order); Free is new.
    expect(b.texts).toEqual(["API", "Docs", "Embargo", "Free", "Launch", "Press", "Pricing", "Tiers", "Trials"]);
    expect(out.changes).toMatchObject({ added: 1, removed: 0, relabelled: 1 });
    expect(outline(b.doc)).toEqual(expect.arrayContaining(["Docs > API", "Press > Embargo", "Pricing > Tiers, Trials", "Tiers > Free"]));
    expect(out.select).toContain(b.id("Free"));
    b.back();
    expect(b.doc).toEqual(before);
  });

  it("keeps the branch root's id, parent, side and place among its siblings, and its text whatever the answer calls it", () => {
    const b = new Board(wide());
    const id = b.id("Press"), parent = parentOf(b.doc, id), at = siblingsOf(b.doc, id).indexOf(id), side = mindForest(b.doc).nodes.get(id)?.side;
    const out = ask(b, "Press", "mindmap\n  News\n    Embargo\n    Briefing\n    Quotes\n");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.id("Press")).toBe(id);
    expect(b.texts).not.toContain("News");
    expect(parentOf(b.doc, id)).toBe(parent);
    expect(siblingsOf(b.doc, id).indexOf(id)).toBe(at);
    expect(mindForest(b.doc).nodes.get(id)?.side).toBe(side);
    expect(textsUnder(b.doc, id)).toEqual(["Press", "Embargo", "Briefing", "Quotes"]);
  });

  it("pairs an answer root named like another node of the map with the branch root, never with that node", () => {
    const b = new Board(wide());
    const out = ask(b, "Pricing", "mindmap\n  Docs\n    Tiers\n    Discounts\n    Trials\n");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.texts.filter((x) => x === "Docs")).toHaveLength(1);
    expect(b.texts.filter((x) => x === "Pricing")).toHaveLength(1);
    expect(outline(b.doc)).toContain("Pricing > Tiers, Discounts, Trials");
    expect(outline(b.doc)).toContain("Docs > API");
  });

  it("leaves every node outside the branch as it was, apart from where the layout put it, and nothing overlaps", () => {
    for (const top of ["Pricing", "Press", "Docs", "Tiers"]) {
      const b = new Board(wide());
      const before = new Map(b.doc), inside = new Set(subtreeOf(mindForest(b.doc), b.id(top)));
      const out = ask(b, top, `mindmap\n  ${top}\n    One\n      Two\n        Three\n    Four\n    Five\n    Six\n`);
      expect(out.ok, top).toBe(true);
      if (!out.ok) return;
      b.apply(out.ops);
      for (const [id, was] of before) {
        if (inside.has(id)) continue;
        const now = b.doc.get(id);
        if (isBox(was)) expect({ ...(now as BoxShape), x: 0, y: 0 }, `${top}: ${was.text}`).toEqual({ ...was, x: 0, y: 0 });
        else if (isConnector(was) && isConnector(now)) expect({ ...now, from: 0, to: 0 }, `${top}: line ${id}`).toEqual({ ...was, from: 0, to: 0 });
      }
      const all = boxesOf(b.doc);
      for (const [i, p] of all.entries()) for (const q of all.slice(i + 1)) {
        expect(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `${top}: ${p.text} and ${q.text}`).toBe(true);
      }
      expect(mindForest(b.doc).roots).toHaveLength(1);
      expect(subtreeOf(mindForest(b.doc), b.id(top))).toHaveLength(7);
    }
  });

  it("gives new nodes the colour of their branch, and keeps what stays folded folded", () => {
    const b = new Board(t("Launch", t("Pricing", t("Tiers", t("Gold")), t("Discounts")), t("Press")));
    b.apply(must(foldOps(b.ctx, b.id("Tiers"))).ops);
    const out = ask(b, "Pricing", "mindmap\n  Pricing\n    Tiers\n      Gold\n    Discounts\n      Free\n");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.box("Free").fill).toBe(b.box("Discounts").fill);
    expect(b.box("Discounts").fill).toBe(b.box("Pricing").fill);
    expect(b.box("Tiers").mind).toEqual({ folded: true });
  });

  it("writes nothing for an answer that changes nothing, and refuses a branch a teammate changed meanwhile", () => {
    const b = new Board(wide());
    const base = must(mindBase(b.doc, b.id("Pricing")));
    const same = mindRefineOps(base, answered(base.text), b.ctx);
    expect(same.ok && same.ops).toEqual([]);

    b.apply(must(textOps(b.ctx, b.id("Tiers"), "Plans")).ops);
    expect(mindRefineOps(base, answered(base.text), b.ctx)).toMatchObject({ ok: false, reason: "changed" });
  });

  it("goes ahead when a teammate changed something outside the branch, and keeps their change", () => {
    const b = new Board(wide());
    const base = must(mindBase(b.doc, b.id("Pricing")));
    b.apply(must(textOps(b.ctx, b.id("Press"), "Media")).ops);
    const out = mindRefineOps(base, answered("mindmap\n  Pricing\n    Tiers\n    Discounts\n    Trials\n"), b.ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    b.apply(out.ops);
    expect(b.texts).toContain("Media");
    expect(b.texts).toContain("Trials");
  });

  it("cannot be handed a node outside the branch", () => {
    const b = new Board(wide());
    const plan = { id: b.id("Pricing"), label: "Pricing", children: [{ id: b.id("Press"), label: "Press", children: [] }] };
    expect(replaceMapOps(b.ctx, b.id("Pricing"), plan)).toBeNull();
  });

  it("refuses a flowchart answer the way it does for a whole map", () => {
    const message = acceptKind("mindmap")(readMermaid("flowchart TD\n  a[Start] --> b[Ship]") as never);
    expect(message).toMatch(/This is a flowchart, and a mind map/);
  });
});
