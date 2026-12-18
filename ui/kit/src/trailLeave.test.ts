// @vitest-environment happy-dom
// Leave as one motion (Trail, Labs): the send-off plays once per press, in the receiving app's tint, where the pressed control
// was (or where the app says the thing is); it never takes focus, keeps still with reduced motion, is skipped in a hidden window
// and has a system-colour outline in forced colours. The way back's `from` is read strictly, words only.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyFrameHidden, applyMotion, armTrailSendOff, readTrailFrom, TRAIL_FROM_PLACE_MAX, TRAIL_LEAVING_ATTR, TRAIL_PRESS_FRESH_MS, trailSendOff,
  withTrailFrom,
} from "./index";

let button: HTMLButtonElement;
const overlays = () => [...document.querySelectorAll<HTMLElement>(".mini-trail-leave")];
const press = (el: Element = button) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));

beforeEach(() => {
  armTrailSendOff();
  vi.useFakeTimers();
  button = document.createElement("button");
  button.textContent = "Make an app from this";
  button.getBoundingClientRect = () => ({ left: 40, top: 300, width: 180, height: 32, right: 220, bottom: 332, x: 40, y: 300, toJSON: () => ({}) }) as DOMRect;
  document.body.append(button);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  for (const o of overlays()) o.remove();
  button.remove();
  applyMotion("system"); applyFrameHidden(false);
  vi.useRealTimers();
});

describe("trailSendOff", () => {
  it("plays once per press: a ring in the receiving app's tint where the control was, and the control dips and lifts", () => {
    applyMotion("full");
    const before = document.activeElement;
    press();
    const s = trailSendOff("builder");
    expect(s.played).toBe(true);
    const [o] = overlays();
    expect(o?.dataset.to).toBe("builder");
    expect(o?.getAttribute("aria-hidden")).toBe("true");
    expect(o?.hasAttribute("data-still")).toBe(false);
    const at = o?.querySelector<HTMLElement>(".mini-trail-leave-at");
    expect(at?.style.transform).toBe("translate(40px, 300px)");
    expect(at?.style.width).toBe("180px");
    expect(o?.querySelector(".mini-trail-leave-ring")).toBeTruthy();
    expect(o?.querySelector("button, a, [tabindex]")).toBeNull();
    expect(button.hasAttribute(TRAIL_LEAVING_ATTR)).toBe(true);
    expect(document.activeElement).toBe(before);

    // The same press, sent off again (a second call from the same handler), plays nothing more.
    expect(trailSendOff("builder").played).toBe(false);
    expect(overlays()).toHaveLength(1);
    // It is short, and leaves nothing behind: the control ends where it was.
    vi.advanceTimersByTime(500);
    expect(overlays()).toHaveLength(0);
    expect(button.hasAttribute(TRAIL_LEAVING_ATTR)).toBe(false);
    // A new press plays a new one.
    press();
    expect(trailSendOff("canvas").played).toBe(true);
    expect(overlays()[0]?.dataset.to).toBe("canvas");
  });

  it("plays nothing without a box: no press, or a press too long ago", () => {
    expect(trailSendOff("creative").played).toBe(false);
    press();
    vi.advanceTimersByTime(TRAIL_PRESS_FRESH_MS + 1);
    expect(trailSendOff("creative").played).toBe(false);
    expect(overlays()).toHaveLength(0);
  });

  it("rings where the app says the thing is (a painted selection), and keeps the box a menu row had when it closed", () => {
    expect(trailSendOff("creative", { rect: { x: 10, y: 20, w: 300, h: 200 } }).played).toBe(true);
    expect(overlays()[0]?.querySelector<HTMLElement>(".mini-trail-leave-at")?.style.transform).toBe("translate(10px, 20px)");
    vi.advanceTimersByTime(500);
    // A menu row pressed, and the menu closed by the press's own handler before the hand-off went.
    const row = document.createElement("div");
    row.setAttribute("role", "menuitem");
    row.getBoundingClientRect = () => ({ left: 5, top: 6, width: 100, height: 28, right: 105, bottom: 34, x: 5, y: 6, toJSON: () => ({}) }) as DOMRect;
    document.body.append(row);
    press(row);
    row.remove();
    expect(trailSendOff("canvas").played).toBe(true);
    expect(overlays()[0]?.querySelector<HTMLElement>(".mini-trail-leave-at")?.style.transform).toBe("translate(5px, 6px)");
  });

  it("keeps still with reduced motion: the ring drawn still, nothing moves", () => {
    applyMotion("reduced");
    press();
    expect(trailSendOff("builder").played).toBe(true);
    expect(overlays()[0]?.hasAttribute("data-still")).toBe(true);
    expect(button.hasAttribute(TRAIL_LEAVING_ATTR)).toBe(false);
  });

  it("is skipped in a hidden window, and ends when the window is hidden while it plays", () => {
    applyFrameHidden(true);
    press();
    expect(trailSendOff("builder").played).toBe(false);
    expect(overlays()).toHaveLength(0);
    applyFrameHidden(false);
    press();
    expect(trailSendOff("builder").played).toBe(true);
    applyFrameHidden(true);
    expect(overlays()).toHaveLength(0);
    expect(button.hasAttribute(TRAIL_LEAVING_ATTR)).toBe(false);
  });

  it("is taken down at once when the hand-off did not go", () => {
    press();
    const s = trailSendOff("builder");
    s.cancel();
    expect(overlays()).toHaveLength(0);
    expect(button.hasAttribute(TRAIL_LEAVING_ATTR)).toBe(false);
  });
});

