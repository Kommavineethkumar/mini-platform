// @vitest-environment happy-dom
// Line up (Labs, lineup.ts and LineUpNote.tsx): the switch, reading order, spacing and columns, the three ways and Put
// back on a real layout, the words, the note and the Arrange menu's row.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArrangeMenu } from "../src/boardMenus";
import { anyVotes, colourCount, colsOf, gapOf, LINE_UP_GAP, LINE_UP_GAP_MAX, LINE_UP_GAP_MIN, lineUpLab, lineUpOps, lineUpWords, planLineUp, putBackOps, readRows, tidyScope } from "../src/lineup";
import { LineUpNote } from "../src/LineUpNote";
import { applyOp, type BoxShape, type Doc, type DocOp, type Fill, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const id = (s: string) => s as ShapeId;
const box = (x: number, y: number, o: Partial<BoxShape> = {}): BoxShape =>
  ({ kind: "sticky", parent: { id: "root", pos: "V" }, x, y, w: 100, h: 80, rot: 0, fill: "accent", stroke: "accent", ...o }) as BoxShape;
const layoutOf = (shapes: Record<string, BoxShape>) => new Layout(new Map(Object.entries(shapes).map(([k, s]) => [id(k), s])) as Doc);
const apply = (layout: Layout, ops: DocOp[]) => new Layout(ops.reduce((d, op) => applyOp(d, op), layout.doc));
const at = (layout: Layout, k: string) => { const b = layout.bounds(id(k)); return b && [b.x, b.y]; };
const item = (k: string, x: number, y: number, w = 100, h = 80) => ({ id: id(k), x, y, w, h });

describe("Line up: rules", () => {
  it("is on only for an explicit true", () => {
    expect(lineUpLab({ labsLineUp: true })).toBe(true);
    expect(lineUpLab({ labsLineUp: 1 })).toBe(false);
    expect(lineUpLab(null)).toBe(false);
  });

  it("reads rows top to bottom and each row left to right, letting a shape sit a little high or low", () => {
    const rows = readRows([item("b:1", 220, 10), item("a:1", 0, 0), item("d:1", 130, 130), item("c:1", 0, 120), item("e:1", 110, -8)]);
    expect(rows.map((r) => r.map((i) => i.id))).toEqual([["a:1", "e:1", "b:1"], ["c:1", "d:1"]]);
  });

  it("keeps the spacing already in use, within bounds, and falls back when there is none", () => {
    expect(gapOf([[item("a:1", 0, 0), item("b:1", 130, 0), item("c:1", 260, 0)]])).toBe(30);
    expect(gapOf([[item("a:1", 0, 0), item("b:1", 102, 0)]])).toBe(LINE_UP_GAP_MIN);
    expect(gapOf([[item("a:1", 0, 0), item("b:1", 400, 0)]])).toBe(LINE_UP_GAP_MAX);
    expect(gapOf([[item("a:1", 0, 0)], [item("b:1", 0, 120)]])).toBe(40);
    expect(gapOf([[item("a:1", 0, 0), item("b:1", 50, 0)]])).toBe(LINE_UP_GAP);
  });

  it("keeps a row a row and a column a column, and gives a scatter at least a square's worth of columns", () => {
    expect(colsOf([[item("a:1", 0, 0), item("b:1", 200, 0), item("c:1", 400, 0)]], 3)).toBe(3);
    expect(colsOf([[item("a:1", 0, 0)], [item("b:1", 0, 200)], [item("c:1", 0, 400)]], 3)).toBe(1);
    const scatter = [[item("a:1", 0, 0), item("b:1", 300, 0)], [item("c:1", 50, 200)], [item("d:1", 0, 400), item("e:1", 200, 400)]];
    expect(colsOf(scatter, 5)).toBe(3);
  });

  it("says what moved, in notes or shapes", () => {
    expect(lineUpWords(6, "grid", 1, true)).toBe("Lined up 6 notes in a grid");
    expect(lineUpWords(4, "colour", 3, false)).toBe("Lined up 4 shapes in 3 colour columns");
    expect(lineUpWords(5, "votes", 1, true)).toBe("Lined up 5 notes, most dots first");
    expect(lineUpWords(1, "back", 1, false)).toBe("Put 1 shape back");
  });
});

describe("Line up: on a board", () => {
  const messy = () => layoutOf({
    "a:1": box(0, 0, { fill: "accent" }),
    "b:1": box(137, 9, { fill: "ok" }),
    "c:1": box(262, -6, { fill: "accent" }),
    "d:1": box(15, 118, { fill: "ok", h: 120 }),
    "e:1": box(150, 125, { fill: "danger" }),
  });

  it("lines a messy selection into a grid in reading order, then has nothing more to do", () => {
    const layout = messy();
    const plan = planLineUp(layout, ["a:1", "b:1", "c:1", "d:1", "e:1"].map(id));
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.order).toEqual(["a:1", "b:1", "c:1", "d:1", "e:1"].map(id));
    expect(plan.gap).toBe(35);
    expect(plan.cols).toBe(3);
    const g = plan.gap;
    const done = apply(layout, lineUpOps(layout, plan, "grid"));
    expect(at(done, "a:1")).toEqual([0, -6]);
    expect(at(done, "b:1")).toEqual([100 + g, -6]);
    expect(at(done, "c:1")).toEqual([200 + 2 * g, -6]);
    expect(at(done, "d:1")).toEqual([0, -6 + 80 + g]);
    expect(at(done, "e:1")).toEqual([100 + g, -6 + 80 + g]);
    expect(lineUpOps(done, plan, "grid")).toEqual([]);
  });

  it("puts each colour in its own column, in the order the colours are first read", () => {
    const layout = messy();
    const plan = planLineUp(layout, ["a:1", "b:1", "c:1", "d:1", "e:1"].map(id));
    if (!plan) throw new Error("no plan");
    expect(colourCount(layout, plan)).toBe(3);
    const done = apply(layout, lineUpOps(layout, plan, "colour"));
    const g = plan.gap;
    expect(at(done, "a:1")).toEqual([0, -6]);
    expect(at(done, "c:1")).toEqual([0, -6 + 80 + g]);
    expect(at(done, "b:1")).toEqual([100 + g, -6]);
    expect(at(done, "d:1")).toEqual([100 + g, -6 + 80 + g]);
    expect(at(done, "e:1")).toEqual([200 + 2 * g, -6]);
  });

  it("puts the shapes with the most dots first, and keeps reading order among the rest", () => {
    const layout = messy();
    const plan = planLineUp(layout, ["a:1", "b:1", "c:1", "d:1", "e:1"].map(id));
    if (!plan) throw new Error("no plan");
    const counts = new Map([[id("e:1"), 3], [id("b:1"), 1]]);
    expect(anyVotes(plan, counts)).toBe(true);
    expect(anyVotes(plan, new Map())).toBe(false);
    const done = apply(layout, lineUpOps(layout, plan, "votes", counts));
    expect(at(done, "e:1")).toEqual([0, -6]);
    expect(at(done, "b:1")?.[1]).toBe(-6);
    expect(at(done, "a:1")?.[1]).toBe(-6);
  });

  it("switching ways keeps the plan, so Grid after By colour lands where Grid began, and Put back restores the start", () => {
    const layout = messy();
    const plan = planLineUp(layout, ["a:1", "b:1", "c:1", "d:1", "e:1"].map(id));
    if (!plan) throw new Error("no plan");
    const grid = apply(layout, lineUpOps(layout, plan, "grid"));
    const colour = apply(grid, lineUpOps(grid, plan, "colour"));
    const again = apply(colour, lineUpOps(colour, plan, "grid"));
    for (const k of ["a:1", "b:1", "c:1", "d:1", "e:1"]) expect(at(again, k)).toEqual(at(grid, k));
    const back = apply(again, putBackOps(again, plan));
    for (const k of ["a:1", "b:1", "c:1", "d:1", "e:1"]) expect(at(back, k)).toEqual(at(layout, k));
  });

  it("counts a frame and a shape inside it once, leaves lines out, and needs two shapes", () => {
    const layout = layoutOf({
      "f:1": box(0, 0, { kind: "frame", w: 300, h: 200, fill: "neutral" as Fill }),
      "a:1": box(20, 20, { parent: { id: id("f:1"), pos: "V" } }),
      "b:1": box(500, 0),
    });
    const plan = planLineUp(layout, ["f:1", "a:1", "b:1"].map(id));
    expect(plan?.order).toEqual(["f:1", "b:1"].map(id));
    expect(planLineUp(layout, [id("b:1")])).toBeNull();
  });
});

