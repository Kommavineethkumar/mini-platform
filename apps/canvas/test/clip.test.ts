// Clipping (clip.ts), the part that needs no board: which canvas points a list of clipping boxes lets through, the part
// of a shape that shows, the lists two shapes share, and the change that turns a frame's clipping on or off. All the
// numbers are worked out from the boxes below, not read back from the code.
import { describe, expect, it } from "vitest";
import { NO_CLIP, clipChoice, clipOf, clipOps, cornersOf, inClips, sameClips, sharedClips, shownBounds, type Clip } from "../src/clip";
import { transact, validShape, type BoxShape, type Connector, type Doc, type Rect, type Shape, type ShapeId } from "../src/model";
import { IDENTITY, localMatrix } from "../src/transform";

/** The clip of a frame whose box is x, y, w, h turned by `rot` about its centre, standing on the canvas itself. */
const boxClip = (x: number, y: number, w: number, h: number, rot = 0): Clip => clipOf(localMatrix({ x, y, w, h, rot }), w, h);
/** The four corners of an upright rectangle. */
const rectAt = (x: number, y: number, w: number, h: number) => cornersOf(IDENTITY, w, h).map((p) => ({ x: p.x + x, y: p.y + y }));
const near = (got: Rect | undefined, want: Rect) => {
  expect(got).toBeDefined();
  for (const k of ["x", "y", "w", "h"] as const) expect(got?.[k]).toBeCloseTo(want[k], 6);
};
const QUARTER = Math.PI / 2, SIXTH = Math.PI / 6, EIGHTH = Math.PI / 4;

describe("which points a clip lets through", () => {
  it("an upright frame lets through its box, edges included, and nothing outside it", () => {
    const c = [boxClip(0, 0, 100, 50)];
    for (const p of [{ x: 50, y: 25 }, { x: 0, y: 0 }, { x: 100, y: 50 }, { x: 100, y: 0 }]) expect(inClips(c, p)).toBe(true);
    for (const p of [{ x: 100.01, y: 25 }, { x: -0.01, y: 25 }, { x: 50, y: 50.01 }, { x: 50, y: -0.01 }]) expect(inClips(c, p)).toBe(false);
  });

  it("no frame lets everything through", () => {
    expect(inClips(NO_CLIP, { x: 1e9, y: -1e9 })).toBe(true);
  });

  it("a frame turned 30 degrees lets through its turned box, not the box around it", () => {
    // 100 by 100 about (50, 50). A point d out from the centre along the canvas x axis is d*cos(30°) along one side of
    // the turned box and d*sin(30°) along the other: inside while d*0.866 <= 50, so d = 57 is in and d = 59 is out.
    const c = [boxClip(0, 0, 100, 100, SIXTH)];
    expect(inClips(c, { x: 50 + 57, y: 50 })).toBe(true);
    expect(inClips(c, { x: 50 + 59, y: 50 })).toBe(false);
    expect(inClips(c, { x: 50, y: 50 + 57 })).toBe(true);
    expect(inClips(c, { x: 50, y: 50 + 59 })).toBe(false);
    // The corner (100, 100) is inside the box around the frame but 50*(0.866+0.5) = 68.3 along one side of it, past 50.
    expect(inClips(c, { x: 100, y: 100 })).toBe(false);
  });

  it("a frame turned a quarter lets through the box with width and height swapped", () => {
    // 200 by 100 about (100, 50) turned 90°: 100 wide and 200 tall, so x 50..150 and y -50..150.
    const c = [boxClip(0, 0, 200, 100, QUARTER)];
    for (const p of [{ x: 60, y: 140 }, { x: 100, y: -49 }, { x: 149, y: 149 }]) expect(inClips(c, p)).toBe(true);
    for (const p of [{ x: 40, y: 0 }, { x: 100, y: 151 }, { x: 151, y: 50 }, { x: 0, y: 50 }]) expect(inClips(c, p)).toBe(false);
  });

  it("a clipping frame inside a clipping frame at another angle lets through only where both do", () => {
    // A is 0..100 square. B is 100 square about (100, 50) turned 45°: a diamond, |x-100| + |y-50| <= 50*sqrt(2) = 70.71.
    const c = [boxClip(0, 0, 100, 100), boxClip(50, 0, 100, 100, EIGHTH)];
    expect(inClips(c, { x: 90, y: 50 })).toBe(true);
    expect(inClips(c, { x: 30, y: 50 })).toBe(true); // 70 from the centre: just inside B
    expect(inClips(c, { x: 29, y: 50 })).toBe(false); // 71: just outside B
    expect(inClips(c, { x: 40, y: 10 })).toBe(false); // in A, but 60 + 40 = 100 from B's centre
    expect(inClips(c, { x: 110, y: 50 })).toBe(false); // in B, past A's right edge
  });
});

