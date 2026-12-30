// Copy and paste of shapes with nothing on screen (boardClipboard.ts): what a copy takes, that it survives the clipboard and
// refuses what is not one, the words beside it, and where and how a paste lands.
import { describe, expect, it } from "vitest";
import { copiedWords, PASTE_STEP, pasteOps, pastePoint, readShapes, sameWords, takeShapes, WORDS_WIDTH, wordsBox, wordsOf, writeShapes, type CopiedShapes } from "../src/boardClipboard";
import { isConnector, MAX_TEXT, transact, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import { placedRect } from "../src/keyMoves";
import { Layout } from "../src/spatial";
import { connector, rect } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const A = id("a:1"), B = id("a:2"), F = id("a:3"), IN = id("a:4"), L = id("a:5"), LONE = id("a:6");
const root = (pos: string) => ({ id: "root" as const, pos });
/** A and B joined by L, a frame with a sticky in it, and a line from A to the sticky. */
const board = (): Doc => new Map<ShapeId, Shape>([
  [A, rect({ parent: root("A"), text: "First" })],
  [B, rect({ parent: root("B"), x: 200, text: "Second" })],
  [F, rect({ kind: "frame", parent: root("C"), x: 400, y: 300, w: 300, h: 200, text: "Plan" })],
  [IN, rect({ kind: "sticky", parent: { id: F, pos: "A" }, x: 20, y: 30, w: 80, h: 80, text: "Inside" })],
  [L, connector({ parent: root("D"), from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } })],
  [LONE, connector({ parent: root("E"), from: { shape: A, side: "auto" }, to: { shape: IN, side: "auto" } })],
]);
const counter = () => { let n = 0; return () => id(`n:${++n}`); };
/** Pastes and returns the board after it, with the new shapes by their words. */
const paste = (doc: Doc, copied: CopiedShapes, at: { x: number; y: number }) => {
  const { ops, ids } = pasteOps(new Layout(doc), copied, at, counter());
  const after = transact(doc, ops).doc, layout = new Layout(after);
  const made = [...after.keys()].filter((k) => !doc.has(k));
  const named = (text: string) => must(made.find((k) => (after.get(k) as BoxShape).text === text));
  return { ops, ids, after, layout, made, named };
};

describe("copying", () => {
  it("takes the picked shapes and the line between them, and leaves a line to a shape that stays", () => {
    const c = must(takeShapes(board(), [A, B]));
    expect([...c.doc.values()].map((s) => s.kind)).toEqual(["rect", "rect", "connector"]);
    expect(copiedWords(c)).toBe("Copied 2 shapes.");
    expect(copiedWords(must(takeShapes(board(), [A])))).toBe("Copied 1 shape.");
  });

  it("takes what a frame holds, and a shape in a frame at its place on the board", () => {
    const whole = must(takeShapes(board(), [F]));
    expect([...whole.doc.values()].map((s) => (s as BoxShape).text)).toEqual(["Plan", "Inside"]);
    expect(whole.top).toHaveLength(1);
    const [inner] = [...must(takeShapes(board(), [IN])).doc.values()];
    expect(inner).toMatchObject({ x: 420, y: 330, parent: { id: "root" } });
  });

  it("takes nothing from a line on its own, or from no shape at all", () => {
    expect(takeShapes(board(), [LONE])).toBeNull();
    expect(takeShapes(board(), [])).toBeNull();
  });

  it("puts the words beside the shapes in reading order, or their kinds when they have none", () => {
    expect(wordsOf(must(takeShapes(board(), [F, B, A])))).toBe("First\nSecond\nPlan\nInside");
    expect(wordsOf(must(takeShapes(new Map([[A, rect()]]), [A])))).toBe("Rectangle");
  });
});

describe("words from elsewhere", () => {
  const measure = (t: string) => t.length * 10;

  it("fit a box as wide as the longest line and as tall as them all", () => {
    expect(wordsBox("Hello", measure)).toEqual({ words: "Hello", w: 200, h: 40 });
    expect(wordsBox("a line of thirty letters or so\nsecond", measure)).toEqual({ words: "a line of thirty letters or so\nsecond", w: 308, h: 50 });
    const long = wordsBox("word ".repeat(40), measure);
    expect(long).toMatchObject({ w: WORDS_WIDTH });
    // 200 letters of 10 in 480: five lines of nine words.
    expect(long && long !== "long" && long.h).toBe(Math.ceil(5 * 16 * 1.3) + 8);
  });

  it("lose the blank lines around them and nothing inside", () => {
    expect(wordsBox("\r\n  \r\n  indented\r\n\r\nend  \r\n", measure)).toMatchObject({ words: "  indented\n\nend" });
  });

  it("make no box when there are none, or more than a shape holds", () => {
    expect(wordsBox(" \n\t", measure)).toBeNull();
    expect(wordsBox("x".repeat(MAX_TEXT + 1), measure)).toBe("long");
  });
});

