// @vitest-environment happy-dom
// Find on the board (Labs, find.ts and FindBar.tsx): the switch, folding, matching in reading order on a real layout,
// where to start and how stepping goes round, where the view goes, the frame a match sits in, the words, the rings
// and the bar's keys and buttons.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countWords, FIND_BAR_CLEAR, FIND_PAD, FIND_READABLE, findAmount, findLab, findMatches, findRings, foldText, matchFrame,
  matchWords, sameIds, selectWords, snippet, startIndex, stepIndex, viewFor,
} from "../src/find";
import { FindBar } from "../src/FindBar";
import manifest from "../manifest.json";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const id = (s: string) => s as ShapeId;
const note = (x: number, y: number, text: string, o: Partial<BoxShape> = {}): BoxShape =>
  ({ kind: "sticky", parent: { id: "root", pos: "V" }, x, y, w: 100, h: 80, rot: 0, fill: "accent", stroke: "accent", text, ...o }) as BoxShape;
const layoutOf = (shapes: Record<string, Shape>) => new Layout(new Map(Object.entries(shapes).map(([k, s]) => [id(k), s])) as Doc);
const ids = (l: Layout, q: string) => findMatches(l, q).map((m) => m.id);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("Find: rules", () => {
  it("is on for everyone but whoever turned it off", () => {
    expect([findLab({ labsFind: true }), findLab({}), findLab(undefined)]).toEqual([true, true, true]);
    expect(findLab({ labsFind: false })).toBe(false);
    expect(manifest.settings.find((s) => s.key === "labsFind")?.default).toBe(true);
  });

  it("ignores case, accents and runs of spaces", () => {
    expect(foldText("  Café   Crème ")).toBe("cafe creme");
  });

  it("starts on the first match already in view, else the first", () => {
    const hits = [{ id: id("a:1"), box: { x: 0, y: 0, w: 10, h: 10 } }, { id: id("b:1"), box: { x: 500, y: 0, w: 10, h: 10 } }];
    expect(startIndex(hits, { x: 400, y: -50, w: 300, h: 300 })).toBe(1);
    expect(startIndex(hits, { x: 2000, y: 2000, w: 100, h: 100 })).toBe(0);
    expect(startIndex([], { x: 0, y: 0, w: 1, h: 1 })).toBe(-1);
  });

  it("steps round at either end, and from nowhere starts at an end", () => {
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });

  it("says how many there are and which is in view", () => {
    expect(countWords(-1, 0, false)).toBe("");
    expect(countWords(-1, 0, true)).toBe("No matches");
    expect(countWords(0, 1, true)).toBe("1 match");
    expect(countWords(2, 12, true)).toBe("3 of 12");
    expect(countWords(-1, 12, true)).toBe("12 matches");
    expect(selectWords(1)).toBe("Selected the match.");
    expect(selectWords(5)).toBe("Selected 5 matches.");
  });

  it("tells a screen reader which shape it landed on, with a short piece of its text", () => {
    expect(matchWords(2, 12, "Deploy went well", "deploy", "Retro")).toBe("Match 3 of 12, in Retro: Deploy went well");
    expect(matchWords(0, 1, "Ship it", "ship", null)).toBe("The only match: Ship it");
    const long = `${"a ".repeat(60)}the deploy went well ${"b ".repeat(60)}`;
    const cut = snippet(long, "deploy");
    expect(cut.startsWith("…") && cut.endsWith("…")).toBe(true);
    expect(cut).toContain("deploy");
    expect(cut.length).toBeLessThanOrEqual(50);
  });

  it("eases in and back out, and at once with reduced motion", () => {
    expect(findAmount(0, 100, false, false)).toBeCloseTo(0.5);
    expect(findAmount(0, 100, true, false)).toBeCloseTo(0.5);
    expect(findAmount(0, 0, false, true)).toBe(1);
    expect(findAmount(0, 0, true, true)).toBe(0);
  });

  it("rings every match faintly and the one in view fully, over what is already lit", () => {
    const look = { matches: new Set([id("a:1"), id("b:1")]), current: id("b:1"), since: 0, leaving: false };
    const rings = findRings(new Map([[id("a:1"), 0.9], [id("z:1"), 0.5]]), look, 1);
    expect(rings.get(id("a:1"))).toBe(0.9);
    expect(rings.get(id("b:1"))).toBe(1);
    expect(rings.get(id("z:1"))).toBe(0.5);
    expect(findRings(null, look, 0.5).get(id("a:1"))).toBeCloseTo(0.2);
    expect(sameIds(new Set([id("a:1")]), new Set([id("a:1")]))).toBe(true);
    expect(sameIds(new Set([id("a:1")]), new Set([id("b:1")]))).toBe(false);
  });
});

