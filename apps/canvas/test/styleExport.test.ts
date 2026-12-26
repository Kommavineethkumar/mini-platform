// A style in what leaves the board: the SVG draws the curve, the marks, the dashes and the shadow the board draws, the slides have the
// nearest thing PowerPoint has, a diagram's text says the ends it has words for, and a kept file from before there were styles is not old.
import { describe, expect, it } from "vitest";
import { exportSvg, type SvgOptions } from "../src/exportSvg";
import { slideDeck } from "../src/exportSlides";
import { framePrint } from "../src/frameStands";
import { boardToGraph } from "../src/graphBoard";
import { buildTree, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import { drawnOf } from "../src/saveFiles";
import { Layout } from "../src/spatial";

const id = (n: number) => `a:${n}` as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent", ...o });
const line = (o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "k" }, from: { shape: id(1), side: "right" }, to: { shape: id(2), side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", ...o });
const pair = { fill: "#aabbcc", stroke: "#112233" };
const palette: Palette = { ground: "#ffffff", ink: "#000000", muted: "#777777", accent: "#112233", sel: "#eeeeee", font: "sans-serif", shadow: "#14141680", peers: [], fills: { neutral: pair, accent: pair, ok: pair, progress: pair, danger: pair, private: pair, none: { fill: "", stroke: "" } } };
const text = { width: (t: string, px: number) => t.length * px * 0.5, ascent: 0.9, descent: 0.2 };
const opts: SvgOptions = { palette, text };
const docOf = (a: Partial<BoxShape>, c: Partial<Connector>): Doc => new Map<ShapeId, Shape>([[id(1), box(a)], [id(2), box({ x: 300, y: 200 })], [id(3), line(c)]]);
const svg = (a: Partial<BoxShape>, c: Partial<Connector> = {}) => exportSvg(docOf(a, c), { kind: "board" }, opts) ?? "";

describe("SVG", () => {
  it("writes a curve as a curve, dots as round dashes, and a hollow end filled with the ground", () => {
    const out = svg({}, { curve: true, line: "dashed", dash: "dotted", weight: "heavy", toMark: "hollow", fromHead: "arrow", fromMark: "dot" });
    expect(out).toMatch(/<path d="M [\d. ,-]+C [\d. ,-]+" fill="none" stroke="#112233" stroke-width="5" stroke-dasharray="0.01 12" stroke-linejoin="round" stroke-linecap="round"\/>/);
    expect(out).toMatch(/<circle [^>]*fill="#112233"\/>/);
    expect(out).toMatch(/<polygon points="300,230 [^"]*" fill="#ffffff" stroke="#112233" stroke-width="5"/);
  });
  it("writes a shape's outline, corners and see-through fill, and a shadow only round it", () => {
    const out = svg({ weight: "thick", dash: "dashed", corners: "soft", shadow: true, sheer: true, fill: "neutral" });
    expect(out).toContain('<rect x="0" y="0" width="100" height="60" rx="10" fill="#aabbcc" fill-opacity="0.5" stroke="#112233" stroke-width="3" stroke-dasharray="12 9"/>');
    expect(out).toMatch(/<filter id="shadow1"[^>]*>.*operator="out".*flood-color="#141416"\/>/);
    expect(out).toContain('fill="#141416" opacity="0.502" filter="url(#shadow1)"/>');
    expect(out).not.toMatch(/#000|flood-opacity|rgba/);
    expect(svg({})).not.toContain("filter");
  });
});

it("puts a style on a slide as PowerPoint has it, and a bar as a line of its own", () => {
  const frame = box({ kind: "frame", w: 500, h: 400, text: "One" }), at = { id: id(9), pos: "V" };
  const doc: Doc = new Map<ShapeId, Shape>([[id(9), frame], [id(1), box({ parent: at, dash: "dotted", weight: "thick", corners: "soft", shadow: true })], [id(2), box({ parent: at, x: 300, y: 200 })], [id(3), line({ parent: at, curve: true, toMark: "diamond", fromHead: "arrow", fromMark: "bar", line: "dashed" })]]);
  const items = slideDeck(doc, [id(9)], "Deck", { palette, text })?.slides[0]?.items ?? [];
  expect(items.find((i) => i.kind === "box" && i.round)).toMatchObject({ dash: "dotted", shadow: true });
  const lines = items.filter((i) => i.kind === "line");
  expect(lines[0]).toMatchObject({ dashed: "dashed", end: "diamond", start: false });
  expect(lines).toHaveLength(2);
});

it("keeps a shadow on a slide from showing through a fill that is a wash, and leaves a see-through one as it was chosen", () => {
  const at = { id: id(9), pos: "V" }, wash = { ...palette, fills: { ...palette.fills, ok: { fill: "#1785421a", stroke: "#178542" } } } as Palette;
  const fillOf = (o: Partial<BoxShape>) => slideDeck(new Map<ShapeId, Shape>([[id(9), box({ kind: "frame", w: 500, h: 400 })], [id(1), box({ parent: at, fill: "ok", ...o })]]), [id(9)], "Deck", { palette: wash, text })?.slides[0]?.items.flatMap((i) => (i.kind === "box" ? [i.fill] : []))[0];
  expect(fillOf({ shadow: true })).toMatch(/^#[0-9a-f]{6}$/i);
  expect(fillOf({ shadow: true, sheer: true })).toBe("#1785421a");
  expect(fillOf({})).toBe("#1785421a");
});

it("says a dot and a cross in a diagram's text, and any other end as an arrow", () => {
  const edge = (c: Partial<Connector>) => boardToGraph(docOf({}, c), buildTree(docOf({}, c)), [id(1), id(2), id(3)]).graph.edges[0];
  expect(edge({ toMark: "dot", fromHead: "arrow", fromMark: "cross" })).toMatchObject({ head: "circle", tail: "cross" });
  expect(edge({ toMark: "diamond", curve: true })).not.toHaveProperty("head");
});

it("changes what a kept file or a frame's print stands for only when there is a style", () => {
  const print = (a: Partial<BoxShape>, c: Partial<Connector> = {}) => drawnOf(new Layout(docOf(a, c)), { kind: "board" }, "picture");
  expect(print({}, { curve: true })).not.toBe(print({}));
  expect(print({ shadow: true })).not.toBe(print({}));
  const inFrame = (o: Partial<BoxShape>) => { const d: Doc = new Map<ShapeId, Shape>([[id(9), box({ kind: "frame" })], [id(1), box({ parent: { id: id(9), pos: "V" }, ...o })]]); return framePrint(d, buildTree(d).children, id(9)); };
  expect(inFrame({ corners: "soft" })).not.toBe(inFrame({}));
});