describe("the clipboard", () => {
  it("gives back what was written", () => {
    const c = must(takeShapes(board(), [A, B, F]));
    const back = must(readShapes(writeShapes(c)));
    expect([...back.doc]).toEqual([...c.doc]);
    expect(back.top).toEqual(c.top);
  });

  it("refuses anything that is not a whole copy", () => {
    const c = must(takeShapes(board(), [A]));
    const raw = JSON.parse(writeShapes(c)) as { v: number; top: string[]; shapes: [string, Record<string, unknown>][] };
    expect(readShapes("")).toBeNull();
    expect(readShapes("some words")).toBeNull();
    expect(readShapes("null")).toBeNull();
    expect(readShapes(JSON.stringify({ ...raw, v: 2 }))).toBeNull();
    expect(readShapes(JSON.stringify({ ...raw, top: ["gone:1"] }))).toBeNull();
    expect(readShapes(JSON.stringify({ ...raw, shapes: [["c:1", { ...raw.shapes[0]?.[1], w: -5 }]] }))).toBeNull();
    expect(readShapes(JSON.stringify({ ...raw, shapes: [["not an id", raw.shapes[0]?.[1]]] }))).toBeNull();
  });

  it("knows its own words whatever line ends the clipboard gives them", () => {
    expect(sameWords("a\r\nb\r\n", "a\nb")).toBe(true);
    expect(sameWords("a\nb", "a b")).toBe(false);
  });
});

describe("pasting", () => {
  it("puts the middle of the copy at the point, joined as it was, with ids of its own", () => {
    const { ids, after, layout, made, named } = paste(board(), must(takeShapes(board(), [A, B])), { x: 1000, y: 1000 });
    expect(made).toHaveLength(3);
    expect(layout.bounds(named("First"))).toEqual({ x: 850, y: 950, w: 100, h: 100 });
    expect(layout.bounds(named("Second"))).toEqual({ x: 1050, y: 950, w: 100, h: 100 });
    const line = made.map((k) => after.get(k)).find(isConnector) as Connector;
    expect([line.from, line.to]).toMatchObject([{ shape: named("First") }, { shape: named("Second") }]);
    // The line comes along; the shapes are what is selected.
    expect([...ids].sort()).toEqual([named("First"), named("Second")].sort());
  });

  it("puts a shape in the frame under it, in one edit that creates it there", () => {
    const { ops, after, layout, named } = paste(board(), must(takeShapes(board(), [A])), { x: 600, y: 400 });
    expect(ops.every((op) => op.op === "create")).toBe(true);
    expect(after.get(named("First"))?.parent.id).toBe(F);
    expect(layout.bounds(named("First"))).toEqual({ x: 550, y: 350, w: 100, h: 100 });
  });

  it("keeps a frame's contents in it", () => {
    const { after, layout, named } = paste(board(), must(takeShapes(board(), [F])), { x: 1500, y: 1000 });
    expect(after.get(named("Inside"))?.parent.id).toBe(named("Plan"));
    expect(layout.bounds(named("Inside"))).toMatchObject({ x: 1370, y: 930 });
  });

  it("steps aside from a shape already at the very same place, so a second paste is seen", () => {
    const copied = must(takeShapes(board(), [A])), middle = { x: 50, y: 50 };
    const once = paste(board(), copied, middle);
    expect(once.layout.bounds(once.named("First"))).toMatchObject({ x: PASTE_STEP, y: PASTE_STEP });
    const again = pasteOps(once.layout, copied, middle, () => id("m:1"));
    const layout = new Layout(transact(once.after, again.ops).doc);
    expect(layout.bounds(id("m:1"))).toMatchObject({ x: 2 * PASTE_STEP, y: 2 * PASTE_STEP });
  });

  it("ends also so far out that a step aside is lost in rounding", () => {
    const far = 1e19, there: Doc = new Map([[A, rect({ x: far, y: far })]]), copied = must(takeShapes(there, [A]));
    const once = paste(there, copied, { x: far, y: far });
    expect(once.after.size).toBe(2);
    expect(placedRect({ x: far, y: far }, { w: 0, h: 0 }, [{ x: far, y: far, w: 1, h: 1 }])).toEqual({ x: far, y: far, w: 0, h: 0 });
  });

  it("goes under the pointer while it is over the board, and in the middle of the view otherwise", () => {
    const stage = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 800, height: 600 }) } as unknown as HTMLElement;
    const view = { x: 100, y: 0, zoom: 2 };
    expect(pastePoint(stage, view, { x: 210, y: 120 })).toEqual({ x: 200, y: 50 });
    expect(pastePoint(stage, view, { x: 5, y: 5 })).toEqual({ x: 300, y: 150 });
    expect(pastePoint(stage, view, null)).toEqual({ x: 300, y: 150 });
  });
});
