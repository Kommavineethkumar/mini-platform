// Layouts a team keeps (teamLayouts.ts): what is kept of a selection and what is left behind, which entries are refused, and how one goes on a board.
import { describe, expect, it } from "vitest";
import { buildTree, isBox, isConnector, transact, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { STARTER_GAP } from "../src/starters";
import { layoutProblem, layoutSketch, LAYOUT_SHAPES, MAX_LAYOUTS, LAYOUT_BYTES, placeLayout, readLayouts, takeLayout, tooLarge, type LayoutEntry } from "../src/teamLayouts";
import { COLLAB_LIMITS } from "@mini/types";
import { makeTable, tableOf, tableRows } from "../src/table";

const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const F = "a:1" as ShapeId, N1 = "a:2" as ShapeId, N2 = "a:3" as ShapeId, HEAD = "a:4" as ShapeId, LINE = "a:5" as ShapeId, PIC = "a:6" as ShapeId, THING = "a:7" as ShapeId, HID = "a:8" as ShapeId;
const inF = (pos: string) => ({ id: F, pos });
const line = (from: ShapeId, to: ShapeId, o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "Z" }, from: { shape: from, side: "right" }, to: { shape: to, side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o });
const board = (extra: [ShapeId, Shape][] = []): Doc => new Map<ShapeId, Shape>([
  [F, box({ kind: "frame", w: 600, h: 400, text: "Retro", locked: true, notes: "Ask Priya first", madeIn: { app: "builder", name: "Retro app", at: 1 } })],
  [N1, box({ kind: "sticky", parent: inF("a"), x: 20, y: 60, text: "Priya was late", fill: "ok", source: { v: 1, app: "agent" } })],
  [N2, box({ kind: "sticky", parent: inF("b"), x: 220, y: 60 })],
  [HEAD, box({ kind: "text", parent: inF("c"), x: 20, y: 10, w: 200, h: 30, text: "Went well", textSize: "l" as BoxShape["textSize"] })],
  [LINE, line(N1, N2, { text: "then", locked: true })],
  ...extra,
]);
const take = (doc: Doc, words = false, ids: ShapeId[] = [F]) => { const t = takeLayout(doc, ids, words); if (!t) throw new Error("nothing taken"); return t; };
const entry = (o: Partial<LayoutEntry> = {}): LayoutEntry => ({ v: 1, title: "Retro", by: { id: "usr_asha", name: "Asha" }, at: 5, ...take(board()).drawing, ...o });
const ID = "layout.retro01";
let n = 0;
const nextId = () => `b:${++n}` as ShapeId;

describe("what is kept", () => {
  it("keeps the shapes, the lines between them and their words, and empties the sticky notes", () => {
    const t = take(board()), kept = t.drawing.shapes.map(([, s]) => s);
    expect(kept.map((s) => s.kind).sort()).toEqual(["connector", "frame", "sticky", "sticky", "text"]);
    expect(t).toMatchObject({ left: 0, worded: 1 });
    expect(kept.filter(isBox).map((s) => s.text)).toEqual(["Retro", undefined, undefined, "Went well"]);
    expect(kept.find(isConnector)).toMatchObject({ text: "then" });
    expect(JSON.stringify(take(board(), true).drawing)).toContain("Priya was late");
  });
  it("leaves behind locks, marks, speaker notes and where words came from", () => {
    const text = JSON.stringify(take(board(), true).drawing);
    for (const gone of ["locked", "madeIn", "notes", "source", "Ask Priya", "Retro app"]) expect(text).not.toContain(gone);
    expect(text).toContain("textSize");
  });
  it("leaves out pictures, cards of other apps' things and hidden shapes, with the lines on them, and counts them", () => {
    const t = take(board([
      [PIC, box({ parent: inF("d"), text: "Team photo", picture: { src: "data:image/png;base64,AA" } })],
      [THING, box({ parent: inF("e"), text: "Pay the invoice", thing: { kind: "task" } })],
      [HID, box({ parent: inF("f"), text: "Secret", hidden: true })],
      ["a:9" as ShapeId, line(N1, PIC)],
    ]));
    expect(t.left).toBe(3);
    expect(t.drawing.shapes).toHaveLength(5);
    expect(JSON.stringify(t.drawing)).not.toMatch(/Team photo|invoice|Secret/);
    expect(takeLayout(new Map([[PIC, box({ picture: {} })]]), [PIC], true)).toBeNull();
    expect(takeLayout(new Map(), [], true)).toBeNull();
  });
  it("takes a few shapes out of a frame as they stand on the board", () => {
    const t = take(new Map(board()).set(F, box({ kind: "frame", x: 1000, w: 600, h: 400 })), false, [N1, N2]);
    expect(t.drawing.top).toHaveLength(3);
    expect(t.drawing.shapes.map(([, s]) => s).filter(isBox).map((s) => [s.parent.id, s.x])).toEqual([["root", 1020], ["root", 1220]]);
  });
  it("knows what is too much for one", () => {
    const many = (count: number, text?: string): Doc => new Map(Array.from({ length: count }, (_, i) => [`a:${i + 1}` as ShapeId, box({ kind: "sticky", x: i * 120, ...(text ? { text } : {}) })]));
    const all = (d: Doc) => [...d.keys()];
    const some = many(20, "x".repeat(2_000));
    expect(tooLarge(take(some, true, all(some)).drawing)).toBe(true);
    expect(tooLarge(take(some, false, all(some)).drawing)).toBe(false);
    const lots = many(LAYOUT_SHAPES + 1);
    expect(tooLarge(take(lots, false, all(lots)).drawing)).toBe(true);
    // Everything a place keeps fits in one room, and each in one entry.
    expect(LAYOUT_BYTES).toBeLessThan(COLLAB_LIMITS.entryBytes);
    expect(MAX_LAYOUTS * LAYOUT_BYTES).toBeLessThan(COLLAB_LIMITS.roomBytes);
  });
});

