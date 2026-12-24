// Moving rows in Layers (src/layerMove.ts): where a drag or a key lands, and what is written for it.
import { describe, expect, it } from "vitest";
import { carriedRows, dropAt, landingAt, landingOps, stepLanding, type Landing, type RowBox } from "../src/layerMove";
import { applyOp, type BoxShape, type DocOp, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { connector } from "./fixtures/boards";

const id = (s: string) => `t:${s}` as ShapeId;
const A = id("1"), F = id("2"), X = id("3"), Y = id("4"), B = id("5"), E = id("6"), L = id("7");
const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
/** Listed front first: A, a frame F at 500, 0 holding X and Y, B, an empty frame E, and a line L. */
const board = (more: [ShapeId, BoxShape][] = [], frame: Partial<BoxShape> = {}) => new Layout(new Map<ShapeId, BoxShape>([
  [A, shape({ parent: { id: "root", pos: "Z" } })],
  [F, shape({ kind: "frame", x: 500, w: 400, h: 400, parent: { id: "root", pos: "Y" }, ...frame })],
  [X, shape({ x: 10, y: 10, parent: { id: F, pos: "W" } })],
  [Y, shape({ x: 200, y: 10, parent: { id: F, pos: "V" } })],
  [B, shape({ x: 40, y: 300, parent: { id: "root", pos: "X" } })],
  [E, shape({ kind: "frame", y: 800, parent: { id: "root", pos: "W" } })],
  [L, connector({ parent: { id: "root", pos: "V" }, from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } }) as unknown as BoxShape],
  ...more,
]));
const moved = (l: Layout, ops: DocOp[]) => new Layout(ops.reduce(applyOp, l.doc));
/** The list as Layers shows it, indented by frame. */
const listed = (l: Layout): string[] => {
  const out: string[] = [], walk = (p: ShapeId | "root", d: string) => { for (const c of [...(l.tree.children.get(p) ?? [])].reverse()) { out.push(d + c.slice(2)); walk(c, `${d}.`); } };
  walk("root", "");
  return out;
};
const put = (l: Layout, ids: ShapeId[], at: Landing | null) => (at ? listed(moved(l, landingOps(l, ids, at))) : null);
const now = (l: Layout, folded: ShapeId[] = []) => ({ tree: l.tree, folded: (i: ShapeId) => folded.includes(i), frame: (i: ShapeId) => l.doc.get(i)?.kind === "frame" });

describe("where rows land", () => {
  it("starts from this list", () => { expect(listed(board())).toEqual(["1", "2", ".3", ".4", "5", "6", "7"]); });

  it("puts a row behind another, or in front of everything", () => {
    const l = board();
    expect(put(l, [A], { into: "root", above: B })).toEqual(["2", ".3", ".4", "5", "1", "6", "7"]);
    expect(put(l, [L], { into: "root", above: null })).toEqual(["7", "1", "2", ".3", ".4", "5", "6"]);
    expect(landingOps(l, [A], { into: "root", above: B })).toHaveLength(1);
  });

  it("keeps a shape's place on the board when it goes into a frame or comes out", () => {
    const l = board(), into = moved(l, landingOps(l, [B], { into: F, above: X }));
    expect(listed(into)).toEqual(["1", "2", ".3", ".5", ".4", "6", "7"]);
    expect(into.bounds(B)).toEqual(l.bounds(B));
    const out = moved(l, landingOps(l, [X], { into: "root", above: F }));
    expect(listed(out)).toEqual(["1", "2", ".4", "3", "5", "6", "7"]);
    expect(out.bounds(X)).toEqual(l.bounds(X));
  });

  it("brings a shape inside a frame that would hide it altogether", () => {
    const l = board([], { clip: true }), into = moved(l, landingOps(l, [B], { into: F, above: null }));
    expect(into.bounds(B)).toEqual({ x: 516, y: 284, w: 100, h: 100 });
  });

  it("moves several together in the order they are listed, and writes nothing when nothing changes", () => {
    const l = board();
    expect(put(l, [Y, B, A], { into: "root", above: E })).toEqual(["2", ".3", "6", "1", "4", "5", "7"]);
    expect(landingOps(l, [B], { into: "root", above: F })).toEqual([]);
    expect(landingOps(l, [A], { into: "root", above: null })).toEqual([]);
  });

  it("never puts a frame into itself, nor a line into a frame", () => {
    const l = board([[id("8"), shape({ kind: "frame", parent: { id: F, pos: "U" } })]]);
    expect(landingOps(l, [F], { into: F, above: null })).toEqual([]);
    expect(landingOps(l, [F], { into: id("8"), above: null })).toEqual([]);
    expect(landingOps(l, [L], { into: F, above: null })).toEqual([]);
  });

  it("goes between shapes that share one place", () => {
    const l = board([[id("8"), shape({ parent: { id: "root", pos: "X" } })]]);
    expect(put(l, [A], { into: "root", above: id("8") })).toEqual(["2", ".3", ".4", "8", "1", "5", "6", "7"]);
  });

  it("takes the whole selection when the row is part of it", () => {
    const { tree } = board();
    expect(carriedRows(tree, [A, B], A)).toEqual([A, B]);
    expect(carriedRows(tree, [A, B], E)).toEqual([E]);
    expect(carriedRows(tree, [F, X], X)).toEqual([F]);
  });
});

