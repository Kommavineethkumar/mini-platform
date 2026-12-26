import { describe, expect, it } from "vitest";
import { distanceTo, elbow, labelSpot, pointAlong, routeBetween, sideAnchor, type Anchor, labelNudged, nudgesLabel } from "../src/connector";
import { markParts } from "../src/marks";
import { connector } from "./fixtures/boards";
import { connectorBetween, duplicateOps, quickAddOps, reattachOps, QUICK_GAP } from "../src/connectorOps";
import {
  buildTree, emptyHistory, isConnector, moveOps, record, removeOps, stepHistory, transact, validShape,
  type BoxShape, type Connector, type Doc, type DocOp, type Shape, type ShapeId,
} from "../src/model";
import { Layout, boxAtPoint, contains, endAt, hitTest } from "../src/spatial";
import { IDENTITY } from "../src/transform";

const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const line = (o: Partial<Connector> = {}): Connector => ({
  kind: "connector", parent: { id: "root", pos: "k" }, from: { shape: "a:1", side: "auto" }, to: { shape: "a:2", side: "auto" },
  route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", ...o,
});
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
/** Two boxes side by side, 100 apart, joined by a connector. */
const pair = (c: Partial<Connector> = {}) => docOf([["a:1", box()], ["a:2", box({ x: 200, parent: { id: "root", pos: "b" } })], ["a:3", line(c)]]);
const id = (s: string) => s as ShapeId;
const world = (doc: Doc) => new Layout(doc);
const ids = (n = 0) => () => `n:${++n}` as ShapeId;
/** A value the test cannot go on without. */
function need<T>(v: T | null | undefined): T { if (v == null) throw new Error("Expected a value."); return v; }
const axisAligned = (pts: { x: number; y: number }[]) => pts.every((p, i) => i === 0 || p.x === pts[i - 1]?.x || p.y === pts[i - 1]?.y);

