import { describe, expect, it } from "vitest";
import { moveOps, transact, type BoxShape, type Connector, type ShapeId } from "../src/model";
import { applyLinear } from "../src/transform";
import { GRID, beginMove, beginResize, collectTargets, createSnapper, snapModeFor, snapMove, snapResize, type Guide } from "../src/snap";
import { Layout } from "../src/spatial";
import { resizeRect, step, type Ctx, type Mode } from "../src/tools";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map(Object.entries(shapes).map(([id, s]) => [id as ShapeId, shape(s)])));
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const vertical = (g: Guide) => Math.abs(g.x1 - g.x2) < 1e-6, horizontal = (g: Guide) => Math.abs(g.y1 - g.y2) < 1e-6;

// A sits at the origin; B's edges are off the grid, so a snap to B cannot be mistaken for a snap to the grid.
const pair = () => board({ "a:1": {}, "a:2": { x: 203, y: 37, h: 60, parent: { id: "root", pos: "W" } } });

describe("snapping a move", () => {
  it("moves a teammate's loose connector without inventing a snap box", () => {
    const id = "peer:1" as ShapeId;
    const link: Connector = {
      kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 10, y: 12 }, to: { x: 130, y: 12 },
      route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent",
    };
    const layout = new Layout(new Map([[id, link]]));
    const snap = createSnapper();
    const delta = snap.bind(layout, 1, "all").move([id], 13, 21);
    expect(delta).toEqual({ dx: 13, dy: 21 });
    expect(snap.guides()).toEqual([]);
    expect(transact(layout.doc, moveOps(layout, [id], delta.dx, delta.dy, false)).doc.get(id))
      .toMatchObject({ from: { x: 23, y: 33 }, to: { x: 143, y: 33 } });
  });

  it("snaps an edge to a neighbour's edge within the threshold, and shows a guide along each", () => {
    const s = need(beginMove(pair(), ["a:1"]));
    const r = snapMove(s, 99, 35, 1);
    expect([r.dx, r.dy]).toEqual([103, 37]); // right edge 199 → B's left 203; top 35 → B's top 37
    expect(r.guides).toEqual([
      { x1: 203, y1: 37, x2: 203, y2: 137 },
      { x1: 103, y1: 37, x2: 303, y2: 37 },
    ]);
  });

  it("snaps centres too, with a guide for every line the selection ends up on", () => {
    const r = snapMove(need(beginMove(pair(), ["a:1"])), 150, 200, 1);
    expect(r.dx).toBe(153); // right edge on B's left (203) and centre on B's centre (253) at once
    expect(r.guides.filter(vertical).map((g) => g.x1)).toEqual([203, 253]);
  });

  it("falls back to the grid when no neighbour is near", () => {
    const r = snapMove(need(beginMove(pair(), ["a:1"])), 13, -21, 1);
    expect([r.dx, r.dy]).toEqual([16, -24]);
    expect(r.guides).toEqual([]);
    expect(GRID).toBe(8);
  });

  it("measures the threshold in screen pixels: zoomed in it is tighter, zoomed out it reaches further", () => {
    const s = need(beginMove(pair(), ["a:1"]));
    expect(snapMove(s, 99, 0, 4).dx).toBe(96); // 4 canvas units is 16 px at zoom 4: too far, so the grid
    expect(snapMove(s, 85, 0, 1).dx).toBe(88); // 18 px away at zoom 1
    expect(snapMove(s, 85, 0, 0.25).dx).toBe(103); // 4.5 px away at zoom 0.25
  });

  it("Cmd/Ctrl keeps the grid only, and backtick follows the pointer exactly", () => {
    const s = need(beginMove(pair(), ["a:1"]));
    expect(snapMove(s, 99, 35, 1, "grid")).toEqual({ dx: 96, dy: 32, guides: [] });
    expect(snapMove(s, 99, 35, 1, "off")).toEqual({ dx: 99, dy: 35, guides: [] });
    expect(snapModeFor({ mod: false, off: false })).toBe("all");
    expect(snapModeFor({ mod: true, off: false })).toBe("grid");
    expect(snapModeFor({ mod: false, off: true })).toBe("off");
    expect(snapModeFor({ mod: true, off: true })).toBe("off");
  });

  it("uses a rotated shape's bounding box, for what moves and for what it snaps to", () => {
    // A 100×40 box turned a quarter: it covers x 30..70, y -30..70.
    const turned = board({ "a:1": { h: 40, rot: Math.PI / 2 }, "a:2": { x: 203, y: 37, h: 60 } });
    const s = need(beginMove(turned, ["a:1"]));
    expect(s.box.x).toBeCloseTo(30); expect(s.box.w).toBeCloseTo(40); expect(s.box.y).toBeCloseTo(-30); expect(s.box.h).toBeCloseTo(100);
    expect(snapMove(s, 130, 300, 1).dx).toBeCloseTo(133); // right edge 200 → 203
    // And as the target: the turned shape offers x = 30, 50, 70.
    const other = need(beginMove(turned, ["a:2"]));
    expect(snapMove(other, -130, 300, 1).dx).toBeCloseTo(-133); // left edge 73 → 70
  });

  it("inside a frame, snaps to siblings and to the frame's own edges and centre, not to shapes outside it", () => {
    const l = board({
      "f:1": { kind: "frame", x: 500, y: 300, w: 400, h: 300 },
      "c:1": { x: 10, y: 16, w: 50, h: 50, parent: { id: "f:1", pos: "V" } },
      "c:2": { x: 203, y: 100, w: 50, h: 50, parent: { id: "f:1", pos: "W" } },
      "r:1": { x: 651, y: 0, w: 50, h: 50, parent: { id: "root", pos: "W" } }, // canvas x 651: 1 unit from c:1's right edge below
    });
    const s = need(beginMove(l, ["c:1"]));
    expect(s.xs.map((x) => x.at)).toEqual([0, 200, 203, 228, 253, 400]);
    const r = snapMove(s, 141, 0, 1);
    expect([r.dx, r.dy]).toEqual([140, 0]); // right edge 201 → the frame's centre line, 200 in the frame
    expect(r.guides).toEqual([{ x1: 700, y1: 300, x2: 700, y2: 600 }]); // drawn in canvas coordinates
    // A frame being moved does not snap to what it holds.
    expect(need(beginMove(l, ["f:1"])).xs.map((x) => x.at)).toEqual([651, 676, 701]);
  });

  it("in a rotated frame, snaps along the frame's own axes", () => {
    // The frame is turned a quarter about its centre: its x axis runs down the canvas.
    const l = board({ "f:1": { kind: "frame", w: 200, h: 200, rot: Math.PI / 2 }, "c:1": { x: 16, y: 16, w: 40, h: 40, parent: { id: "f:1", pos: "V" } } });
    const r = snapMove(need(beginMove(l, ["c:1"])), 0, 13, 1); // 13 down the canvas is 13 along the frame's x: 29 → 32
    expect(r.dx).toBeCloseTo(0); expect(r.dy).toBeCloseTo(16);
  });

  it("a selection spread over several frames snaps to neighbours in canvas space", () => {
    const l = board({ "f:1": { kind: "frame", x: 500, y: 300, w: 400, h: 300 }, "c:1": { x: 10, y: 10, parent: { id: "f:1", pos: "V" } }, "a:1": { x: 3, y: 5 }, "a:2": { x: 300, y: 5 } });
    const s = need(beginMove(l, ["a:1", "c:1"]));
    expect(s.box).toEqual({ x: 3, y: 5, w: 607, h: 405 });
    expect(s.xs.some((x) => x.at === 700)).toBe(true); // the frame's centre line
    const r = snapMove(s, 88, 0, 1); // right edge 698 → the frame's centre, 700
    expect(r.dx).toBe(90);
    expect(r.guides.some((g) => g.x1 === 700 && g.x2 === 700)).toBe(true);
  });

  it("in a spread selection, a rotated frame and what it holds offer no lines (not axis-aligned in the canvas)", () => {
    const l = board({
      "f:1": { kind: "frame", x: 500, y: 300, w: 400, h: 300, rot: 0.4 }, "c:1": { x: 10, y: 10, parent: { id: "f:1", pos: "V" } },
      "a:1": { x: 3, y: 5 }, "a:2": { x: 3000, y: 5 },
    });
    const spread = need(beginMove(l, ["a:1", "c:1"]));
    expect(spread.xs.some((x) => x.at > 400 && x.at < 1000)).toBe(false);
  });

  it("a frame selected with what it holds moves as the frame", () => {
    const l = board({ "f:1": { kind: "frame", x: 40, y: 40, w: 400, h: 300 }, "c:1": { x: 10, y: 10, parent: { id: "f:1", pos: "V" } } });
    expect(need(beginMove(l, ["c:1", "f:1"])).box).toEqual({ x: 40, y: 40, w: 400, h: 300 });
    expect(beginMove(l, ["gone:1"])).toBeNull();
  });

  it("finds the nearest line among many by search, not by scanning", () => {
    const many: Record<string, Partial<BoxShape>> = { "a:0": { x: -500, y: -500, w: 10, h: 10 } };
    for (let i = 1; i <= 500; i++) many[`a:${i}`] = { x: i * 37 + 1, y: 1000, w: 10, h: 10 };
    const s = need(beginMove(board(many), ["a:0"]));
    expect(s.xs.every((l, i) => i === 0 || s.xs[i - 1].at < l.at)).toBe(true);
    expect(snapMove(s, 500 + 37 * 250 + 3, 0, 1).dx).toBe(500 + 37 * 250 + 1);
  });
});

