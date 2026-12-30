// Hebrew and Arabic on a board: a full stop stands at the left end of its line, where the words end, on the board, in the field and in an
// SVG. The words stay at the side they were given.
import { describe, expect, it } from "vitest";
import { exportSvg } from "../src/exportSvg";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { marksFor } from "../src/wordStyle";
import { caretAt } from "../src/textFit";
import { runsLeftward } from "../src/textLayout";
import { layWords } from "../src/wordLayout";
import { FIXED_MEASURE, FIXED_PALETTE, connector, rect, sceneOf } from "./fixtures/boards";

const ARABIC = "مرحبا بالعالم.", HEBREW = "שלום, עולם!";
const A = "me1:1" as ShapeId, B = "me1:2" as ShapeId;
const svg = (shapes: [ShapeId, Shape][]) => exportSvg(new Map(shapes), { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE, background: false }) ?? "";
/** The `<text>` that holds these words. */
const tag = (out: string, words: string) => out.split("<text").slice(1).find((t) => t.includes(words))?.split(">")[0] ?? "";

it("tells the way words run by their first letter", () => {
  for (const t of [ARABIC, HEBREW, "123 שלום", "(مرحبا) hello", "\n«سلام»"]) expect(runsLeftward(t), t).toBe(true);
  for (const t of ["", "Hello مرحبا", "123", "日本語 مرحبا", "नमस्ते", "😀"]) expect(runsLeftward(t), t).toBe(false);
});

/** What was written, with the way it ran and the side it stood at. */
function written(s: BoxShape) {
  const said: { text: string; way: string; align: string; x: number }[] = [], kept: [string, string][] = [];
  let way = "ltr", align = "start";
  const g = new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => k === "measureText" ? (t: string) => ({ width: t.length * 8 }) : k === "save" ? () => { kept.push([way, align]); } : k === "restore" ? () => { [way, align] = kept.pop() ?? ["ltr", "start"]; }
      : k === "fillText" ? (text: string, x: number) => { said.push({ text, way, align, x }); } : () => undefined,
    set: (_t, k, v) => { if (k === "direction") way = v as string; if (k === "textAlign") align = v as string; return true; },
  }) as unknown as CanvasRenderingContext2D;
  draw(g, sceneOf(new Layout(new Map([[A, s]]))), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 600, dpr: 1 }, FIXED_PALETTE);
  return said;
}

describe("on the board and in an SVG", () => {
  it("a label, a text box, a styled one and a line's label run their own way", () => {
    const bold = (t: string) => { const textMarks = marksFor(t, new Array<string>(t.length).fill("b")); return textMarks ? { textMarks } : {}; };
    const shapes: [string, Partial<BoxShape>][] = [["label", {}], ["text box", { kind: "text", fill: "none", stroke: "none" }], ["styled", bold(ARABIC)], ["frame", { kind: "frame", w: 300 }]];
    for (const [name, o] of shapes) for (const text of name === "styled" ? [ARABIC] : [ARABIC, HEBREW]) {
      expect(written(rect({ w: 300, text, ...o })), name).toMatchObject([{ text, way: "rtl" }]);
      expect(written(rect({ ...o, w: 300, text: "Hello.", textMarks: undefined })), name).toMatchObject([{ text: "Hello.", way: "ltr" }]);
      const out = svg([[A, rect({ w: 300, text, ...o })]]);
      expect(tag(out, text), name).toContain('direction="rtl"');
      expect(svg([[A, rect({ ...o, w: 300, text: "Hello.", textMarks: undefined })]]), name).not.toContain("direction=");
    }
    const joined = svg([[A, rect()], [B, rect({ x: 400 })], ["me1:3" as ShapeId, connector({ from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" }, text: HEBREW })]]);
    expect(tag(joined, HEBREW)).toContain('direction="rtl"');
  });

  it("words at the left of their box stay at its left", () => {
    const [line] = written(rect({ kind: "text", w: 300, text: ARABIC }));
    expect(line).toMatchObject({ align: "left", x: 0 });
    // In an SVG the left end of such a line is its end.
    expect(tag(svg([[A, rect({ kind: "text", w: 300, text: ARABIC })]]), ARABIC)).toContain('text-anchor="end"');
  });
});

it("puts the first of several looks at the right end of the line", () => {
  const text = "שלום עולם", look = { chars: [..."bbbb-----"].map((c) => (c === "b" ? "b" : "")) };
  const [line] = layWords("text", text, 400, 40, look, (t) => t.length * 10, 16).lines;
  const [first, second] = line?.segs ?? [];
  expect(first?.text).toBe("שלום");
  expect(second && first && second.x + second.w).toBeCloseTo(first?.x ?? -1, 5);
  expect(second?.x).toBeCloseTo(line?.x ?? -1, 5);
});

it("a press at the right end of a line puts the caret before its first letter", () => {
  const measure = (t: string) => t.length * 10;
  expect(caretAt("text", ARABIC, 400, 40, measure, { x: ARABIC.length * 10, y: 5 })).toBe(0);
  expect(caretAt("text", ARABIC, 400, 40, measure, { x: 0, y: 5 })).toBe(ARABIC.length);
  expect(caretAt("text", "Hello.", 400, 40, measure, { x: 0, y: 5 })).toBe(0);
});
