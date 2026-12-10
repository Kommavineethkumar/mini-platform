import { describe, expect, it } from "vitest";
import {
  addChild, addSibling, countNodes, findNode, indent, layoutMindMap, moveNode, moveSibling, neighbor, outdent, parentOf, pathTo,
  relayoutMindMap, removeNode, step, toggleCollapsed, updateNode, type MindMapDirection,
} from "../../src/graph/mindmap";
import { validTree, walkTree, type Box, type TreeNode } from "../../src/graph/types";
import { must, overlaps, randomTree, rng } from "./gen";

const t = (id: string, ...children: TreeNode[]): TreeNode => ({ id, label: id, size: { w: 100, h: 40 }, children });
const show = (n: TreeNode): string => (n.children.length ? `${n.id}${n.collapsed ? "+" : ""}(${n.children.map(show).join(" ")})` : n.id);
/** r(a(a1 a2) b c(c1)) */
const tree = t("r", t("a", t("a1"), t("a2")), t("b"), t("c", t("c1")));
const DIRS: MindMapDirection[] = ["right", "left", "both", "down", "up"];

describe("reading a tree", () => {
  it("finds nodes, parents and paths", () => {
    expect(must(findNode(tree, "a2")).id).toBe("a2");
    expect(findNode(tree, "zz")).toBeNull();
    expect(must(parentOf(tree, "a2")).id).toBe("a");
    expect(parentOf(tree, "r")).toBeNull();
    expect(parentOf(tree, "zz")).toBeNull();
    expect(must(pathTo(tree, "c1")).map((n) => n.id)).toEqual(["r", "c", "c1"]);
    expect(pathTo(tree, "zz")).toBeNull();
    expect(countNodes(tree)).toBe(7);
  });
});