describe("snapping a resize", () => {
  it("snaps only the edges the handle drags", () => {
    const s = need(beginResize(pair(), "a:1"));
    expect(snapResize(s, "e", 99, 50, 1)).toEqual({ dx: 103, dy: 50, guides: [{ x1: 203, y1: 0, x2: 203, y2: 100 }] });
    const se = snapResize(s, "se", 99, 35, 1);
    expect([se.dx, se.dy]).toEqual([103, 36]); // bottom edge 135: no neighbour line near, so the grid (136)
    expect(se.guides.filter(horizontal)).toEqual([]);
    expect(snapResize(s, "w", 5, 0, 1).dx).toBe(8);
    const n = snapResize(s, "n", 7, 35, 1);
    expect([n.dx, n.dy]).toEqual([7, 37]); // top edge → B's top; x is not the handle's to move
    expect(n.guides).toEqual([{ x1: 0, y1: 37, x2: 303, y2: 37 }]);
  });

  it("honours the threshold at zoom and the modifier keys", () => {
    const s = need(beginResize(pair(), "a:1"));
    expect(snapResize(s, "e", 99, 0, 4).dx).toBe(100);
    expect(snapResize(s, "e", 99, 0, 1, "grid")).toEqual({ dx: 100, dy: 0, guides: [] });
    expect(snapResize(s, "e", 99, 0, 1, "off")).toEqual({ dx: 99, dy: 0, guides: [] });
  });

  it("works in the frame's coordinates for a shape inside a frame", () => {
    const l = board({ "f:1": { kind: "frame", x: 500, y: 300, w: 400, h: 300 }, "c:1": { x: 10, y: 16, w: 50, h: 50, parent: { id: "f:1", pos: "V" } } });
    const r = snapResize(need(beginResize(l, "c:1")), "e", 138, 0, 1); // right edge 198 → the frame's centre, 200
    expect(r.dx).toBe(140);
    expect(r.guides).toEqual([{ x1: 700, y1: 300, x2: 700, y2: 600 }]);
  });

  it("has nothing to snap for a shape that is not there", () => {
    expect(beginResize(board({}), "gone:1")).toBeNull();
  });

  it("snaps in a rotated frame's own space, as a move does", () => {
    const l = board({
      "f:1": { kind: "frame", w: 200, h: 200, rot: Math.PI / 2 },
      "c:1": { x: 0, y: 0, w: 40, h: 40, parent: { id: "f:1", pos: "V" } },
      "c:2": { x: 100, y: 0, w: 40, h: 40, parent: { id: "f:1", pos: "W" } },
    });
    const s = need(beginResize(l, "c:1"));
    const raw = applyLinear(s.space, { x: 58, y: 0 }); // the local edge 98, 2 short of c:2's left edge
    const r = snapResize(s, "e", raw.x, raw.y, 1);
    const want = applyLinear(s.space, { x: 60, y: 0 });
    expect(r.dx).toBeCloseTo(want.x);
    expect(r.dy).toBeCloseTo(want.y);
    expect(r.guides.length).toBe(1);
  });
});

