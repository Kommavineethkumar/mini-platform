import { describe, expect, it } from "vitest";
import { inkMarkup } from "../../src/ink/paint";
import { inkCursor } from "../../src/ink/InkTray";
import { colourOps } from "../../src/recolour";
import { lookPatch } from "../../src/borrow";
import { holdsWords, isOutlined, validShape, type ShapeId } from "../../src/model";
import type { Palette } from "../../src/render";
import { drawingAt } from "./made";

const fills = Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((f, i) => [f, { fill: `#00000${i}`, stroke: `#11111${i}` }]));
const pal = { ground: "#ffffff", ink: "#222222", muted: "#888888", accent: "#0000ff", fills, font: "sans", peers: [] } as unknown as Palette;
const line = [{ x: 0, y: 0 }, { x: 30, y: 30 }, { x: 90, y: 0 }], at = { x: 0, y: 0, w: 90, h: 30 };

describe("a drawing", () => {
  it("is a shape like any other: it reads, recolours by its line, takes a look, and has no words or outline to change", () => {
    const s = drawingAt(line, { stroke: "ok" });
    expect(validShape("c:1", JSON.parse(JSON.stringify(s)))).toBeNull();
    expect(colourOps(new Map([["a" as ShapeId, s]]), ["a" as ShapeId], "danger")).toEqual([{ op: "update", id: "a", patch: { stroke: "danger" } }]);
    expect(lookPatch(s, { from: "box", fill: "private", stroke: "private" } as never)).toEqual({ stroke: "private" });
    expect(holdsWords(s) || isOutlined(s)).toBe(false);
  });
  it("is written to SVG as its line, in the ink words are in when it has no colour of its own", () => {
    const [pen] = inkMarkup(drawingAt(line), at, pal);
    expect(pen).toMatch(/^<path d="M[^"]*C[^"]*" fill="none" stroke="#222222" stroke-width="4" stroke-linecap="round"/);
  });
  it("is see-through and behind words when a highlighter drew it, in the light theme and the dark", () => {
    const s = drawingAt(line, { marker: true, nib: 20, stroke: "ok" });
    expect(inkMarkup(s, at, pal)[0]).toMatch(/stroke="#111112".*opacity="0.36" style="mix-blend-mode:multiply"/);
    expect(inkMarkup(s, at, { ...pal, dark: true })[0]).toContain("mix-blend-mode:screen");
  });
  it("is filled, as wide as it was pressed, when a pen that feels it drew it", () => {
    const [d] = inkMarkup(drawingAt(line.map((p, i) => ({ ...p, p: i / 2 }))), at, pal);
    expect(d).toMatch(/A.*Z" fill="#222222"\/>$/);
  });
  it("draws nothing in a file when it does not read", () => {
    expect(inkMarkup({ ...drawingAt(line), ink: { v: 9 } }, at, pal)).toEqual([]);
  });
  it("shows a pointer as wide as the ink, and the browser's own past what it allows", () => {
    expect(inkCursor("pen", 8, "#f00", "#fff", "#000")).toMatch(/^url\("data:image\/svg\+xml,.*"\) 7 7, crosshair$/);
    expect(inkCursor("highlighter", 300, "#f00", "#fff", "#000")).toBeNull();
    expect(inkCursor("select", 8, "#f00", "#fff", "#000")).toBeNull();
  });
});