describe("the part of a shape that shows", () => {
  it("an upright frame cuts a shape to the overlap", () => {
    near(shownBounds(rectAt(80, 80, 80, 80), [boxClip(0, 0, 100, 100)]), { x: 80, y: 80, w: 20, h: 20 });
    near(shownBounds(rectAt(10, 10, 20, 20), [boxClip(0, 0, 100, 100)]), { x: 10, y: 10, w: 20, h: 20 });
  });

  it("no frame leaves the shape's own box; a shape wholly outside shows nothing", () => {
    near(shownBounds(rectAt(5, 6, 7, 8), NO_CLIP), { x: 5, y: 6, w: 7, h: 8 });
    expect(shownBounds(rectAt(200, 200, 20, 20), [boxClip(0, 0, 100, 100)])).toBeUndefined();
  });

  it("a shape that only touches the edge still shows, as a line or a point", () => {
    // 100..150 meets the frame's right edge along x = 100, from y 20 to 50; a corner at (100, 100) is one point.
    near(shownBounds(rectAt(100, 20, 50, 30), [boxClip(0, 0, 100, 100)]), { x: 100, y: 20, w: 0, h: 30 });
    near(shownBounds(rectAt(100, 100, 50, 50), [boxClip(0, 0, 100, 100)]), { x: 100, y: 100, w: 0, h: 0 });
  });

  it("a frame turned a quarter cuts to its turned box", () => {
    // The frame shows x 50..150, y -50..150; the shape is 0..100 square: x 50..100 shows, y all of 0..100.
    const c = [boxClip(0, 0, 200, 100, QUARTER)];
    near(shownBounds(rectAt(0, 0, 100, 100), c), { x: 50, y: 0, w: 50, h: 100 });
    expect(shownBounds(rectAt(-100, 0, 100, 100), c)).toBeUndefined(); // x -100..0 is left of 50
    near(shownBounds(rectAt(150, 0, 100, 100), c), { x: 150, y: 0, w: 0, h: 100 }); // touches x = 150 only
  });

  it("a frame turned 30 degrees cuts to its turned box: the box around it when a shape covers it, nothing at its empty corner", () => {
    const c = [boxClip(0, 0, 100, 100, SIXTH)];
    // A shape covering the frame shows the whole turned square, whose box has half-width 50*(cos 30° + sin 30°) about (50, 50).
    const half = 50 * (Math.cos(SIXTH) + 0.5);
    near(shownBounds(rectAt(-100, -100, 400, 400), c), { x: 50 - half, y: 50 - half, w: 2 * half, h: 2 * half });
    // 0..10 square at the corner is inside the box around the turned frame but outside the frame: every corner of the
    // shape is more than 50 out along one side (68.3, 59.6, 54.6 and 63.3 at best).
    expect(shownBounds(rectAt(0, 0, 10, 10), c)).toBeUndefined();
  });

  it("a clipping frame in a clipping frame at another angle shows the intersection, whichever way round the list is", () => {
    // A is 0..100 square, B the diamond of radius 50*sqrt(2) about (100, 50). Their overlap runs from the diamond's left
    // vertex x = 100 - 50*sqrt(2) to A's right edge at 100, and fills A's height there (the diamond reaches y -20.7..120.7).
    const a = boxClip(0, 0, 100, 100), b = boxClip(50, 0, 100, 100, EIGHTH), all = rectAt(-200, -200, 600, 600);
    const want = { x: 100 - 50 * Math.SQRT2, y: 0, w: 50 * Math.SQRT2, h: 100 };
    near(shownBounds(all, [a, b]), want);
    near(shownBounds(all, [b, a]), want);
    // A shape wholly in A but past the diamond's left vertex shows nothing: x 0..20 is more than 80 from B's centre.
    expect(shownBounds(rectAt(0, 40, 20, 20), [a, b])).toBeUndefined();
  });

  it("the corners of a box turned a quarter keep their sides, and cover the turned extent", () => {
    // 10 by 20 about (5, 10): after a quarter turn it is 20 wide, 10 tall, x -5..15, y 5..15.
    const p = cornersOf(localMatrix({ x: 0, y: 0, w: 10, h: 20, rot: QUARTER }), 10, 20);
    const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
    expect(Math.min(...xs)).toBeCloseTo(-5, 6);
    expect(Math.max(...xs)).toBeCloseTo(15, 6);
    expect(Math.min(...ys)).toBeCloseTo(5, 6);
    expect(Math.max(...ys)).toBeCloseTo(15, 6);
    const d = (a: number, b: number) => Math.hypot((p[a]?.x ?? 0) - (p[b]?.x ?? 0), (p[a]?.y ?? 0) - (p[b]?.y ?? 0));
    expect([d(0, 1), d(1, 2)].map((v) => Math.round(v))).toEqual([10, 20]); // first side is the width, the next the height
  });
});

