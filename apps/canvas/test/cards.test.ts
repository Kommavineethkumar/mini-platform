// Cards and cables (Live board, Labs): a card is one field on an ordinary rectangle and a cable one on an ordinary connector, so an
// older build keeps them and shows their words. How a card looks is the board kit's and is tested there.
import { describe, expect, it, vi } from "vitest";
import type { CardFace } from "@mini/boardkit";
import { cardOf } from "../src/cards";
import { exportSvg } from "../src/exportSvg";
import { hasField, validShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { draw } from "../src/render";
import { hitTest, Layout } from "../src/spatial";
import { connector, FIXED_MEASURE, FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const id = (n: number) => `c:${n}` as ShapeId;
const face = (o: Partial<CardFace> = {}): CardFace => ({ as: "part", id: "reader", kind: "limit", title: "Reader", value: "At most 8", ...o });
const card = (x: number, y: number, o: Partial<CardFace> = {}, h = 200) => ({ ...rect({ x, y, w: 180, h, text: o.title ?? "Reader" }), card: face(o) }) as Shape;
const cable = (from: number, to: number, kind = "flow") => ({ ...connector({ from: { shape: id(from), side: "auto" }, to: { shape: id(to), side: "auto" }, route: "elbow" }), cable: kind }) as Shape;
/** a -> b -> c in a row, and a -> c, which has to go round b. */
const board = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  [id(1), card(0, 0, { id: "a", title: "First store" })], [id(2), card(242, 0, { id: "b", title: "Second" })], [id(3), card(484, 0, { id: "c", title: "Third" })],
  [id(4), cable(1, 2)], [id(5), cable(2, 3)], [id(6), cable(1, 3, "side")],
]);
const behind = (layout: Layout, line: ShapeId, box: ShapeId): boolean => {
  const b = layout.bounds(box), pts = layout.path(line)?.points ?? [];
  if (!b) throw new Error("no box");
  return pts.slice(1).some((q, i) => { const p = pts[i]; for (let t = 0; t <= 1; t += 0.02) { const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t; if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true; } return false; });
};
vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} });

describe("what is stored", () => {
  it("keeps a card on a rectangle and a cable on a connector, whatever is in them", () => {
    for (const s of board().values()) expect(validShape("c:9", s)).toBeNull();
    expect(validShape("c:9", { ...rect(), card: { as: "part", id: "a", title: "A", later: { replay: 3 } } })).toBeNull();
    expect(validShape("c:9", { ...connector(), card: face() })).toMatch(/no card/);
    expect(hasField(rect(), "cable")).toBe(false);
    expect(hasField(connector(), "cable")).toBe(true);
  });
  it("reads a card strictly, and anything else as a plain rectangle", () => {
    expect(cardOf(card(0, 0))?.title).toBe("Reader");
    for (const bad of [null, "x", [], {}, { as: "part", id: "a" }, { as: "poster", id: "a", title: "A" }, { ...face(), facts: [1] }, { ...face(), facts: { a: 1 } }, { ...face(), object: "dial" }, { ...face(), title: "x".repeat(5000) }, { ...face(), note: 4 }])
      expect(cardOf({ ...rect(), card: bad } as unknown as Shape), JSON.stringify(bad)?.slice(0, 60)).toBeUndefined();
    expect(cardOf({ ...rect({ kind: "ellipse" }), card: face() } as Shape)).toBeUndefined();
  });
});

describe("where cables run", () => {
  it("goes round a card that is in the way, and is hit where it is drawn", () => {
    const layout = new Layout(board());
    expect(behind(layout, id(6), id(2))).toBe(false);
    const pts = layout.path(id(6))?.points ?? [], middle = pts[Math.floor(pts.length / 2)];
    expect(hitTest(layout, middle.x, middle.y)).toBe(id(6));
    const b = layout.bounds(id(6));
    for (const p of pts) { expect(p.y).toBeGreaterThanOrEqual(b?.y ?? 0); expect(p.x).toBeLessThanOrEqual((b?.x ?? 0) + (b?.w ?? 0)); }
  });
  it("finds a new way when a card that it does not join is put in its way", () => {
    const doc = board();
    doc.set(id(2), card(242, 600, { id: "b" }));
    const layout = new Layout(doc), next = new Map(doc);
    next.set(id(2), card(242, 0, { id: "b" }));
    layout.update(next);
    expect(behind(layout, id(6), id(2))).toBe(false);
    expect(layout.path(id(6))).toEqual(new Layout(next).path(id(6)));
  });
  it("follows a card while it is dragged", () => {
    const layout = new Layout(board()), placed = layout.preview(new Map([[id(3), card(484, 700, { id: "c" })]])), p = placed.get(id(6));
    if (!p || !("path" in p) || !p.path) throw new Error("the cable did not follow");
    expect(p.path.points[p.path.points.length - 1].y).toBeGreaterThan(600);
  });
  it("leaves every other connector as it was", () => {
    const doc = board();
    for (const n of [4, 5, 6]) { const { cable: _, ...plain } = doc.get(id(n)) as unknown as Record<string, unknown>; doc.set(id(n), plain as unknown as Shape); }
    expect(new Layout(doc).path(id(6))).not.toHaveProperty("d");
  });
});

