// Text size: Small, Normal and Large words on a shape, in the model, the drawing, the exports and the editor.
import { describe, expect, it } from "vitest";
import { editorStyle } from "../src/BoardView";
import { exportSvg } from "../src/exportSvg";
import { slideDeck } from "../src/exportSlides";
import { textOps, nodeTextSizeOps, type MindCtx } from "../src/mindOps";
import { buildTree, transact, validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { nextNoteOps } from "../src/nextNote";
import { splitNoteOps } from "../src/pasteLines";
import { draw, type Palette } from "../src/render";
import { labelUnder, Layout } from "../src/spatial";
import { heightFor } from "../src/textFit";
import { LINE, textPx } from "../src/textLayout";
import { sizable, sizableIn, sizeNow, sizeOf, sizeStep, sizeWords, textSizeOps } from "../src/textSize";
import { olderValidShape } from "./olderBuild";
import { connector, FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const id = (n: number) => `a:${n}` as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 160, h: 160, rot: 0, fill: "accent", stroke: "accent", text: "Words", ...o });
const docOf = (...list: Shape[]): Doc => new Map(list.map((s, i) => [id(i + 1), s]));
/** Every letter is half its size wide. */
const at = (px: number) => (t: string) => (t.length * px) / 2;
const grey = { fill: "#eeeeee", stroke: "#111111" };
const pal = { ground: "#ffffff", ink: "#222222", muted: "#777777", accent: "#0000ff", sel: "#ddddff", hair: "", font: "Inter", peers: [], fills: Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((f) => [f, grey])) } as unknown as Palette;
const text = { width: (t: string, px: number) => (t.length * px) / 2, ascent: 0.8, descent: 0.2 };

describe("the size on the shape", () => {
  it("is nothing at all when Normal, and a board or a build without it reads and keeps the shape", () => {
    expect(textPx(box())).toBe(16);
    const doc = docOf(box()), large = transact(doc, textSizeOps(doc, [id(1)], "large", at));
    expect((large.doc.get(id(1)) as BoxShape).textSize).toBe("large");
    expect(validShape(id(1), large.doc.get(id(1)))).toBeNull();
    expect(olderValidShape(id(1), large.doc.get(id(1)))).toBeNull();
    const back = transact(large.doc, textSizeOps(large.doc, [id(1)], "normal", at)).doc.get(id(1)) as BoxShape;
    expect(Object.hasOwn(back, "textSize")).toBe(false);
    // One step back takes it off again.
    expect(transact(large.doc, large.inverse).doc.get(id(1))).toEqual(box());
  });

  it("reads a size this build does not know as Normal, and the shape stands", () => {
    const odd = { ...box(), textSize: "enormous" } as unknown as BoxShape;
    expect(validShape(id(1), odd)).toBeNull();
    expect(textPx(odd)).toBe(16);
    expect(sizeOf(odd)).toBe("normal");
  });

  it("is offered for shapes with words of their own, and not for locked ones", () => {
    expect(sizable(box())).toBe(true);
    for (const s of [box({ text: "" }), box({ text: "  " }), box({ kind: "frame", text: "Plan" }), connector(), connector({ text: "to", cable: "api" }), undefined]) expect(sizable(s)).toBe(false);
    expect(sizable(connector({ text: "yes" }))).toBe(true);
    const doc = docOf(box(), box({ locked: true }), box({ textSize: "large" }), box({ kind: "text" }));
    expect(sizableIn(doc, [id(1), id(2), id(3), id(4)])).toEqual([id(1), id(3), id(4)]);
    expect(sizeNow(doc, [id(1), id(4)])).toBe("normal");
    expect(sizeNow(doc, [id(1), id(3)])).toBeNull();
    expect(textSizeOps(doc, [id(1), id(2), id(3)], "large", at).map((o) => o.id)).toEqual([id(1)]);
  });

  it("makes a note and a text box taller for larger words, and lets one that only just held them follow back", () => {
    const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen";
    const fitted = heightFor("text", words, 200, 40, at(16));
    const doc = docOf(box({ kind: "text", w: 200, h: fitted, text: words }), box({ kind: "sticky", text: words }), box({ kind: "sticky", text: "Hi", h: 300 }), box({ h: 40, text: words }));
    const large = transact(doc, textSizeOps(doc, [id(1), id(2), id(3), id(4)], "large", at)).doc;
    const h = (d: Doc, n: number) => (d.get(id(n)) as BoxShape).h;
    expect(h(large, 1)).toBe(heightFor("text", words, 200, 40, at(24), 24));
    expect(h(large, 1)).toBeGreaterThan(fitted);
    expect(h(large, 2)).toBeGreaterThan(160);
    expect(h(large, 3)).toBe(300);
    // A rectangle is a label in a box of its own size: it stays.
    expect(h(large, 4)).toBe(40);
    const back = transact(large, textSizeOps(large, [id(1), id(2), id(3)], "normal", at)).doc;
    expect([h(back, 1), h(back, 2), h(back, 3)]).toEqual([fitted, heightFor("sticky", words, 160, 160, at(16)), 300]);
  });

  it("goes one step up or down, brings different sizes together first, and stops at the ends", () => {
    const doc = docOf(box(), box({ textSize: "large" }), box({ textSize: "small" }), box({ text: "" }));
    expect([sizeStep(doc, [id(1)], 1), sizeStep(doc, [id(1)], -1)]).toEqual(["large", "small"]);
    expect([sizeStep(doc, [id(1), id(3)], 1), sizeStep(doc, [id(1), id(2)], -1)]).toEqual(["normal", "normal"]);
    expect([sizeStep(doc, [id(2)], 1), sizeStep(doc, [id(3)], -1), sizeStep(doc, [id(4)], 1)]).toEqual([null, null, null]);
  });

  it("goes on to the next note and to the notes made from pasted lines", () => {
    const l = new Layout(docOf(box({ kind: "sticky", textSize: "large", text: "one\ntwo" })));
    const [next] = nextNoteOps(l, id(1), id(9)) ?? [];
    expect(next).toMatchObject({ op: "create", shape: { textSize: "large" } });
    let n = 20;
    const made = splitNoteOps(l, id(1), "one\ntwo", () => id(++n));
    expect(made?.ops.filter((o) => o.op === "create").map((o) => (o as { shape: BoxShape }).shape.textSize)).toEqual(["large"]);
  });

  it("says what happened", () => {
    expect(sizeWords(["Sticky note"], "large")).toBe("Text in Sticky note is large now.");
    expect(sizeWords(["a", "b"], "normal")).toBe("Text in 2 shapes is normal size now.");
  });
});