describe("a connector in the document", () => {
  it("is accepted as its own kind of shape, alongside the new box kinds", () => {
    expect(validShape("a:3", line())).toBeNull();
    expect(validShape("a:3", line({ from: { x: 10, y: -4 }, route: "straight", fromHead: "arrow", toHead: "none", text: "yes" }))).toBeNull();
    for (const kind of ["rect", "ellipse", "text", "frame", "diamond", "pill", "hexagon", "cylinder", "sticky"] as const) {
      expect(validShape("a:1", box({ kind }))).toBeNull();
    }
  });

  it("is refused when a teammate's write is malformed", () => {
    const bad = (o: Record<string, unknown>) => validShape("a:3", { ...line(), ...o });
    expect(bad({ from: { shape: "a:1", side: "middle" } })).toBeTruthy();
    expect(bad({ to: { shape: "not an id", side: "auto" } })).toBeTruthy();
    expect(bad({ to: { x: 1, y: Number.NaN } })).toBeTruthy();
    expect(bad({ to: { x: 1 } })).toBeTruthy();
    expect(bad({ from: null })).toBeTruthy();
    expect(bad({ route: "curved" })).toBeTruthy();
    expect(bad({ toHead: "diamond" })).toBeTruthy();
    expect(bad({ stroke: "#ff0000" })).toBeTruthy();
    expect(bad({ stroke: "none" })).toBeTruthy();
    expect(bad({ text: 7 })).toBeTruthy();
    expect(bad({ parent: { id: "root", pos: "" } })).toBeTruthy();
    // A box's fields do not belong on a line, and a line's do not make a box.
    expect(bad({ x: 0, y: 0, w: 10, h: 10 })).toBeTruthy();
    expect(validShape("a:1", { ...box(), kind: "connector" })).toBeTruthy();
    // A kind this build does not know is kept, not refused (model.test.ts); a kind that is not a name still is.
    expect(validShape("a:1", { ...box(), kind: "star" })).toBeNull();
    expect(validShape("a:1", { ...box(), kind: 7 })).toBeTruthy();
    // Both ends on one shape is a line with nowhere to go.
    expect(bad({ to: { shape: "a:1", side: "left" } })).toBeTruthy();
  });

  it("is created, changed and deleted by the same three ops as any shape", () => {
    const made = transact(pair(), [{ op: "update", id: id("a:3"), patch: { to: { x: 400, y: 50 }, route: "straight" } }]);
    expect(made.doc.get(id("a:3"))).toMatchObject({ to: { x: 400, y: 50 }, route: "straight", from: { shape: "a:1", side: "auto" } });
    const back = transact(made.doc, made.inverse);
    expect(back.doc.get(id("a:3"))).toEqual(line());
  });

  it("goes with the shape it is attached to, in one undo step that brings both back", () => {
    const doc = pair(), tree = buildTree(doc);
    const ops = removeOps(doc, tree, [id("a:1")]);
    expect(ops.map((o) => o.id).sort()).toEqual(["a:1", "a:3"]);
    const r = transact(doc, ops);
    expect([...r.doc.keys()]).toEqual(["a:2"]);
    const undone = stepHistory(record(emptyHistory(), r.inverse), r.doc, "undo");
    expect(undone?.doc).toEqual(doc);
    const back = need(undone), redone = need(stepHistory(back.history, back.doc, "redo"));
    expect([...redone.doc.keys()]).toEqual(["a:2"]);
  });

  it("also goes when the frame holding its shape is deleted, and is listed once when selected too", () => {
    const doc = docOf([
      ["a:9", box({ kind: "frame", w: 400, h: 300 })], ["a:1", box({ x: 10, y: 10, parent: { id: "a:9", pos: "V" } })],
      ["a:2", box({ x: 600, parent: { id: "root", pos: "b" } })], ["a:3", line()],
    ]);
    const ops = removeOps(doc, buildTree(doc), [id("a:9"), id("a:3")]);
    expect(ops.map((o) => o.id).sort()).toEqual(["a:1", "a:3", "a:9"]);
    expect(transact(doc, ops).applied).toHaveLength(3);
  });

  it("writes nothing when a shape it is attached to moves, and moves by its free ends when dragged itself", () => {
    const doc = pair({ to: { x: 400, y: 50 } });
    const w = world(doc);
    expect(moveOps(w, [id("a:1")], 30, 0, true).map((o) => o.id)).toEqual(["a:1"]);
    expect(moveOps(w, [id("a:3")], 30, 5, true)).toEqual([{ op: "update", id: "a:3", patch: { to: { x: 430, y: 55 } } }]);
    // Attached at both ends it has nothing of its own to move.
    expect(moveOps(world(pair()), [id("a:3")], 30, 5, true)).toEqual([]);
  });
});

describe("an end whose shape is not there", () => {
  it("is not drawn and cannot be hit, and nothing else on the board is disturbed", () => {
    const doc = pair({ to: { shape: id("z:9"), side: "auto" } });
    const w = world(doc);
    expect(w.path(id("a:3"))).toBeUndefined();
    expect(w.bounds(id("a:3"))).toBeUndefined();
    expect(hitTest(w, 150, 50, 3)).toBeNull();
    expect(hitTest(w, 50, 50)).toBe("a:1");
    expect(buildTree(doc).order).toContain("a:3");
  });

  it("is drawn as soon as the shape arrives, and again goes quiet when a teammate deletes it", () => {
    const w = world(pair({ to: { shape: id("z:9"), side: "auto" } }));
    const arrived = transact(w.doc, [{ op: "create", id: id("z:9"), shape: box({ x: 0, y: 300, parent: { id: "root", pos: "c" } }) }]).doc;
    w.update(arrived);
    expect(w.path(id("a:3"))?.to.p).toEqual({ x: 50, y: 300 });
    w.update(transact(arrived, [{ op: "delete", id: id("z:9") }]).doc);
    expect(w.path(id("a:3"))).toBeUndefined();
  });

  it("treats an end on a connector, or a parent that is gone, as harmless too", () => {
    const doc = docOf([["a:1", box()], ["a:3", line({ to: { x: 300, y: 50 }, parent: { id: id("z:1"), pos: "V" } })], ["a:4", line({ from: { shape: id("a:3"), side: "auto" }, to: { x: 0, y: 400 } })]]);
    const w = world(doc);
    expect(buildTree(doc).parents.get(id("a:3"))).toBe("root");
    expect(w.path(id("a:3"))?.to.p).toEqual({ x: 300, y: 50 });
    expect(w.path(id("a:4"))).toBeUndefined();
  });
});

