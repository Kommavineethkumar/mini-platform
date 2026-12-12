// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GLASS_KEY_ATTR, trackGlassKey } from "./glassBridge";

let focus = true;
let hidden = false;
let stop: (() => void) | null = null;
const attr = () => document.documentElement.getAttribute(GLASS_KEY_ATTR);

beforeEach(() => {
  vi.useFakeTimers();
  focus = true; hidden = false;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focus);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
  document.documentElement.removeAttribute(GLASS_KEY_ATTR);
});
afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the glass key follows the window without blur events", () => {
  it("starts from hasFocus", () => {
    focus = false; stop = trackGlassKey(window);
    expect(attr()).toBe("off");
  });
  it("catches a silent loss of key on pointer and key activity", () => {
    stop = trackGlassKey(window);
    expect(attr()).toBe("on");
    for (const ev of ["pointermove", "pointerdown", "keydown"]) {
      focus = true; document.dispatchEvent(new Event(ev)); expect(attr()).toBe("on");
      focus = false; document.dispatchEvent(new Event(ev)); expect(attr()).toBe("off");
      focus = true; document.dispatchEvent(new Event(ev)); expect(attr()).toBe("on");
    }
  });
  it("catches it on the 500ms tick with no event at all", () => {
    stop = trackGlassKey(window);
    focus = false;
    vi.advanceTimersByTime(499); expect(attr()).toBe("on");
    vi.advanceTimersByTime(1); expect(attr()).toBe("off");
    focus = true; vi.advanceTimersByTime(500); expect(attr()).toBe("on");
  });
  it("writes only when the value changed", () => {
    stop = trackGlassKey(window);
    const set = vi.spyOn(document.documentElement, "setAttribute");
    vi.advanceTimersByTime(5000); document.dispatchEvent(new Event("pointermove"));
    expect(set).not.toHaveBeenCalled();
    focus = false; vi.advanceTimersByTime(500);
    expect(set).toHaveBeenCalledTimes(1);
  });
  it("does not run the tick while the document is hidden", () => {
    stop = trackGlassKey(window);
    hidden = true; focus = false;
    vi.advanceTimersByTime(5000); expect(attr()).toBe("on");
    hidden = false; document.dispatchEvent(new Event("visibilitychange")); expect(attr()).toBe("off");
  });
  it("removes its listeners, timer and observer on teardown", () => {
    stop = trackGlassKey(window);
    stop(); stop = null;
    expect(vi.getTimerCount()).toBe(0);
    focus = false;
    document.dispatchEvent(new Event("pointermove")); window.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(2000);
    expect(attr()).toBe("on");
    document.documentElement.removeAttribute(GLASS_KEY_ATTR); // the observer is gone too: nothing restores it
    return Promise.resolve().then(() => expect(attr()).toBeNull());
  });
});