describe("what is read", () => {
  it("refuses anything but a named layout of shapes that read", () => {
    expect(layoutProblem(ID, entry())).toBeNull();
    expect(layoutProblem("retro", entry())).not.toBeNull();
    for (const bad of [null, [], { ...entry(), v: 2 }, { ...entry(), title: "" }, { ...entry(), title: " Retro" }, { ...entry(), by: { id: "" } }, { ...entry(), at: "now" }, { ...entry(), shapes: [] }, { ...entry(), top: ["c:99"] },
      { ...entry(), shapes: [["c:1", { kind: "rect" }]] }, { ...entry(), shapes: Array.from({ length: LAYOUT_SHAPES + 1 }, (_, i) => [`c:${i + 1}`, box()]) }, { ...entry(), junk: "x".repeat(LAYOUT_BYTES) }]) expect(layoutProblem(ID, bad)).not.toBeNull();
  });
  it("skips what does not read, orders by name, and takes nothing extra from an entry somebody else wrote", () => {
    const sly = entry({ title: "Another", top: ["c:1" as ShapeId], shapes: [["c:1" as ShapeId, box({ locked: true, source: { v: 1 }, text: "Hi" })], ["c:2" as ShapeId, box({ picture: {} })]] });
    const list = readLayouts([{ id: ID, value: entry() }, { id: "layout.broken1", value: { v: 1 } as unknown as LayoutEntry }, { id: "layout.sly0001", value: sly }]);
    expect(list.map((l) => l.title)).toEqual(["Another", "Retro"]);
    expect([...(list[0]?.drawing.doc.values() ?? [])]).toEqual([{ ...box({ text: "Hi" }), parent: { id: "root", pos: expect.any(String) } }]);
  });
});

describe("on a board", () => {
  const drawing = () => { const [l] = readLayouts([{ id: ID, value: entry() }]); if (!l) throw new Error("not read"); return l.drawing; };
  it("goes in the middle with ids of its own, everything inside its frame", () => {
    const placed = placeLayout(new Layout(new Map()), drawing(), { x: 500, y: 300 }, nextId);
    if (!placed) throw new Error("not placed");
    expect(placed.bounds).toEqual({ x: 200, y: 100, w: 600, h: 400 });
    const doc = transact(new Map(), placed.ops).doc;
    expect(doc.size).toBe(5);
    expect([...doc.keys()].every((id) => id.startsWith("b:"))).toBe(true);
    const frame = placed.top[0] as ShapeId;
    expect(doc.get(frame)).toMatchObject({ kind: "frame", x: 200, y: 100, text: "Retro" });
    expect(buildTree(doc).children.get(frame)).toHaveLength(3);
  });
  it("goes beside what is there and in front, and changes none of it", () => {
    const there: Doc = new Map([["z:1" as ShapeId, box({ x: 450, y: 250 })]]);
    const placed = placeLayout(new Layout(there), drawing(), { x: 500, y: 300 }, nextId);
    expect(placed?.bounds).toMatchObject({ x: 200, y: 350 + STARTER_GAP });
    expect(placed?.ops.every((o) => o.op === "create")).toBe(true);
    const doc = transact(there, placed?.ops ?? []).doc;
    expect(buildTree(doc).children.get("root")?.[0]).toBe("z:1");
  });
  it("is sketched inside its box, the frame first", () => {
    const parts = layoutSketch(drawing(), 82, 50);
    expect(parts.map((p) => p.as)).toEqual(expect.arrayContaining(["frame", "note", "ink", "arrow"]));
    expect(parts[0]?.as).toBe("frame");
    for (const p of parts) if (p.as !== "arrow") { expect(p.x).toBeGreaterThanOrEqual(3.9); expect(p.x + p.w).toBeLessThanOrEqual(78.1); expect(p.y + p.h).toBeLessThanOrEqual(46.1); }
  });

  it("keeps a table with its cells", () => {
    const doc = new Map<ShapeId, Shape>([["a:1" as ShapeId, { kind: "table", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 280, h: 76, rot: 0, fill: "neutral", stroke: "neutral", table: makeTable([["Who", "When"], ["Asha", "Monday"]], { head: true }) } as Shape]]);
    const kept = takeLayout(doc, ["a:1" as ShapeId], false)?.drawing.shapes[0]?.[1] as BoxShape;
    expect(tableRows(tableOf(kept) as never)).toEqual([["Who", "When"], ["Asha", "Monday"]]);
  });
});
