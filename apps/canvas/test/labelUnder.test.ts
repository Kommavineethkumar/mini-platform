// Which line's label a press takes hold of.
import { describe, expect, it } from "vitest";
import type { Shape, ShapeId } from "../src/model";
import { Layout, labelUnder } from "../src/spatial";
import { step, type Ctx, type Mode } from "../src/tools";
import { connector, rect } from "./fixtures/boards";

const L = "l:1" as ShapeId, R = "r:1" as ShapeId;
const width = (t: string) => t.length * 8;
const board = (line: Partial<Shape> = {}, over?: Shape) => {
  const doc = new Map<ShapeId, Shape>([[L, connector({ to: { x: 400, y: 0 }, text: "yes", ...line } as never)]]);
  if (over) doc.set(R, over);
  const l = new Layout();
  l.update(doc);
  return l;
};

describe("the label under the pointer", () => {
  it("is found over its words, beyond the thin line itself, where it stands", () => {
    expect(labelUnder(board(), { x: 205, y: 8 }, 1, width)).toBe(L);
    expect(labelUnder(board(), { x: 205, y: 14 }, 1, width)).toBeNull();
    expect(labelUnder(board(), { x: 230, y: 0 }, 1, width)).toBeNull();
    expect(labelUnder(board({ labelAt: 0.25 } as Partial<Shape>), { x: 100, y: 8 }, 1, width)).toBe(L);
  });

  it("is left alone when it is locked, not drawn, or under another shape", () => {
    expect(labelUnder(board({ locked: true } as Partial<Shape>), { x: 200, y: 0 }, 1, width)).toBeNull();
    expect(labelUnder(board({ text: "" } as Partial<Shape>), { x: 200, y: 0 }, 1, width)).toBeNull();
    expect(labelUnder(board(), { x: 200, y: 0 }, 0.1, width)).toBeNull();
    expect(labelUnder(board({}, rect({ x: 150, y: -50, parent: { id: "root", pos: "Z" } })), { x: 200, y: 0 }, 1, width)).toBeNull();
    expect(labelUnder(board({}, rect({ x: 150, y: -50, parent: { id: "root", pos: "A" } })), { x: 200, y: 0 }, 1, width)).toBe(L);
  });

  it("stays with a drag of the whole selection when more is selected, or with Shift", () => {
    const ctx: Ctx = { tool: "select", selection: [L, R], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false, rectOf: () => undefined, within: () => [] };
    const down = (c: Partial<Ctx>, shift = false): Mode => step({ kind: "idle" }, { type: "down", at: { x: 200, y: 0 }, screen: { x: 200, y: 0 }, hit: L, handle: null, shift, pan: false, label: { id: L, mid: { x: 200, y: 0 } } }, { ...ctx, ...c }).mode;
    expect(down({}).kind).toBe("dragging");
    expect(down({ selection: [] }, true).kind).toBe("dragging");
    expect(down({ selection: [R] }).kind).toBe("labelling");
    expect(down({ selection: [], readOnly: true }).kind).toBe("idle");
  });
});