describe("how they are drawn", () => {
  const said = (doc: Doc, zoom = 1): string[] => { const r = recorder(); draw(r.g, sceneOf(new Layout(doc)), { x: 0, y: 0, zoom }, { w: 900, h: 700, dpr: 1 }, FIXED_PALETTE); return r.calls.filter((c) => c.op === "fillText").map((c) => String(c.args[0])); };
  it("paints the words of a card, once each", () => {
    const words = said(board());
    expect(words.filter((w) => w === "First store")).toHaveLength(1);
    expect(words).toContain("At most 8");
  });
  it("leaves the words out when they would be too small to read", () => expect(said(board(), 0.2)).toEqual([]));
  it("shows the plain words where a browser cannot paint cards", () => {
    vi.stubGlobal("Path2D", undefined);
    try { expect(said(board())).toContain("First store"); } finally { vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} }); }
  });
  it("exports the same card and cable, with nothing a person wrote as markup", () => {
    const doc = board();
    doc.set(id(1), card(0, 0, { id: "a", title: "<script>x</script>" }));
    const out = exportSvg(doc, { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE }) ?? "";
    expect(out).not.toContain("<script");
    expect(out).not.toContain("data-");
    expect(out).toContain("At most");
    expect(out).toContain('stroke="#ff9cc4"');
    expect(new Set([...out.matchAll(/clip-path="url\(#([^)]+)\)"/g)].map((m) => m[1])).size).toBe(3);
  });
});

describe("words on a cable, and the line round a named group", () => {
  const f = (n: number, kids: (readonly [ShapeId, Shape])[]) => new Map<ShapeId, Shape>([
    [id(n), { ...rect({ x: 0, y: 0, w: 1100, h: 900, text: "Task" }), kind: "frame" } as Shape],
    ...kids.map(([k, s]): [ShapeId, Shape] => [k, { ...s, parent: { id: id(n), pos: "a1" } } as Shape]),
  ]);
  const worded = { ...cable(1, 2), text: "on the hour" } as Shape;
  const texts = (doc: Doc, zoom = 1, more = {}): string[] => { const r = recorder(); draw(r.g, { ...sceneOf(new Layout(doc)), ...more }, { x: 0, y: 0, zoom }, { w: 1200, h: 1000, dpr: 1 }, FIXED_PALETTE); return r.calls.filter((c) => c.op === "fillText").map((c) => String(c.args[0])); };
  const svg = (doc: Doc) => exportSvg(doc, { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE }) ?? "";
  const far = (more = {}) => new Map([...board(), [id(2), card(420, 0, { id: "b", title: "Second" })], [id(3), card(900, 0, { id: "c", title: "Third" })], [id(4), { ...worded, ...more } as Shape]] as [ShapeId, Shape][]);
  it("draws the words where they cover no card, on the canvas and in an export", () => {
    const doc = far(), l = new Layout(doc).path(id(4))?.label;
    if (!l) throw new Error("no words");
    for (const n of [1, 2, 3]) { const b = new Layout(doc).bounds(id(n)); if (b) expect(l.x < b.x + b.w && b.x < l.x + l.w && l.y < b.y + b.h && b.y < l.y + l.h).toBe(false); }
    expect(texts(doc).join(" ")).toContain("on the hour");
    expect(svg(doc)).toContain("on the hour");
    expect(svg(far({ text: "<b>x</b>" }))).not.toContain("<b>");
  });
  it("leaves them out when too small to read, or while they are being written", () => {
    expect(texts(far(), 0.2)).toEqual([]);
    expect(texts(far(), 1, { editing: id(4) }).join(" ")).not.toContain("on the hour");
  });
  const grouped = (thirdAt: number) => f(9, [[id(1), card(40, 100, { id: "a", title: "First", group: "Old side" })], [id(2), card(40, 400, { id: "b", title: "Second", group: "Old side" })], [id(3), card(thirdAt, 260, { id: "c", title: "Third" }, 120)]]);
  it("goes round the cards of a group with its name, on the canvas and in an export", () => {
    const [ring] = new Layout(grouped(500)).rings(id(9));
    expect(ring).toBeDefined();
    expect(texts(grouped(500))).toContain("Old side");
    expect(svg(grouped(500))).toContain("Old side");
  });
  it("is left out once another card stands among them, and comes back", () => {
    const layout = new Layout(grouped(500));
    expect(layout.rings(id(9))).toHaveLength(1);
    layout.update(grouped(60)); expect(layout.rings(id(9))).toEqual([]);
    layout.update(grouped(500)); expect(layout.rings(id(9))).toHaveLength(1);
    expect(texts(grouped(60))).not.toContain("Old side");
  });
});