describe("a mind map", () => {
  const line = { ...connector(), from: { shape: id(1), side: "auto" }, to: { shape: id(2), side: "auto" } } as Shape;
  const doc = docOf(box({ kind: "pill", mind: { dir: "right" }, text: "Root", w: 80, h: 40 }), box({ mind: {}, x: 200, w: 80, h: 40, text: "Branch" }), line);
  const ctx = (d: Doc): MindCtx => ({ doc: d, tree: buildTree(d), nextId: () => id(99), measure: at(16) });
  it("sizes the nodes for their words and stays one list of updates, and typing keeps the size", () => {
    const ops = nodeTextSizeOps(ctx(doc), [id(1), id(2)], "large"), after = transact(doc, ops).doc;
    expect(new Set(ops.map((o) => o.id)).size).toBe(ops.length);
    const [root, branch] = [after.get(id(1)) as BoxShape, after.get(id(2)) as BoxShape];
    expect([root.textSize, branch.textSize]).toEqual(["large", "large"]);
    expect(root.w).toBeGreaterThan(80);
    expect(branch.x).toBeGreaterThan(root.x + root.w);
    const long = transact(after, textOps(ctx(after), id(2), "Branch")?.ops ?? []).doc.get(id(2)) as BoxShape;
    expect(long).toEqual(branch);
    expect(nodeTextSizeOps(ctx(doc), [id(7)], "large")).toEqual([]);
  });
});

describe("on the board", () => {
  it("draws each shape's words in its own size, on lines as far apart as that size wants", () => {
    const layout = new Layout(docOf(box({ text: "one\ntwo", textSize: "large" }), box({ x: 300, text: "one\ntwo", textSize: "small" }), box({ kind: "text", x: 600, text: "one\ntwo", textSize: "large" })));
    const { g, calls } = recorder();
    draw(g, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 1000, h: 600, dpr: 1 }, FIXED_PALETTE);
    const fonts = calls.filter((c) => c.op === "=font").map((c) => Number.parseInt(String(c.args[0]), 10));
    expect(fonts).toEqual([24, 12, 24]);
    const ys = calls.filter((c) => c.op === "fillText").map((c) => c.args[2] as number);
    expect([1, 3, 5].map((i) => (ys[i] ?? 0) - (ys[i - 1] ?? 0)).map((n) => Math.round(n * 10) / 10)).toEqual([31.2, 15.6, 31.2]);
  });
});