// A turned shape's resize reads the pointer's offset along the shape's own sides (tools.ts `resizeTurned`), so what snaps is
// the size, on the grid; there are no axis-aligned edges to line up with a neighbour, and so no guide to draw. The offsets
// here are given, and read back, along the shape's own sides: `own` turns them to the canvas and back.
describe("snapping a resize of a rotated shape", () => {
  const ROTATIONS = [Math.PI / 6, Math.PI / 2, Math.PI, -2.1];
  // B's left edge (203) is off the grid: a size that followed B would read 103 for the case below, not 100.
  const rotated = (rot: number, o: Partial<BoxShape> = {}) => board({ "a:1": { rot, ...o }, "a:2": { x: 203, y: 37, h: 60, parent: { id: "root", pos: "W" } } });
  const turn = (rot: number, x: number, y: number) => ({ x: Math.cos(rot) * x - Math.sin(rot) * y, y: Math.sin(rot) * x + Math.cos(rot) * y });
  const tidy = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  /** Snap a resize whose pointer moved (ox, oy) along the sides of a shape turned by `rot` on the canvas; the answer along those sides too. */
  const own = (rot: number, s: Parameters<typeof snapResize>[0], handle: Parameters<typeof snapResize>[1], ox: number, oy: number, zoom = 1, mode?: Parameters<typeof snapResize>[5]) => {
    const d = turn(rot, ox, oy), r = snapResize(s, handle, d.x, d.y, zoom, mode), back = turn(-rot, r.dx, r.dy);
    return { dx: tidy(back.x), dy: tidy(back.y), guides: r.guides };
  };
  const resized = (rot: number, handle: Parameters<typeof snapResize>[1], dx: number, dy: number, mode?: Parameters<typeof snapResize>[5]) =>
    own(rot, need(beginResize(rotated(rot), "a:1")), handle, dx, dy, 1, mode);
  const asRect = (handle: Parameters<typeof snapResize>[1], by: { dx: number; dy: number }) => resizeRect({ x: 0, y: 0, w: 100, h: 100 }, handle, by.dx, by.dy);

  it.each(ROTATIONS)("snaps the width an edge handle sets to the grid, at rotation %d", (rot) => {
    expect(resized(rot, "e", 99, 50)).toEqual({ dx: 100, dy: 50, guides: [] }); // 199 → 200; y is not the handle's
    expect(resized(rot, "w", -13, 50)).toEqual({ dx: -12, dy: 50, guides: [] }); // 113 → 112
    expect(resized(rot, "s", 50, 35)).toEqual({ dx: 50, dy: 36, guides: [] }); // 135 → 136
    expect(resized(rot, "n", 50, -13)).toEqual({ dx: 50, dy: -12, guides: [] });
  });

  it.each(ROTATIONS)("snaps both sizes of a corner handle and keeps the opposite corner, at rotation %d", (rot) => {
    const se = asRect("se", resized(rot, "se", 99, 35));
    expect(se).toEqual({ x: 0, y: 0, w: 200, h: 136 });
    const nw = asRect("nw", resized(rot, "nw", -13, 5));
    expect([nw.w, nw.h, nw.x + nw.w, nw.y + nw.h]).toEqual([112, 96, 100, 100]);
    const ne = asRect("ne", resized(rot, "ne", 27, -11));
    expect([ne.w, ne.h, ne.x, ne.y + ne.h]).toEqual([128, 112, 0, 100]);
  });

  it("measures from the size the shape has, not from the box's position", () => {
    const s = need(beginResize(rotated(0.5, { x: 3, y: 5, w: 30, h: 45 }), "a:1"));
    expect(own(0.5, s, "e", 8.5, 0).dx).toBe(10); // 38.5 → 40
    expect(own(0.5, s, "s", 0, 2).dy).toBe(3); // 47 → 48
  });

  it("leaves a size that is already on the step as the pointer has it", () => {
    expect(resized(0.5, "e", 12, 7)).toEqual({ dx: 12, dy: 7, guides: [] });
  });

  it("follows the pointer for a size that would snap to nothing, and snaps past the opposite edge", () => {
    expect(resized(0.5, "e", -97, 0).dx).toBe(-97); // 3 would round to 0
    expect(resized(0.5, "e", -110, 0).dx).toBe(-108); // -10, flipped, rounds to -8
    expect(asRect("e", resized(0.5, "e", -110, 0))).toMatchObject({ x: -8, w: 8 });
  });

  it("is switched off by the same keys as an unrotated resize, and Cmd/Ctrl keeps the grid", () => {
    expect(resized(0.5, "e", 99, 0, "off")).toEqual({ dx: 99, dy: 0, guides: [] });
    expect(resized(0.5, "e", 99, 0, "grid")).toEqual({ dx: 100, dy: 0, guides: [] });
    expect(resized(0.5, "se", 99, 35, snapModeFor({ mod: false, off: true }))).toEqual({ dx: 99, dy: 35, guides: [] });
  });

  it("never draws a guide and ignores neighbours, whatever the zoom", () => {
    for (const zoom of [0.05, 1, 40]) {
      const r = own(0.5, need(beginResize(rotated(0.5), "a:1")), "se", 99, 35, zoom);
      expect([r.dx, r.dy, r.guides]).toEqual([100, 36, []]);
    }
  });

  it("uses the grid the snapper was given, and none when it is zero", () => {
    expect(own(0.5, need(beginResize(rotated(0.5), "a:1", 10)), "e", 6, 0).dx).toBe(10);
    expect(own(0.5, need(beginResize(rotated(0.5), "a:1", 0)), "e", 6, 0).dx).toBe(6);
  });

  it("snaps the width the tool will write for a rotated shape in a rotated frame", () => {
    const l = board({ "f:1": { kind: "frame", w: 200, h: 200, rot: Math.PI / 2 }, "c:1": { x: 0, y: 0, w: 40, h: 40, rot: 0.3, parent: { id: "f:1", pos: "V" } } });
    // Its sides run the way the frame's turn and its own add up to.
    expect(own(Math.PI / 2 + 0.3, need(beginResize(l, "c:1")), "e", 13, 0)).toEqual({ dx: 16, dy: 0, guides: [] }); // 53 → 56
  });

  it("through the gesture's snapper, with no guides left to draw", () => {
    const snapper = createSnapper();
    const by = turn(0.5, 99, 0), to = turn(0.5, 100, 0);
    const snapped = snapper.bind(rotated(0.5), 1, "all").resize("a:1", "e", by.x, by.y);
    expect([snapped.dx, snapped.dy]).toEqual([expect.closeTo(to.x, 9), expect.closeTo(to.y, 9)]);
    expect(snapper.guides()).toHaveLength(0);
    snapper.end();
    expect(snapper.bind(rotated(0.5), 1, "off").resize("a:1", "e", by.x, by.y)).toEqual({ dx: by.x, dy: by.y });
  });

  it("the tool machine writes the snapped size along the shape's own sides, the opposite side where it was", () => {
    const snapper = createSnapper();
    const c: Ctx = {
      tool: "select", selection: ["a:1"], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false,
      rectOf: () => ({ x: 0, y: 0, w: 100, h: 100, rot: 0.5 }), within: () => [], snap: snapper.bind(rotated(0.5), 1, "all"),
    };
    // The east handle is half a width from the centre along the shape's own x; the pointer pulls it 99 further that way.
    const east = turn(0.5, 50, 0), pulled = turn(0.5, 149, 0), at = { x: 50 + east.x, y: 50 + east.y }, to = { x: 50 + pulled.x, y: 50 + pulled.y };
    let mode: Mode = { kind: "idle" };
    mode = step(mode, { type: "down", at, screen: at, hit: "a:1", handle: "e", shift: false, pan: false }, c).mode;
    mode = step(mode, { type: "move", at: to, screen: to }, c).mode;
    // 199 → 200 wide: the centre is 50 further along the shape's own x, so its west side has not moved.
    const centre = turn(0.5, 50, 0);
    expect(step(mode, { type: "up" }, c).effects).toEqual([
      { type: "resize", id: "a:1", rect: { x: expect.closeTo(50 + centre.x - 100, 9), y: expect.closeTo(50 + centre.y - 50, 9), w: 200, h: 100 }, final: true },
    ]);
  });
});

