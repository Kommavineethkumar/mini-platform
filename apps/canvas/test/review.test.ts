// Review round (Labs): Inspect edits, the frame a pinned comment belongs to, and where comment markers sit.
import { describe, expect, it } from "vitest";
import { newThread, validNote, type Thread, type ThreadId, type ThreadView } from "../src/feedback";
import { buildTree, type Doc, type BoxShape as Shape, type ShapeId } from "../src/model";
import {
  LABS_REVIEW_ROUND, fieldValue, frameOf, frameTitle, layerName, numberPatch, patchOps, pinOf, pinTally, reviewRoundOn, shapeName, shared, textPatch,
  threadsAt, toRadians,
} from "../src/review";

const shape = (o: Partial<Shape> = {}): Shape => ({
  kind: "rect", parent: { id: "root", pos: "a0" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "accent", stroke: "accent", ...o,
});
const F = "c1:1" as ShapeId, R = "c1:2" as ShapeId, T = "c1:3" as ShapeId, LOOSE = "c1:4" as ShapeId, INNER = "c1:5" as ShapeId;
const doc: Doc = new Map<ShapeId, Shape>([
  [F, shape({ kind: "frame", w: 400, h: 300, fill: "neutral", stroke: "neutral" })],
  [R, shape({ parent: { id: F, pos: "a0" }, x: 10, y: 20 })],
  [T, shape({ kind: "text", text: "Good morning, Juniper\nsecond line", parent: { id: F, pos: "a1" }, fill: "none", stroke: "none" })],
  [LOOSE, shape({ x: 900 })],
  [INNER, shape({ kind: "frame", parent: { id: F, pos: "a2" } })],
]);
const ME = { id: "usr_me", name: "Me" };
const view = (id: string, value: Thread, o: Partial<ThreadView> = {}): ThreadView => ({ id: id as ThreadId, value, replies: [], orphan: false, ...o });

describe("Review round switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(reviewRoundOn(undefined)).toBe(false);
    expect(reviewRoundOn({})).toBe(false);
    expect(reviewRoundOn({ [LABS_REVIEW_ROUND]: "true" })).toBe(false);
    expect(reviewRoundOn({ [LABS_REVIEW_ROUND]: true })).toBe(true);
  });
});

describe("Inspect", () => {
  it("writes whole pixels, sizes of at least 1, and rotation typed in degrees", () => {
    expect(numberPatch("x", " 12.6 ")).toEqual({ patch: { x: 13 } });
    expect(numberPatch("y", "-40px")).toEqual({ patch: { y: -40 } });
    expect(numberPatch("w", "0")).toEqual({ problem: "A size is at least 1 pixel." });
    expect(numberPatch("h", "abc")).toEqual({ problem: "Type a number." });
    expect(numberPatch("x", "")).toEqual({ problem: "Type a number." });
    expect(numberPatch("x", "1e9")).toHaveProperty("problem");
    expect(numberPatch("w", "1e9")).toHaveProperty("problem");
    const r = numberPatch("rot", "90°");
    expect("patch" in r && r.patch.rot).toBeCloseTo(Math.PI / 2);
  });

  it("turns any rotation the short way round, and reads it back in degrees", () => {
    expect(toRadians(270)).toBeCloseTo(-Math.PI / 2);
    expect(toRadians(-180)).toBeCloseTo(Math.PI);
    expect(toRadians(720)).toBeCloseTo(0);
    expect(fieldValue(shape({ rot: Math.PI / 4 }), "rot")).toBe(45);
    expect(fieldValue(shape({ w: 120 }), "w")).toBe(120);
  });

  it("refuses text longer than a shape can hold", () => {
    expect(textPatch("hi")).toEqual({ patch: { text: "hi" } });
    expect(textPatch("x".repeat(4001))).toHaveProperty("problem");
  });

  it("shows a shared value, or mixed, for a selection", () => {
    expect(shared([], "fill")).toBeUndefined();
    expect(shared([shape(), shape()], "fill")).toBe("accent");
    expect(shared([shape(), shape({ fill: "ok" })], "fill")).toBe("mixed");
  });

  it("writes only the shapes and fields a patch changes", () => {
    expect(patchOps(doc, [R, T, "zz:9" as ShapeId], { fill: "accent" })).toEqual([{ op: "update", id: T, patch: { fill: "accent" } }]);
    expect(patchOps(doc, [R], { x: 10, y: 99 })).toEqual([{ op: "update", id: R, patch: { y: 99 } }]);
    expect(patchOps(doc, [R, R], { fill: "accent" })).toEqual([]);
  });

  it("names a shape the way a person would find it", () => {
    expect(shapeName(doc.get(T))).toBe("Text: Good morning, Juniper");
    expect(shapeName(doc.get(R))).toBe("Rectangle");
    expect(shapeName(shape({ kind: "text", text: "  " }))).toBe("Text");
    expect(shapeName(undefined)).toBe("a removed shape");
  });

  it("names a layer row by its kind, then a short snippet of its own words", () => {
    expect(layerName(shape({ kind: "sticky", text: "Ship the draft" }))).toBe("Sticky note: Ship the draft");
    expect(layerName(shape({ kind: "sticky", text: "Ask the whole team about the launch date" }))).toBe("Sticky note: Ask the whole team about…");
    expect(layerName(shape({ kind: "sticky", text: "Exactly twenty-four char" }))).toBe("Sticky note: Exactly twenty-four char");
    expect(layerName(shape({ kind: "frame", text: "Plan for spring" }))).toBe("Frame: Plan for spring");
    expect(layerName(shape({ kind: "text", text: "\n  Good   morning\nsecond" }))).toBe("Text: Good morning");
    expect(layerName(shape({ kind: "sticky" }))).toBe("Sticky note");
    expect(layerName(shape({ kind: "sticky", text: "  \n " }))).toBe("Sticky note");
    expect(layerName({ kind: "gizmo", text: "from a newer build" })).toBe("gizmo");
  });

  it("names a frame in Comments by its title, keeping the number when it is missing or shared", () => {
    expect(frameTitle(shape({ kind: "frame", text: "Plan for spring\nnotes" }), "Frame 1")).toBe("Plan for spring");
    expect(frameTitle(shape({ kind: "frame" }), "Frame 2")).toBe("Frame 2");
    expect(frameTitle(shape({ kind: "frame", text: "Plan" }), "Frame 2", true)).toBe("Plan (Frame 2)");
    expect(frameTitle(undefined, "a removed frame")).toBe("a removed frame");
    expect(frameTitle(shape({ kind: "sticky", text: "Not a frame" }), "Frame 3")).toBe("Frame 3");
  });
});

