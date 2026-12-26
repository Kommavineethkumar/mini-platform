// @vitest-environment happy-dom
// Frame hop (Labs): putting a shape in or out of a frame from the keyboard, without moving it on the board.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { hopLab, hopOps, hopTarget, outOf } from "../src/framehop";
import { HopNote } from "../src/HopNote";
import { transact, type Doc, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const shape = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent", ...o }) as Shape;
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const id = (s: string) => s as ShapeId;
const origin = (l: Layout, s: string) => { const b = l.bounds(id(s)); return [b?.x, b?.y]; };

// A frame at 100,100 (200 by 200) holding a:2; a:3 sits on it but outside it; a:4 sits on open board.
const board = () => new Layout(docOf([
  ["f:1", shape({ kind: "frame", x: 100, y: 100, w: 200, h: 200, text: "Q3 plan" } as Partial<Shape>)],
  ["a:2", shape({ x: 10, y: 10, parent: { id: "f:1", pos: "V" } })],
  ["a:3", shape({ x: 150, y: 150, parent: { id: "root", pos: "k" } })],
  ["a:4", shape({ x: 600, y: 600, parent: { id: "root", pos: "l" } })],
  ["a:5", shape({ x: 120, y: 260, parent: { id: "root", pos: "m" } })],
]));

describe("the Frame hop switch", () => {
  it("is on only for an explicit true", () => {
    expect(hopLab({ labsFrameHop: true })).toBe(true);
    for (const s of [undefined, null, {}, { labsFrameHop: "true" }]) expect(hopLab(s)).toBe(false);
  });
});

describe("where a nudged selection would land", () => {
  it("names the frame it sits over when that is not its own", () => {
    const l = board();
    expect(hopTarget(l, [id("a:3")])).toEqual({ to: "f:1", moving: 1 });
    expect(hopTarget(l, [id("a:3"), id("a:5")])).toEqual({ to: "f:1", moving: 2 });
    expect(hopTarget(l, [id("a:3"), id("a:2")])).toEqual({ to: "f:1", moving: 1 });
  });
  it("says nothing when every shape stays, or they would land in different places", () => {
    const l = board();
    expect(hopTarget(l, [id("a:2")])).toBeNull();
    expect(hopTarget(l, [id("a:4")])).toBeNull();
    expect(hopTarget(l, [id("a:3"), id("a:4")])).toBeNull();
    expect(hopTarget(l, [id("f:1")])).toBeNull();
    expect(hopTarget(l, [])).toBeNull();
  });
});

describe("hopping", () => {
  it("puts shapes in a frame and takes them out without moving them on the board", () => {
    const l = board();
    const before = [origin(l, "a:3"), origin(l, "a:5")];
    const ops = hopOps(l, [id("a:3"), id("a:5")], "f:1");
    expect(ops.map((o) => o.id)).toEqual(["a:3", "a:5"]);
    l.update(transact(l.doc, ops).doc);
    expect(l.tree.parents.get(id("a:3"))).toBe("f:1");
    expect(l.tree.parents.get(id("a:5"))).toBe("f:1");
    expect([origin(l, "a:3"), origin(l, "a:5")]).toEqual(before);
    // In front of what the frame held, in the order they were drawn.
    expect(l.tree.children.get("f:1")).toEqual(["a:2", "a:3", "a:5"]);
    expect(outOf(l, [id("a:3")])).toEqual({ from: "f:1", to: "root" });
    l.update(transact(l.doc, hopOps(l, [id("a:3")], "root")).doc);
    expect(l.tree.parents.get(id("a:3"))).toBe("root");
    expect(origin(l, "a:3")).toEqual(before[0]);
  });
  it("writes nothing for a shape already there, and knows no way out at the top of the board", () => {
    const l = board();
    expect(hopOps(l, [id("a:2")], "f:1")).toEqual([]);
    expect(outOf(l, [id("a:4")])).toBeNull();
    expect(outOf(l, [id("a:2"), id("a:4")])).toBeNull();
  });
});

describe("the hop note", () => {
  let host: HTMLDivElement;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { act(() => { render(null, host); }); host.remove(); });
  it("says where Enter puts the shapes, and outlines the frame", () => {
    act(() => { render(<HopNote way="in" frame="Q3 plan" count={1} ring={{ x: 10, y: 20, w: 30, h: 40 }} />, host); });
    expect(host.querySelector(".hop-note")?.textContent).toBe("Over Q3 plan. Press Enter to put it in. Esc leaves it as is.");
    expect(host.querySelector(".hop-note")?.getAttribute("role")).toBe("status");
    const ring = host.querySelector<HTMLElement>(".hop-ring");
    expect(ring?.style.left).toBe("10px");
    expect(ring?.getAttribute("aria-hidden")).toBe("true");
    act(() => { render(<HopNote way="out" frame="Q3 plan" count={3} ring={null} />, host); });
    expect(host.querySelector(".hop-note")?.textContent).toBe("Off Q3 plan. Press Enter to take these 3 out. Esc leaves them as is.");
    expect(host.querySelector(".hop-ring")).toBeNull();
  });
});
