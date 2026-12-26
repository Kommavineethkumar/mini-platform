// How lines and outlines are drawn: what is stored reads back, what an older Canvas stored still means what it did, a value from a
// newer one is the plain one, and a pick changes only what it is about, as one edit.
import { afterEach, describe, expect, it } from "vitest";
import { connectorBetween, quickAddOps } from "../src/connectorOps";
import { borrowOps, lookOf } from "../src/borrow";
import { forgetChoices } from "../src/deviceChoices";
import { edgeDashOf, edgeWeightOf, isSheer, lineDashOf, lineWeightOf, markOf, radiusOf, routeOf } from "../src/drawStyle";
import { transact, validShape, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { boxStyleOf, lastLine, lineStyleOf, newLineFields, PLAIN_LINE, rememberLine, sharedStyle, stylable, styleOps, type StylePick } from "../src/styling";
import { readBoardFile, writeBoard } from "../src/bring/boardFile";
import { howChanged } from "../src/versionDiff";

const id = (n: number) => `a:${n}` as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent", ...o });
const line = (o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "k" }, from: { shape: id(1), side: "auto" }, to: { shape: id(2), side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", ...o });
const docOf = (...shapes: Shape[]): Doc => new Map(shapes.map((s, i) => [id(i + 1), s]));
const picked = (doc: Doc, n: number, pick: StylePick) => transact(doc, styleOps(doc, [...doc.keys()], pick)).doc.get(id(n));

afterEach(() => { forgetChoices(); localStorage?.clear?.(); });
if (!globalThis.localStorage) {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); }, clear: () => kept.clear() } });
}

describe("a line's style", () => {
  it("reads what an older Canvas stored as it always was", () => {
    expect(lineStyleOf(line())).toEqual(PLAIN_LINE);
    expect(lineStyleOf(line({ line: "thick", route: "straight" }))).toMatchObject({ weight: "thick", dash: "solid", route: "straight" });
    expect(lineStyleOf(line({ line: "dashed" }))).toMatchObject({ weight: "regular", dash: "dashed" });
  });

  it("stores the nearest thing an older Canvas knows beside each choice it does not", () => {
    const doc = docOf(box(), box({ x: 300 }), line());
    expect(picked(doc, 3, { line: { route: "curve" } })).toMatchObject({ route: "elbow", curve: true });
    expect(picked(doc, 3, { line: { to: "diamond" } })).toMatchObject({ toHead: "arrow", toMark: "diamond" });
    expect(picked(doc, 3, { line: { weight: "heavy" } })).toMatchObject({ line: "thick", weight: "heavy" });
    expect(picked(doc, 3, { line: { dash: "dotted" } })).toMatchObject({ line: "dashed", dash: "dotted" });
    expect(picked(doc, 3, { line: { weight: "thick" } })).toEqual(line({ line: "thick" }));
    for (const s of [picked(doc, 3, { line: { route: "curve", from: "bar", weight: "thin", dash: "dotted" } })]) expect(validShape(id(3), s)).toBeNull();
  });

  it("goes back to exactly a plain line, and keeps the width through a change of dash", () => {
    const doc = docOf(box(), box({ x: 300 }), line({ curve: true, toMark: "dot", fromHead: "arrow", fromMark: "bar", line: "dashed", dash: "dotted", weight: "heavy" }));
    expect(picked(doc, 3, { line: PLAIN_LINE })).toEqual(line());
    const solid = picked(doc, 3, { line: { dash: "solid" } }) as Connector;
    expect([lineWeightOf(solid), lineDashOf(solid), solid.line]).toEqual(["heavy", "solid", "thick"]);
  });

  it("follows an older Canvas that took a head off, straightened a curve or undashed a line", () => {
    const styled = line({ curve: true, toMark: "dot", line: "dashed", dash: "dotted" });
    expect(markOf({ ...styled, toHead: "none" }, "to")).toBe("none");
    expect(routeOf({ ...styled, route: "straight" })).toBe("straight");
    const { line: _gone, ...plain } = styled;
    expect(lineDashOf(plain)).toBe("solid");
  });

  it("draws a value this build does not know plainly, and leaves it stored when another part is picked", () => {
    const later = { ...line(), toMark: "star", weight: 9, dash: "wavy", curve: "very" } as unknown as Connector;
    expect(lineStyleOf(later)).toEqual(PLAIN_LINE);
    expect(validShape(id(3), later)).toBeNull();
    expect(picked(docOf(box(), box({ x: 300 }), later), 3, { line: { route: "straight" } })).toMatchObject({ toMark: "star", weight: 9, route: "straight" });
  });
});