describe("connector geometry", () => {
  it("leaves each shape from the side facing the other when the side is auto", () => {
    const p = need(world(pair()).path(id("a:3")));
    expect(p.from).toMatchObject({ p: { x: 100, y: 50 }, side: "right" });
    expect(p.to).toMatchObject({ p: { x: 200, y: 50 }, side: "left" });
    expect(p.points).toEqual([{ x: 100, y: 50 }, { x: 200, y: 50 }]);
    expect(p.mid).toEqual({ x: 150, y: 50 });
  });

  it("follows its shapes: the line is worked out from where they are now", () => {
    const w = world(pair());
    w.update(transact(w.doc, [{ op: "update", id: id("a:2"), patch: { x: 0, y: 300 } }]).doc);
    const p = need(w.path(id("a:3")));
    expect(p.from).toMatchObject({ p: { x: 50, y: 100 }, side: "bottom" });
    expect(p.to).toMatchObject({ p: { x: 50, y: 300 }, side: "top" });
    // A shape being dragged, not written yet: the preview carries the line along.
    const live = w.preview(new Map([[id("a:2"), { ...(w.doc.get(id("a:2")) as BoxShape), x: 300, y: 0 }]]));
    const moved = live.get(id("a:3"));
    expect(moved && "path" in moved ? moved.path?.to.p : null).toEqual({ x: 300, y: 50 });
  });

  it("routes an elbow at right angles, out of and into the chosen sides", () => {
    const p = need(world(pair({ from: { shape: id("a:1"), side: "top" }, to: { shape: id("a:2"), side: "top" } })).path(id("a:3")));
    expect(p.points[0]).toEqual({ x: 50, y: 0 });
    expect(p.points.at(-1)).toEqual({ x: 250, y: 0 });
    expect(axisAligned(p.points)).toBe(true);
    expect(p.points.length).toBeGreaterThan(2);
    // Out of the top means up first, and into the top means arriving from above.
    expect(need(p.points[1]).y).toBeLessThan(0);
    expect(need(p.points.at(-2)).y).toBeLessThan(0);
  });

  it("stays at right angles for every pairing of sides, never doubling back on a point", () => {
    const sides = ["top", "right", "bottom", "left"] as const;
    const at = (side: (typeof sides)[number], x: number, y: number): Anchor => sideAnchor([1, 0, 0, 1, x, y], 100, 60, side);
    for (const a of sides) for (const b of sides) for (const [x, y] of [[300, 0], [0, 300], [-300, -200], [40, 20]] as const) {
      const from = at(a, 0, 0), to = at(b, x, y), pts = elbow(from, to);
      expect(pts[0]).toEqual(from.p);
      expect(pts.at(-1)).toEqual(to.p);
      expect(axisAligned(pts)).toBe(true);
      expect(pts.every((p, i) => i === 0 || p.x !== pts[i - 1]?.x || p.y !== pts[i - 1]?.y)).toBe(true);
    }
  });

  it("draws a straight route as one segment, and to a free point from the nearest side", () => {
    const p = need(world(pair({ route: "straight", to: { x: 50, y: 400 } })).path(id("a:3")));
    expect(p.points).toEqual([{ x: 50, y: 100 }, { x: 50, y: 400 }]);
    expect(p.to.side).toBeNull();
    const free: Anchor = { p: { x: 0, y: 0 }, side: null, dir: null };
    expect(routeBetween(free, { ...free, p: { x: 30, y: 40 } }, "straight")).toHaveLength(2);
  });

  it("measures its ends in the frame it lives in, and turns with a rotated shape", () => {
    const doc = docOf([
      ["a:9", box({ kind: "frame", x: 1000, y: 500, w: 600, h: 400 })],
      ["a:1", box({ parent: { id: "a:9", pos: "V" } })],
      ["a:3", line({ parent: { id: "a:9", pos: "k" }, to: { x: 300, y: 50 } })],
    ]);
    const p = need(world(doc).path(id("a:3")));
    expect(p.from.p).toEqual({ x: 1100, y: 550 });
    expect(p.to.p).toEqual({ x: 1300, y: 550 });
    // A quarter turn puts the box's right side at the bottom of the canvas.
    const turned = sideAnchor([0, 1, -1, 0, 0, 0], 100, 60, "right");
    expect(turned.p.x).toBeCloseTo(-30);
    expect(turned.p.y).toBeCloseTo(100);
    expect(turned.dir).toEqual({ x: 0, y: 1 });
    expect(sideAnchor(IDENTITY, 100, 60, "bottom")).toMatchObject({ p: { x: 50, y: 60 }, dir: { x: 0, y: 1 } });
  });

  it("finds the middle of a bent line, how far a point is from it, and where the arrowhead's barbs go", () => {
    const bent = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    expect(pointAlong(bent)).toEqual({ x: 100, y: 0 });
    expect(pointAlong([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toEqual({ x: 5, y: 0 });
    expect([0, 0.2, 1].map((t) => pointAlong([{ x: 0, y: 0 }, { x: 10, y: 0 }], t).x)).toEqual([0, 2, 10]);
    expect(distanceTo(bent, { x: 50, y: 7 })).toBeCloseTo(7);
    expect(distanceTo(bent, { x: 110, y: 120 })).toBeCloseTo(Math.hypot(10, 20));
    const [head] = markParts(bent, "to", "arrow", 10), barbs = head && "points" in head ? head.points.slice(1) : [];
    expect(barbs).toHaveLength(2);
    // Both barbs sit behind the tip (above it here), one each side of the line.
    expect(barbs.every((b) => b.y < 100)).toBe(true);
    expect(need(barbs[0]).x - 100).toBeCloseTo(-(need(barbs[1]).x - 100));
    expect(markParts([{ x: 1, y: 1 }], "to", "arrow", 10)).toEqual([]);
  });
});

describe("hit-testing", () => {
  it("selects a connector by a press near its line, not by its bounding box", () => {
    const w = world(pair({ to: { x: 300, y: 400 }, route: "straight" }));
    const p = need(w.path(id("a:3")));
    const half = { x: (p.from.p.x + p.to.p.x) / 2, y: (p.from.p.y + p.to.p.y) / 2 };
    expect(hitTest(w, half.x, half.y, 3)).toBe("a:3");
    expect(hitTest(w, half.x + 3, half.y, 3)).toBe("a:3");
    // Inside the line's bounding box but far from the line.
    expect(hitTest(w, p.to.p.x, p.from.p.y + 20, 3)).toBeNull();
  });

  it("offers a connector's ends for dragging, and only boxes (never frames or lines) to attach to", () => {
    const doc = docOf([
      ["a:9", box({ kind: "frame", w: 600, h: 400 })], ["a:1", box({ x: 10, y: 10, parent: { id: "a:9", pos: "V" } })],
      ["a:2", box({ x: 300, y: 10, parent: { id: "a:9", pos: "b" } })], ["a:3", line({ parent: { id: "a:9", pos: "k" } })],
    ]);
    const w = world(doc), p = need(w.path(id("a:3")));
    expect(endAt(p, p.to.p.x + 2, p.to.p.y - 2, 6)).toBe("to");
    expect(endAt(p, p.from.p.x, p.from.p.y, 6)).toBe("from");
    expect(endAt(p, 200, 60, 6)).toBeNull();
    expect(boxAtPoint(w, 50, 50)).toBe("a:1");
    expect(boxAtPoint(w, 50, 50, id("a:1"))).toBeNull();
    expect(boxAtPoint(w, 200, 60)).toBeNull();
    expect(boxAtPoint(w, 500, 300)).toBeNull();
  });

  it("does not snap a new connector to a teammate's unsupported shape placeholder", () => {
    const unknown = { ...box({ x: 220, parent: { id: "root", pos: "b" } }), kind: "future-card" } as unknown as Shape;
    const w = world(docOf([["a:1", box()], ["a:2", unknown], ["a:3", line()]]));
    // A newer teammate's existing connection is still painted, and the placeholder is still selectable.
    expect(w.path(id("a:3"))).toBeTruthy();
    expect(hitTest(w, 275, 65)).toBe("a:2");
    const target = boxAtPoint(w, 275, 65);
    const draft = connectorBetween(w, { shape: id("a:1") }, target ? { shape: target } : { at: { x: 275, y: 65 } });
    expect(draft?.to).toEqual({ x: 275, y: 65 });
  });

  it("hits the new shapes by their outline, not their box", () => {
    const hit = (kind: BoxShape["kind"], x: number, y: number) => contains(box({ kind, w: 100, h: 60 }), IDENTITY, x, y);
    for (const kind of ["diamond", "pill", "hexagon", "cylinder", "sticky"] as const) expect(hit(kind, 50, 30)).toBe(true);
    expect(hit("diamond", 4, 4)).toBe(false);
    expect(hit("diamond", 50, 2)).toBe(true);
    expect(hit("pill", 2, 2)).toBe(false);
    expect(hit("pill", 2, 30)).toBe(true);
    expect(hit("hexagon", 3, 3)).toBe(false);
    expect(hit("hexagon", 30, 3)).toBe(true);
    expect(hit("sticky", 2, 2)).toBe(true);
    expect(hit("sticky", 101, 30)).toBe(false);
  });
});

describe("connector operations", () => {
  it("draws from one shape to another, or to a free point, and refuses a line with nowhere to go", () => {
    const w = world(pair());
    const c = need(connectorBetween(w, { shape: id("a:1") }, { shape: id("a:2") }));
    expect(c).toMatchObject({ kind: "connector", from: { shape: "a:1", side: "auto" }, to: { shape: "a:2", side: "auto" }, toHead: "arrow", parent: { id: "root" } });
    expect(validShape("n:1", c)).toBeNull();
    expect(connectorBetween(w, { shape: id("a:1") }, { at: { x: 300.4, y: 9.6 } })?.to).toEqual({ x: 300, y: 10 });
    expect(connectorBetween(w, { shape: id("a:1") }, { shape: id("a:1") })).toBeNull();
    expect(connectorBetween(w, { shape: id("a:3") }, { shape: id("a:2") })).toBeNull();
    expect(connectorBetween(w, { at: { x: 5, y: 5 } }, { at: { x: 5, y: 5 } })).toBeNull();
  });

  it("lives in the frame its two shapes share, with free ends in that frame's space", () => {
    const doc = docOf([["a:9", box({ kind: "frame", x: 1000, y: 500, w: 600, h: 400 })], ["a:1", box({ parent: { id: "a:9", pos: "V" } })], ["a:2", box({ x: 300, parent: { id: "a:9", pos: "b" } })]]);
    const w = world(doc);
    expect(connectorBetween(w, { shape: id("a:1") }, { shape: id("a:2") })?.parent.id).toBe("a:9");
    const loose = need(connectorBetween(w, { shape: id("a:1") }, { at: { x: 1250, y: 700 } }));
    expect(loose.parent.id).toBe("a:9");
    expect(loose.to).toEqual({ x: 250, y: 200 });
  });

  it("re-attaches one end, and writes nothing when that changes nothing or would join a shape to itself", () => {
    const w = world(pair());
    expect(reattachOps(w, id("a:3"), "to", { at: { x: 400, y: 10 } })).toEqual([{ op: "update", id: "a:3", patch: { to: { x: 400, y: 10 } } }]);
    expect(reattachOps(w, id("a:3"), "to", { shape: id("a:2") })).toEqual([]);
    expect(reattachOps(w, id("a:3"), "to", { shape: id("a:1") })).toEqual([]);
    expect(reattachOps(w, id("a:1"), "to", { at: { x: 1, y: 1 } })).toEqual([]);
    const loose = world(pair({ to: { x: 400, y: 10 } }));
    expect(reattachOps(loose, id("a:3"), "to", { shape: id("a:2") })).toEqual([{ op: "update", id: "a:3", patch: { to: { shape: "a:2", side: "auto" } } }]);
  });

  it("quick-adds a shape that can be moved from one that is locked", () => {
    const doc = docOf([["a:1", box({ locked: true, textSize: "large", text: "Start" })]]);
    const next = transact(doc, need(quickAddOps(world(doc), id("a:1"), "right", { shape: id("n:1"), line: id("n:2") }))).doc;
    expect("locked" in need(next.get(id("n:1")))).toBe(false);
    expect(next.get(id("n:1"))).toMatchObject({ textSize: "large" });
    expect(next.get(id("a:1"))).toEqual(doc.get(id("a:1")));
  });

  it("quick-adds a connected copy beside a shape, and a second one beside the first rather than on top of it", () => {
    const doc = docOf([["a:1", box({ kind: "diamond", w: 120, h: 80, fill: "ok", text: "Start" })]]);
    const ops = need(quickAddOps(world(doc), id("a:1"), "right", { shape: id("n:1"), line: id("n:2") }));
    expect(ops).toHaveLength(2);
    const next = transact(doc, ops).doc, made = next.get(id("n:1")) as BoxShape, joined = next.get(id("n:2")) as Connector;
    expect(made).toMatchObject({ kind: "diamond", x: 120 + QUICK_GAP, y: 0, w: 120, h: 80, fill: "ok" });
    expect(made.text).toBeUndefined();
    expect(joined).toMatchObject({ from: { shape: "a:1", side: "right" }, to: { shape: "n:1", side: "left" }, toHead: "arrow" });
    expect(validShape("n:1", made)).toBeNull();
    expect(validShape("n:2", joined)).toBeNull();
    const again = transact(next, need(quickAddOps(world(next), id("a:1"), "right", { shape: id("n:3"), line: id("n:4") }))).doc;
    const second = again.get(id("n:3")) as BoxShape;
    expect(second.x).toBe(made.x);
    expect(second.y).not.toBe(made.y);
    expect(Math.abs(second.y - made.y)).toBeGreaterThanOrEqual(made.h);
    // One undo step takes the shape and its line away together.
    const r = transact(doc, ops);
    expect(stepHistory(record(emptyHistory(), r.inverse), r.doc, "undo")?.doc).toEqual(doc);
  });

  it("does not quick-add from a frame, a connector, or a shape that is gone", () => {
    const w = world(docOf([["a:9", box({ kind: "frame" })], ["a:1", box({ x: 500 })], ["a:3", line({ to: { x: 0, y: 900 }, from: { shape: id("a:1"), side: "auto" } })]]));
    const fresh = { shape: id("n:1"), line: id("n:2") };
    expect(quickAddOps(w, id("a:9"), "down", fresh)).toBeNull();
    expect(quickAddOps(w, id("a:3"), "down", fresh)).toBeNull();
    expect(quickAddOps(w, id("z:1"), "down", fresh)).toBeNull();
  });

  it("duplicates shapes with the connectors between them, pointing at the copies", () => {
    const doc = pair();
    const { ops, ids: copies } = duplicateOps(world(doc), [id("a:1"), id("a:2")], ids());
    const next = transact(doc, ops).doc;
    expect(ops.every((o: DocOp) => o.op === "create")).toBe(true);
    expect(next.size).toBe(6);
    expect(copies).toHaveLength(2);
    const lines = [...next].filter(([k, s]) => isConnector(s) && k !== "a:3").map(([, s]) => s as Connector);
    expect(lines).toHaveLength(1);
    const [a, b] = copies as [ShapeId, ShapeId];
    expect(lines[0]).toMatchObject({ from: { shape: a, side: "auto" }, to: { shape: b, side: "auto" } });
    expect(next.get(a)).toMatchObject({ x: 24, y: 24 });
    for (const [k, s] of next) expect(validShape(k, s)).toBeNull();
  });

  it("keeps a copied connector's other end on the original shape, and skips a copy that would land on itself", () => {
    const doc = pair();
    const one = duplicateOps(world(doc), [id("a:2"), id("a:3")], ids());
    const next = transact(doc, one.ops).doc;
    const copied = [...next].filter(([k, s]) => isConnector(s) && k !== "a:3").map(([, s]) => s as Connector);
    expect(copied).toHaveLength(1);
    expect(copied[0]?.from).toEqual({ shape: "a:1", side: "auto" });
    expect(copied[0]?.to).not.toEqual({ shape: "a:2", side: "auto" });
    expect(duplicateOps(world(doc), [id("a:3")], ids()).ops).toEqual([]);
    // Free ends move with the copy.
    const loose = pair({ from: { x: 0, y: 300 }, to: { x: 90, y: 300 } });
    const moved = duplicateOps(world(loose), [id("a:3")], ids());
    expect((moved.ops[0] as Extract<DocOp, { op: "create" }>).shape).toMatchObject({ from: { x: 24, y: 324 }, to: { x: 114, y: 324 } });
  });
});

describe("where a label stands on its line", () => {
  const flat = [{ x: 0, y: 0 }, { x: 400, y: 0 }], bent = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }];
  it("is where the line was pressed, round a corner too, and never on an arrowhead", () => {
    expect(labelSpot(flat, { x: 100, y: 3 })).toBe(0.25);
    expect(labelSpot(bent, { x: 202, y: 100 })).toBe(0.75);
    expect(labelSpot(flat, { x: 399, y: 0 })).toBe(0.94);
    expect(pointAlong(bent, 0.75)).toEqual({ x: 200, y: 100 });
  });
  it("is the middle near the middle, and on a short line", () => {
    expect(labelSpot(flat, { x: 210, y: 0 })).toBeUndefined();
    expect(labelSpot([{ x: 0, y: 0 }, { x: 40, y: 0 }], { x: 5, y: 0 })).toBeUndefined();
  });
});

describe("a label moved with the arrow keys", () => {
  const flat = [{ x: 0, y: 0 }, { x: 200, y: 0 }], bent = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  it("goes as far along the line as the key says, the way the arrow points, and stops short of the ends", () => {
    expect(labelNudged(flat, undefined, { x: 1, y: 0 })).toBe(0.505);
    expect(labelNudged(flat, undefined, { x: -10, y: 0 })).toBe(0.45);
    expect(labelNudged([...flat].reverse(), undefined, { x: 10, y: 0 })).toBe(0.45);
    expect(labelNudged(flat, 0.85, { x: 10, y: 0 })).toBe(0.88);
    expect(labelNudged(flat, 0.88, { x: 10, y: 0 })).toBeNull();
    expect(labelNudged(flat, 0.45, { x: 0, y: 10 })).toBeNull();
    expect(labelNudged([{ x: 0, y: 0 }, { x: 40, y: 0 }], undefined, { x: 1, y: 0 })).toBeNull();
  });
  it("rests in the middle on its way past, and goes on round a corner", () => {
    expect(labelNudged(flat, 0.45, { x: 10, y: 0 })).toBeUndefined();
    expect(labelNudged(bent, 0.75, { x: 0, y: 10 })).toBe(0.8);
    expect(labelNudged(bent, 0.75, { x: 10, y: 0 })).toBe(0.8);
  });
  it("is for a line held at both ends that has words", () => {
    const end = (n: number) => ({ shape: `a:${n}` as ShapeId, side: "auto" as const }), line = connector({ from: end(1), to: end(2), text: "yes" });
    expect(nudgesLabel(line)).toBe(true);
    expect(nudgesLabel({ ...line, text: "" })).toBe(false);
    expect(nudgesLabel({ ...line, to: { x: 0, y: 0 } })).toBe(false);
  });
});
