// The board remembers the sketch (Trail, Labs; src/sketchKept.ts): a frame first marked as made into a Builder app keeps its parts
// as drawn (`sketched`, kinds and words only, page order, 1 to 40), never rewritten by later Updates, never carried by a copy, read
// strictly (a malformed one is none, and the frame stands). The made mark then says how the frame now compares with the sketch.
import { describe, expect, it } from "vitest";
import type { WorkScreen } from "@mini/sdk";
import { duplicateOps } from "../src/connectorOps";
import { keptLabel } from "../src/KeptLine";
import { madeInOps, withoutMadeIn } from "../src/madeIn";
import { emptyHistory, readSketched, record, SKETCHED_LIMITS, stepHistory, transact, validShape, type BoxShape as Shape, type Doc, type ShapeId, type SketchedPart } from "../src/model";
import { sketchInStepPlan } from "../src/screenSketch";
import { keptCompare, keptLine, keptSummary, sketchedOf } from "../src/sketchKept";
import { madeMarks, madePlan, sketchedFrom } from "../src/sketchMade";
import { Layout } from "../src/spatial";

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });
const F = "f:1" as ShapeId;
/** A screen drawn by hand: a title, a button, two fields, top to bottom. */
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  [F, shape({ kind: "frame", w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 20, y: 80, text: "Add" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 140, fill: "none", stroke: "neutral", text: "Name" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
]);
const SKETCH: SketchedPart[] = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "field", t: "Due date" }];
/** The frame marked as made, keeping its parts as drawn: one op, as Canvas writes it on `made`. */
const made = (doc: Doc = drawn()): Doc => transact(doc, madeInOps(doc, F, "Tally", 4000, sketchedFrom(doc, F))).doc;

describe("the kept sketch in the board's doc", () => {
  it("reads strictly: 1 to 40 parts, each exactly {k, t}, a known kind, one line of 1 to 60 characters", () => {
    expect(readSketched(SKETCH)).toEqual(SKETCH);
    expect(readSketched([{ k: "field", t: "x".repeat(60) }])).toEqual([{ k: "field", t: "x".repeat(60) }]);
    expect(readSketched(Array.from({ length: 40 }, () => ({ k: "button", t: "Go" })))).toHaveLength(40);
    for (const bad of [
      [], Array.from({ length: 41 }, () => ({ k: "button", t: "Go" })), [{ k: "button", t: "Go", by: "Asha" }], [{ k: "image", t: "Go" }],
      [{ k: "button", t: "" }], [{ k: "button", t: "x".repeat(61) }], [{ k: "button", t: " Go" }], [{ k: "button", t: "G\no" }],
      [{ k: "button" }], [{ k: "button", t: 7 }], [["button", "Go"]], [null], [...SKETCH, "Go"], { k: "button", t: "Go" }, "Go", null, undefined,
    ]) expect(readSketched(bad)).toBeUndefined();
  });

  it("a malformed one is read as none, and the rest of the frame stands; a line never carries it", () => {
    const bad = shape({ kind: "frame", madeIn: { app: "builder", name: "Tally", at: 1 }, sketched: [{ k: "image", t: "x" }] as never });
    expect(validShape("f:1", bad)).toBeNull();
    expect(sketchedOf(bad)).toBeUndefined();
    expect(keptCompare(new Map([[F, bad]]), F)).toBeNull();
    expect(sketchedOf(shape({ sketched: SKETCH }))).toBeUndefined();
    const line = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", sketched: SKETCH };
    expect(validShape("c:1", line)).toMatch(/connector has no sketched/);
  });

  it("is taken from the frame as drawn: page order, a dimmed part left out, at most 40 parts, words cut to 60", () => {
    expect(sketchedFrom(drawn(), F)).toEqual(SKETCH);
    const dim = new Map(drawn());
    dim.set("r:1" as ShapeId, { ...(dim.get("r:1" as ShapeId) as Shape), notInApp: { at: 1 } });
    expect(sketchedFrom(dim, F)).toEqual(SKETCH.filter((p) => p.t !== "Name"));
    const long = new Map<ShapeId, Shape>([[F, drawn().get(F) as Shape]]);
    for (let i = 0; i < 45; i++) long.set(`p:${i}` as ShapeId, shape({ parent: inF(`V${i}`), y: i * 50, text: `${i} ${"word ".repeat(20)}` }));
    const kept = sketchedFrom(long, F) ?? [];
    expect(kept).toHaveLength(SKETCHED_LIMITS.parts);
    expect(kept.every((p) => p.t.length <= 60 && p.t.endsWith("…"))).toBe(true);
    expect(readSketched(kept)).toEqual(kept);
    expect(sketchedFrom(new Map([[F, drawn().get(F) as Shape]]), F)).toBeUndefined();
  });
});