describe("a shape's style", () => {
  it("stores nothing that is plain, and reads a later value as plain", () => {
    const doc = docOf(box());
    const styled = picked(doc, 1, { box: { edge: "heavy", dash: "dotted", corners: "round", shadow: "soft", fill: "sheer" } }) as BoxShape;
    expect(styled).toEqual(box({ weight: "heavy", dash: "dotted", corners: "round", shadow: true, sheer: true }));
    expect(validShape(id(1), styled)).toBeNull();
    expect(picked(new Map([[id(1), styled]]), 1, { box: { edge: "thin", dash: "solid", corners: "square", shadow: "none", fill: "filled" } })).toEqual(box());
    const later = { ...box(), weight: "vast", dash: 3, corners: "leaf", sheer: "a bit" } as unknown as BoxShape;
    expect([edgeWeightOf(later), edgeDashOf(later), radiusOf(later), isSheer(later)]).toEqual(["thin", "solid", 0, false]);
  });

  it("never leaves a shape with neither fill nor outline", () => {
    const bare = picked(docOf(box({ kind: "sticky", fill: "progress", stroke: "none" })), 1, { box: { fill: "none" } }) as BoxShape;
    expect([bare.fill, bare.stroke]).toEqual(["none", "progress"]);
    const hollow = docOf(box({ fill: "none", stroke: "ok" }));
    expect(styleOps(hollow, [id(1)], { box: { edge: "none" } })).toEqual([]);
    expect(picked(hollow, 1, { box: { fill: "sheer" } })).toMatchObject({ fill: "ok", sheer: true });
    expect(picked(docOf(box({ fill: "danger", stroke: "none" })), 1, { box: { edge: "thick" } })).toMatchObject({ stroke: "danger", weight: "thick" });
  });

  it("rounds only shapes with square corners, never past half the shorter side", () => {
    expect(radiusOf(box({ corners: "round" }))).toBe(24);
    expect(radiusOf(box({ corners: "round", h: 20 }))).toBe(10);
    expect(radiusOf(box({ kind: "diamond", corners: "round" }))).toBe(0);
    const two = docOf(box(), box({ kind: "ellipse" }));
    expect(styleOps(two, [...two.keys()], { box: { corners: "soft" } })).toEqual([{ op: "update", id: id(1), patch: { corners: "soft" } }]);
  });
});

describe("a selection of several", () => {
  const doc = docOf(box(), box({ x: 300, weight: "heavy" }), line(), line({ line: "dashed" }), box({ kind: "text", fill: "none", stroke: "none" }), box({ locked: true }), line({ cable: "talk" }));
  it("sorts out what can be styled: no text, nothing locked, no cable", () => {
    expect(stylable(doc, [...doc.keys()])).toEqual({ lines: [id(3), id(4)], boxes: [id(1), id(2)] });
  });
  it("leaves a table's own look alone, from the picker and from Copy look", () => {
    const table = box({ kind: "table", table: { cols: [{ w: 100 }], rows: [{ h: 40, cells: [{ text: "Plan" }] }] } }), styled = box({ shadow: true, sheer: true, corners: "round" }), doc = docOf(table, styled), look = lookOf(styled);
    expect(stylable(doc, [id(1), id(2)])).toEqual({ lines: [], boxes: [id(2)] });
    expect(look && transact(doc, borrowOps(doc, [id(1)], look)).doc.get(id(1))).toEqual(table);
  });
  it("says what they share and what is mixed", () => {
    const [a, b] = [doc.get(id(1)), doc.get(id(2))] as BoxShape[];
    expect(sharedStyle([a, b].map((s) => boxStyleOf(s as BoxShape)))).toEqual({ fill: "filled", edge: "mixed", dash: "solid", corners: "square", shadow: "none" });
    expect(sharedStyle([])).toBeNull();
  });
  it("gives lines only what was picked for lines, in one undo step", () => {
    const ops = styleOps(doc, [...doc.keys()], { line: { weight: "heavy" } }), t = transact(doc, ops);
    expect(ops.map((o) => o.id)).toEqual([id(3), id(4)]);
    expect([3, 4].map((n) => lineStyleOf(t.doc.get(id(n)) as Connector)).map((s) => [s.weight, s.dash])).toEqual([["heavy", "solid"], ["heavy", "dashed"]]);
    expect([...transact(t.doc, t.inverse).doc]).toEqual([...doc]);
  });
});

