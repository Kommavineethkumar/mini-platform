import { describe, expect, it } from "vitest";
import { buildTree, isConnector, validShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { STARTERS, starterOps, starterSize, type StarterId } from "../src/starters";

const ids = () => { let n = 0; return () => `t:${++n}` as ShapeId; };
const empty = (): { doc: Doc; tree: ReturnType<typeof buildTree> } => { const doc: Doc = new Map(); return { doc, tree: buildTree(doc) }; };

describe("starter layouts", () => {
  it("are named in plain words, without codenames, and each has a short line", () => {
    expect(STARTERS.map((s) => s.label)).toEqual(["Brainstorm", "Look back", "Flow chart", "User journey"]);
    for (const s of STARTERS) { expect(s.blurb.length).toBeGreaterThan(0); expect(s.label).not.toMatch(/[!_]/); }
  });

  it("are still found by the names they had before", () => {
    for (const [old, id] of [["retro", "retro"], ["flow", "flow"]]) {
      expect(STARTERS.find((s) => s.id === id)?.keywords, old).toContain(old);
    }
  });

  for (const s of STARTERS) {
    it(`${s.label}: only valid creates, frames before what they hold, centred on the anchor`, () => {
      const { doc, tree } = empty();
      const out = starterOps(s.id as StarterId, { doc, tree, anchor: { x: 500, y: 300 }, nextId: ids() });
      expect(out.ops.length).toBe(starterSize(s.id));
      const made = new Map<ShapeId, Shape>();
      for (const op of out.ops) {
        expect(op.op).toBe("create");
        if (op.op !== "create") continue;
        expect(validShape(op.id, op.shape), `${op.id} ${JSON.stringify(op.shape)}`).toBeNull();
        const parent = op.shape.parent.id;
        if (parent !== "root") expect(made.get(parent)?.kind, "the frame comes first").toBe("frame");
        made.set(op.id, op.shape);
      }
      // Connectors join shapes of the same layout.
      for (const sh of made.values()) if (isConnector(sh)) for (const end of [sh.from, sh.to]) expect("shape" in end && made.has(end.shape)).toBe(true);
      // The top-level shapes are what gets selected; the layout's middle is the anchor.
      expect(out.top.length).toBeGreaterThan(0);
      for (const id of out.top) expect(made.get(id)?.parent.id).toBe("root");
      expect(out.bounds.x + out.bounds.w / 2).toBeCloseTo(500, -1);
      expect(out.bounds.y + out.bounds.h / 2).toBeCloseTo(300, -1);
    });
  }

  it("goes in front of what the board already holds", () => {
    const doc = new Map<ShapeId, Shape>([["a:1", { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent" }]]);
    const out = starterOps("brainstorm", { doc, tree: buildTree(doc), anchor: { x: 0, y: 0 }, nextId: ids() });
    for (const op of out.ops) if (op.op === "create" && op.shape.parent.id === "root") expect(op.shape.parent.pos > "V").toBe(true);
  });
});