describe("snap targets", () => {
  it("merges lines that coincide, keeping the widest reach", () => {
    const l = board({ "a:1": { x: 0, y: 0 }, "a:2": { x: 0, y: 300 }, "a:3": { x: 900, y: 900 } });
    const t = collectTargets(l, "root", new Set<ShapeId>(["a:3"]));
    expect(t.xs).toEqual([{ at: 0, lo: 0, hi: 400 }, { at: 50, lo: 0, hi: 400 }, { at: 100, lo: 0, hi: 400 }]);
  });
});

describe("a gesture's snapper", () => {
  it("snaps a straight move only the way it goes", () => {
    const layout = board({ "a:1": { x: 3, y: 3 }, "a:2": { x: 300, y: 0 } });
    // Across: the left edge meets the grid or a line; the height it started at stays, off the grid as it was.
    const across = createSnapper().bind(layout, 1, "all").move(["a:1"], 294, 0, false, "x");
    expect(across).toEqual({ dx: 297, dy: 0 });
    expect(createSnapper().bind(layout, 1, "all").move(["a:1"], 0, 50, false, "y").dx).toBe(0);
  });

  it("collects targets on the gesture's first move and keeps them until it ends", () => {
    const snapper = createSnapper();
    const before = pair(), after = board({ "a:1": { x: 50 } });
    expect(snapper.bind(before, 1, "all").move(["a:1"], 99, 35)).toEqual({ dx: 103, dy: 37 });
    expect(snapper.guides()).toHaveLength(2);
    // The doc has moved on (a durable write mid-drag): the offsets are still from where the drag began.
    expect(snapper.bind(after, 1, "all").move(["a:1"], 99, 35)).toEqual({ dx: 103, dy: 37 });
    expect(snapper.bind(after, 1, "off").move(["a:1"], 99, 35)).toEqual({ dx: 99, dy: 35 });
    expect(snapper.guides()).toEqual([]);
    snapper.end();
    expect(snapper.bind(after, 1, "all").move(["a:1"], 99, 35)).toEqual({ dx: 102, dy: 32 }); // a new gesture on a board without B: the grid (left edge 149 → 152)
    snapper.end();
    expect(snapper.bind(before, 1, "all").resize("a:1", "e", 99, 0)).toEqual({ dx: 103, dy: 0 });
    expect(snapper.guides()).toHaveLength(1);
    snapper.end();
    expect(snapper.guides()).toEqual([]);
  });
});