describe("editing a tree", () => {
  it("adds a child last or at an index, sharing untouched branches", () => {
    const next = addChild(tree, "a", t("x"));
    expect(show(next)).toBe("r(a(a1 a2 x) b c(c1))");
    expect(show(tree)).toBe("r(a(a1 a2) b c(c1))");
    expect(next.children[2]).toBe(tree.children[2]);
    expect(show(addChild(tree, "a", t("x"), 0))).toBe("r(a(x a1 a2) b c(c1))");
    expect(show(addChild(tree, "a", t("x"), 99))).toBe("r(a(a1 a2 x) b c(c1))");
    expect(show(addChild(tree, "b", t("x", t("y"))))).toBe("r(a(a1 a2) b(x(y)) c(c1))");
  });

  it("refuses a missing parent or a taken id, returning the same tree", () => {
    expect(addChild(tree, "zz", t("x"))).toBe(tree);
    expect(addChild(tree, "a", t("b"))).toBe(tree);
    expect(addChild(tree, "a", t("x", t("c1")))).toBe(tree);
    expect(addSibling(tree, "a", t("r"))).toBe(tree);
  });

  it("opens a collapsed node that gains a child", () => {
    const folded = toggleCollapsed(tree, "a");
    expect(show(folded)).toBe("r(a+(a1 a2) b c(c1))");
    expect(show(addChild(folded, "a", t("x")))).toBe("r(a(a1 a2 x) b c(c1))");
  });

  it("adds a sibling after or before, and none to the root", () => {
    expect(show(addSibling(tree, "a", t("x")))).toBe("r(a(a1 a2) x b c(c1))");
    expect(show(addSibling(tree, "a", t("x"), "before"))).toBe("r(x a(a1 a2) b c(c1))");
    expect(show(addSibling(tree, "a2", t("x")))).toBe("r(a(a1 a2 x) b c(c1))");
    expect(addSibling(tree, "r", t("x"))).toBe(tree);
    expect(addSibling(tree, "zz", t("x"))).toBe(tree);
  });

  it("removes a node with its subtree, never the root", () => {
    expect(show(removeNode(tree, "a"))).toBe("r(b c(c1))");
    expect(show(removeNode(tree, "c1"))).toBe("r(a(a1 a2) b c)");
    expect(removeNode(tree, "r")).toBe(tree);
    expect(removeNode(tree, "zz")).toBe(tree);
  });

  it("updates a node's own fields and clears one given undefined", () => {
    const next = updateNode(tree, "b", { label: "Bee", shape: "pill", color: "ok" });
    expect(findNode(next, "b")).toEqual({ id: "b", label: "Bee", shape: "pill", color: "ok", size: { w: 100, h: 40 }, children: [] });
    expect("size" in must(findNode(updateNode(next, "b", { size: undefined }), "b"))).toBe(false);
    expect(updateNode(tree, "b", { label: "b" })).toBe(tree);
    expect(updateNode(tree, "b", { color: undefined })).toBe(tree);
    expect(updateNode(tree, "zz", { label: "x" })).toBe(tree);
  });

  it("folds and unfolds a node that has children", () => {
    const folded = toggleCollapsed(tree, "c");
    expect(must(findNode(folded, "c")).collapsed).toBe(true);
    expect(toggleCollapsed(folded, "c")).toEqual(tree);
    expect(toggleCollapsed(tree, "b")).toBe(tree);
    expect(toggleCollapsed(tree, "zz")).toBe(tree);
  });

  it("moves a subtree to another parent, never into itself", () => {
    expect(show(moveNode(tree, "a", "b"))).toBe("r(b(a(a1 a2)) c(c1))");
    expect(show(moveNode(tree, "c1", "a", 1))).toBe("r(a(a1 c1 a2) b c)");
    expect(show(moveNode(tree, "a2", "r", 0))).toBe("r(a2 a(a1) b c(c1))");
    expect(moveNode(tree, "a", "a1")).toBe(tree);
    expect(moveNode(tree, "a", "a")).toBe(tree);
    expect(moveNode(tree, "r", "a")).toBe(tree);
    expect(moveNode(tree, "a", "zz")).toBe(tree);
    expect(moveNode(tree, "b", "r", 1)).toBe(tree);
    expect(moveNode(tree, "c", "r")).toBe(tree);
    expect(show(moveNode(toggleCollapsed(tree, "c"), "b", "c"))).toBe("r(a(a1 a2) c(c1 b))");
  });

  it("reorders among siblings, stopping at the ends", () => {
    expect(show(moveSibling(tree, "b", -1))).toBe("r(b a(a1 a2) c(c1))");
    expect(show(moveSibling(tree, "b", 1))).toBe("r(a(a1 a2) c(c1) b)");
    expect(show(moveSibling(tree, "a", 99))).toBe("r(b c(c1) a(a1 a2))");
    expect(moveSibling(tree, "a", -1)).toBe(tree);
    expect(moveSibling(tree, "c", 1)).toBe(tree);
    expect(moveSibling(tree, "b", 0)).toBe(tree);
    expect(moveSibling(tree, "r", 1)).toBe(tree);
    expect(moveSibling(tree, "b", Number.NaN)).toBe(tree);
  });

  it("indents under the sibling before and outdents after the parent", () => {
    expect(show(indent(tree, "b"))).toBe("r(a(a1 a2 b) c(c1))");
    expect(show(indent(tree, "c"))).toBe("r(a(a1 a2) b(c(c1)))");
    expect(indent(tree, "a")).toBe(tree);
    expect(indent(tree, "r")).toBe(tree);
    expect(show(outdent(tree, "a1"))).toBe("r(a(a2) a1 b c(c1))");
    expect(show(outdent(tree, "c1"))).toBe("r(a(a1 a2) b c c1)");
    expect(outdent(tree, "a")).toBe(tree);
    expect(outdent(tree, "r")).toBe(tree);
    expect(outdent(indent(tree, "b"), "b")).toEqual(tree);
  });

  it("keeps a valid tree through a long run of random edits, at any depth", () => {
    const r = rng(11);
    let cur = t("n0");
    for (let i = 1; i < 600; i++) {
      const ids = walkTree(cur).map((n) => n.id);
      const id = r.pick(ids), other = r.pick(ids);
      const op = r.int(9);
      const before = cur;
      if (op < 3) cur = addChild(cur, id, t(`n${i}`));
      else if (op === 3) cur = addSibling(cur, id, t(`n${i}`), r.pick(["after", "before"] as const));
      else if (op === 4) cur = countNodes(cur) > 40 ? removeNode(cur, id) : cur;
      else if (op === 5) cur = moveNode(cur, id, other, r.int(4));
      else if (op === 6) cur = moveSibling(cur, id, r.int(5) - 2);
      else if (op === 7) cur = r.next() < 0.5 ? indent(cur, id) : outdent(cur, id);
      else cur = toggleCollapsed(cur, id);
      expect(validTree(cur)).toBeNull();
      if (cur !== before) expect(show(cur)).not.toBe(show(before));
    }
    let chain = t("c0");
    for (let i = 1; i < 20_000; i++) chain = t(`c${i}`, chain);
    expect(countNodes(addChild(chain, "c0", t("leaf")))).toBe(20_001);
    expect(layoutMindMap(chain).boxes.size).toBe(20_000);
  });
});

