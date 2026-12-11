// The kind registry: one table holds what the app knows about each kind of shape, and the old tables are views of
// it. A kind this build does not know gets a name and a look instead of a crash.
import { expect, it } from "vitest";
import { defaultFillOf, isKnownKind, kindName } from "../src/kinds";
import { BOX_KINDS, DEFAULT_FILL, KIND_NAME } from "../src/model";
import { DEFAULT_SIZE } from "../src/tools";

it("keeps today's names, fills and sizes", () => {
  expect(BOX_KINDS).toEqual(["rect", "ellipse", "text", "frame", "diamond", "pill", "hexagon", "cylinder", "sticky"]);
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