describe("the next line", () => {
  it("is drawn in the style picked last on this device, a quick-added one too; a plain one stores nothing", () => {
    const world = new Layout(docOf(box(), box({ x: 300 })));
    const drawn = () => connectorBetween(world, { shape: id(1) }, { shape: id(2) });
    expect(Object.keys(drawn() ?? {})).not.toContain("curve");
    rememberLine({ route: "curve", weight: "heavy" });
    rememberLine({ dash: "dotted" });
    expect(drawn()).toMatchObject({ route: "elbow", curve: true, line: "dashed", dash: "dotted", weight: "heavy", toHead: "arrow" });
    const made = quickAddOps(world, id(1), "down", { shape: id(8), line: id(9) })?.[1];
    expect(made?.op === "create" && made.shape).toMatchObject({ curve: true });
    rememberLine(PLAIN_LINE);
    expect(newLineFields()).toEqual({ route: "elbow", fromHead: "none", toHead: "arrow" });
  });
  it("is a plain one when what was kept does not read", () => {
    localStorage.setItem("canvas.lineStyle", '{"route":"zigzag","weight":"heavy"}');
    expect(lastLine()).toEqual({ ...PLAIN_LINE, weight: "heavy" });
    localStorage.setItem("canvas.lineStyle", "not json");
    expect(lastLine()).toEqual(PLAIN_LINE);
  });
});

describe("a style goes along", () => {
  const wire = line({ curve: true, toMark: "hollow", line: "dashed", dash: "dotted", weight: "thin" }), card = box({ x: 300, weight: "thick", dash: "dashed", corners: "soft", sheer: true, shadow: true });
  it("in a board file and back", () => {
    const doc = docOf(box(), card, wire), back = readBoardFile(JSON.parse(writeBoard(doc, "Plan")));
    expect([...back.doc.values()].map(({ parent: _, ...s }) => s)).toEqual([...doc.values()].map(({ parent: _, ...s }) => s).map((s) => expect.objectContaining("from" in s ? { curve: true, toMark: "hollow", dash: "dotted", weight: "thin" } : s)));
  });
  it("with Copy look, which also takes a style off", () => {
    const doc = docOf(box({ shadow: true }), card, wire, line({ weight: "heavy", line: "thick" })), look = lookOf(wire), plain = lookOf(box());
    expect(look && lineStyleOf(transact(doc, borrowOps(doc, [id(4)], look)).doc.get(id(4)) as Connector)).toEqual(lineStyleOf(wire));
    expect(plain && transact(doc, borrowOps(doc, [id(2)], plain)).doc.get(id(2))).toEqual(box({ x: 300 }));
  });
});

it("is named in board history: a line's style, a shape's outline, corners, fill and shadow", () => {
  expect(howChanged(line(), line({ curve: true, weight: "heavy", line: "thick" })).about).toBe("Line style");
  expect(howChanged(box(), box({ weight: "thick", dash: "dotted" })).about).toBe("Outline");
  expect(howChanged(box(), box({ corners: "round", sheer: true, shadow: true })).about).toBe("Corners, see-through fill, shadow");
});