describe("moving through a tree", () => {
  it("steps to the parent, first child and the node before or after at the same depth", () => {
    expect(neighbor(tree, "a", "parent")).toBe("r");
    expect(neighbor(tree, "r", "parent")).toBeNull();
    expect(neighbor(tree, "a", "child")).toBe("a1");
    expect(neighbor(tree, "b", "child")).toBeNull();
    expect(neighbor(tree, "a", "next")).toBe("b");
    expect(neighbor(tree, "c", "next")).toBeNull();
    expect(neighbor(tree, "b", "prev")).toBe("a");
    expect(neighbor(tree, "a2", "next")).toBe("c1");
    expect(neighbor(tree, "c1", "prev")).toBe("a2");
    expect(neighbor(tree, "r", "next")).toBeNull();
    expect(neighbor(tree, "zz", "next")).toBeNull();
    const folded = toggleCollapsed(tree, "a");
    expect(neighbor(folded, "a", "child")).toBeNull();
    expect(neighbor(folded, "c1", "prev")).toBeNull();
  });

  it("follows the arrow keys the way the map is drawn", () => {
    expect(step(tree, "r", "right")).toBe("a");
    expect(step(tree, "r", "left")).toBeNull();
    expect(step(tree, "a", "right")).toBe("a1");
    expect(step(tree, "a", "left")).toBe("r");
    expect(step(tree, "a", "down")).toBe("b");
    expect(step(tree, "b", "up")).toBe("a");
    expect(step(tree, "b", "right")).toBeNull();
    expect(step(tree, "a", "left", "left")).toBe("a1");
    expect(step(tree, "a", "right", "left")).toBe("r");
    expect(step(tree, "r", "down", "down")).toBe("a");
    expect(step(tree, "a", "right", "down")).toBe("b");
    expect(step(tree, "a", "up", "down")).toBe("r");
    expect(step(tree, "a", "up", "up")).toBe("a1");
    // Two-sided: a and c grow right, b grows left.
    expect(step(tree, "r", "left", "both")).toBe("b");
    expect(step(tree, "r", "right", "both")).toBe("a");
    expect(step(tree, "b", "right", "both")).toBe("r");
    expect(step(tree, "a", "down", "both")).toBe("c");
    expect(step(tree, "b", "down", "both")).toBeNull();
    expect(step(tree, "zz", "down")).toBeNull();
  });

  it("agrees with the layout: an arrow leads to a box that way", () => {
    for (const direction of DIRS) for (let seed = 1; seed <= 15; seed++) {
      const tr = randomTree(seed);
      const { boxes } = layoutMindMap(tr, { direction });
      for (const [id, box] of boxes) {
        const at = (k: string | null) => (k ? must(boxes.get(k)) : null);
        const [l, r, u, d] = (["left", "right", "up", "down"] as const).map((a) => at(step(tr, id, a, direction)));
        if (l) expect(l.x + l.w, `${direction} ${seed} ${id} left`).toBeLessThanOrEqual(box.x);
        if (r) expect(r.x, `${direction} ${seed} ${id} right`).toBeGreaterThanOrEqual(box.x + box.w);
        if (u) expect(u.y + u.h, `${direction} ${seed} ${id} up`).toBeLessThanOrEqual(box.y);
        if (d) expect(d.y, `${direction} ${seed} ${id} down`).toBeGreaterThanOrEqual(box.y + box.h);
      }
    }
  });
});