describe("kept once, with the first mark", () => {
  it("the first mark keeps it in the same op; a new name, or a frame already keeping one, never rewrites it", () => {
    expect(madeInOps(drawn(), F, "Tally", 4000, SKETCH)).toEqual([{ op: "update", id: F, patch: { madeIn: { app: "builder", name: "Tally", at: 4000 }, sketched: SKETCH } }]);
    const doc = made();
    expect(sketchedOf(doc.get(F))).toEqual(SKETCH);
    const other: SketchedPart[] = [{ k: "button", t: "Other" }];
    expect(madeInOps(doc, F, "Tally Pro", 5000, other)).toEqual([{ op: "update", id: F, patch: { madeIn: { app: "builder", name: "Tally Pro", at: 5000 } } }]);
    // Marked before this (no field): a later mark does not invent what was first drawn.
    const before = transact(drawn(), madeInOps(drawn(), F, "Tally", 4000)).doc;
    expect(madeInOps(before, F, "Tally Pro", 5000, other)[0]).toEqual({ op: "update", id: F, patch: { madeIn: { app: "builder", name: "Tally Pro", at: 5000 } } });
    // Parts that do not read are not kept.
    expect(madeInOps(drawn(), F, "Tally", 4000, [{ k: "button", t: "" }])).toEqual([{ op: "update", id: F, patch: { madeIn: { app: "builder", name: "Tally", at: 4000 } } }]);
  });

  it("is not overwritten by Update, and the board's Undo of an Update keeps it readable", () => {
    let doc = made();
    const plan = madePlan({ doc, board: "b|", book: [], records: [], made: { frame: "f:1", project: "p1", name: "Tally" }, now: 4000 });
    if (!plan.ok) throw new Error(plan.reason);
    let n = 0, rec = plan.record, history = emptyHistory();
    const update = (screen: WorkScreen, now: number) => {
      const l = new Layout(doc);
      const step = sketchInStepPlan({ doc, tree: l.tree, bounds: (id) => l.bounds(id), ids: ["f:1"], key: rec.key, record: rec, outline: { title: "Tally", groups: [] }, screen, nextId: () => `n:${++n}` as ShapeId, now });
      if (!step) throw new Error("no plan");
      expect(step.ops.some((op) => op.op === "update" && op.id === F && "sketched" in op.patch)).toBe(false);
      const t = transact(doc, step.ops);
      doc = t.doc; rec = step.record; history = record(history, t.inverse);
    };
    // The app dropped "Due date" and added "Export".
    update([{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }], 5000);
    expect(sketchedOf(doc.get(F))).toEqual(SKETCH);
    expect(keptCompare(doc, F)?.line).toBe("Keeps 3 of 4 sketched parts, adds 1");
    // Then it renamed "Add" to "Add item".
    update([{ k: "heading", t: "Tally" }, { k: "button", t: "Add item" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }], 6000);
    expect(sketchedOf(doc.get(F))).toEqual(SKETCH);
    // Undo the last Update: the sketch is still on the frame and reads as it did after the first.
    const back = stepHistory(history, doc, "undo");
    if (!back) throw new Error("no undo");
    expect(sketchedOf(back.doc.get(F))).toEqual(SKETCH);
    expect(keptCompare(back.doc, F)?.line).toBe("Keeps 3 of 4 sketched parts, adds 1");
    const first = stepHistory(back.history, back.doc, "undo");
    if (!first) throw new Error("no undo");
    expect(sketchedOf(first.doc.get(F))).toEqual(SKETCH);
    expect(keptCompare(first.doc, F)).toBeNull();
  });

  it("the Undo of the mark takes the kept sketch with it", () => {
    const t = transact(drawn(), madeInOps(drawn(), F, "Tally", 4000, SKETCH));
    const back = stepHistory(record(emptyHistory(), t.inverse), t.doc, "undo");
    expect(back?.doc.get(F)).toEqual(drawn().get(F));
    expect(madeMarks([], "b|", back?.doc ?? new Map())).toEqual([]);
  });

  it("a copy of the frame does not carry it", () => {
    const doc = made();
    expect("sketched" in withoutMadeIn(doc.get(F) as Shape)).toBe(false);
    let n = 0;
    const { ops } = duplicateOps(new Layout(doc), [F], () => `n:${++n}` as ShapeId);
    const copy = ops.find((op) => op.op === "create" && op.shape.kind === "frame");
    expect(copy?.op === "create" && ("sketched" in copy.shape || "madeIn" in copy.shape)).toBe(false);
  });
});

