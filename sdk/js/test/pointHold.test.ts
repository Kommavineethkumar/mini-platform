// @vitest-environment happy-dom
// "Change it by pointing" on touch, inside an app (round thirty-one; CONTRACT § 5 "Pointing at an app's parts"): touches inside an app
// frame never reach the shell, so the SDK watches for the spec's two-finger long press itself and tells the shell `point.hold` with the
// named part between the fingers (or null). The fingers' position never leaves the frame. Only once the shell answers `point.held`
// does the frame keep the lifting fingers' click and context menu from its page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePointHeld, parsePointHoldMessage, POINT_HOLD_MS, POINT_HOLD_SLOP_PX, POINT_HOLD_SWALLOW_MS } from "@mini/types/pointParts";
import { makePoint } from "../src/pointParts";

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const box = (el: Element, x: number, y: number, w: number, h: number) => { el.getBoundingClientRect = () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON() {} }) as DOMRect; };
const LIST = { id: "note-list", label: "Notes list", section: "settings", row: "sort", rect: { x: 0, y: 40, w: 240, h: 500 } };

let t = 1_000;
const stops: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); t = 1_000; });
afterEach(() => { for (const s of stops.splice(0)) s(); vi.useRealTimers(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

function setup() {
  document.body.innerHTML = '<section data-mini-region="note-list"><button id="tag">#work</button></section><main id="text">Hi</main>';
  box(must(document.querySelector('[data-mini-region="note-list"]')), 0, 40, 240, 500);
  const tag = must(document.getElementById("tag"));
  let under: Element | null = tag;
  const seen: [number, number][] = [];
  (document as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = (x, y) => { seen.push([x, y]); return under; };
  const subs = new Map<string, (m: Record<string, unknown>) => void>();
  const post = vi.fn();
  const point = makePoint({ onBridge: (type, cb) => { subs.set(type, cb); }, post, getDocument: () => document, now: () => t });
  stops.push(point.watchHold(document));
  const finger = (type: string, id: number, x: number, y: number, pointerType = "touch") =>
    document.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, pointerType, bubbles: true }));
  const hold = (ms = POINT_HOLD_MS) => { finger("pointerdown", 1, 40, 100); finger("pointerdown", 2, 80, 140); vi.advanceTimersByTime(ms); t += ms; };
  const answer = (seq: unknown) => subs.get("point.held")?.({ mini: 1, type: "point.held", seq });
  const click = () => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true });
    tag.dispatchEvent(e);
    return e.defaultPrevented;
  };
  return { point, post, finger, hold, answer, click, seen, over: (el: Element | null) => { under = el; }, subs };
}

describe("the shared checks", () => {
  it("checks point.hold and point.held", () => {
    expect(parsePointHoldMessage({ seq: 2, part: LIST })).toEqual({ type: "point.hold", seq: 2, part: LIST });
    expect(parsePointHoldMessage({ seq: 2, part: null })).toEqual({ type: "point.hold", seq: 2, part: null });
    expect(parsePointHoldMessage({ seq: 2, part: { ...LIST, section: "nope" } })).toBeNull();
    expect(parsePointHoldMessage({ part: null })).toBeNull();
    expect(parsePointHeld({ seq: 2 })).toEqual({ seq: 2 });
    expect(parsePointHeld({ seq: "2" })).toBeNull();
  });
});

describe("the two-finger hold in a frame", () => {
  it("tells the shell the named part between the fingers, never where they are", () => {
    const { point, post, hold, seen } = setup();
    point.parts({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
    hold();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenLastCalledWith("point.hold", { seq: 1, part: LIST });
    // Looked up between the two fingers.
    expect(seen.at(-1)).toEqual([60, 120]);
  });

  it("works for an app that names no parts: the pane is the part", () => {
    const { post, hold } = setup();
    hold();
    expect(post).toHaveBeenLastCalledWith("point.hold", { seq: 1, part: null });
  });

  it("says nothing for one finger, a short hold, a drift, a lift or a mouse", () => {
    const { post, finger, hold } = setup();
    finger("pointerdown", 1, 40, 100);
    vi.advanceTimersByTime(POINT_HOLD_MS * 2);
    finger("pointerup", 1, 40, 100);
    hold(POINT_HOLD_MS - 50);
    finger("pointerup", 2, 80, 140);
    vi.advanceTimersByTime(100);
    finger("pointerup", 1, 40, 100);
    // Drifting further than the slop is a pinch or a pan, not a hold.
    finger("pointerdown", 1, 40, 100);
    finger("pointerdown", 2, 80, 140);
    finger("pointermove", 2, 80 + POINT_HOLD_SLOP_PX + 1, 140);
    vi.advanceTimersByTime(POINT_HOLD_MS);
    finger("pointerup", 1, 0, 0); finger("pointerup", 2, 0, 0);
    // A third finger is not the gesture either.
    finger("pointerdown", 1, 40, 100); finger("pointerdown", 2, 80, 140); finger("pointerdown", 3, 120, 140);
    vi.advanceTimersByTime(POINT_HOLD_MS);
    finger("pointerup", 1, 0, 0); finger("pointerup", 2, 0, 0); finger("pointerup", 3, 0, 0);
    finger("pointerdown", 1, 40, 100, "mouse"); finger("pointerdown", 2, 80, 140, "pen");
    vi.advanceTimersByTime(POINT_HOLD_MS);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the lifting fingers' click and context menu only after the shell answered that hold", () => {
    const { finger, hold, answer, click } = setup();
    hold();
    // No answer (the lab off): the page gets its click.
    expect(click()).toBe(false);
    // A stale or malformed answer keeps nothing either.
    answer(7);
    answer("1");
    expect(click()).toBe(false);
    answer(1);
    expect(click()).toBe(true);
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    // Only for a moment.
    t += POINT_HOLD_SWALLOW_MS + 1;
    expect(click()).toBe(false);
    finger("pointerup", 1, 0, 0); finger("pointerup", 2, 0, 0);
  });

  it("ignores an answer that comes after every finger lifted, and the same answer twice", () => {
    const { finger, hold, answer, click } = setup();
    hold();
    finger("pointerup", 1, 0, 0); finger("pointerup", 2, 0, 0);
    answer(1);
    expect(click()).toBe(false);
    hold();
    answer(2);
    t += POINT_HOLD_SWALLOW_MS + 1;
    answer(2);
    expect(click()).toBe(false);
  });

  it("watches a document once, and stops when uninstalled", () => {
    const { point, post, hold, finger } = setup();
    // Watching again (a reconnect) adds nothing: one hold is one message.
    point.watchHold(document);
    hold();
    expect(post).toHaveBeenCalledTimes(1);
    finger("pointerup", 1, 0, 0); finger("pointerup", 2, 0, 0);
    for (const s of stops.splice(0)) s();
    hold();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