describe("mind map layout", () => {
  it("stacks children beside the parent, the parent level with their middle", () => {
    const { boxes, bounds, moved } = layoutMindMap(tree);
    expect(Object.fromEntries(boxes)).toEqual({
      r: { x: 0, y: 0, w: 100, h: 40 },
      a: { x: 164, y: -70, w: 100, h: 40 }, a1: { x: 328, y: -98, w: 100, h: 40 }, a2: { x: 328, y: -42, w: 100, h: 40 },
      b: { x: 164, y: 14, w: 100, h: 40 },
      c: { x: 164, y: 70, w: 100, h: 40 }, c1: { x: 328, y: 70, w: 100, h: 40 },
    });
    expect(bounds).toEqual({ x: 0, y: -98, w: 428, h: 208 });
    expect(moved).toEqual([]);
  });

  it("grows the way it is told", () => {
    const at = (direction: MindMapDirection, id: string) => must(layoutMindMap(tree, { direction }).boxes.get(id));
    expect(at("left", "a").x).toBe(-164);
    expect(at("left", "a1").x).toBe(-328);
    expect(at("down", "a")).toMatchObject({ y: 40 + 64 });
    expect(at("down", "b").x).toBeGreaterThan(at("down", "a").x);
    expect(at("up", "a").y).toBe(-104);
    expect([at("both", "a").x, at("both", "b").x, at("both", "c").x]).toEqual([164, -164, 164]);
    expect(at("both", "b").y).toBe(0);
    const sided = updateNode(updateNode(tree, "a", { side: "left" }), "b", { side: "right" });
    const out = layoutMindMap(sided, { direction: "both" });
    expect([must(out.boxes.get("a")).x, must(out.boxes.get("b")).x, must(out.boxes.get("a1")).x]).toEqual([-164, 164, -328]);
  });

  it("honours the origin, the gaps and a caller's sizes, and leaves folded children out", () => {
    const out = layoutMindMap(toggleCollapsed(tree, "a"), { origin: { x: 500, y: 300 }, levelGap: 20, siblingGap: 4, sizeOf: () => ({ w: 1, h: 1 }) });
    expect(out.boxes.get("r")).toEqual({ x: 500, y: 300, w: 100, h: 40 });
    expect(must(out.boxes.get("a")).x).toBe(620);
    expect(must(out.boxes.get("b")).y - must(out.boxes.get("a")).y).toBe(44);
    expect([...out.boxes.keys()]).toEqual(["r", "a", "b", "c", "c1"]);
    expect(layoutMindMap({ id: "x", label: "No size", children: [] }, { sizeOf: () => ({ w: 7, h: 9 }) }).boxes.get("x")).toEqual({ x: 0, y: 0, w: 7, h: 9 });
    expect(must(layoutMindMap({ id: "x", label: "Measured", shape: "pill", children: [] }).boxes.get("x")).w).toBeGreaterThan(80);
  });

  it("never overlaps boxes, in any direction, and is the same every time", () => {
    for (const direction of DIRS) for (let seed = 1; seed <= 80; seed++) {
      const tr = randomTree(seed, 10 + seed);
      const out = layoutMindMap(tr, { direction });
      expect(overlaps(out.boxes), `${direction} seed ${seed}`).toEqual([]);
      expect(out.boxes.size).toBe(countNodes(tr));
      expect([...layoutMindMap(structuredClone(tr), { direction }).boxes]).toEqual([...out.boxes]);
    }
  });
});