describe("comments pinned to a shape", () => {
  const tree = buildTree(doc);
  it("belong to the frame the shape sits in, or to the frame itself", () => {
    expect(frameOf(doc, tree, R)).toBe(F);
    expect(frameOf(doc, tree, F)).toBe(F);
    expect(frameOf(doc, tree, INNER)).toBe(INNER);
    expect(frameOf(doc, tree, LOOSE)).toBeNull();
    expect(frameOf(doc, tree, "zz:9" as ShapeId)).toBeNull();
  });

  it("keep the pinned shape in the thread, and old threads stay valid", () => {
    const pinned = newThread(F, ME, "Try a warmer greeting here", 5, T);
    expect(pinned.shape).toBe(T);
    expect(validNote("t:aaaaaaaaaaaa", pinned)).toBeNull();
    expect(newThread(F, ME, "On the frame", 5, F)).not.toHaveProperty("shape");
    expect(validNote("t:aaaaaaaaaaaa", newThread(F, ME, "Plain", 5))).toBeNull();
    expect(validNote("t:aaaaaaaaaaaa", { ...pinned, shape: "not an id" })).toBe("the pinned shape id is malformed");
  });

  it("put the marker on the pinned shape while it is there, else on the frame", () => {
    const exists = (id: ShapeId) => doc.has(id);
    const onText = view("t:aaaaaaaaaaaa", newThread(F, ME, "Warmer", 1, T));
    const onFrame = view("t:bbbbbbbbbbbb", { ...newThread(F, ME, "Spacing", 2), resolved: { by: ME, at: 3 } });
    const gone = view("t:cccccccccccc", newThread(F, ME, "On a deleted shape", 3, "zz:9" as ShapeId));
    const orphan = view("t:dddddddddddd", newThread("zz:8" as ShapeId, ME, "Frame removed", 4), { orphan: true });
    expect(pinOf(onText, exists)).toBe(T);
    expect(pinOf(gone, exists)).toBe(F);
    const t = pinTally([onText, onFrame, gone, orphan], exists);
    expect(Object.fromEntries(t)).toEqual({ [T]: { open: 1, total: 1 }, [F]: { open: 1, total: 2 } });
    expect(threadsAt([onText, onFrame, gone, orphan], T, exists).map((v) => v.id)).toEqual([onText.id]);
    expect(threadsAt([onText, onFrame, gone, orphan], F, exists).map((v) => v.id)).toEqual([onFrame.id, gone.id]);
  });

  it("keeps a pinned comment visible when a teammate moves its shape and removes the original frame", () => {
    const moved = view("t:eeeeeeeeeeee", newThread(F, ME, "Check this layout", 5, T), { orphan: true });
    const frameOnly = view("t:ffffffffffff", newThread(F, ME, "Original frame note", 6), { orphan: true });
    const pinnedDeleted = view("t:gggggggggggg", newThread(F, ME, "Removed with frame", 7, R), { orphan: true });
    const exists = (id: ShapeId) => id === T || id === INNER;
    const views = [moved, frameOnly, pinnedDeleted];

    expect(Object.fromEntries(pinTally(views, exists))).toEqual({ [T]: { open: 1, total: 1 } });
    expect(threadsAt(views, T, exists)).toEqual([moved]);
    expect(threadsAt(views, F, exists)).toEqual([]);
  });
});