describe("the tool machine with snapping", () => {
  const ctx = (o: Partial<Ctx> = {}): Ctx => ({
    tool: "select", selection: ["a:1"], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false,
    rectOf: () => ({ x: 0, y: 0, w: 100, h: 100 }), within: () => [],
    snap: { move: (_ids, dx, dy) => ({ dx: Math.round(dx / 10) * 10, dy: Math.round(dy / 10) * 10 }), resize: (_id, _h, dx, dy) => ({ dx: Math.round(dx / 10) * 10, dy: Math.round(dy / 10) * 10 }) },
    ...o,
  });
  const at = (x: number, y: number) => ({ at: { x, y }, screen: { x, y } });

  it("a drag carries the snapped offset live and on release, and a click still does not move", () => {
    let mode: Mode = { kind: "idle" };
    mode = step(mode, { type: "down", ...at(50, 50), hit: "a:1", handle: null, shift: false, pan: false }, ctx()).mode;
    const still = step(mode, { type: "move", ...at(51, 51) }, ctx());
    expect(still.effects).toEqual([]);
    const moved = step(still.mode, { type: "move", ...at(63, 54) }, ctx());
    expect(moved.effects).toEqual([{ type: "live", live: { drag: { ids: ["a:1"], dx: 10, dy: 0 } } }]);
    expect(step(moved.mode, { type: "up" }, ctx()).effects[0]).toEqual({ type: "move", ids: ["a:1"], dx: 10, dy: 0, final: true });
  });

  it("without a snapper the pointer is followed exactly", () => {
    let mode: Mode = { kind: "idle" };
    mode = step(mode, { type: "down", ...at(50, 50), hit: "a:1", handle: null, shift: false, pan: false }, ctx({ snap: undefined })).mode;
    expect(step(mode, { type: "move", ...at(63, 46) }, ctx({ snap: undefined })).effects).toEqual([{ type: "live", live: { drag: { ids: ["a:1"], dx: 13, dy: -4 } } }]);
  });

  it("a resize lands on the snapped rect", () => {
    let mode: Mode = { kind: "idle" };
    mode = step(mode, { type: "down", ...at(100, 50), hit: "a:1", handle: "e", shift: false, pan: false }, ctx()).mode;
    expect(mode.kind).toBe("resizing");
    mode = step(mode, { type: "move", ...at(113, 50) }, ctx()).mode;
    expect(step(mode, { type: "up" }, ctx()).effects).toEqual([{ type: "resize", id: "a:1", rect: { x: 0, y: 0, w: 110, h: 100 }, final: true }]);
  });
});

