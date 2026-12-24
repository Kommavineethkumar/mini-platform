// Where a frame stands (frameStands.ts): what is kept, when a frame counts as changed since, the words, and the room beside its name.
import { expect, it } from "vitest";
import {
  changedSince, didWords, framePrint, groupStates, markFits, markSpot, nameLimit, shownWords, stateProblem, stateSentence, MARK_MIN_WIDTH,
  type FrameState, type FrameStateValue, type ShownState,
} from "../src/frameStands";
import type { Doc, Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const F = "abc:1" as ShapeId, value = (over: object = {}): FrameStateValue => ({ kind: "frame-state", state: "ready", by: { id: "usr_asha", name: "Asha" }, at: 5, print: "1:abc", ...over }) as FrameStateValue;
const box = (over: object = {}): Shape => ({ kind: "rect", parent: { id: F, pos: "V" }, x: 10, y: 10, w: 40, h: 20, rot: 0, fill: "none", stroke: "accent", text: "Sign in", ...over }) as unknown as Shape;
const frame = (over: object = {}): Shape => box({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 400, h: 300, text: "Login", ...over });
const print = (shapes: Record<string, Shape>) => {
  const doc = new Map(Object.entries(shapes)) as unknown as Doc, children = new Map<ShapeId | "root", ShapeId[]>();
  for (const [id, s] of doc) children.set(s.parent.id as ShapeId, [...(children.get(s.parent.id as ShapeId) ?? []), id]);
  return framePrint(doc, children, F);
};

it("keeps a state only when it is whole, and refuses anything else", () => {
  expect(stateProblem(F, value())).toBeNull();
  expect(stateProblem(F, value({ print: undefined }))).toBeNull();
  // A newer Canvas may keep more on it.
  expect(stateProblem(F, value({ note: "x" }))).toBeNull();
  for (const bad of [null, "ready", [], value({ kind: "task" }), value({ state: "shipped" }), value({ by: null }), value({ by: { id: "", name: "" } }), value({ by: { id: "u", name: "x".repeat(121) } }), value({ at: "now" }), value({ at: Infinity }), value({ print: "" }), value({ print: "x".repeat(41) })]) {
    expect(stateProblem(F, bad), JSON.stringify(bad)).not.toBeNull();
  }
  expect(stateProblem("not a shape", value())).not.toBeNull();
});

it("sees what is in a frame, at any depth, and not where the frame stands or what apps keep on it", () => {
  const was = print({ [F]: frame(), "abc:2": box(), "abc:3": box({ parent: { id: "abc:2", pos: "V" } }) });
  expect(was).toMatch(/^1:[0-9a-z]+$/);
  const again = (over: object) => print({ "abc:3": box({ parent: { id: "abc:2", pos: "V" } }), [F]: frame(), "abc:2": box(), ...over });
  expect(again({})).toBe(was);
  expect(again({ [F]: frame({ x: 900, y: -40, locked: true, source: { app: "notes" } }) })).toBe(was);
  expect(again({ "abc:2": box({ x: 10.01, parent: { id: F, pos: "a" } }) })).toBe(was);
  expect(again({ "abc:4": box({ parent: { id: "root", pos: "V" } }) })).toBe(was);
  for (const over of [{ [F]: frame({ text: "Sign up" }) }, { [F]: frame({ w: 500 }) }, { "abc:2": box({ text: "Log in" }) }, { "abc:2": box({ x: 60 }) }, { "abc:2": box({ fill: "accent" }) }, { "abc:5": box() },
    { "abc:3": box({ parent: { id: "abc:2", pos: "V" }, text: "Deep" }) }, { "abc:3": box({ parent: { id: "root", pos: "V" } }) }]) expect(again(over), JSON.stringify(over)).not.toBe(was);
  expect(framePrint(new Map() as unknown as Doc, new Map(), F)).toBeNull();
});

it("says changed only of what was ready or agreed, and only when it can tell", () => {
  expect(changedSince(value(), "1:abc")).toBe(false);
  expect(changedSince(value(), "1:other")).toBe(true);
  expect(changedSince(value({ state: "agreed" }), "1:other")).toBe(true);
  expect(changedSince(value({ state: "working" }), "1:other")).toBe(false);
  expect(changedSince(value({ print: undefined }), "1:other")).toBe(false);
  expect(changedSince(value({ print: "2:abc" }), "1:other")).toBe(false);
  expect(changedSince(value(), null)).toBe(false);
});

const shown = (name: string, state: FrameState, changed = false): ShownState => ({ frame: `s:${name}` as ShapeId, name, state, changed, who: "Priya", at: 1 });
it("says it in plain words, and lists what waits for a look first", () => {
  expect(shownWords(shown("Login", "agreed"))).toBe("Agreed");
  expect(shownWords(shown("Login", "agreed", true))).toBe("Changed since agreed");
  expect(stateSentence(shown("Login", "ready", true), "2h ago")).toBe("Ready to look at. Priya, 2h ago. Changed since then.");
  expect(groupStates([shown("Frame 10", "ready"), shown("A", "agreed"), shown("Frame 9", "ready"), shown("Z", "ready", true)]).map((g) => [g.state, g.frames.map((f) => f.name)]))
    .toEqual([["ready", ["Z", "Frame 9", "Frame 10"]], ["agreed", ["A"]]]);
});

it("tells the team in one short line, and nothing for work in progress", () => {
  expect(didWords("working", "Login")).toBeNull();
  expect(didWords("ready", "Login")).toBe("said “Login” is ready to look at");
  expect(didWords("agreed", "Login\n flow")).toBe("marked “Login flow” as agreed");
  for (const s of ["ready", "agreed"] as const) expect(didWords(s, "A very long frame name that goes on and on past the end")?.length).toBeLessThanOrEqual(60);
});

it("leaves the mark room beside a name, never past the frame's corner", () => {
  expect(markFits(MARK_MIN_WIDTH - 1)).toBe(false);
  for (const width of [MARK_MIN_WIDTH, 100, 200, 400]) for (const used of [10, nameLimit(width)]) {
    const spot = markSpot(width, Math.min(used, nameLimit(width)), 90);
    expect(spot.left).toBeGreaterThan(Math.min(used, nameLimit(width)));
    expect(spot.left + (spot.small ? 18 : 90)).toBeLessThanOrEqual(width);
  }
  expect(markSpot(400, 40, 90).small).toBe(false);
  expect(markSpot(120, 40, 90).small).toBe(true);
});

it("ends a long name earlier on the board when its frame has a mark, and leaves the others alone", () => {
  const long = "A name that is a good deal longer than its frame is wide on the board", layout = new Layout(new Map([[F, frame({ w: 200, text: long })]]) as unknown as Doc);
  const name = (marked: boolean) => {
    const r = recorder();
    draw(r.g, sceneOf(layout, marked ? { marked: new Set([F]) } : {}), { x: 0, y: 50, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
    return String(r.calls.filter((c) => c.op === "fillText").map((c) => c.args[0]).find((t) => String(t).startsWith("A n")));
  };
  expect(name(false).length).toBeGreaterThan(name(true).length);
  expect(name(true)).toMatch(/…$/);
});
