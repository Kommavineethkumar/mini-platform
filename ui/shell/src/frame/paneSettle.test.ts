// @vitest-environment happy-dom
// A pane comes to rest the same way however it got there (paneSettle.ts): an inline flight the frame layer can follow,
// which leaves nothing behind, and no flight at all when motion is reduced, off, or nobody has used the window yet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMotion } from "@mini/kit";
import { RESEAT_OPACITY, SHIFT_MAX, SWIPE_OPACITY, SWIPE_SHIFT, arrivePane, attachPane, landPane, measurePanes, reseatPanes, setPaneMotionTouched, settlePane, shiftFrom, shiftPanes, swipeInPane, TAKE_OPACITY, takesPlace } from "./paneSettle";
import { setFrameFollower } from "./layer/placeNow";

let stage: HTMLElement;
let followed: number[] = [];
const pane = (id: string, box = { x: 0, y: 0, w: 400, h: 300 }) => {
  const el = document.createElement("section");
  el.className = "pane";
  el.dataset.pane = id;
  Object.defineProperty(el, "offsetWidth", { value: box.w, configurable: true });
  Object.defineProperty(el, "offsetHeight", { value: box.h, configurable: true });
  el.getBoundingClientRect = () => ({ left: box.x, top: box.y, width: box.w, height: box.h, right: box.x + box.w, bottom: box.y + box.h, x: box.x, y: box.y, toJSON: () => ({}) });
  stage.appendChild(el);
  return el;
};
const end = (el: HTMLElement) => { const e = new Event("transitionend"); Object.assign(e, { propertyName: "transform" }); el.dispatchEvent(e); };

beforeEach(() => {
  vi.useFakeTimers();
  stage = document.createElement("div");
  stage.className = "panes";
  document.body.appendChild(stage);
  followed = [];
  setFrameFollower((ms) => { followed.push(ms); });
  applyMotion("full");
  setPaneMotionTouched(true);
});
afterEach(() => { stage.remove(); setFrameFollower(null); applyMotion("system"); setPaneMotionTouched(false); vi.useRealTimers(); });

describe("settlePane", () => {
  it("flies to rest on an inline transform the frame layer follows, for the whole flight", () => {
    const el = pane("a");
    expect(settlePane(el, { dx: 30, dy: -10, rotate: -2, scale: 1.02, raise: true })).toBe(true);
    expect(el.style.transform).toBe("translate(0px, 0px)"); // at rest, and still a transform: the layer keeps reading its matrix
    expect(el.style.transition).toContain("--dur-settle");
    expect(el.style.zIndex).toBe("50");
    expect(followed[0]).toBeGreaterThanOrEqual(320);
  });
  it("leaves no inline style behind when it lands, and tells the layer", () => {
    const el = pane("a");
    settlePane(el, { scale: 0.97, opacity: 0, raise: true });
    end(el);
    expect(el.getAttribute("style") ?? "").toBe("");
    expect(followed[followed.length - 1]).toBe(0);
  });
  it("lands by a timer when no transition ever ends, and when the window is hidden", () => {
    const a = pane("a");
    settlePane(a, { scale: 0.97, opacity: 0 });
    vi.advanceTimersByTime(600);
    expect(a.style.transform).toBe("");
    const b = pane("b");
    settlePane(b, { scale: 0.97, opacity: 0 });
    landPane(b);
    expect(b.style.transform).toBe("");
    expect(b.style.transition).toBe("");
  });
  it("a second flight replaces the first", () => {
    const el = pane("a");
    settlePane(el, { scale: 0.97, opacity: 0 });
    settlePane(el, { dx: 20 });
    end(el);
    expect(el.getAttribute("style") ?? "").toBe("");
  });
  it("plays nothing with nothing to travel, under reduced motion, or with motion off", () => {
    const el = pane("a");
    expect(settlePane(el, {})).toBe(false);
    applyMotion("reduced");
    expect(settlePane(el, { scale: 0.97, opacity: 0 })).toBe(false);
    applyMotion("off");
    expect(settlePane(el, { scale: 0.97, opacity: 0 })).toBe(false);
    expect(el.getAttribute("style") ?? "").toBe("");
  });
});

