// The kind registry: one table holds what the app knows about each kind of shape, and the old tables are views of
// it. A kind this build does not know gets a name and a look instead of a crash.
import { expect, it } from "vitest";
import { TOOL_ENTRIES, defaultFillOf, isKnownKind, kindName } from "../src/kinds";
import { BOX_KINDS, DEFAULT_FILL, KIND_NAME } from "../src/model";
import { OUTLINES } from "../src/render";
import { DEFAULT_SIZE } from "../src/tools";

it("keeps today's names, fills and sizes", () => {
  expect(BOX_KINDS.slice(0, 10)).toEqual(["rect", "ellipse", "text", "frame", "diamond", "pill", "hexagon", "cylinder", "sticky", "table"]);
  expect(KIND_NAME.sticky).toBe("Sticky note");
  expect(KIND_NAME.connector).toBe("Connector");
  expect(DEFAULT_FILL.sticky).toEqual({ fill: "progress", stroke: "none" });
  expect(DEFAULT_SIZE.frame).toEqual({ w: 400, h: 300 });
});

it("falls back for a kind this build does not know", () => {
  expect(kindName("sparkle")).toBe("sparkle");
  expect(defaultFillOf("sparkle")).toEqual({ fill: "accent", stroke: "accent" });
});

it("treats Object.prototype names as unknown", () => {
  for (const k of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    expect(isKnownKind(k)).toBe(false);
    expect(kindName(k)).toBe(k);
    expect(defaultFillOf(k)).toEqual({ fill: "accent", stroke: "accent" });
  }
});

it("TOOL_ENTRIES is today's toolbar", () => {
  expect(TOOL_ENTRIES.map((t) => `${t.value}:${t.label}:${t.key}`)).toEqual([
    "select:Select:v", "rect:Rectangle:r", "ellipse:Ellipse:o", "text:Text:t", "frame:Frame:f", "diamond:Diamond:d", "pill:Pill:p",
    "hexagon:Hexagon:h", "cylinder:Cylinder:y", "sticky:Sticky note:s", "table:Table:g", "connector:Connector:l", "pen:Pen:b", "highlighter:Highlighter:m", "eraser:Eraser:x",
  ]);
});

it("has one outline per registered kind and none for prototype names", () => {
  expect(Object.keys(OUTLINES).sort()).toEqual([...BOX_KINDS].sort());
  for (const k of ["constructor", "toString", "__proto__"]) expect(Object.hasOwn(OUTLINES, k)).toBe(false);
});