describe("incremental mind map layout", () => {
  const boxesOf = (tr: TreeNode, direction: MindMapDirection = "right") => layoutMindMap(tr, { direction }).boxes;

  it("moves nothing when nothing changed", () => {
    for (const direction of DIRS) for (let seed = 1; seed <= 30; seed++) {
      const tr = randomTree(seed);
      const first = boxesOf(tr, direction);
      const again = relayoutMindMap(tr, first, { direction });
      expect(again.moved, `${direction} seed ${seed}`).toEqual([]);
      expect([...again.boxes]).toEqual([...first]);
    }
  });

  it("makes room for a new last child by moving only the branches after it", () => {
    const next = addChild(tree, "a", t("a3"));
    const out = relayoutMindMap(next, boxesOf(tree));
    expect(out.boxes.get("a3")).toEqual({ x: 328, y: 14, w: 100, h: 40 });
    expect(out.moved).toEqual(["b", "c", "c1"]);
    expect(must(out.boxes.get("b")).y).toBe(70);
    expect(must(out.boxes.get("c")).y).toBe(126);
    expect(overlaps(out.boxes)).toEqual([]);
  });

  it("moves nothing when there is already room", () => {
    // c has one child and sits last: a second child of c fits below without touching anyone.
    const out = relayoutMindMap(addChild(tree, "c", t("c2")), boxesOf(tree));
    expect(out.moved).toEqual([]);
    expect(out.boxes.get("c2")).toEqual({ x: 328, y: 126, w: 100, h: 40 });
    // b is a leaf between two branches: its first child sits level with it, in the gap its band already owns.
    const first = relayoutMindMap(addChild(tree, "b", t("b1")), boxesOf(tree));
    expect(first.moved).toEqual([]);
    expect(first.boxes.get("b1")).toEqual({ x: 328, y: 14, w: 100, h: 40 });
    // A first child taller than its parent hangs from the parent's top, so it reaches down only.
    const tall = relayoutMindMap(addChild(tree, "b", { ...t("b1"), size: { w: 100, h: 50 } }), boxesOf(tree));
    expect(must(tall.boxes.get("b1")).y).toBe(14);
    expect(tall.moved).toEqual(["c", "c1"]);
  });

  it("puts a new first child where the first one was and pushes the rest along", () => {
    const out = relayoutMindMap(addChild(tree, "a", t("a0"), 0), boxesOf(tree));
    expect(must(out.boxes.get("a0")).y).toBe(-98);
    expect(out.moved).toEqual(["a1", "a2", "b", "c", "c1"]);
    expect(overlaps(out.boxes)).toEqual([]);
  });

  it("moves nothing when a node is removed or folded, and keeps the root where it is", () => {
    const prev = new Map([...boxesOf(tree)].map(([id, b]) => [id, { ...b, x: b.x + 1000, y: b.y - 77 }]));
    expect(relayoutMindMap(removeNode(tree, "a"), prev).moved).toEqual([]);
    expect(relayoutMindMap(toggleCollapsed(tree, "a"), prev).moved).toEqual([]);
    expect(relayoutMindMap(tree, prev).boxes.get("r")).toEqual({ x: 1000, y: -77, w: 100, h: 40 });
  });

  it("keeps a node the user dragged where they left it, while it is clear of its neighbours", () => {
    const prev = new Map(boxesOf(tree));
    prev.set("c", { ...must(prev.get("c")), x: 400, y: 300 });
    prev.set("c1", { ...must(prev.get("c1")), x: 700, y: 360 });
    const out = relayoutMindMap(addChild(tree, "b", t("b1")), prev);
    expect(out.moved).toEqual([]);
    expect(out.boxes.get("c")).toMatchObject({ x: 400, y: 300 });
    expect(out.boxes.get("c1")).toMatchObject({ x: 700, y: 360 });
  });

  it("pushes a branch that grew into the next one, and one whose box grew", () => {
    const prev = boxesOf(tree);
    const grown = updateNode(tree, "b", { size: { w: 100, h: 200 } });
    const out = relayoutMindMap(grown, prev);
    expect(out.moved).toEqual(["c", "c1"]);
    expect(must(out.boxes.get("c")).y).toBe(14 + 200 + 16);
    expect(overlaps(out.boxes)).toEqual([]);
  });

  it("places a moved subtree afresh when its boxes are left out, keeping its shape", () => {
    const prev = new Map(boxesOf(tree));
    const next = moveNode(tree, "a", "c");
    prev.delete("a");
    const out = relayoutMindMap(next, prev);
    const a = must(out.boxes.get("a")), a1 = must(out.boxes.get("a1")), before = boxesOf(tree);
    expect(a.x).toBe(must(out.boxes.get("c")).x + 164);
    expect(a1.y - a.y).toBe(must(before.get("a1")).y - must(before.get("a")).y);
    expect(overlaps(out.boxes)).toEqual([]);
    expect(out.moved).not.toContain("b");
  });

  it("never overlaps boxes whatever it is given, and only ever pushes branches after the edit", () => {
    for (const direction of DIRS) for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed * 7);
      let tr = randomTree(seed);
      let boxes: Map<string, Box> = boxesOf(tr, direction);
      for (let edit = 0; edit < 12; edit++) {
        const flat = walkTree(tr).filter((n) => boxes.has(n.id));
        const parent = r.pick(flat);
        const order = walkTree(tr).map((n) => n.id);
        tr = addChild(tr, parent.id, { id: `e${seed}_${edit}`, label: "new", size: { w: 30 + r.int(150), h: 20 + r.int(90) }, children: [] });
        const out = relayoutMindMap(tr, boxes, { direction });
        expect(overlaps(out.boxes), `${direction} seed ${seed} edit ${edit}`).toEqual([]);
        // Nothing at or before the parent in reading order moves: room is made after the edit only.
        const upTo = order.indexOf(parent.id);
        for (const id of out.moved) expect(order.indexOf(id), `${direction} seed ${seed} edit ${edit}: ${id}`).toBeGreaterThan(upTo);
        boxes = out.boxes;
      }
      // Scrambled boxes: still no overlap.
      const wild = new Map([...boxes].map(([id, b]) => [id, { ...b, x: r.int(900) - 300, y: r.int(900) - 300 }]));
      expect(overlaps(relayoutMindMap(tr, wild, { direction }).boxes), `${direction} seed ${seed} scrambled`).toEqual([]);
    }
  });
});
