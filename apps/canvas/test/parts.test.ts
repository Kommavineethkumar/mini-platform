// Parts (parts.ts): what a part keeps, how a copy is made and follows, what a copy keeps of its own, and what an edit may do to one.
import { describe, expect, it } from "vitest";
import { duplicateOps } from "../src/connectorOps";
import { buildTree, frameAt, transact, validShape, type BoxShape, type Connector, type DocOp, type Shape, type ShapeId } from "../src/model";
import {
  adoptOps, cannotMake, changesOf, changeWords, copyAt, detachOps, findParts, exactly, guardCopies, isCopy, makeOps, namesNow, partOf, partProblem, partsOn, pickedFor, pieceOf, placePartOps, reaches, readParts, resetOps, sameDrawing,
  strayOps, syncOps, takePart, type Part, type PartEntry,
} from "../src/parts";
import { takeShapes, pasteOps } from "../src/boardClipboard";
import { restoreOps } from "../src/history";
import { putBackOps } from "../src/putBack";
import { Layout } from "../src/spatial";
import { drawingAt } from "./ink/made";
import { howChanged, versionChanges } from "../src/versionDiff";

const KEY = "part.aaaaaa", id = (n: number) => `s1:${n}` as ShapeId, FRAME = id(1), TITLE = id(2), DOT = id(3), LINE = id(4), COPY = "u1:1" as ShapeId;
const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const line = (o: Partial<Connector>): Connector => ({ kind: "connector", parent: { id: FRAME, pos: "c" }, from: { shape: TITLE, side: "auto" }, to: { shape: DOT, side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent", ...o });
const seed = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  [FRAME, box({ kind: "frame", x: 500, y: 300, w: 300, h: 200, text: "Card", part: { v: 1, key: KEY, name: "Card" } })],
  [TITLE, box({ parent: { id: FRAME, pos: "a" }, x: 20, y: 20, text: "Title" })],
  [DOT, box({ kind: "ellipse", parent: { id: FRAME, pos: "b" }, x: 20, y: 100, w: 30, h: 30, fill: "ok" })],
  [LINE, line({})],
]);
const board = (doc = seed()) => new Layout(doc);
const run = (l: Layout, ops: DocOp[]) => new Layout(transact(l.doc, ops).doc);
const partFrom = (l: Layout, root = FRAME, title = "Card"): Part => {
  const t = takePart(l, root);
  if (!t) throw new Error("no part");
  const entry: PartEntry = { v: 1, title, by: { id: "me", name: "Me" }, at: 1, home: { board: null, shape: root }, ...t.drawing };
  expect(partProblem(KEY, JSON.parse(JSON.stringify(entry)))).toBeNull();
  return readParts([{ id: KEY, value: entry }])[0] as Part;
};
const placed = () => { const l = board(), part = partFrom(l), next = run(l, placePartOps(l, part, { x: 1000, y: 1000 }, COPY)); return { l: next, part }; };
const inCopy = (l: Layout, of: ShapeId) => [...l.doc].find(([k, s]) => pieceOf(s)?.of === of && copyAt(l, k) === COPY)?.[0] as ShapeId;
const s = (l: Layout, k: ShapeId) => l.doc.get(k) as BoxShape;

describe("a part of the library", () => {
  it("holds the original from its own corner, and reads back", () => {
    const p = partFrom(board());
    expect(p.drawing.shapes.map(([k]) => k)).toEqual([FRAME, TITLE, DOT, LINE]);
    expect(p.doc.get(FRAME)).toMatchObject({ x: 0, y: 0, parent: { id: "root" } });
    expect("part" in (p.doc.get(FRAME) as object)).toBe(false);
  });
  it("refuses what does not hang together", () => {
    const p = partFrom(board()), entry = { v: 1, title: "Card", by: { id: "me", name: "Me" }, at: 1, home: null, top: FRAME, shapes: p.drawing.shapes };
    expect(partProblem(KEY, entry)).toBeNull();
    expect(partProblem("layout.aaaaaa", entry)).not.toBeNull();
    expect(partProblem(KEY, { ...entry, shapes: entry.shapes.slice(1) })).not.toBeNull();
    expect(partProblem(KEY, { ...entry, title: " two\nlines" })).not.toBeNull();
    expect(partProblem(KEY, { ...entry, home: { board: 3, shape: FRAME } })).not.toBeNull();
  });
  it("takes a table with its cells, which follow the original", () => {
    const doc = seed(), table = { v: 1, cols: { a: { p: "V", w: 140 } }, rows: { b: { p: "V" } }, cells: { "b.a": "Priya" }, fills: {} };
    doc.set(id(5), box({ kind: "table" as BoxShape["kind"], parent: { id: FRAME, pos: "d" }, table }));
    let l = board(doc);
    l = run(l, placePartOps(l, partFrom(l), { x: 1000, y: 1000 }, COPY));
    l = run(l, [{ op: "update", id: id(5), patch: { table: { ...table, cells: { "b.a": "Asha" } } } }]);
    const d = partFrom(l).drawing;
    l = run(l, syncOps(l, COPY, d));
    expect(JSON.stringify(s(l, inCopy(l, id(5))).table)).toContain("Asha");
    expect(syncOps(l, COPY, d)).toEqual([]);
  });
  it("takes a sticker with its drawing, which follows the original", () => {
    const doc = seed();
    doc.set(id(5), box({ kind: "sticker", parent: { id: FRAME, pos: "d" }, art: "rocket" }));
    let l = board(doc);
    l = run(l, placePartOps(l, partFrom(l), { x: 1000, y: 1000 }, COPY));
    expect(s(l, inCopy(l, id(5))).art).toBe("rocket");
    l = run(l, [{ op: "update", id: id(5), patch: { art: "star" } }]);
    l = run(l, syncOps(l, COPY, partFrom(l).drawing));
    expect(s(l, inCopy(l, id(5))).art).toBe("star");
  });
  it("takes a drawing, whose copies follow what an eraser leaves of it", () => {
    const doc = seed(), before = drawingAt([[10, 150], [60, 180], [200, 150]].map(([x = 0, y = 0]) => ({ x, y }))), after = drawingAt([{ x: 10, y: 150 }, { x: 60, y: 180 }]);
    doc.set(id(5), { ...before, parent: { id: FRAME, pos: "d" } });
    let l = board(doc);
    l = run(l, placePartOps(l, partFrom(l), { x: 1000, y: 1000 }, COPY));
    expect(s(l, inCopy(l, id(5))).ink).toEqual(before.ink);
    l = run(l, [{ op: "update", id: id(5), patch: { x: after.x, y: after.y, w: after.w, h: after.h, ink: after.ink } }]);
    const d = partFrom(l).drawing;
    l = run(l, syncOps(l, COPY, d));
    expect(s(l, inCopy(l, id(5))).ink).toEqual(after.ink);
    expect(syncOps(l, COPY, d)).toEqual([]);
  });
  it("leaves cards of other apps and lines that leave the frame on the board", () => {
    const doc = seed();
    doc.set(id(7), box({ parent: { id: "root", pos: "z" } }));
    doc.set(id(5), box({ parent: { id: FRAME, pos: "d" }, thing: { v: 1 } as unknown as BoxShape["thing"] }));
    doc.set(id(6), line({ parent: { id: FRAME, pos: "e" }, to: { shape: id(7), side: "auto" } }));
    const t = takePart(board(doc), FRAME);
    expect(t?.left).toBe(1);
    expect(t?.drawing.shapes.map(([k]) => k)).toEqual([FRAME, TITLE, DOT, LINE]);
  });
  it("is found by its name first, then by its words", () => {
    const p = partFrom(board()), other = { ...p, key: "part.bbbbbb", title: "Title bar" };
    expect(findParts([p, other], "title").map((x) => x.title)).toEqual(["Title bar", "Card"]);
    expect(findParts([p, other], "nothing")).toEqual([]);
  });
});

describe("making and placing", () => {
  it("puts loose shapes in a see-through frame that is no slide, and names a frame", () => {
    const doc = new Map<ShapeId, Shape>([[TITLE, box({ x: 10, y: 10 })], [DOT, box({ x: 200, y: 10, parent: { id: "root", pos: "b" } })]]), l = board(doc);
    const made = makeOps(l, [TITLE, DOT], KEY, "Pair", FRAME), next = run(l, made?.ops ?? []);
    expect(next.doc.get(FRAME)).toMatchObject({ kind: "frame", fill: "none", stroke: "none", skip: true, text: "Pair", part: { key: KEY } });
    expect(next.tree.children.get(FRAME)).toEqual([TITLE, DOT]);
    expect(next.bounds(TITLE)).toEqual(l.bounds(TITLE));
  });
  it("says why a selection cannot be one", () => {
    const { l } = placed();
    expect(cannotMake(l, [FRAME])).toBe("original");
    expect(cannotMake(l, [COPY])).toBe("copy");
    expect(cannotMake(l, [inCopy(l, TITLE)])).toBe("inside");
    expect(cannotMake(l, [])).toBe("nothing");
  });
  it("places a copy of valid shapes, each knowing its original, which already matches it", () => {
    const { l, part } = placed();
    for (const [k, v] of l.doc) expect(validShape(k, JSON.parse(JSON.stringify(v)))).toBeNull();
    expect(isCopy(l.doc.get(COPY))).toBe(true);
    expect(l.bounds(COPY)).toMatchObject({ x: 850, y: 900, w: 300, h: 200 });
    expect(syncOps(l, COPY, part.drawing)).toEqual([]);
    expect(changesOf(l, COPY)).toEqual([]);
    expect(partsOn(l.doc).get(KEY)).toEqual({ originals: [FRAME], copies: [COPY] });
  });
  it("puts no copy inside its own original, and drops nothing into a copy", () => {
    const l = board(), part = partFrom(l), next = run(l, placePartOps(l, part, { x: 600, y: 400 }, COPY));
    expect(next.tree.parents.get(COPY)).toBe("root");
    expect(frameAt(placed().l, { x: 1000, y: 1000 })).toBe("root");
  });
});

describe("following the original", () => {
  it("takes on every change of the original, and what was added or taken out", () => {
    let { l } = placed();
    l = run(l, [
      { op: "update", id: TITLE, patch: { text: "New", x: 40, fill: "accent" } }, { op: "delete", id: LINE }, { op: "delete", id: DOT },
      { op: "create", id: id(9), shape: box({ kind: "sticky", parent: { id: FRAME, pos: "d" }, x: 150, y: 50, text: "Added" }) },
      { op: "update", id: FRAME, patch: { w: 400 } },
    ]);
    const d = partFrom(l).drawing, next = run(l, syncOps(l, COPY, d));
    expect(s(next, inCopy(next, TITLE))).toMatchObject({ text: "New", x: 40, fill: "accent" });
    expect(s(next, inCopy(next, id(9)))).toMatchObject({ text: "Added", parent: { id: COPY } });
    expect(next.tree.children.get(COPY)).toHaveLength(2);
    expect(s(next, COPY)).toMatchObject({ w: 400, x: 850, y: 900 });
    expect(syncOps(next, COPY, d)).toEqual([]);
  });
  it("keeps the copy's own words and colour while the rest follows, and gives them back", () => {
    let { l, part } = placed();
    const mine = inCopy(l, TITLE);
    l = run(l, [{ op: "update", id: mine, patch: { text: "Mine", stroke: "danger" } }, { op: "update", id: TITLE, patch: { text: "Theirs", fill: "ok", x: 60 } }]);
    part = partFrom(l);
    l = run(l, syncOps(l, COPY, part.drawing));
    expect(s(l, mine)).toMatchObject({ text: "Mine", stroke: "danger", fill: "ok", x: 60 });
    expect(changesOf(l, COPY)).toEqual([{ id: mine, what: ["words", "outline"] }]);
    expect(changeWords(["words", "outline"])).toBe("Words and outline");
    l = run(l, resetOps(l, [mine], part.drawing));
    expect(s(l, mine)).toMatchObject({ text: "Theirs", stroke: "neutral" });
    expect(changesOf(l, COPY)).toEqual([]);
    expect(syncOps(l, COPY, part.drawing)).toEqual([]);
  });
  it("text styles and shape styles can be a copy's own too; how a line is drawn follows", () => {
    let { l } = placed();
    const mine = inCopy(l, TITLE), line = inCopy(l, LINE), g = guardCopies(l, [{ op: "update", id: mine, patch: { textAlign: "left", corners: "round" } }, { op: "update", id: line, patch: { weight: "thick", stroke: "ok" } as Partial<Shape> }]);
    expect(g.held).toBe(1);
    l = run(l, [...g.ops, { op: "update", id: TITLE, patch: { shadow: true, textAlign: "right" } }, { op: "update", id: LINE, patch: { dash: "dotted" } as Partial<Shape> }]);
    const d = partFrom(l).drawing;
    l = run(l, syncOps(l, COPY, d));
    expect(s(l, mine)).toMatchObject({ textAlign: "left", corners: "round", shadow: true });
    expect(l.doc.get(line)).toMatchObject({ dash: "dotted", stroke: "ok" });
    expect(changesOf(l, COPY).find((c) => c.id === mine)?.what).toEqual(["style", "outline"]);
    expect(syncOps(l, COPY, d)).toEqual([]);
  });
  it("a pen drawing keeps its line in a part, and a copy follows a new one", () => {
    let { l } = placed();
    const ink = { v: 1, p: "a", w: 3 }, mine = inCopy(l, TITLE);
    l = run(l, [{ op: "update", id: TITLE, patch: { ink } as Partial<Shape> }]);
    const d = partFrom(l).drawing;
    l = run(l, syncOps(l, COPY, d));
    expect(s(l, mine)).toMatchObject({ ink });
    expect(syncOps(l, COPY, d)).toEqual([]);
  });
  it("two devices that follow at once write the same shapes", () => {
    const { l } = placed(), next = run(l, [{ op: "create", id: id(9), shape: box({ parent: { id: FRAME, pos: "d" } }) }]), d = partFrom(next).drawing;
    expect(syncOps(next, COPY, d)).toEqual(syncOps(new Layout(new Map(next.doc)), COPY, d));
  });
  it("keeps room for longer words", () => {
    let { l } = placed();
    const mine = inCopy(l, TITLE), g = guardCopies(l, [{ op: "update", id: mine, patch: { text: "Long", y: 10, h: 60 } }]);
    expect(g.held).toBe(0);
    l = run(l, g.ops);
    expect(syncOps(l, COPY, partFrom(l).drawing)).toEqual([]);
    expect(s(l, mine)).toMatchObject({ h: 60, y: 10 });
  });
  it("a name changed on either side wins once", () => {
    const f = seed().get(FRAME) as BoxShape;
    expect(namesNow(f, "Card")).toEqual({});
    expect(namesNow({ ...f, text: "Tile" }, "Card")).toEqual({ title: "Tile", name: "Tile" });
    expect(namesNow(f, "Panel")).toEqual({ name: "Panel" });
  });
});

describe("what an edit may do to a copy", () => {
  it("keeps where things stand, hides instead of deleting, and lets go of the whole", () => {
    const { l } = placed(), mine = inCopy(l, TITLE);
    expect(guardCopies(l, [{ op: "update", id: mine, patch: { x: 400 } }])).toEqual({ ops: [], held: 1 });
    expect(guardCopies(l, [{ op: "update", id: COPY, patch: { x: 1, y: 2, w: 900, h: 9 } }])).toEqual({ ops: [], held: 1 });
    expect(guardCopies(l, [{ op: "update", id: COPY, patch: { x: 1, y: 2 } }]).ops).toHaveLength(1);
    expect(guardCopies(l, [{ op: "delete", id: mine }]).ops).toEqual([{ op: "update", id: mine, patch: { hidden: true } }]);
    const all = [...l.tree.children.get(COPY) ?? [], COPY].map((k): DocOp => ({ op: "delete", id: k }));
    expect(guardCopies(l, all)).toEqual({ ops: all, held: 0 });
    expect(guardCopies(l, [{ op: "update", id: TITLE, patch: { x: 400 } }]).held).toBe(0);
  });
  it("puts what is added inside a copy beside it", () => {
    const { l } = placed(), [op] = guardCopies(l, [{ op: "create", id: id(20), shape: box({ parent: { id: COPY, pos: "z" }, x: 10, y: 10 }) }]).ops;
    expect(op?.op === "create" && op.shape).toMatchObject({ parent: { id: "root" }, x: 860, y: 910 });
  });
  it("a press picks the whole copy until the person is inside it", () => {
    const { l } = placed(), a = inCopy(l, TITLE), b = inCopy(l, DOT);
    expect(pickedFor(l, a, [], false)).toBe(COPY);
    expect(pickedFor(l, a, [], true)).toBe(a);
    expect(pickedFor(l, b, [a], false)).toBe(b);
    expect(pickedFor(l, TITLE, [], false)).toBe(TITLE);
  });
});

describe("copying, detaching and taking over", () => {
  it("a duplicate of the original, and of a copy, is a linked copy", () => {
    const { l, part } = placed();
    let n = 0;
    const dup = duplicateOps(l, [FRAME, COPY], () => `d1:${++n}` as ShapeId), next = run(l, dup.ops);
    expect(dup.ids.map((k) => partOf(next.doc.get(k)))).toEqual([{ v: 1, key: KEY, copy: true }, { v: 1, key: KEY, copy: true }]);
    for (const k of dup.ids) expect(syncOps(next, k, part.drawing)).toEqual([]);
  });
  it("a paste is a linked copy too, and a piece pasted alone is a plain shape", () => {
    const { l, part } = placed();
    let n = 0;
    const next = (ids: ShapeId[]) => { const t = takeShapes(l.doc, ids); if (!t) throw new Error("nothing"); return pasteOps(l, t, { x: 0, y: 0 }, () => `e1:${++n}` as ShapeId); };
    const whole = next([FRAME]), a = run(l, whole.ops);
    expect(syncOps(a, whole.ids[0] as ShapeId, part.drawing)).toEqual([]);
    const alone = next([inCopy(l, TITLE)]);
    expect(alone.ops[0]?.op === "create" && "piece" in alone.ops[0].shape).toBe(false);
  });
  it("detaches into plain shapes that look the same", () => {
    const { l } = placed(), next = run(l, detachOps(l, COPY));
    expect([...next.doc.values()].filter((x) => "piece" in x)).toEqual([]);
    expect(next.bounds(COPY)).toEqual(l.bounds(COPY));
    expect(partsOn(next.doc).get(KEY)?.copies).toEqual([]);
  });
  it("a copy can become the original, known by the same shapes", () => {
    let { l } = placed();
    l = run(l, [{ op: "update", id: inCopy(l, TITLE), patch: { fill: "danger" } }]);
    l = run(l, adoptOps(l, COPY, "Card"));
    const t = takePart(l, COPY);
    expect(t?.drawing.top).toBe(FRAME);
    expect(t?.drawing.shapes.map(([k]) => k).sort()).toEqual([FRAME, TITLE, DOT, LINE].sort());
    // The one it took over from is a copy from now on, with what differed kept as its own.
    if (!t) return;
    l = run(l, strayOps(l, FRAME, t.drawing));
    expect(isCopy(l.doc.get(FRAME))).toBe(true);
    expect(changesOf(l, FRAME)).toEqual([{ id: TITLE, what: ["colour"] }]);
  });
  it("a copy inside another part comes along as shapes, and a ring of parts is broken", () => {
    const { l } = placed(), OUT = id(50), next = run(l, [{ op: "create", id: OUT, shape: box({ kind: "frame", w: 2000, h: 2000, parent: { id: "root", pos: "0" }, part: { v: 1, key: "part.cccccc" } }) }, { op: "update", id: COPY, patch: { parent: { id: OUT, pos: "a" } } }]);
    const t = takePart(next, OUT);
    expect(t?.uses).toEqual([KEY]);
    expect(t?.drawing.shapes).toHaveLength(5);
    expect(takePart(next, OUT, (k) => k === KEY)?.drawing.shapes).toHaveLength(1);
    expect(reaches([{ key: "part.cccccc", uses: [KEY] } as unknown as Part, { key: KEY, uses: [] } as unknown as Part], "part.cccccc", KEY)).toBe(true);
    expect(sameDrawing(t!.drawing, takePart(next, OUT)!.drawing)).toBe(true);
  });
  it("an older build's plain reading still holds", () => { expect(buildTree(placed().l.doc).order).toHaveLength(8); });
});

describe("board history", () => {
  const later = () => {
    const { l } = placed();
    let next = run(l, [{ op: "update", id: inCopy(l, TITLE), patch: { text: "Mine" } }, { op: "update", id: TITLE, patch: { x: 60, textSize: "large" } }, { op: "delete", id: LINE }, { op: "delete", id: DOT }]);
    next = run(next, syncOps(next, COPY, partFrom(next).drawing));
    return { was: l, now: next };
  };
  it("restores a board with its linked copies just as they were, and they follow from there", () => {
    const { was, now } = later(), g = guardCopies(now, exactly(restoreOps(now.doc, was.doc))), back = run(now, g.ops);
    expect(g.held).toBe(0);
    for (const [k, v] of was.doc) expect(back.doc.get(k)).toEqual(v);
    expect(back.doc.size).toBe(was.doc.size);
    expect(syncOps(back, COPY, partFrom(back).drawing)).toEqual([]);
  });
  it("puts back a copy that was deleted, which then comes up to date and keeps what it had of its own", () => {
    let { now } = later();
    const was = now;
    now = run(now, [...(now.tree.children.get(COPY) ?? []), COPY].map((k): DocOp => ({ op: "delete", id: k })));
    now = run(now, [{ op: "update", id: TITLE, patch: { fill: "ok" } }]);
    now = run(now, guardCopies(now, exactly(putBackOps(now.doc, was.doc, [COPY]))).ops);
    now = run(now, syncOps(now, COPY, partFrom(now).drawing));
    expect(s(now, inCopy(now, TITLE))).toMatchObject({ text: "Mine", fill: "ok", x: 60 });
  });
  it("says what changed about a copy in the words of any shape", () => {
    const { was, now } = later(), mine = inCopy(now, TITLE), of = versionChanges(was.doc, now.doc).find((c) => c.id === mine);
    expect(of?.about).toBe("Moved, “Title” became “Mine”, text size");
    const before = now.doc.get(mine) as BoxShape;
    expect(howChanged(before, { ...before, piece: { of: TITLE, b: { text: "Other" } } })).toEqual({ kind: "changed", about: "Part" });
  });
});
