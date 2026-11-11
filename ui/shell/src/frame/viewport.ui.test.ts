// @vitest-environment happy-dom
// The visible viewport (NU5): the keyboard inset (--kb) and the visible height (--vvh) the shell writes on <html> from
// visualViewport, which the kit's palette, dialogs, sheets and toasts size themselves with.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installViewport, viewportInsets } from "./viewport";

describe("viewportInsets", () => {
  it("is nothing on a desktop, where the visual viewport is the window", () => {
    expect(viewportInsets(800, { height: 800, offsetTop: 0, scale: 1 })).toEqual({ kb: 0, vvh: 800 });
    expect(viewportInsets(800, undefined)).toEqual({ kb: 0, vvh: 800 });
    expect(viewportInsets(800, { height: 0, offsetTop: 0 })).toEqual({ kb: 0, vvh: 800 });
  });

  it("is the keyboard's height when it covers the bottom of the page", () => {
    expect(viewportInsets(844, { height: 508, offsetTop: 0, scale: 1 })).toEqual({ kb: 336, vvh: 508 });
    // iOS pans the visual viewport up to show the field: the keyboard still covers what lies below its bottom edge.
    expect(viewportInsets(844, { height: 508, offsetTop: 120, scale: 1 })).toEqual({ kb: 216, vvh: 508 });
    expect(viewportInsets(844.4, { height: 507.7, offsetTop: 0 })).toEqual({ kb: 337, vvh: 508 });
  });

  it("ignores a pinch zoom, whose visual viewport is small for another reason", () => {
    expect(viewportInsets(844, { height: 422, offsetTop: 200, scale: 2 })).toEqual({ kb: 0, vvh: 422 });
  });
});

/** A visualViewport stand-in: happy-dom has none. */
class FakeViewport extends EventTarget {
  constructor(public height: number, public offsetTop = 0, public scale = 1) { super(); }
  set(height: number, offsetTop = 0) { this.height = height; this.offsetTop = offsetTop; this.dispatchEvent(new Event("resize")); }
}

describe("installViewport", () => {
  const html = document.documentElement;
  const prop = (name: string) => html.style.getPropertyValue(name);
  let vv: FakeViewport;
  let stop: () => void = () => {};
  beforeEach(() => {
    vv = new FakeViewport(window.innerHeight);
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((f: FrameRequestCallback) => { f(0); return 1; });
  });
  afterEach(() => { stop(); vi.restoreAllMocks(); delete (window as { visualViewport?: unknown }).visualViewport; document.body.innerHTML = ""; });

  it("writes the visible height at once and no keyboard inset on a desktop", () => {
    stop = installViewport();
    expect(prop("--vvh")).toBe(`${window.innerHeight}px`);
    expect(prop("--kb")).toBe("");
  });

  it("follows the keyboard up and down, and brings the field being typed into back into view", () => {
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    const seen = vi.fn();
    field.scrollIntoView = seen;
    stop = installViewport();
    const full = window.innerHeight;
    vv.set(full - 300);
    expect(prop("--kb")).toBe("300px");
    expect(prop("--vvh")).toBe(`${full - 300}px`);
    expect(seen).toHaveBeenCalledWith({ block: "nearest" });
    vv.set(full - 300, 0); // the same keyboard again: no second scroll
    expect(seen).toHaveBeenCalledTimes(1);
    vv.set(full);
    expect(prop("--kb")).toBe("");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("does not move anything that is not a field", () => {
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    const seen = vi.fn();
    button.scrollIntoView = seen;
    stop = installViewport();
    vv.set(window.innerHeight - 280);
    expect(prop("--kb")).toBe("280px");
    expect(seen).not.toHaveBeenCalled();
  });

  it("stops listening and removes what it wrote", () => {
    stop = installViewport();
    vv.set(window.innerHeight - 200);
    expect(prop("--kb")).toBe("200px");
    stop();
    stop = () => {};
    expect(prop("--kb")).toBe("");
    expect(prop("--vvh")).toBe("");
    vv.set(window.innerHeight - 100);
    expect(prop("--kb")).toBe("");
  });

  it("does nothing where there is no visualViewport", () => {
    delete (window as { visualViewport?: unknown }).visualViewport;
    stop = installViewport();
    expect(prop("--vvh")).toBe("");
  });
});
