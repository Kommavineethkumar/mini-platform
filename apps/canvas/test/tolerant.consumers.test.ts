// A board can hold a kind this build has never heard of. Until the model keeps such shapes, the
// inputs here are hand-built and cast: what each consumer says about one must still be a name.
import { describe, expect, it } from "vitest";
import { shapeDetails, shapeLabel, target, targetPhrase } from "../src/annotate";
import { frameBoard } from "../src/boardBots";
import { buildTree, drawnOrder, type Connector, type Doc, type Shape, type ShapeId, type ShapeKind } from "../src/model";
import { frameLabel, pieces } from "../src/nextVersion";
import { shapeName } from "../src/review";
import { Layout } from "../src/spatial";
import { IDENTITY } from "../src/transform";
import { readRoom } from "../src/collab";
import { boxesOf, connectorPath, resolves } from "../src/connector";
import { drawnBounds, exportScene } from "../src/exportScope";
import { copyOps } from "../src/history";
import { sumOf, topRects } from "../src/liveboard";
import { FIXED_MEASURE } from "./fixtures/boards";

const unk = (o: object = {}) => ({ kind: "sparkle", ...o }) as never;

describe("consumers that name a shape's kind", () => {
  it("annotate names an unknown kind by its stored string", () => {
    expect(shapeLabel(unk())).toBe("sparkle");
    expect(targetPhrase({ label: "sparkle", kind: "sparkle" as ShapeKind })).toBe("a shape");
    expect(shapeDetails({ shape: "a:1" as ShapeId, label: "sparkle", kind: "sparkle" as ShapeKind, rect: { x: 1, y: 2, w: 3, h: 4 } })).toContain('sparkle "sparkle" at x 1, y 2, 3 × 4');
  });

  it("annotate gives a labelled unknown kind the noun 'shape'", () => {
    expect(targetPhrase({ label: "Launch", kind: "sparkle" as ShapeKind })).toBe('the "Launch" shape');
  });

  it("review names an unknown kind", () => {
    expect(shapeName(unk())).toBe("sparkle");
  });

  it("frameBoard pins an unknown-kind shape by its stored string", () => {
    const F = "f:1" as ShapeId, U = "u:1" as ShapeId;
    const base = { rot: 0, fill: "neutral", stroke: "neutral" };
    const layout = new Layout(new Map<ShapeId, Shape>([
      [F, { ...base, kind: "frame", x: 0, y: 0, w: 400, h: 300, parent: { id: "root", pos: "a" } } as Shape],
      [U, { ...base, kind: "sparkle", x: 10, y: 20, w: 50, h: 40, parent: { id: F, pos: "a" } } as unknown as Shape],
    ]));
    expect(frameBoard(layout, F, U)?.pinned).toBe("sparkle");
  });

  it("no consumer mistakes an Object.prototype name for a kind", () => {
    expect(shapeLabel(unk({ kind: "toString" }))).toBe("toString");
    expect(targetPhrase({ label: "Launch", kind: "constructor" as ShapeKind })).toBe('the "Launch" shape');
    expect(shapeName(unk({ kind: "toString" }))).toBe("toString");
  });
});

describe("consumers handed an element whose fields are not what a known kind stores", () => {
  const bounds = { x: 1.4, y: 2.6, w: 30, h: 40 };

  it("annotate reads no text from an unknown kind, whatever its text field holds", () => {
    expect(shapeLabel(unk({ text: 42 }))).toBe("sparkle");
    expect(shapeLabel(unk({ text: "Launch" }))).toBe("sparkle");
    const t = target("a:1" as ShapeId, unk({ text: 42 }), bounds);
    expect(t.text).toBeUndefined();
    expect(t.label).toBe("sparkle");
    expect(t.rect).toEqual({ x: 1, y: 3, w: 30, h: 40 });
  });

  it("review names an unknown kind even when it is called text-like things", () => {
    expect(shapeName(unk({ text: 42 }))).toBe("sparkle");
    expect(shapeName(unk({ text: ["a"] }))).toBe("sparkle");
  });

  it("frameBoard shows an unknown kind as a box with no text, fill or turn it cannot vouch for", () => {
    const F = "f:1" as ShapeId, U = "u:1" as ShapeId;
    const doc = new Map<ShapeId, Shape>([
      [F, { kind: "frame", x: 0, y: 0, w: 400, h: 300, rot: 0, fill: "neutral", stroke: "neutral", parent: { id: "root", pos: "a" } } as Shape],
      [U, { kind: "sparkle", x: 10, y: 20, w: 50, h: 40, rot: "half", fill: "plaid", text: 42, parent: { id: F, pos: "a" } } as unknown as Shape],
    ]);
    const layout = {
      doc, tree: { children: new Map([[F, [U]]]) },
      bounds: (id: ShapeId) => (id === F ? { x: 0, y: 0, w: 400, h: 300 } : { x: 10, y: 20, w: 50, h: 40 }),
    };
    const view = frameBoard(layout, F, U);
    expect(view?.shapes).toEqual([{ kind: "sparkle", x: 10, y: 20, w: 50, h: 40, pinned: true }]);
    expect(view?.pinned).toBe("sparkle");
  });
});