describe("the label of a line", () => {
  const line = (textSize?: "small" | "large") => connector({ to: { x: 400, y: 0 }, text: "yes", ...(textSize ? { textSize } : {}) });
  it("takes a size as one update and goes back to nothing, and a size this build does not know reads as Normal", () => {
    const doc = docOf(line()), large = transact(doc, textSizeOps(doc, [id(1)], "large", at)).doc;
    expect(large.get(id(1))).toEqual(line("large"));
    const odd = { ...line(), textSize: "enormous" } as unknown as Shape;
    expect([validShape(id(1), large.get(id(1))), validShape(id(1), odd), sizeOf(odd as BoxShape)]).toEqual([null, null, "normal"]);
    expect(transact(large, textSizeOps(large, [id(1)], "normal", at)).doc.get(id(1))).toEqual(line());
  });

  it("is drawn, exported and pressed at that size, on ground as tall as its words", () => {
    const layout = new Layout(docOf(line("large"))), { g, calls } = recorder();
    draw(g, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 1000, h: 600, dpr: 1 }, FIXED_PALETTE);
    // Once for the gap the line leaves at its words, once for the words: the same size, or the line would run into them.
    expect(new Set(calls.filter((c) => c.op === "=font").map((c) => Number.parseInt(String(c.args[0]), 10)))).toEqual(new Set([24]));
    expect(calls.filter((c) => c.op === "fillRect").map((c) => c.args[3])).toContain(24 * LINE);
    expect(exportSvg(layout.doc, { kind: "board" }, { palette: pal, text })).toMatch(/font-size="24"[^>]*>(<tspan[^>]*>)yes/);
    const width = (t: string) => t.length * 8, under = (l: Layout) => labelUnder(l, { x: 200, y: 14 }, 1, width);
    expect([under(layout), under(new Layout(docOf(line())))]).toEqual([id(1), null]);
    const b = layout.path(id(1))?.bounds;
    expect(b && b.y <= -12 * LINE && b.y + b.h >= 12 * LINE).toBe(true);
  });
});

describe("where the words are drawn", () => {
  const doc = docOf(box({ kind: "frame", x: 0, y: 0, w: 800, h: 600, text: "Page" }),
    box({ parent: { id: id(1), pos: "V" }, textSize: "large" }), box({ kind: "text", parent: { id: id(1), pos: "W" }, x: 200, textSize: "small" }), box({ parent: { id: id(1), pos: "X" }, x: 400 }));

  it("an SVG has each shape's words at its size", () => {
    const svg = exportSvg(doc, { kind: "board" }, { palette: pal, text }) ?? "";
    // The frame's name, then the shapes in order.
    expect([...svg.matchAll(/font-size="(\d+)"/g)].map((m) => Number(m[1]))).toEqual(expect.arrayContaining([24, 12, 16]));
    expect(svg).toMatch(/font-size="24"[^>]*>(<tspan[^>]*>)Words/);
  });

  it("a slide has them in the same proportion", () => {
    const deck = slideDeck(doc, [id(1)], "Deck", { palette: pal, text });
    const sizes = deck?.slides[0]?.items.flatMap((i) => (i.kind === "box" && i.text?.paragraphs === "Words" ? [i.text.size] : [])) ?? [];
    expect(sizes.map((n) => Math.round((n / (sizes[2] ?? 1)) * 100) / 100)).toEqual([1.5, 0.75, 1]);
  });

  it("the field typed in has the size too, its lines where the board draws them", () => {
    const s = editorStyle("sticky", "hi", { x: 0, y: 0, w: 160, h: 160 }, 160, { x: 0, y: 0, zoom: 2 }, at(24), 24);
    expect(s.fontSize).toBe(48);
    expect(s.paddingTop).toBeCloseTo((160 - 24 * LINE) / 2 * 2);
  });
});
