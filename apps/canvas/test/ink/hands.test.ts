import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_CHOICES, type InkChoices } from "../../src/ink/choices";
import { inkHands, straightEnd, type HandsHost } from "../../src/ink/hands";
import { fitInk, inkDistance, readInk } from "../../src/ink/ink";
import { peerStroke, type LiveInk } from "../../src/ink/live";
import { applyOp, type BoxShape, type Doc, type DocOp, type ShapeId } from "../../src/model";
import { Layout, hitTest } from "../../src/spatial";
import { drawingAt, frame } from "./made";

function board(doc: Doc = new Map(), choices: Partial<InkChoices> = {}) {
  let layout = new Layout(doc), n = 0;
  const writes: DocOp[][] = [], lives: (LiveInk | null)[] = [], pending = new Set<ShapeId>(), said: string[] = [];
  const host: HandsHost = {
    layout: () => layout, zoom: () => 1, choices: () => ({ ...FIRST_CHOICES, ...choices }), nextId: () => `new:${++n}` as ShapeId, fits: () => true, pending: (id) => pending.has(id),
    commit: (ops) => { writes.push(ops); layout = new Layout(ops.reduce(applyOp, layout.doc)); return true; },
    live: (l) => { lives.push(l); }, invalidate: () => {}, say: (t) => { said.push(t); },
  };
  return { hands: inkHands(() => host), writes, lives, pending, said, doc: () => layout.doc, layout: () => layout };
}
const box = (doc: Doc, id: string) => doc.get(id as ShapeId) as BoxShape;
const along = (from: number, to: number, y = 0) => Array.from({ length: 21 }, (_, i) => ({ x: from + ((to - from) * i) / 20, y }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("drawing", () => {
  it("writes one shape when the pen lifts, in the colour and width picked, from where it went down to where it went up", () => {
    const b = board(new Map(), { pen: { colour: "danger", nib: 2 } });
    b.hands.down("pen", { x: 0, y: 0 }, false);
    b.hands.move(along(0, 200), false);
    expect(b.writes).toHaveLength(0);
    expect(b.hands.look.current.mine?.pts.length).toBeGreaterThan(5);
    b.hands.up();
    expect(b.writes).toHaveLength(1);
    const s = box(b.doc(), "new:1");
    expect(s).toMatchObject({ kind: "drawing", fill: "none", stroke: "danger", parent: { id: "root" } });
    expect(readInk(s.ink)!.nib).toBe(8);
    expect([s.x, s.x + s.w]).toEqual([expect.closeTo(-4, 0), expect.closeTo(204, 0)]);
    expect(b.hands.look.current.mine).toBeNull();
  });
  it("goes into the frame under it, a turned one included, exactly where it was drawn", () => {
    const b = board(new Map([["f" as ShapeId, frame({ x: 0, y: 0, w: 400, h: 400, rot: 0.5 })]]));
    b.hands.down("pen", { x: 150, y: 200 }, false);
    b.hands.move(along(150, 250, 200), false);
    b.hands.up();
    expect(box(b.doc(), "new:1").parent.id).toBe("f");
    for (const x of [150, 200, 250]) expect(hitTest(b.layout(), x, 200, 1)).toBe("new:1");
    expect(hitTest(b.layout(), 200, 215, 1)).toBe("f");
  });
  it("draws straight while Shift is held, level when it is nearly level, and carries on by hand after", () => {
    const b = board();
    b.hands.down("pen", { x: 0, y: 0 }, false);
    b.hands.move([{ x: 40, y: 30 }, { x: 100, y: 4 }], true);
    const [line] = [b.hands.look.current.mine!.pts];
    expect(line).toHaveLength(2);
    expect(line[1]!.y).toBeCloseTo(0);
    b.hands.shift(false);
    b.hands.move(along(100, 100, 60), false);
    b.hands.up();
    const fit = fitInk(box(b.doc(), "new:1"))!, s = box(b.doc(), "new:1");
    expect(inkDistance(fit, { x: 50 - s.x, y: -s.y })).toBe(0);
  });
  it("leaves nothing when it is given up", () => {
    const b = board();
    b.hands.down("pen", { x: 0, y: 0 }, false);
    b.hands.move(along(0, 50), false);
    b.hands.cancel();
    b.hands.up();
    expect(b.writes).toHaveLength(0);
    expect(b.lives.at(-1)).toBeNull();
  });
  it("is seen by everyone on its way, and only once when it has arrived", () => {
    const b = board();
    b.hands.down("highlighter", { x: 0, y: 0 }, false);
    vi.advanceTimersByTime(100);
    b.hands.move(along(0, 200), false);
    const seen = peerStroke({ live: { ink: b.lives.at(-1) } } as never, () => false)!;
    expect(seen).toMatchObject({ marker: true, stroke: "ok" });
    b.hands.up();
    const last = { live: { ink: b.lives.at(-1) } } as never;
    expect(peerStroke(last, () => false)).not.toBeNull();
    expect(peerStroke(last, (id) => b.doc().has(id))).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(b.lives.at(-1)).toBeNull();
  });
  it("takes nothing from a teammate that is not a stroke", () => {
    for (const ink of [1, {}, { x: 0, y: 0, stroke: "ok" }, { x: "a", y: 0, stroke: "ok", ink: {} }]) expect(peerStroke({ live: { ink } } as never, () => false)).toBeNull();
    expect(peerStroke({}, () => false)).toBeNull();
  });
  it("snaps a straight line to the eighths only when it is close to one", () => {
    expect(straightEnd({ x: 0, y: 0 }, { x: 100, y: 97 }).x).toBeCloseTo(straightEnd({ x: 0, y: 0 }, { x: 100, y: 97 }).y);
    expect(straightEnd({ x: 0, y: 0 }, { x: 100, y: 30 })).toEqual({ x: 100, y: 30 });
  });
});

describe("erasing", () => {
  const two = () => new Map([["a" as ShapeId, drawingAt([{ x: 0, y: 0 }, { x: 200, y: 0 }], { stroke: "ok" })], ["b" as ShapeId, drawingAt([{ x: 0, y: 40 }, { x: 200, y: 40 }], { pos: "b" })]]);
  it("takes whole drawings, all those it passed over in one change", () => {
    const b = board(two());
    b.hands.down("eraser", { x: 100, y: -30 }, false);
    b.hands.move([{ x: 100, y: 80 }], false);
    expect([...b.hands.look.current.rubbed!.gone]).toEqual(["a", "b"]);
    expect(b.writes).toHaveLength(0);
    b.hands.up();
    expect(b.writes).toHaveLength(1);
    expect(b.doc().size).toBe(0);
  });
  it("takes a part: the drawing stays itself as its longest piece, and the other keeps its look", () => {
    const b = board(two(), { eraser: "part" });
    b.hands.down("eraser", { x: 60, y: -20 }, false);
    b.hands.move([{ x: 60, y: 10 }], false);
    b.hands.up();
    expect(b.writes).toHaveLength(1);
    const kept = box(b.doc(), "a"), cut = box(b.doc(), "new:1");
    expect(kept.w).toBeGreaterThan(cut.w);
    expect(cut).toMatchObject({ kind: "drawing", stroke: "ok" });
    expect(cut.parent.pos > kept.parent.pos && cut.parent.pos < box(b.doc(), "b").parent.pos).toBe(true);
    expect(hitTest(b.layout(), 60, 0, 1)).toBeNull();
    expect(hitTest(b.layout(), 20, 0, 1)).toBe("new:1");
    expect(hitTest(b.layout(), 150, 0, 1)).toBe("a");
  });
  it("leaves locked drawings and every other shape alone", () => {
    const doc = two();
    doc.set("a" as ShapeId, { ...box(doc, "a"), locked: true });
    doc.set("r" as ShapeId, { ...box(doc, "b"), kind: "rect", ink: undefined, y: 0 });
    const b = board(doc);
    b.hands.down("eraser", { x: 100, y: 0 }, false);
    b.hands.up();
    expect(b.writes).toHaveLength(0);
  });
  it("leaves a linked copy of a part whole, and cuts its original with one mark kept", () => {
    const doc = two();
    doc.set("a" as ShapeId, { ...box(doc, "a"), piece: { of: "a" as ShapeId, b: {} } });
    const copy = board(doc);
    copy.hands.down("eraser", { x: 100, y: 0 }, false);
    copy.hands.up();
    expect(copy.writes).toHaveLength(0);
    const from = two();
    from.set("a" as ShapeId, { ...box(from, "a"), piece: { of: "a" as ShapeId } });
    const b = board(from, { eraser: "part" });
    b.hands.down("eraser", { x: 60, y: -20 }, false);
    b.hands.move([{ x: 60, y: 10 }], false);
    b.hands.up();
    expect(box(b.doc(), "a").piece).toEqual({ of: "a" });
    expect(box(b.doc(), "new:1").piece).toBeUndefined();
  });
  it("waits for a stroke that is still on its way to everyone, then erases it", () => {
    const b = board(two());
    b.pending.add("a" as ShapeId);
    b.hands.down("eraser", { x: 100, y: 0 }, false);
    b.hands.up();
    expect(b.writes).toHaveLength(0);
    expect(b.hands.look.current.rubbed!.gone.has("a" as ShapeId)).toBe(true);
    b.pending.clear();
    vi.advanceTimersByTime(200);
    expect(b.doc().has("a" as ShapeId)).toBe(false);
  });
  it("puts everything back when it is given up", () => {
    const b = board(two());
    b.hands.down("eraser", { x: 100, y: 0 }, false);
    b.hands.cancel();
    expect(b.hands.look.current.rubbed).toBeNull();
    expect(b.writes).toHaveLength(0);
  });
});