describe("Find: on a board", () => {
  const board = () => layoutOf({
    "f:1": { kind: "frame", parent: { id: "root", pos: "A" }, x: 600, y: 0, w: 400, h: 300, rot: 0, fill: "neutral", stroke: "neutral", text: "Retro" } as BoxShape,
    "c:1": note(20, 40, "What went well: the deploy", { parent: { id: "f:1", pos: "V" } }),
    "b:1": note(300, 4, "Deploy on Friday?"),
    "a:1": note(0, 0, "Plan the DÉPLOY"),
    "d:1": note(0, 400, "Lunch"),
  });

  it("finds notes, frame names and text inside frames, in reading order", () => {
    const l = board();
    expect(ids(l, "deploy")).toEqual(["a:1", "b:1", "c:1"]);
    expect(ids(l, "retro")).toEqual(["f:1"]);
    expect(ids(l, "  ")).toEqual([]);
    expect(ids(l, "dinner")).toEqual([]);
  });

  it("names the frame a match sits in, nearest first", () => {
    const l = board();
    expect(matchFrame(l, id("c:1"))).toBe("f:1");
    expect(matchFrame(l, id("a:1"))).toBeNull();
  });
});

describe("Find: where the view goes", () => {
  const stage = { w: 1000, h: 800, zoomMin: 0.1, zoomMax: 8 };

  it("stays put when the match already shows at a readable size", () => {
    expect(viewFor({ x: 0, y: 0, zoom: 1 }, { x: 300, y: 300, w: 100, h: 80 }, stage)).toBeNull();
  });

  it("brings a match out from under the bar or off the stage to the middle, keeping the zoom", () => {
    const to = viewFor({ x: 0, y: 0, zoom: 1 }, { x: 300, y: 10, w: 100, h: 80 }, stage);
    expect(to?.zoom).toBe(1);
    const far = must(viewFor({ x: 0, y: 0, zoom: 1.5 }, { x: 5000, y: 5000, w: 100, h: 80 }, stage));
    expect(far.zoom).toBe(1.5);
    // Its middle lands in the middle of the stage below the bar.
    expect((5050 - far.x) * far.zoom).toBeCloseTo(stage.w / 2);
    expect((5040 - far.y) * far.zoom).toBeCloseTo(FIND_BAR_CLEAR + (stage.h - FIND_BAR_CLEAR) / 2);
  });

  it("zooms a match too small to read up to a readable size, and one too big out until it fits", () => {
    expect(viewFor({ x: 0, y: 0, zoom: 0.2 }, { x: 10, y: 400, w: 100, h: 80 }, stage)?.zoom).toBe(FIND_READABLE);
    const big = must(viewFor({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0, w: 3000, h: 300 }, stage));
    expect(big.zoom).toBeCloseTo((stage.w - FIND_PAD * 2) / 3000);
  });
});

