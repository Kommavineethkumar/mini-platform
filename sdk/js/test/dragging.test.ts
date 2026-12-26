// The parts of a drag the browsers do not agree on: the list that goes on near its edge, and whether a drag left the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dragPresence, edgePull, edgeScroll, nearList } from "../src/dragging";

type Box = { scrollTop: number; scrollLeft: number; scrollHeight: number; clientHeight: number; scrollWidth: number; clientWidth: number; getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number } };
/** A list of 1000 px in a window of 200 px. */
const list = (): Box & HTMLElement => ({ scrollTop: 0, scrollLeft: 0, scrollHeight: 1000, clientHeight: 200, scrollWidth: 200, clientWidth: 200, getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 200 }) }) as Box & HTMLElement;

let frames: ((now: number) => void)[] = [], now = 0;
/** This many pictures, 16 ms apart. */
const run = (n: number, between = () => {}) => { for (let i = 0; i < n; i++) { now += 16; const due = frames; frames = []; for (const f of due) f(now); between(); } };
beforeEach(() => {
  frames = []; now = 0;
  vi.stubGlobal("requestAnimationFrame", (f: (now: number) => void) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
});
afterEach(() => vi.unstubAllGlobals());

describe("the pull of an edge", () => {
  it("is nothing in the middle, slow where it begins and full at the edge and past it", () => {
    expect([100, 50, 150].map((at) => edgePull(at, 0, 200))).toEqual([0, 0, 0]);
    expect(edgePull(180, 0, 200)).toBeCloseTo(0.25);
    expect([200, 260].map((at) => edgePull(at, 0, 200))).toEqual([1, 1]);
    expect([0, -60].map((at) => edgePull(at, 0, 200))).toEqual([-1, -1]);
  });
  it("leaves most of a small box alone, and one with no size", () => {
    expect(edgePull(30, 0, 60)).toBe(0);
    expect(edgePull(0, 0, 0)).toBe(0);
  });
});

describe("a list something is held over", () => {
  it("goes on while it is held near the edge, tells the page, and rests in the middle", () => {
    const el = list(), moved = vi.fn(), edge = edgeScroll(moved);
    edge.over(100, 198, [{ el, axis: "y" }]);
    run(3);
    // Crossed on the way to somewhere else, it has hardly moved.
    expect(el.scrollTop).toBeLessThan(5);
    run(60);
    const far = el.scrollTop;
    expect(far).toBeGreaterThan(300);
    expect(moved).toHaveBeenCalled();
    edge.over(100, 100, [{ el, axis: "y" }]);
    run(10);
    expect(el.scrollTop).toBe(far);
    expect(frames).toEqual([]);
  });
  it("stops at its end, when it is let go of, and when what is held is over something else", () => {
    const el = list(), edge = edgeScroll(() => {});
    edge.over(100, 200, [{ el, axis: "y" }]);
    run(200);
    expect(el.scrollTop).toBe(800);
    expect(frames).toEqual([]);
    edge.over(100, 0, [{ el, axis: "y" }]);
    run(20);
    const back = el.scrollTop;
    expect(back).toBeLessThan(800);
    edge.stop();
    run(20);
    expect(el.scrollTop).toBe(back);
    edge.over(100, 0, []);
    run(20);
    expect(el.scrollTop).toBe(back);
  });
  it("leaves it to a browser that scrolls by itself", () => {
    const el = list(), edge = edgeScroll(() => {});
    edge.over(100, 200, [{ el, axis: "y" }]);
    run(60, () => { el.scrollTop = Math.min(800, el.scrollTop + 4); });
    expect(el.scrollTop).toBeLessThan(60 * 4 + 20);
  });
  it("goes sideways too", () => {
    const el = Object.assign(list(), { scrollWidth: 900 }), edge = edgeScroll(() => {});
    edge.over(199, 100, [{ el, axis: "x" }]);
    run(60);
    expect([el.scrollLeft > 100, el.scrollTop]).toEqual([true, 0]);
  });
});

it("counts a finger's breadth above and below a list as near it, and nothing beside it", () => {
  const el = list();
  expect([nearList(el, 100, -30), nearList(el, 100, 230), nearList(el, 100, 260), nearList(el, 230, 100), nearList(null, 1, 1)]).toEqual([true, true, false, false, false]);
});

it("knows a drag that left the page from one that only went to the next thing in it", () => {
  const page = dragPresence(), a = {}, b = {}, of = (target: object) => ({ target }) as unknown as Event;
  page.enter(of(a));
  // What is entered is told before what is left.
  page.enter(of(b));
  expect(page.left(of(a))).toBe(false);
  expect(page.left(of(b))).toBe(true);
});
