import { describe, expect, it } from "vitest";
import { buildTree, isConnector, validShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { FIRST_STARTERS, findStarters, starterById, starterDrawing, STARTER_GROUPS, STARTERS, starterOps, starterSize, type StarterId } from "../src/starters";
import { layWords } from "../src/wordLayout";
import { lettersWide, tableOf } from "../src/table";
import { textPx } from "../src/textLayout";
import { Layout } from "../src/spatial";
import { isBox } from "../src/model";

const ids = () => { let n = 0; return () => `t:${++n}` as ShapeId; };
const empty = (): { doc: Doc; tree: ReturnType<typeof buildTree> } => { const doc: Doc = new Map(); return { doc, tree: buildTree(doc) }; };

describe("starter layouts", () => {
  it("are named in plain words, without codenames, and each has a short line", () => {
    expect(FIRST_STARTERS.map((id) => starterById(id)?.label)).toEqual(["Brainstorm", "Look back", "Flow chart", "User journey"]);
    expect(new Set(STARTERS.map((s) => s.label)).size).toBe(STARTERS.length);
    for (const [g] of STARTER_GROUPS) expect(STARTERS.filter((s) => s.group === g).length, g).toBeGreaterThan(4);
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

  it("are found by their name first, by other words for them, and within a group", () => {
    const ids = (q: string, g?: (typeof STARTER_GROUPS)[number][0]) => findStarters(q, g).map((s) => s.id);
    expect(ids("roadmap")).toEqual(["roadmap"]);
    expect(ids("SWOT")).toEqual(["quadrants"]);
    expect(ids("five whys")).toEqual(["why"]);
    expect(ids("week")[0]).toBe("week");
    expect(ids("goals")[0]).toBe("goals");
    expect(ids("prioritise work")).toEqual(["priorities"]);
    expect(ids("table", "team")).toEqual(["standup", "log"]);
    expect(ids("", "research")).toHaveLength(STARTERS.filter((s) => s.group === "research").length);
    expect(ids("nothing like it")).toEqual([]);
  });

  for (const s of STARTERS) {
    it(`${s.label}: its words fit, and nothing stands on anything else by accident`, () => {
      const { doc, top } = starterDrawing(s.id), layout = new Layout(doc);
      for (const [id, shape] of doc) {
        if (!isBox(shape) || shape.kind === "frame") continue;
        if (shape.kind === "table") { expect(tableOf(shape), id).not.toBeNull(); continue; }
        if (!shape.text) continue;
        // Measured a little wide, so it holds on another device's letters.
        const px = textPx(shape), measure = Object.assign((t: string) => lettersWide(t, px), { as: () => (t: string) => lettersWide(t, px, true) });
        const laid = layWords(shape.kind, shape.text, shape.w, shape.h, null, measure as never, px);
        expect(laid.lines.length * px * 1.35, `${id} ${shape.text}`).toBeLessThanOrEqual(shape.h * (shape.kind === "diamond" ? 0.62 : shape.kind === "ellipse" ? 0.8 : 1));
      }
      // A note may lie on an area it belongs to, whole; two shapes never overlap in part.
      const boxes = top.filter((id) => isBox(doc.get(id))).map((id) => ({ id, r: layout.bounds(id) as { x: number; y: number; w: number; h: number } }));
      for (const a of boxes) for (const b of boxes) {
        if (a.id >= b.id) continue;
        const w = Math.min(a.r.x + a.r.w, b.r.x + b.r.w) - Math.max(a.r.x, b.r.x), h = Math.min(a.r.y + a.r.h, b.r.y + b.r.h) - Math.max(a.r.y, b.r.y);
        if (w <= 0 || h <= 0) continue;
        expect(Math.min(a.r.w * a.r.h, b.r.w * b.r.h) - w * h, `${JSON.stringify(doc.get(a.id))} on ${JSON.stringify(doc.get(b.id))}`).toBeLessThan(1);
      }
      // What a frame holds is inside it.
      for (const [, shape] of doc) {
        const f = isBox(shape) ? doc.get(shape.parent.id as ShapeId) : undefined;
        if (!isBox(shape) || !isBox(f)) continue;
        expect(shape.x >= 0 && shape.y >= 0 && shape.x + shape.w <= f.w && shape.y + shape.h <= f.h, `${s.id} ${shape.text ?? shape.kind}`).toBe(true);
      }
    });
  }
});