describe("arriving, attaching and taking the window", () => {
  it("a pane that opens grows from just under full size, from nothing", () => {
    const el = pane("a");
    const starts: string[] = [];
    // The start is drawn (a forced layout) before the transition is set: read what is on the element at that moment.
    Object.defineProperty(el, "offsetWidth", { configurable: true, get: () => { starts.push(`${el.style.transform}|${el.style.opacity}`); return 400; } });
    expect(arrivePane(el)).toBe(true);
    expect(starts).toContain("translate(0px, 0px) scale(0.97)|0");
    expect(el.style.transform).toBe("translate(0px, 0px)");
    expect(el.style.opacity).toBe("");
  });
  it("a pane that takes another's place starts half there, so the stage is never blank between the two", () => {
    const start = (took: boolean, asked = false) => {
      const el = pane(took ? "t" : "n");
      const starts: string[] = [];
      Object.defineProperty(el, "offsetWidth", { configurable: true, get: () => { starts.push(el.style.opacity); return 400; } });
      arrivePane(el, asked, took);
      return starts.at(-1);
    };
    expect(start(true)).toBe(String(TAKE_OPACITY));
    expect(start(false)).toBe("0");
    expect(start(true, true), "a pane the Agent opened comes from nothing, under its light").toBe("0");
  });
  it("knows a switch from a new column", () => {
    const one = (id: string) => ({ mode: 1, dock: false, ids: [id] });
    expect(takesPlace(one("a"), one("b")), "another view in the same column").toBe(true);
    expect(takesPlace(one("a"), { mode: 1, dock: false, ids: [] }), "the last one closed: the home page").toBe(true);
    expect(takesPlace(one("a"), { mode: 2, dock: false, ids: ["a", "b"] }), "opened beside").toBe(false);
    expect(takesPlace(one("a"), { mode: 2, dock: false, ids: ["a"] }), "split into an empty column").toBe(false);
    expect(takesPlace(one("a"), { mode: 1, dock: true, ids: ["a", "d"] }), "a dock under it").toBe(false);
    expect(takesPlace({ mode: 2, dock: false, ids: ["a", "b"] }, { mode: 1, dock: false, ids: ["c"] }), "another workspace").toBe(true);
  });
  it("nothing moves before the person has used the window", () => {
    setPaneMotionTouched(false);
    const el = pane("a");
    expect(arrivePane(el)).toBe(false);
    expect(attachPane(el, 1)).toBe(false);
    reseatPanes(stage);
    expect(el.getAttribute("style") ?? "").toBe("");
    expect(measurePanes(stage).size).toBe(0);
  });
  it("a pane that was asked to arrive in sight settles even then: the open came from an app's frame, whose presses this window never hears", () => {
    setPaneMotionTouched(false);
    expect(arrivePane(pane("a"), true)).toBe(true);
    applyMotion("reduced");
    expect(arrivePane(pane("b"), true)).toBe(false);
  });
  it("a pane that holds a native page stays still (the page cannot be transformed)", () => {
    const el = pane("a");
    const slot = document.createElement("div");
    slot.className = "fl-slot";
    slot.dataset.nativePage = "";
    el.appendChild(slot);
    expect(arrivePane(el)).toBe(false);
    reseatPanes(stage);
    expect(el.style.transform).toBe("");
    expect(settlePane(el, { scale: 0.97, opacity: 0 })).toBe(false);
  });
  it("a pane that holds a native page flies by translation alone: no turn, no scale, no fade", () => {
    const el = pane("a");
    const slot = document.createElement("div");
    slot.className = "fl-slot";
    slot.dataset.nativePage = "";
    el.appendChild(slot);
    const starts: string[] = [];
    Object.defineProperty(el, "offsetWidth", { configurable: true, get: () => { starts.push(`${el.style.transform}|${el.style.opacity}`); return 400; } });
    expect(settlePane(el, { dx: 30, dy: -10, rotate: -2, scale: 1.02, opacity: 0.6 })).toBe(true);
    expect(starts).toContain("translate(30px, -10px)|");
    expect(attachPane(el, 1)).toBe(true);
  });
  it("every pane on screen sits down again when one takes the window; hidden ones are left alone", () => {
    const a = pane("a");
    const b = pane("b", { x: 0, y: 0, w: 0, h: 0 });
    reseatPanes(stage);
    expect(a.style.transform).toBe("translate(0px, 0px)");
    expect(b.style.transform).toBe("");
    expect(RESEAT_OPACITY).toBeGreaterThan(0);
  });
});