describe("version diffs over a frame that holds an unknown kind", () => {
  it("frameLabel falls back to Frame when the text field is not text", () => {
    expect(frameLabel(unk())).toBe("Frame");
    expect(frameLabel(unk({ text: 42 }))).toBe("Frame");
    expect(frameLabel({ text: "  Checkout  " })).toBe("Checkout");
  });

  it("pieces lists the frame's known boxes and leaves the unknown element out", () => {
    const F = "f:1" as ShapeId, R = "r:1" as ShapeId, U = "u:1" as ShapeId;
    const box = { x: 10, y: 20, w: 50, h: 40, rot: 0, fill: "neutral", stroke: "neutral" };
    const doc = new Map<ShapeId, unknown>([
      [F, { ...box, kind: "frame", x: 0, y: 0, w: 400, h: 300, parent: { id: "root", pos: "a" } }],
      [R, { ...box, kind: "rect", parent: { id: F, pos: "a" } }],
      [U, { ...box, kind: "sparkle", w: "wide", parent: { id: F, pos: "b" } }],
    ]) as Doc;
    expect(pieces(doc, buildTree(doc), F)?.map((x) => x.id)).toEqual([R]);
  });
});

describe("history, room read and export carry an unknown element whole or leave it out", () => {
  const R = "r:1" as ShapeId, F = "f:1" as ShapeId, U = "u:1" as ShapeId, H = "h:1" as ShapeId;
  const rect = { kind: "rect", x: 10, y: 10, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", parent: { id: "root", pos: "a" } } as Shape;
  const frame = { kind: "frame", x: 300, y: 300, w: 400, h: 300, rot: 0, fill: "none", stroke: "neutral", parent: { id: "root", pos: "b" } } as Shape;
  const placeholder = (parent: object) => unk({ x: 5000, y: 5000, w: 40, h: 30, glow: { level: 3 }, parent }) as Shape;
  const hidden = (parent: object) => unk({ glow: [1, 2], parent }) as Shape;

  it("exportScene leaves an unknown element out of the picture and out of its bounds", () => {
    const alone = exportScene(new Map([[R, rect]]), { kind: "board" }, FIXED_MEASURE);
    const doc: Doc = new Map([[R, rect], [U, placeholder({ id: "root", pos: "c" })], [H, hidden({ id: "root", pos: "d" })]]);
    const scene = exportScene(doc, { kind: "board" }, FIXED_MEASURE);
    expect([...(scene?.layout.doc.keys() ?? [])]).toEqual([R]);
    expect(scene?.bounds).toEqual(alone?.bounds);
  });

  it("drawnBounds gives an unknown element no bounds", () => {
    const layout = new Layout(new Map([[U, placeholder({ id: "root", pos: "c" })], [H, hidden({ id: "root", pos: "d" })]]));
    expect(drawnBounds(layout, U, FIXED_MEASURE)).toBeUndefined();
    expect(drawnBounds(layout, H, FIXED_MEASURE)).toBeUndefined();
  });

  it("readRoom hands back an unknown element exactly as stored and never calls it stale", () => {
    const inFrame = placeholder({ id: F, pos: "a" }), bare = hidden({ id: F, pos: "b" });
    const entries = [{ id: F, value: frame, seq: 1 }, { id: U, value: inFrame, seq: 2 }, { id: H, value: bare, seq: 3 }];
    const before = entries.map((e) => JSON.stringify(e.value));
    const read = readRoom({ entries: () => entries, arrangement: () => ({}) } as never);
    expect(read.doc.get(U)).toBe(inFrame);
    expect(read.doc.get(H)).toBe(bare);
    expect(read.stale.size).toBe(0);
    expect([...read.doc.values()].map((v) => JSON.stringify(v))).toEqual(before);
    expect(JSON.stringify([...read.doc.values()])).not.toContain("null");
  });

  it("copyOps brings an unknown element along with every field it had", () => {
    const top = placeholder({ id: "root", pos: "c" }), bare = hidden({ id: "root", pos: "d" });
    const past: Doc = new Map([[U, top], [H, bare]]);
    let n = 0;
    const { ops } = copyOps(new Map(), past, [U, H], () => `n:${++n}` as ShapeId);
    const made = ops.map((o) => (o.op === "create" ? o.shape : null)) as unknown as Record<string, unknown>[];
    expect(made).toHaveLength(2);
    expect(made[0]).toEqual({ ...(top as object), parent: made[0]?.parent });
    expect(made[1]).toEqual({ ...(bare as object), parent: made[1]?.parent });
    expect(Object.keys(made[1] ?? {}).sort()).toEqual(["glow", "kind", "parent"]);
  });
});

describe("a connector may end on an unknown element that has a usable box", () => {
  const R = "r:1" as ShapeId, P = "c:1" as ShapeId, H = "h:1" as ShapeId, L = "l:1" as ShapeId;
  const rect = { kind: "rect", x: 200, y: 20, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", parent: { id: "root", pos: "a" } } as Shape;
  const placeholder = unk({ x: 10, y: 20, w: 30, h: 40, parent: { id: "root", pos: "b" } }) as Shape;
  const hidden = unk({ glow: 1, parent: { id: "root", pos: "c" } }) as Shape;
  const line = (to: ShapeId) => ({
    kind: "connector", parent: { id: "root", pos: "d" }, from: { shape: R, side: "auto" }, to: { shape: to, side: "auto" },
    route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral",
  }) as Connector;
  const doc: Doc = new Map([[R, rect], [P, placeholder], [H, hidden], [L, line(P)]]);
  const boxAt = boxesOf(doc, () => IDENTITY);

  it("boxesOf gives a placeholder its box, a hidden element none, and a rect its own", () => {
    expect(boxAt(P)?.shape).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });
    expect(boxAt(H)).toBeUndefined();
    expect(boxAt(R)?.shape).toBe(rect);
    expect(boxAt(L)).toBeUndefined();
  });

  it("connectorPath between a rect and a placeholder is drawn, with finite points", () => {
    const path = connectorPath(line(P), boxAt);
    expect(path).not.toBeNull();
    expect(path?.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(connectorPath(line(H), boxAt)).toBeNull();
  });

  it("resolves accepts an end on a placeholder and refuses one on a hidden element", () => {
    expect(resolves(doc, line(P))).toBe(true);
    expect(resolves(doc, line(H))).toBe(false);
  });
});

describe("the live board around an unknown element", () => {
  const R = "r:1" as ShapeId, P = "c:1" as ShapeId, H = "h:1" as ShapeId;
  const rect = { kind: "rect", x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", parent: { id: "root", pos: "a" } } as Shape;
  const placeholder = unk({ x: 400, y: 20, w: 30, h: 40, parent: { id: "root", pos: "b" } }) as Shape;
  const hidden = unk({ glow: 1, text: 42, parent: { id: "root", pos: "c" } }) as Shape;
  const doc: Doc = new Map([[R, rect], [P, placeholder], [H, hidden]]);

  it("topRects counts a placeholder as taken space and gives a hidden element no rect", () => {
    expect(topRects(doc, buildTree(doc))).toEqual([{ x: 0, y: 0, w: 100, h: 50 }, { x: 400, y: 20, w: 30, h: 40 }]);
    expect(topRects(doc, buildTree(doc), new Set([P]))).toEqual([{ x: 0, y: 0, w: 100, h: 50 }]);
  });

  it("sumOf an unknown element is a number that follows its kind and parent, not its fields", () => {
    expect(Number.isInteger(sumOf(hidden))).toBe(true);
    expect(sumOf(unk({ glow: 2, text: "other", parent: { id: "root", pos: "c" } }) as Shape)).toBe(sumOf(hidden));
    expect(sumOf(unk({ glow: 1, text: 42, parent: { id: "root", pos: "z" } }) as Shape)).not.toBe(sumOf(hidden));
    expect(sumOf({ kind: "glitter", glow: 1, text: 42, parent: { id: "root", pos: "c" } } as never)).not.toBe(sumOf(hidden));
  });
});

describe("what select-all and the layer list walk", () => {
  it("drawnOrder of a rect and a placeholder is both, and a hidden element is left out", () => {
    const R = "r:1" as ShapeId, P = "p:1" as ShapeId, H = "h:1" as ShapeId;
    const doc: Doc = new Map<ShapeId, Shape>([
      [R, { kind: "rect", x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "neutral", stroke: "neutral", parent: { id: "root", pos: "a" } } as Shape],
      [P, { kind: "sparkle", x: 20, y: 0, w: 10, h: 10, parent: { id: "root", pos: "b" } } as unknown as Shape],
      [H, { kind: "sparkle", glow: 1, parent: { id: "root", pos: "c" } } as unknown as Shape],
    ]);
    expect(drawnOrder(doc, buildTree(doc))).toEqual([R, P]);
  });
});