describe("the frames two shapes share", () => {
  const a = boxClip(0, 0, 100, 100), b = boxClip(10, 10, 50, 50), c = boxClip(60, 60, 30, 30);

  it("is the list they start with: one of the two lists itself when that is the answer", () => {
    expect(sharedClips([a, b], [a, c])).toEqual([a]);
    expect(sharedClips([a, b], [a, c])[0]).toBe(a);
    const whole: readonly Clip[] = [a, b];
    expect(sharedClips(whole, [a, b, c])).toBe(whole);
    expect(sharedClips([a, b, c], whole)).toBe(whole);
    expect(sharedClips(whole, whole)).toBe(whole);
  });

  it("is nothing when they begin with different frames, or when one is under none", () => {
    expect(sharedClips([a], [b])).toBe(NO_CLIP);
    expect(sharedClips([a, b], NO_CLIP)).toBe(NO_CLIP);
    expect(sharedClips(NO_CLIP, [a])).toBe(NO_CLIP);
    expect(sharedClips(NO_CLIP, NO_CLIP)).toBe(NO_CLIP);
  });

  it("means the same frame by the same box, not by a box that looks the same", () => {
    expect(sharedClips([a], [boxClip(0, 0, 100, 100)])).toBe(NO_CLIP);
  });

  it("two lists are the same when they are one list, or as long and end in the same box", () => {
    expect(sameClips(NO_CLIP, [])).toBe(true);
    expect(sameClips([a, b], [a, b])).toBe(true);
    expect(sameClips([a, b], [a, c])).toBe(false);
    expect(sameClips([a], [a, b])).toBe(false);
    expect(sameClips([a], NO_CLIP)).toBe(false);
  });
});

