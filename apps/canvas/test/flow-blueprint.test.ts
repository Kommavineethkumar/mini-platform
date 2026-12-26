import { describe, expect, it } from "vitest";
import { extractFlowBlueprint } from "../src/flowBlueprint";
import { toBuilder } from "../src/handoff";
import { buildTree, isBox, type BoxShape, type Connector, type Doc, type Rect, type Shape, type ShapeId } from "../src/model";

function box(id: ShapeId, x: number, y: number, text: string, kind: BoxShape["kind"] = "rect", extra: Partial<BoxShape> = {}): [ShapeId, BoxShape] {
  return [
    id,
    {
      kind,
      parent: { id: "root", pos: id },
      x,
      y,
      w: 160,
      h: 80,
      rot: 0,
      fill: "neutral",
      stroke: "neutral",
      text,
      ...extra,
    },
  ];
}

function arrow(id: ShapeId, from: ShapeId, to: ShapeId, text?: string, hidden?: boolean): [ShapeId, Connector] {
  return [
    id,
    {
      kind: "connector",
      parent: { id: "root", pos: id },
      from: { shape: from, side: "right" },
      to: { shape: to, side: "left" },
      route: "elbow",
      fromHead: "none",
      toHead: "arrow",
      stroke: "neutral",
      ...(text ? { text } : {}),
      ...(hidden ? { hidden } : {}),
    },
  ];
}

function sourceOf(entries: [ShapeId, Shape][]) {
  const doc: Doc = new Map(entries);
  const tree = buildTree(doc);
  const bounds = (id: ShapeId): Rect | undefined => {
    const s = doc.get(id);
    if (!isBox(s)) return undefined;
    return { x: s.x, y: s.y, w: s.w, h: s.h };
  };
  return { doc, tree, bounds };
}

describe("extractFlowBlueprint", () => {
  it("returns null for unconnected sticky notes so plain hand-offs stay untouched", () => {
    const src = sourceOf([
      box("a:1", 0, 0, "Idea one", "sticky"),
      box("a:2", 240, 0, "Idea two", "sticky"),
    ]);
    expect(extractFlowBlueprint(src, ["a:1", "a:2"], "Notes")).toBeNull();
  });

  it("extracts topological stages, diamond choice controls, and stop points", () => {
    const src = sourceOf([
      // Placed out of x order so topological order must follow arrows rather than coordinates.
      box("a:1", 600, 0, "Gather notes"),
      box("a:2", 300, 0, "Draft plan"),
      box("a:3", 450, 120, "Rollout speed?", "diamond"),
      box("a:4", 100, 0, "Publish"),
      arrow("c:1", "a:1", "a:2"),
      arrow("c:2", "a:2", "a:3"),
      arrow("c:3", "a:3", "a:4", "Canary"),
      arrow("c:4", "a:3", "a:4", "Full"),
    ]);

    const bp = extractFlowBlueprint(src, ["a:1", "a:2", "a:3", "a:4"], "Release flow");
    expect(bp).not.toBeNull();
    expect(bp?.source).toBe("canvas");
    expect(bp?.title).toBe("Release flow");
    expect(bp?.stages).toEqual([
      { label: "Gather notes" },
      { label: "Draft plan", stop: true },
      { label: "Publish" },
    ]);
    expect(bp?.controls).toEqual([
      { label: "Rollout speed", kind: "choice", options: ["Canary", "Full"], start: "Canary" },
    ]);
  });

  it("turns a diamond without labeled branches into a toggle control and skips hidden shapes", () => {
    const src = sourceOf([
      box("a:1", 0, 0, "Check build"),
      box("a:2", 200, 0, "Notify team?", "diamond"),
      box("a:3", 400, 0, "Ship release"),
      box("a:4", 600, 0, "Hidden secret", "rect", { hidden: true }),
      arrow("c:1", "a:1", "a:2"),
      arrow("c:2", "a:2", "a:3"),
      arrow("c:3", "a:3", "a:4"),
    ]);

    const bp = extractFlowBlueprint(src, ["a:1", "a:2", "a:3", "a:4"], "Deploy");
    expect(bp?.stages).toEqual([
      { label: "Check build", stop: true },
      { label: "Ship release" },
    ]);
    expect(bp?.controls).toEqual([{ label: "Notify team", kind: "toggle", start: true }]);
  });

  it("breaks cycles deterministically by reading order and omits blueprint in toBuilder when null", () => {
    const src = sourceOf([
      box("a:1", 0, 0, "Draft"),
      box("a:2", 240, 0, "Review"),
      arrow("c:1", "a:1", "a:2"),
      arrow("c:2", "a:2", "a:1"),
    ]);
    const bp = extractFlowBlueprint(src, ["a:1", "a:2"], "Loop");
    expect(bp?.stages).toEqual([{ label: "Draft" }, { label: "Review" }]);

    const without = toBuilder({ title: "Plain", items: ["One"] }, "abcd1234", 1000, null);
    expect("blueprint" in without.handoff).toBe(false);

    const withBp = toBuilder({ title: "Loop", items: ["Draft", "Review"] }, "abcd1234", 1000, null, null, null, bp);
    expect(withBp.handoff.blueprint).toEqual(bp);
  });
});
