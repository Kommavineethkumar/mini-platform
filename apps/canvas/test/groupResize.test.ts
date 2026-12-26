// Resizing several selected shapes together by a corner or side of the box round them: the shapes, their lines and what holds.
import { describe, expect, it } from "vitest";
import { dragGroup, groupHandleAt, groupOps, groupPatches, groupStart, keepGroup, GROUP_LEAST, type GroupStart } from "../src/groupResize";
import { applyOp, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { createSnapper } from "../src/snap";
import { Layout } from "../src/spatial";
import { step, type Ctx, type Input } from "../src/tools";
import { rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "b:1" as ShapeId, L = "l:1" as ShapeId, F = "f:1" as ShapeId, N = "n:1" as ShapeId;
const line = (from: unknown, to: unknown) => ({ kind: "connector", parent: { id: "root", pos: "z" }, from, to, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" }) as unknown as Shape;
const board = (entries: [ShapeId, Shape][]) => { const l = new Layout(); l.update(new Map(entries) as Doc); return l; };
const apply = (doc: Doc, ops: DocOp[]) => ops.reduce(applyOp, doc);
const box = (doc: Doc, id: ShapeId) => { const { x, y, w, h } = doc.get(id) as unknown as { x: number; y: number; w: number; h: number }; return [x, y, w, h] as const; };
const started = (l: Layout, ids: ShapeId[]): GroupStart => { const g = groupStart(l, ids); if (!g) throw new Error("these shapes cannot be resized together"); return g; };
/** Two boxes with 100 between them, in a box of 300 by 100. */
const two = () => board([[A, rect({ x: 0, y: 0, w: 100, h: 100 })], [B, rect({ x: 200, y: 0, w: 100, h: 50 })]]);

describe("the box round several shapes", () => {
  it("is offered for two shapes, and not for one, a frame with its own content, or a kind this build does not know", () => {
    const l = two();
    expect(groupStart(l, [A, B])?.box).toEqual({ x: 0, y: 0, w: 300, h: 100 });
    expect(groupStart(l, [A])).toBeNull();
    const held = board([[F, { ...rect({ x: 0, y: 0, w: 300, h: 300 }), kind: "frame" } as Shape], [N, rect({ parent: { id: F, pos: "a" } } as never)]]);
    expect(groupStart(held, [F, N])).toBeNull();
    const odd = board([[A, rect()], [B, { ...rect({ x: 200 }), kind: "from-later" } as unknown as Shape]]);
    expect(groupStart(odd, [A, B])).toBeNull();
  });

  it("a corner or side is found a little outside the shapes, and a side only where there is room for it", () => {
    const b = { x: 0, y: 0, w: 300, h: 100 };
    expect(groupHandleAt(b, { x: 304, y: 104 }, 6, 1)).toBe("se");
    expect(groupHandleAt(b, { x: 150, y: -4 }, 6, 1)).toBe("n");
    expect(groupHandleAt(b, { x: 304, y: 50 }, 6, 1)).toBe("e");
    expect(groupHandleAt(b, { x: 100, y: 50 }, 6, 1)).toBeNull();
    expect(groupHandleAt({ ...b, h: 10 }, { x: 304, y: 5 }, 2, 1)).toBeNull();
  });
});

describe("resizing them together", () => {
  it("sizes, places and spaces all follow the corner; the one across from it stays", () => {
    const l = two(), g = started(l, [A, B]), to = dragGroup(g, "se", 300, 100);
    expect(to).toEqual({ x: 0, y: 0, w: 600, h: 200 });
    const doc = apply(l.doc, groupOps(l, g, to));
    expect(box(doc, A)).toEqual([0, 0, 200, 200]);
    expect(box(doc, B)).toEqual([400, 0, 200, 100]);
    expect(dragGroup(g, "nw", -300, -100)).toEqual({ x: -300, y: -100, w: 600, h: 200 });
  });

  it("the middle holds with Alt, and the proportions with Shift", () => {
    const g = started(two(), [A, B]);
    expect(dragGroup(g, "se", 30, 10, true)).toEqual({ x: -30, y: -10, w: 360, h: 120 });
    expect(keepGroup(g, "se", dragGroup(g, "se", 300, 0))).toEqual({ x: 0, y: 0, w: 600, h: 200 });
    expect(keepGroup(g, "nw", dragGroup(g, "nw", -300, 0))).toEqual({ x: -300, y: -100, w: 600, h: 200 });
  });

  it("a side pulls one way only, about the middle with Alt, and takes the other way along with Shift", () => {
    const l = two(), g = started(l, [A, B]);
    expect(dragGroup(g, "e", 300, 70)).toEqual({ x: 0, y: 0, w: 600, h: 100 });
    expect(dragGroup(g, "n", 70, -100)).toEqual({ x: 0, y: -100, w: 300, h: 200 });
    expect(dragGroup(g, "w", -30, 0, true)).toEqual({ x: -30, y: 0, w: 360, h: 100 });
    expect(keepGroup(g, "e", dragGroup(g, "e", 300, 0))).toEqual({ x: 0, y: -50, w: 600, h: 200 });
    expect(keepGroup(g, "s", dragGroup(g, "s", 0, -50))).toEqual({ x: 75, y: 0, w: 150, h: 50 });
    const doc = apply(l.doc, groupOps(l, g, dragGroup(g, "e", 300, 70)));
    expect([box(doc, A), box(doc, B)]).toEqual([[0, 0, 200, 100], [400, 0, 200, 50]]);
  });

  it("never turns inside out: the smallest shape keeps a size that can be seen", () => {
    const l = two(), g = started(l, [A, B]), doc = apply(l.doc, groupOps(l, g, dragGroup(g, "se", -900, -900)));
    for (const id of [A, B]) { const [, , w, h] = box(doc, id); expect(w).toBeGreaterThanOrEqual(GROUP_LEAST); expect(h).toBeGreaterThanOrEqual(GROUP_LEAST); }
    expect(box(doc, B)[0]).toBeGreaterThan(box(doc, A)[0]);
  });

  it("shapes that touch still touch at any size", () => {
    const l = board([[A, rect({ x: 0, y: 0, w: 33, h: 40 })], [B, rect({ x: 33, y: 0, w: 34, h: 40 })]]), g = started(l, [A, B]);
    for (const dx of [5, 13, 21.4, 50]) { const doc = apply(l.doc, groupOps(l, g, dragGroup(g, "se", dx, 0))), a = box(doc, A); expect(a[0] + a[2]).toBe(box(doc, B)[0]); }
  });

  it("a line joined to the shapes is not written, and a loose end moves with the box", () => {
    const l = board([[A, rect({ x: 0, y: 0, w: 100, h: 100 })], [B, rect({ x: 200, y: 0, w: 100, h: 100 })], [L, line({ shape: A, side: "auto" }, { x: 300, y: 50 })]]);
    const g = started(l, [A, B, L]), p = groupPatches(l, g, dragGroup(g, "se", 300, 100));
    // The box round them takes in the arrowhead, a little past the loose end.
    expect(p.get(L)).toEqual({ to: { x: Math.round(300 * (g.box.w + 300) / g.box.w), y: 100 } });
    const joined = board([[A, rect()], [B, rect({ x: 200 })], [L, line({ shape: A, side: "auto" }, { shape: B, side: "auto" })]]), j = started(joined, [A, B, L]);
    expect(groupPatches(joined, j, dragGroup(j, "se", 50, 50)).has(L)).toBe(false);
  });

  it("shapes in a frame are placed in it, and what a selected frame holds stays as it is", () => {
    const frame = { ...rect({ x: 1000, y: 500, w: 400, h: 400 }), kind: "frame" } as Shape;
    const l = board([[F, frame], [A, rect({ x: 0, y: 0, parent: { id: F, pos: "a" } } as never)], [B, rect({ x: 200, y: 0, parent: { id: F, pos: "b" } } as never)]]);
    const g = started(l, [A, B]), doc = apply(l.doc, groupOps(l, g, dragGroup(g, "se", 300, 100)));
    expect(g.box.x).toBe(1000);
    expect(box(doc, B)[0]).toBe(400);
    const whole = board([[F, frame], [N, rect({ x: 20, y: 20, parent: { id: F, pos: "a" } } as never)], [B, rect()]]), w = started(whole, [F, B]);
    expect(groupOps(whole, w, dragGroup(w, "se", 100, 100)).map((o) => o.id).sort()).toEqual([B, F].sort());
  });

  it("a turned shape among them keeps every proportion", () => {
    const l = board([[A, rect({ x: 0, y: 0, w: 100, h: 60, rot: 0.5 })], [B, rect({ x: 300, y: 0, w: 100, h: 60 })]]), g = started(l, [A, B]);
    expect(g.keep).toBe(true);
    const doc = apply(l.doc, groupOps(l, g, keepGroup(g, "se", dragGroup(g, "se", g.box.w, 0))));
    expect(box(doc, A).slice(2)).toEqual([200, 120]);
    expect((doc.get(A) as unknown as { rot: number }).rot).toBe(0.5);
  });

  it("going back to where it began writes exactly what was there", () => {
    const l = board([[A, rect({ x: 0.4, y: 0, w: 99.7, h: 100 })], [B, rect({ x: 200, y: 0 })]]), g = started(l, [A, B]);
    l.update(apply(l.doc, groupOps(l, g, dragGroup(g, "se", 57, 31))));
    expect(box(apply(l.doc, groupOps(l, g, g.box)), A)).toEqual([0.4, 0, 99.7, 100]);
  });
});

describe("the gesture", () => {
  const ctx = (l: Layout, over: Partial<Ctx> = {}): Ctx => ({ tool: "select", selection: [A, B], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false, rectOf: (id) => l.turned(id), within: () => [], group: (ids) => groupStart(l, ids), ...over });
  const down: Input = { type: "down", at: { x: 304, y: 104 }, screen: { x: 304, y: 104 }, hit: null, handle: "se", shift: false, pan: false };
  const move = (x: number, y: number, o: object = {}): Input => ({ type: "move", at: { x, y }, screen: { x, y }, ...o });

  it("a corner pressed, dragged and let go is one resize of them all; Escape takes it back", () => {
    const l = two(), start = step({ kind: "idle" }, down, ctx(l)).mode;
    expect(start).toMatchObject({ kind: "resizing", rect: { w: 300, h: 100 } });
    const held = step(start, move(604, 204, { shift: false }), ctx(l)).mode;
    expect(step(held, { type: "up" }, ctx(l)).effects).toMatchObject([{ type: "resize", rect: { x: 0, y: 0, w: 600, h: 200 }, final: true, group: { boxes: [{ id: A }, { id: B }] } }]);
    const wrote = step(start, move(604, 204), ctx(l, { now: 1000 }));
    expect(wrote.effects).toMatchObject([{ type: "resize", final: false }]);
    expect(step(wrote.mode, { type: "cancel" }, ctx(l)).effects).toMatchObject([{ type: "resize", rect: { w: 300, h: 100 }, final: true }]);
  });

  it("a side starts one too, and a board that can only be read starts none", () => {
    const l = two(), side = step({ kind: "idle" }, { ...down, handle: "e" } as Input, ctx(l)).mode;
    expect(step(side, move(604, 204), ctx(l)).mode).toMatchObject({ kind: "resizing", handle: "e", rect: { x: 0, y: 0, w: 600, h: 100 } });
    expect(step({ kind: "idle" }, down, ctx(l, { readOnly: true })).mode.kind).not.toBe("resizing");
  });

  it("the corner settles on a neighbour's line, as one shape's does", () => {
    const l = board([[A, rect({ x: 0, y: 0 })], [B, rect({ x: 200, y: 0 })], [N, rect({ x: 500, y: 400 })]]), snapper = createSnapper(), g = started(l, [A, B]);
    expect(snapper.bind(l, 1, "all").resize(A, "se", 197, 3, g).dx).toBe(200);
    expect(snapper.guides().length).toBeGreaterThan(0);
  });
});
