// @vitest-environment happy-dom
// Focus a frame (Labs, focus.ts and FocusPill.tsx): the switch, which frame a selection or the view points at, what
// stays lit, how the rest steps back and comes back, who is in the frame, and what the note says and offers.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollabPeer } from "@mini/types";
import { FOCUS_DIM, FOCUS_MS, focusAlpha, focusAmount, focusKeep, focusLab, focusTarget, hereWords, peopleIn } from "../src/focus";
import { FocusPill } from "../src/FocusPill";
import type { BoxShape, ParentId, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
// F is a frame holding A, and A's child G sits in F's inner frame I; B is outside on the board.
const kinds = new Map<ShapeId, { kind: string }>([[id("F"), { kind: "frame" }], [id("I"), { kind: "frame" }], [id("A"), { kind: "rect" }], [id("G"), { kind: "rect" }], [id("B"), { kind: "rect" }]]);
const parents = new Map<ShapeId, ParentId>([[id("F"), "root"], [id("A"), id("F")], [id("I"), id("F")], [id("G"), id("I")], [id("B"), "root"]]);
const children = new Map<ShapeId, ShapeId[]>([[id("F"), [id("A"), id("I")]], [id("I"), [id("G")]]]);
const doc = { get: (k: ShapeId) => kinds.get(k) };
const tree = { parents, children } as never;
const peer = (o: Partial<CollabPeer>): CollabPeer => ({ id: "u1", name: "Ana", hue: 3, ...o }) as CollabPeer;

describe("Focus a frame: rules", () => {
  it("is on only for an explicit true", () => {
    expect(focusLab({ labsFocus: true })).toBe(true);
    expect(focusLab({ labsFocus: "on" })).toBe(false);
    expect(focusLab(undefined)).toBe(false);
  });

  it("focuses the selected frame, or the nearest frame round the first selected shape, or the frame in the middle of the view", () => {
    expect(focusTarget(doc, tree, [id("F")], null)).toBe(id("F"));
    expect(focusTarget(doc, tree, [id("A"), id("B")], null)).toBe(id("F"));
    expect(focusTarget(doc, tree, [id("G")], null)).toBe(id("I"));
    expect(focusTarget(doc, tree, [id("B")], id("F"))).toBeNull();
    expect(focusTarget(doc, tree, [], id("F"))).toBe(id("F"));
    expect(focusTarget(doc, tree, [], id("B"))).toBeNull();
    expect(focusTarget(doc, tree, [], "root")).toBeNull();
    expect(focusTarget(doc, tree, [id("gone")], id("F"))).toBe(id("F"));
  });

  it("keeps the frame and everything inside it, at any depth, lit", () => {
    expect([...focusKeep(tree, id("F"))].sort()).toEqual(["A", "F", "G", "I"]);
    expect([...focusKeep(tree, id("I"))].sort()).toEqual(["G", "I"]);
  });

  it("eases the rest back over FOCUS_MS and returns it the same way, at once for reduced motion", () => {
    const look = { id: id("F"), since: 1000, leaving: false };
    expect(focusAmount(look, 1000, false)).toBe(0);
    const half = focusAmount(look, 1000 + FOCUS_MS / 2, false);
    expect(half).toBeGreaterThan(0.5);
    expect(half).toBeLessThan(1);
    expect(focusAmount(look, 1000 + FOCUS_MS * 2, false)).toBe(1);
    expect(focusAmount(look, 1000, true)).toBe(1);
    expect(focusAmount({ ...look, leaving: true }, 1000, false)).toBe(1);
    expect(focusAmount({ ...look, leaving: true }, 1000 + FOCUS_MS, false)).toBe(0);
    expect(focusAmount({ ...look, leaving: true }, 1000, true)).toBe(0);
    expect(focusAlpha(0)).toBe(1);
    expect(focusAlpha(1)).toBeCloseTo(FOCUS_DIM);
    expect(focusAlpha(5)).toBeCloseTo(FOCUS_DIM);
  });

  it("finds who is in the frame by their pointer, or the middle of their view with no pointer", () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    const ana = peer({ id: "a", cursor: { x: 50, y: 50 } as never });
    const ben = peer({ id: "b", cursor: { x: 150, y: 50 } as never });
    const cy = peer({ id: "c", live: { view: { cx: 20, cy: 80, zoom: 1 } } as never });
    const dee = peer({ id: "d" });
    expect(peopleIn([ana, ben, cy, dee], box).map((p) => p.id)).toEqual(["a", "c"]);
  });

  it("says who is here in a few words", () => {
    expect(hereWords([])).toBe("");
    expect(hereWords(["Ana"])).toBe("Ana is here");
    expect(hereWords(["Ana", "Ben"])).toBe("Ana and Ben are here");
    expect(hereWords(["Ana", "Ben", "Cy"])).toBe("Ana and 2 others are here");
  });

  it("draws what is outside the frame at the focus strength and what is inside at full strength", () => {
    const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
    const layout = new Layout(new Map([[id("A"), shape({})], [id("B"), shape({ x: 300 })]]));
    const faded = (focus?: { keep: ReadonlySet<ShapeId>; alpha: number }) => {
      const r = recorder();
      draw(r.g, sceneOf(layout, focus ? { focus } : {}), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 400, dpr: 1 }, FIXED_PALETTE);
      return r.calls.filter((c) => c.op === "=globalAlpha" && c.args[0] === 0.25).length;
    };
    expect(faded({ keep: new Set([id("A")]), alpha: 0.25 })).toBe(1);
    expect(faded({ keep: new Set([id("A"), id("B")]), alpha: 0.25 })).toBe(0);
    expect(faded()).toBe(0);
  });
});

describe("Focus a frame: the note", () => {
  let host: HTMLDivElement | null = null;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });
  const show = (props: Parameters<typeof FocusPill>[0]) => {
    host = document.createElement("div");
    document.body.append(host);
    act(() => { render(h(FocusPill, props), host as HTMLDivElement); });
    return host;
  };

  it("names the frame, and offers Done to step out", () => {
    const onDone = vi.fn();
    const el = show({ name: "Frame 2", people: [], onDone });
    expect(el.querySelector(".focus-pill")).not.toBeNull();
    expect(el.querySelector(".focus-name")?.textContent).toBe("Focused on Frame 2");
    expect(el.querySelector(".focus-here")).toBeNull();
    const done = el.querySelector<HTMLButtonElement>("button.focus-done");
    expect(done?.textContent).toBe("Done");
    expect(done?.getAttribute("aria-label")).toBe("Done focusing");
    act(() => { done?.click(); });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(done);
  });

  it("shows who else is in the frame as dots in their colour and in words, at most four dots", () => {
    const people = ["Ana", "Ben", "Cy", "Dee", "Eve"].map((name, i) => ({ id: `p${i}`, name, hue: i + 6 }));
    const el = show({ name: "Plan", people, onDone: () => {} });
    const dots = [...el.querySelectorAll(".focus-dot")];
    expect(dots).toHaveLength(4);
    expect(dots.map((d) => d.getAttribute("data-peer-hue"))).toEqual(["6", "7", "0", "1"]);
    expect(el.querySelector(".focus-dots")?.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector(".focus-here")?.textContent).toBe("Ana and 4 others are here");
  });
});