describe("Alt with Up and Down", () => {
  const walk = (dir: "up" | "down", from: Layout, who: ShapeId, folded: ShapeId[] = []): string[] => {
    const seen: string[] = [];
    let l = from;
    for (let n = 0; n < 12; n++) {
      const at = stepLanding(now(l, folded), l, [who], dir), ops = at ? landingOps(l, [who], at) : [];
      if (!ops.length) break;
      l = moved(l, ops);
      seen.push(listed(l).join(" "));
    }
    return seen;
  };

  it("goes through the list one place at a time, into each open or empty frame and out again", () => {
    expect(walk("down", board(), A)).toEqual([
      "2 .1 .3 .4 5 6 7", "2 .3 .1 .4 5 6 7", "2 .3 .4 .1 5 6 7", "2 .3 .4 1 5 6 7",
      "2 .3 .4 5 1 6 7", "2 .3 .4 5 6 .1 7", "2 .3 .4 5 6 1 7", "2 .3 .4 5 6 7 1",
    ]);
    expect(walk("up", board(), B).slice(0, 4)).toEqual(["1 2 .3 .4 .5 6 7", "1 2 .3 .5 .4 6 7", "1 2 .5 .3 .4 6 7", "1 5 2 .3 .4 6 7"]);
  });

  it("passes a folded frame, and a line passes every frame", () => {
    expect(walk("down", board(), A, [F])[0]).toBe("2 .3 .4 1 5 6 7");
    expect(walk("up", board(), L).slice(0, 2)).toEqual(["1 2 .3 .4 5 7 6", "1 2 .3 .4 7 5 6"]);
  });
});

describe("a drag over the rows", () => {
  const l = board();
  const rows = (open: boolean): RowBox[] => (open ? [A, F, X, Y, B, E, L] : [A, F, B, E, L]).map((i, n) => ({ id: i, top: n * 30, bottom: n * 30 + 30, left: i === X || i === Y ? 20 : 8, frame: i === F || i === E, open: open && i === F }));
  const at = (y: number, x = 60, moving = [B], open = true) => { const d = dropAt(l.tree, rows(open), new Set(moving), x, y); return d && { ...d.landing, row: d.row, side: d.side }; };

  it("lands above or below the row under the pointer, by its half", () => {
    expect(at(5)).toEqual({ into: "root", above: null, row: A, side: "above" });
    expect(at(25)).toEqual({ into: "root", above: A, row: A, side: "below" });
    expect(at(95)).toEqual({ into: F, above: X, row: Y, side: "above" });
  });

  it("lands in a frame in the middle of its row", () => {
    expect(at(45)).toEqual({ into: F, above: null, row: F, side: "in" });
    expect(at(45, 60, [B], false)).toMatchObject({ into: F, side: "in" });
    expect(at(55, 60, [A], false)).toMatchObject({ into: "root", above: F, side: "below" });
  });

  it("below a frame's last row, lands in the frame, or beside it further to the left", () => {
    expect(at(115)).toMatchObject({ into: F, above: Y, row: Y });
    expect(at(115, 10)).toMatchObject({ into: "root", above: F, row: Y });
  });

  it("below the list lands behind everything, and never in what is being dragged", () => {
    expect(at(900)).toMatchObject({ into: "root", above: L });
    expect(at(80, 60, [F])).toBeNull();
    expect(landingAt(l.tree, new Set([B]), B, "below")).toEqual({ into: "root", above: F });
  });
});