describe("Find: the bar", () => {
  let host: HTMLDivElement;
  afterEach(() => { act(() => { render(null, host); }); host.remove(); });
  const mount = (node: import("preact").ComponentChild) => { host = document.createElement("div"); document.body.append(host); act(() => { render(node, host); }); };
  const props = () => ({ query: "deploy", index: 1, count: 3, where: "Retro", ask: 0, onQuery: vi.fn(), onStep: vi.fn(), onSelectAll: vi.fn(), onClose: vi.fn() });
  const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });

  it("shows the count and frame, takes the focus, and steps, selects and closes from the keys", () => {
    const p = props();
    mount(h(FindBar, p));
    const field = must(host.querySelector<HTMLInputElement>(".find-field"));
    expect(document.activeElement).toBe(field);
    expect(host.querySelector(".find-count")?.textContent).toBe("2 of 3 in Retro");
    key(field, "Enter"); key(field, "Enter", { shiftKey: true }); key(field, "ArrowDown"); key(field, "ArrowUp");
    expect(p.onStep.mock.calls.map((c) => c[0])).toEqual([1, -1, 1, -1]);
    key(field, "Enter", { altKey: true });
    expect(p.onSelectAll).toHaveBeenCalledTimes(1);
    key(field, "Enter", { metaKey: true });
    expect(p.onClose.mock.calls).toEqual([["select"]]);
    key(field, "Escape");
    expect(p.onClose).toHaveBeenLastCalledWith("back");
    // From a button of the bar too, and never from the word an input method is making.
    key(must(host.querySelector(".find-step")), "Escape");
    key(field, "Escape", { isComposing: true });
    expect(p.onClose).toHaveBeenCalledTimes(3);
  });

  it("offers Previous, Next and Select all only when they do something, and closes without selecting from the button", () => {
    const p = { ...props(), count: 1, index: 0, where: null };
    mount(h(FindBar, p));
    expect(host.querySelector("[aria-label='Next match']")).toBeNull();
    expect(host.querySelector(".find-all")?.textContent).toBe("Select");
    act(() => { host.querySelector<HTMLButtonElement>("[aria-label='Close find']")?.click(); });
    expect(p.onClose).toHaveBeenCalledWith("keep");
  });

  it.each([
    ["[aria-label='Next match']", 1],
    [".find-all", 0],
  ] as const)("returns to the same search field if %s goes away with %i remaining matches", (selector, count) => {
    const p = props();
    mount(h(FindBar, p));
    const field = must(host.querySelector<HTMLInputElement>(".find-field"));
    const button = must(host.querySelector<HTMLButtonElement>(selector));
    button.focus();
    expect(document.activeElement).toBe(button);
    act(() => { render(h(FindBar, { ...p, count, index: -1, where: null }), host); });
    expect(button.isConnected).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("deploy");
    expect(p.onStep).not.toHaveBeenCalled();
    expect(p.onSelectAll).not.toHaveBeenCalled();
    if (count) { key(field, "Enter"); expect(p.onStep).toHaveBeenCalledWith(1); }
  });

  it("does not move focus from a Find control that is still available", () => {
    const p = props();
    mount(h(FindBar, p));
    const close = must(host.querySelector<HTMLButtonElement>("[aria-label='Close find']"));
    close.focus();
    act(() => { render(h(FindBar, { ...p, count: 1, index: -1, where: null }), host); });
    expect(document.activeElement).toBe(close);
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("says when nothing matches and offers nothing to act on", () => {
    const p = { ...props(), query: "zzz", count: 0, index: -1, where: null };
    mount(h(FindBar, p));
    expect(host.querySelector(".find-count")?.textContent).toBe("No matches");
    expect(host.querySelector(".find-all")).toBeNull();
    key(must(host.querySelector(".find-field")), "Enter");
    expect(p.onStep).not.toHaveBeenCalled();
  });

  it("passes what is typed on", () => {
    const p = props();
    mount(h(FindBar, p));
    const field = must(host.querySelector<HTMLInputElement>(".find-field"));
    act(() => { field.value = "deploys"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(p.onQuery).toHaveBeenCalledWith("deploys");
  });
});