describe("what the mark says", () => {
  const dim = (doc: Doc, id: string): Doc => transact(doc, [{ op: "update", id: id as ShapeId, patch: { notInApp: { at: 1 } } }]).doc;
  const add = (doc: Doc, id: string, o: Partial<Shape>): Doc => transact(doc, [{ op: "create", id: id as ShapeId, shape: shape({ parent: inF(`Z${id}`), x: 20, ...o }) }]).doc;

  it("nothing while the frame shows exactly the sketch, or keeps none (made before this)", () => {
    expect(keptCompare(made(), F)).toBeNull();
    expect(keptCompare(transact(drawn(), madeInOps(drawn(), F, "Tally", 4000)).doc, F)).toBeNull();
    expect(keptCompare(drawn(), F)).toBeNull();
  });

  it("one line and one sentence about the Canvas frame, then the sketch rows and current additions", () => {
    // "Due date" is no longer in the app, "Add" reads "Sign in" now, and the app has a "Help" button the sketch never had.
    let doc = dim(made(), "r:2");
    doc = transact(doc, [{ op: "update", id: "b:1" as ShapeId, patch: { text: "Sign in" } }]).doc;
    doc = add(doc, "n:1", { y: 300, text: "Help" });
    const k = keptCompare(doc, F);
    expect(k?.counts).toEqual({ sketched: 4, same: 2, renamed: 1, missing: 1, added: 1 });
    expect(k?.line).toBe("Keeps 3 of 4 sketched parts, adds 1");
    expect(k?.summary).toBe("This frame keeps 3 of 4 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch.");
    expect(k?.sketch).toEqual([
      { state: "same", words: "Tally", meta: "Heading · In this frame" },
      { state: "renamed", words: "Sketch: Add · Frame: Sign in", meta: "Button · Other words in this frame" },
      { state: "same", words: "Name", meta: "Field · In this frame" },
      { state: "missing", words: "Due date", meta: "Field · Not in the current sketch" },
    ]);
    expect(k?.added).toEqual([{ state: "added", words: "Help", meta: "Button · Only in this frame" }]);
    expect(keptLabel({ line: "Keeps 3 of 4 sketched parts, adds 1" })).toBe("Keeps 3 of 4 sketched parts, adds 1, compare the saved sketch with this frame");
  });

  it("does not label a board-only annotation as a change in Builder", () => {
    const doc = add(made(), "annotation:1", { kind: "text", y: 300, text: "Reviewer annotation: check contrast" });
    const k = keptCompare(doc, F);
    expect(k?.added).toEqual([{ state: "added", words: "Reviewer annotation: check contrast", meta: "Heading · Only in this frame" }]);
    expect(k?.summary).toBe("This frame keeps all 4 sketched parts, and adds 1 part that isn't in the sketch.");
  });

  it("says the whole and the none plainly", () => {
    const c = (o: Partial<{ sketched: number; same: number; renamed: number; missing: number; added: number }>) => ({ sketched: 4, same: 0, renamed: 0, missing: 0, added: 0, ...o });
    expect(keptLine(c({ same: 3, renamed: 1 }))).toBe("Keeps all 4 sketched parts");
    expect(keptLine(c({ same: 4, added: 2 }))).toBe("Keeps all 4 sketched parts, adds 2");
    expect(keptLine(c({ missing: 4 }))).toBe("Keeps none of the 4 sketched parts");
    expect(keptLine(c({ sketched: 1, missing: 1 }))).toBe("Doesn't keep the sketched part");
    expect(keptLine(c({ sketched: 1, renamed: 1 }))).toBe("Keeps the sketched part");
    expect(keptSummary(c({ same: 3, renamed: 1 }))).toBe("This frame keeps all 4 sketched parts, 1 with other words.");
    expect(keptSummary(c({ missing: 4, added: 2 }))).toBe("This frame doesn't keep any of the 4 sketched parts, and adds 2 parts that aren't in the sketch.");
    // Every part dimmed: none kept.
    let doc = made();
    for (const id of ["t:1", "b:1", "r:1", "r:2"]) doc = dim(doc, id);
    expect(keptCompare(doc, F)?.line).toBe("Keeps none of the 4 sketched parts");
  });
});