describe("a rearrangement", () => {
  it("starts a moved pane a part of the way back, never further than the cap, close to its new size", () => {
    const from = shiftFrom({ x: 0, y: 0, w: 400, h: 600 }, { x: 800, y: 0, w: 400, h: 600 });
    expect(from).toEqual({ dx: -SHIFT_MAX, dy: 0, scale: 1, opacity: 0.7 });
    const near = shiftFrom({ x: 0, y: 0, w: 400, h: 600 }, { x: 50, y: 0, w: 400, h: 600 });
    expect(near?.dx).toBeCloseTo(-15);
    const grew = shiftFrom({ x: 0, y: 0, w: 400, h: 600 }, { x: 0, y: 0, w: 800, h: 600 });
    expect(grew?.scale).toBe(0.97);
    expect(grew?.dx).toBe(-SHIFT_MAX);
  });
  it("leaves a pane that did not move alone", () => {
    expect(shiftFrom({ x: 10, y: 10, w: 400, h: 600 }, { x: 11, y: 10, w: 400, h: 600 })).toBeNull();
  });
  it("moves the panes that changed place, not the new one and not the one with a flight of its own", () => {
    const a = pane("a", { x: 500, y: 0, w: 400, h: 300 });
    const b = pane("b", { x: 0, y: 0, w: 400, h: 300 });
    const c = pane("c", { x: 900, y: 0, w: 400, h: 300 });
    const fresh = pane("new");
    const before = new Map([["a", { x: 0, y: 0, w: 400, h: 300 }], ["b", { x: 0, y: 0, w: 400, h: 300 }], ["c", { x: 0, y: 0, w: 400, h: 300 }]]);
    shiftPanes(stage, before, "c");
    expect(a.style.transform).toBe("translate(0px, 0px)");
    expect(b.style.transform).toBe("");
    expect(c.style.transform).toBe("");
    expect(fresh.style.transform).toBe("");
  });
});

describe("the Agent side column's glide (sideGlide.ts)", () => {
  it("the side column does not also settle in: it glides from the window's edge", () => {
    const el = pane("side");
    el.setAttribute("data-side-col", "");
    expect(arrivePane(el)).toBe(false);
    expect(el.style.transform).toBe("");
  });

  it("the panes beside it are left alone while it glides", () => {
    const shell = document.createElement("div");
    shell.className = "shell side-gliding";
    document.body.appendChild(shell);
    shell.appendChild(stage);
    const el = pane("a", { x: 0, y: 0, w: 300, h: 300 });
    shiftPanes(stage, new Map([["a", { x: 0, y: 0, w: 600, h: 300 }]]));
    reseatPanes(stage);
    expect(el.style.transform).toBe("");
    expect(stage.style.transition).toBe("");
    document.body.appendChild(stage);
    shell.remove();
  });
});

describe("a swipe or an arrow step (swipeInPane)", () => {
  const startsOf = (el: HTMLElement) => {
    const starts: string[] = [];
    Object.defineProperty(el, "offsetWidth", { configurable: true, get: () => { starts.push(`${el.style.transform}|${el.style.opacity}`); return 400; } });
    return starts;
  };
  it("brings the next pane in from the right and the previous from the left, already half there, on the short page-turn timing", () => {
    const a = pane("a");
    const sa = startsOf(a);
    expect(swipeInPane(a, "next")).toBe(true);
    expect(sa).toContain(`translate(${SWIPE_SHIFT}px, 0px)|${SWIPE_OPACITY}`);
    expect(a.style.transition).toContain("--dur-slow");
    expect(a.style.transition).toContain("var(--ease,");
    expect(a.style.transition).not.toContain("--dur-settle");
    expect(followed[0]).toBeGreaterThanOrEqual(240);
    expect(followed[0]).toBeLessThan(400);
    const b = pane("b");
    const sb = startsOf(b);
    expect(swipeInPane(b, "prev")).toBe(true);
    expect(sb).toContain(`translate(-${SWIPE_SHIFT}px, 0px)|${SWIPE_OPACITY}`);
  });
  it("mirrors right to left", () => {
    const a = pane("a");
    a.style.direction = "rtl";
    const sa = startsOf(a);
    expect(swipeInPane(a, "next")).toBe(true);
    expect(sa).toContain(`translate(-${SWIPE_SHIFT}px, 0px)|${SWIPE_OPACITY}`);
  });
  it("a quick second step lands the first flight before it starts, and nothing is left when it lands", () => {
    const a = pane("a");
    swipeInPane(a, "next");
    const starts = startsOf(a);
    swipeInPane(a, "prev");
    expect(starts[0]).toBe(`translate(-${SWIPE_SHIFT}px, 0px)|${SWIPE_OPACITY}`);
    end(a);
    expect(a.getAttribute("style") ?? "").toBe("");
  });
  it("switches at once under reduced motion, with motion off, before the window was used, and for the slide-over", () => {
    const a = pane("a");
    applyMotion("reduced");
    expect(swipeInPane(a, "next")).toBe(false);
    applyMotion("off");
    expect(swipeInPane(a, "next")).toBe(false);
    applyMotion("full");
    setPaneMotionTouched(false);
    expect(swipeInPane(a, "next")).toBe(false);
    setPaneMotionTouched(true);
    a.setAttribute("data-slide-over", "shut");
    expect(swipeInPane(a, "next")).toBe(false);
    expect(a.getAttribute("style") ?? "").toBe("");
  });
});