describe("Line up: the note and the Arrange row", () => {
  let host: HTMLElement;
  afterEach(() => { render(null, host); host.remove(); });
  const mount = (node: import("preact").ComponentChild) => { host = document.createElement("div"); document.body.append(host); act(() => { render(node, host); }); };

  it("offers only the ways that apply, presses the one in use, and calls back", () => {
    const onWay = vi.fn(), onBack = vi.fn(), onDismiss = vi.fn();
    mount(h(LineUpNote, { words: "Lined up 5 notes in a grid", way: "grid", ways: new Set(["grid", "colour"] as const), onWay, onBack, onDismiss }));
    const ways = [...host.querySelectorAll<HTMLButtonElement>(".lineup-way")];
    expect(ways.map((b) => b.textContent)).toEqual(["Grid", "By colour"]);
    expect(ways.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(host.querySelector("fieldset.lineup-ways")?.getAttribute("aria-label")).toBe("Line up");
    act(() => { ways[1].click(); });
    expect(onWay).toHaveBeenCalledWith("colour");
    act(() => { host.querySelector<HTMLButtonElement>(".lineup-back")?.click(); });
    expect(onBack).toHaveBeenCalled();
    act(() => { host.querySelector<HTMLButtonElement>("[aria-label=Dismiss]")?.click(); });
    expect(onDismiss).toHaveBeenCalled();
  });

  it("shows no choices when only the grid applies, and no Put back once things are back", () => {
    mount(h(LineUpNote, { words: "Put 3 notes back", way: "back", ways: new Set(["grid"] as const), onWay: () => {}, onBack: () => {}, onDismiss: () => {} }));
    expect(host.querySelector(".lineup-ways")).toBeNull();
    expect(host.querySelector(".lineup-back")).toBeNull();
    expect(host.textContent).toContain("Put 3 notes back");
  });

  it.each([{ remaining: ["grid"] }, { remaining: ["grid", "colour"] }] as const)("keeps the keyboard in the same note when a focused way retires ($remaining)", ({ remaining }) => {
    const props = { words: "Lined up 5 notes in a grid", way: "grid", onWay: vi.fn(), onBack: vi.fn(), onDismiss: vi.fn() } as const;
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      mount(h(LineUpNote, { ...props, ways: new Set(["grid", "colour", "votes"] as const) }));
      const vote = [...host.querySelectorAll<HTMLButtonElement>(".lineup-way")].find((el) => el.textContent === "By votes");
      vote?.focus();
      expect(document.activeElement).toBe(vote);
      act(() => { render(h(LineUpNote, { ...props, ways: new Set<"grid" | "colour">(remaining) }), host); });
      expect(vote?.isConnected).toBe(false);
      expect(document.activeElement).toBe(host.querySelector("[aria-label=Dismiss]"));
      expect(props.onWay).not.toHaveBeenCalled();
      expect(props.onBack).not.toHaveBeenCalled();
      expect(props.onDismiss).not.toHaveBeenCalled();
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("does not move focus from another control when the vote ends", () => {
    const props = { words: "Lined up 5 notes in a grid", way: "grid", onWay: vi.fn(), onBack: vi.fn(), onDismiss: vi.fn() } as const;
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      mount(h(LineUpNote, { ...props, ways: new Set(["grid", "colour", "votes"] as const) }));
      const grid = host.querySelector<HTMLButtonElement>(".lineup-way");
      grid?.focus();
      expect(document.activeElement).toBe(grid);
      act(() => { render(h(LineUpNote, { ...props, ways: new Set(["grid", "colour"] as const) }), host); });
      expect(document.activeElement).toBe(grid);
      const colour = [...host.querySelectorAll<HTMLButtonElement>(".lineup-way")].find((el) => el.textContent === "By colour");
      colour?.focus();
      expect(document.activeElement).toBe(colour);
      hasFocus.mockReturnValue(false);
      act(() => { render(h(LineUpNote, { ...props, ways: new Set(["grid"] as const) }), host); });
      expect(colour?.isConnected).toBe(false);
      expect(document.activeElement).not.toBe(host.querySelector("[aria-label=Dismiss]"));
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("adds Tidy up to Arrange only when it is offered", () => {
    const onLineUp = vi.fn();
    mount(h(ArrangeMenu, { count: 3, onOrder: () => {}, onTidy: () => {}, onLineUp }));
    act(() => { host.querySelector<HTMLButtonElement>("button[aria-label=Arrange]")?.click(); });
    const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent?.includes("Tidy up"));
    expect(row).toBeTruthy();
    act(() => { row?.click(); });
    expect(onLineUp).toHaveBeenCalled();
    render(null, host);
    act(() => { render(h(ArrangeMenu, { count: 3, onOrder: () => {}, onTidy: () => {} }), host); });
    act(() => { host.querySelector<HTMLButtonElement>("button[aria-label=Arrange]")?.click(); });
    expect([...document.querySelectorAll("[role=menuitem]")].some((el) => el.textContent?.includes("Tidy up"))).toBe(false);
  });
});

describe("Tidy up with one frame selected", () => {
  const F = "f:1", held = (x: number, y: number, o: Partial<BoxShape> = {}) => box(x, y, { parent: { id: id(F), pos: "V" }, ...o });
  const framed = (w: number, h: number, inside: Record<string, BoxShape>) => layoutOf({ [F]: box(1000, 500, { kind: "frame", w, h }), "o:1": box(0, 0), ...inside });

  it("puts what is in it in even rows, inside the frame, and leaves the frame and the rest alone", () => {
    const l = framed(400, 400, { "a:1": held(10, 5), "b:1": held(150, 30), "c:1": held(290, -10), "d:1": held(60, 200) });
    const plan = planLineUp(l, [id(F)]);
    if (!plan) throw new Error("no plan");
    const ops = lineUpOps(l, plan, "grid"), done = apply(l, ops);
    expect(ops.map((o) => o.id).some((x) => x === F || x === "o:1")).toBe(false);
    for (const k of ["a:1", "b:1", "c:1", "d:1"]) {
      const b = done.bounds(id(k));
      if (!b) throw new Error(k);
      expect(b.x).toBeGreaterThan(1000); expect(b.y).toBeGreaterThan(500);
      expect(b.x + b.w).toBeLessThan(1400); expect(b.y + b.h).toBeLessThan(900);
    }
  });

  it("uses fewer columns when the frame is not wide enough for the row they are in", () => {
    const l = framed(300, 900, { "a:1": held(0, 0), "b:1": held(130, 0), "c:1": held(260, 0) });
    expect(planLineUp(l, [id(F)])?.cols).toBe(2);
  });

  it("a shape that is locked or hidden stays where it is, and a frame with one shape has nothing to tidy", () => {
    const l = framed(400, 400, { "a:1": held(0, 0), "b:1": held(130, 0, { locked: true }), "c:1": held(260, 0, { hidden: true }) });
    expect(tidyScope(l, [id(F)])).toEqual({ ids: ["a:1"], frame: F });
    expect(planLineUp(l, [id(F)])).toBeNull();
    expect(tidyScope(l, [id(F), id("o:1")]).ids).toEqual([F, "o:1"]);
  });

  it("Arrange names it", () => {
    const at = document.createElement("div");
    document.body.append(at);
    act(() => { render(h(ArrangeMenu, { count: 1, loose: 4, onOrder: () => {}, onTidy: () => {}, onLineUp: () => {} }), at); });
    act(() => { at.querySelector<HTMLButtonElement>("button[aria-label=Arrange]")?.click(); });
    const rows = [...document.querySelectorAll("[role=menuitem]")].map((el) => el.textContent ?? "");
    expect(rows.some((t) => t.includes("Tidy up this frame"))).toBe(true);
    expect(rows.some((t) => t.includes("Align"))).toBe(false);
    act(() => { render(null, at); });
    at.remove();
  });
});