describe("the way back's from", () => {
  it("is added as words, one line, cut short; no place, no from", () => {
    expect(withTrailFrom({ project: "p1" }, "creative", "  Spring\nlaunch ")).toEqual({ project: "p1", from: { app: "creative", place: "Spring launch" } });
    expect(withTrailFrom({ project: "p1" }, "creative", "  ")).toEqual({ project: "p1" });
    expect(withTrailFrom({ go: "f1:2" }, "builder", null)).toEqual({ go: "f1:2" });
    const long = withTrailFrom({ project: "p1" }, "canvas", "x".repeat(300)).from;
    expect(long?.place.length).toBe(TRAIL_FROM_PLACE_MAX);
    expect(long?.place.endsWith("…")).toBe(true);
  });

  it("is read strictly: bad, extra and empty fields are no from; a long place is cut; an old way back has none", () => {
    const ok = { project: "p1", from: { app: "creative", place: "Spring launch" } };
    expect(readTrailFrom(ok, "builder")).toEqual({ app: "creative", place: "Spring launch" });
    expect(readTrailFrom({ project: "p1" })).toBeNull();
    expect(readTrailFrom({ project: "p1", from: "suggestion" })).toBeNull();
    expect(readTrailFrom({ from: { app: "creative", place: "Spring launch", by: "Asha Verma" } })).toBeNull();
    expect(readTrailFrom({ from: { app: "creative" } })).toBeNull();
    expect(readTrailFrom({ from: { app: "notes", place: "Spring launch" } })).toBeNull();
    expect(readTrailFrom({ from: { app: "creative", place: 7 } })).toBeNull();
    expect(readTrailFrom({ from: { app: "creative", place: " \n\u0000 " } })).toBeNull();
    expect(readTrailFrom({ from: ["creative", "Spring launch"] })).toBeNull();
    expect(readTrailFrom({ from: { app: "creative", place: "x".repeat(5000) } })).toBeNull();
    expect(readTrailFrom(ok, "creative")).toBeNull();
    expect(readTrailFrom({ from: { app: "canvas", place: `Launch\u2028board ${"y".repeat(200)}` } })?.place).toMatch(/^Launch board y+…$/);
    expect(readTrailFrom({ from: { app: "canvas", place: "x".repeat(300) } })?.place.length).toBe(TRAIL_FROM_PLACE_MAX);
    expect(readTrailFrom(null)).toBeNull();
  });
});

describe("trailLeave.css", () => {
  const css = readFileSync("src/trailLeave.css", "utf8");
  it("outlines in a system colour with forced colours", () => {
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*\.mini-trail-leave-ring \{[^}]*outline-color: Highlight/);
  });
  it("keeps still with reduced motion, stops in a hidden frame, and uses the kit's motion tokens only", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.mini-trail-leave-ring \{ animation-name: mini-trail-leave-still; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \[data-trail-leaving\] \{ animation: none; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/:root\[data-frame-hidden\] \.mini-trail-leave \{ display: none; \}/);
    expect(css).not.toMatch(/\d+m?s\b(?![^/]*\*\/)/);
    for (const t of ["--dur-settle", "--ease-settle", "--motion-shift", "--motion-settle", "--press-scale"]) expect(css).toContain(t);
  });
});