describe("turning clipping on and off", () => {
  const F1 = "a:1" as ShapeId, F2 = "a:2" as ShapeId, F3 = "a:3" as ShapeId, F4 = "a:4" as ShapeId, R = "a:5" as ShapeId, K = "a:6" as ShapeId, GONE = "a:9" as ShapeId;
  const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "frame", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "none", stroke: "neutral", ...o });
  const line: Connector = { kind: "connector", parent: { id: "root", pos: "b" }, from: { shape: R, side: "auto" }, to: { shape: F1, side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" };
  const doc: Doc = new Map<ShapeId, Shape>([
    [F1, box({ clip: true })],
    [F2, box({})],
    [F3, box({ clip: true, parent: { id: "root", pos: "c" } })],
    [F4, box({ clip: false, parent: { id: "root", pos: "d" } })], // what an older client could have written
    [R, box({ kind: "rect", parent: { id: "root", pos: "e" } })],
    [K, line],
  ]);

  it("reports on, off or mixed for the frames among the ids, and nothing when there is none", () => {
    expect(clipChoice(doc, [])).toBeUndefined();
    expect(clipChoice(doc, [R])).toBeUndefined();
    expect(clipChoice(doc, [R, K, GONE])).toBeUndefined();
    expect(clipChoice(doc, [F1])).toBe("on");
    expect(clipChoice(doc, [F1, F3, F1])).toBe("on");
    expect(clipChoice(doc, [F2])).toBe("off");
    expect(clipChoice(doc, [F4])).toBe("off"); // a stored false is off
    expect(clipChoice(doc, [F1, F2])).toBe("mixed");
    expect(clipChoice(doc, [F1, R, K])).toBe("on"); // a rectangle and a line are not asked
    expect(clipChoice(doc, [F2, R, K, GONE])).toBe("off");
  });

  it("makes one update for each frame it changes, and none for a shape that is not a frame", () => {
    expect(clipOps(doc, [F1, F2, F3, F4, R, K, GONE], true)).toEqual([
      { op: "update", id: F2, patch: { clip: true } },
      { op: "update", id: F4, patch: { clip: true } },
    ]);
    expect(clipOps(doc, [F2, F2], true)).toHaveLength(1);
  });

  it("turning off removes the key: the patch is `clip: undefined` and the stored frame has no `clip`", () => {
    const ops = clipOps(doc, [F1, F2, F3, R, K], false);
    expect(ops).toStrictEqual([
      { op: "update", id: F1, patch: { clip: undefined } },
      { op: "update", id: F3, patch: { clip: undefined } },
    ]);
    const t = transact(doc, ops);
    for (const f of [F1, F3]) expect(Object.keys(t.doc.get(f) ?? {})).not.toContain("clip");
    // It is the same shape as one that was never clipped.
    expect(t.doc.get(F1)).toEqual(box({}));
    // One undo step puts both back.
    expect(transact(t.doc, t.inverse).doc.get(F1)).toEqual(doc.get(F1));
    expect(transact(t.doc, t.inverse).doc.get(F3)).toEqual(doc.get(F3));
  });

  it("makes no change when every frame is already so", () => {
    expect(clipOps(doc, [F1, F3], true)).toEqual([]);
    expect(clipOps(doc, [F2], false)).toEqual([]);
    expect(clipOps(doc, [F4], false)).toEqual([]); // a stored false already shows everything
    expect(clipOps(doc, [R, K, GONE], true)).toEqual([]);
    expect(clipOps(doc, [], false)).toEqual([]);
  });

  it("turning on gives a frame the room accepts", () => {
    const t = transact(doc, clipOps(doc, [F2], true));
    expect(t.doc.get(F2)).toMatchObject({ clip: true });
    expect(validShape(F2, t.doc.get(F2))).toBeNull();
  });
});

describe("what the room accepts of `clip`", () => {
  const frame = (o: object) => ({ kind: "frame", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "none", stroke: "neutral", ...o });

  it("takes true and false, or none, and refuses anything else", () => {
    expect(validShape("a:1", frame({ clip: true }))).toBeNull();
    expect(validShape("a:1", frame({ clip: false }))).toBeNull();
    expect(validShape("a:1", frame({}))).toBeNull();
    for (const bad of ["yes", 1, 0, null, {}, []]) expect(validShape("a:1", frame({ clip: bad }))).not.toBeNull();
  });

  it("refuses a connector that carries it: it is a box field", () => {
    const c = { kind: "connector", parent: { id: "root", pos: "a" }, from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" };
    expect(validShape("a:2", c)).toBeNull();
    expect(validShape("a:2", { ...c, clip: true })).not.toBeNull();
  });
});