describe("settling on a neighbour's size", () => {
  // B is 137 wide and 91 tall, far off to the side, so none of its lines are where A's sides are dragged.
  const sized = (o: Partial<BoxShape> = {}) => need(beginResize(board({ "a:1": {}, "a:2": { x: 1003, y: 1003, w: 137, h: 91 }, "a:3": { x: 5003, y: 5003, w: 137, h: 60 }, ...(Object.keys(o).length ? { "a:4": o } : {}) }), "a:1" as ShapeId));

  it("a side stops where the shape is as wide or as tall as one beside it, with a quiet mark on both", () => {
    const r = snapResize(sized(), "se", 34, -12, 1);
    expect([r.dx, r.dy]).toEqual([37, -9]);
    const wide = r.guides.filter(horizontal), tall = r.guides.filter(vertical);
    expect(wide.map((g) => [g.x1, g.x2, g.gap, g.near])).toEqual([[0, 137, 137, true], [1003, 1140, 137, true]]);
    expect(tall.map((g) => [g.y1, g.y2, g.gap, g.near])).toEqual([[0, 91, 91, true], [1003, 1094, 91, true]]);
  });

  it("from the left and the top as well", () => {
    const r = snapResize(sized(), "nw", -35, 10, 1);
    expect([r.dx, r.dy]).toEqual([-37, 9]);
  });

  it("a neighbour's line comes first, a turned shape has no size to match, and past the reach it is the grid", () => {
    expect(snapResize(sized({ x: 133, y: 700 }), "e", 34, 0, 1).dx).toBe(33);
    expect(snapResize(sized({ x: 700, y: 700, w: 180, h: 40 }), "e", 78, 0, 1).dx).toBe(80);
    expect(snapResize(sized({ x: 700, y: 700, w: 180, h: 40, rot: 0.4 }), "e", 78, 0, 1).dx).toBe(76);
    // As wide as a neighbour to begin with: a small change is still the grid's.
    expect(snapResize(sized({ x: 700, y: 700 }), "e", 5, 0, 1).dx).toBe(4);
    expect(snapResize(sized(), "e", 54, 0, 1)).toEqual({ dx: 52, dy: 0, guides: [] });
  });

  it("not with the grid alone, and not while Shift or Alt decides the size", () => {
    expect(snapResize(sized(), "e", 34, 0, 1, "grid").guides).toEqual([]);
    expect(snapResize(sized(), "e", 34, 0, 1, "all", false).guides).toEqual([]);
    const l = board({ "a:1": {}, "a:2": { x: 1003, y: 1003, w: 137, h: 91 } }), snap = createSnapper();
    const ctx: Ctx = { tool: "select", selection: ["a:1" as ShapeId], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false, rectOf: (id) => l.turned(id), within: () => [], snap: snap.bind(l, 1, "all") };
    const held = step({ kind: "idle" }, { type: "down", at: { x: 100, y: 50 }, screen: { x: 100, y: 50 }, hit: null, handle: "e", shift: false, pan: false }, ctx).mode;
    const to = (o: object) => { const m = step(held, { type: "move", at: { x: 134, y: 50 }, screen: { x: 134, y: 50 }, ...o }, ctx).mode; return m.kind === "resizing" ? m.rect.w : 0; };
    expect(to({})).toBe(137);
    expect(to({ alt: true })).toBe(172);
  });
});
