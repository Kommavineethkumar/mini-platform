// @vitest-environment happy-dom
// Arrive where you were sent (Trail, Labs): the moment plays once per arrival, says the line once, never takes focus, skips a
// hidden window, keeps still with reduced motion, and has a system-colour outline in forced colours.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  applyFrameHidden, applyMotion, TRAIL_ARRIVE_HOLD_MS, TRAIL_ARRIVE_LEAVE_MS, TRAIL_ARRIVING_ATTR, TrailArrive, trailArrivePlayed,
  trailArriveSaid, trailArriveWords, type TrailArrival, type TrailArriveProps,
} from "./index";

let root: HTMLElement;
let thing: HTMLElement;
let n = 0;
const arrival = (o: Partial<TrailArrival> = {}): TrailArrival => ({ key: `h${++n}`, from: "canvas", place: "Launch board", ...o });
const overlay = () => document.querySelector<HTMLElement>(".mini-trail-arrive");
const region = () => root.querySelector<HTMLElement>(".mini-trail-arrive-said");
const show = (p: TrailArriveProps) => act(() => { render(<TrailArrive target={() => thing} {...p} />, root); });

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div");
  thing = document.createElement("button");
  thing.textContent = "The prompt";
  document.body.append(root, thing);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove(); thing.remove();
  applyMotion("system"); applyFrameHidden(false);
  vi.useRealTimers();
});

describe("the words", () => {
  it("name the app and the place, on one line", () => {
    expect(trailArriveWords({ from: "canvas", place: "  Launch\nboard " })).toBe("From Canvas · Launch board");
    expect(trailArriveSaid({ from: "builder", place: "Tally" })).toBe("From Builder: Tally");
    expect(trailArriveWords({ from: "creative", place: "  " })).toBe("From Creative");
  });
});

describe("TrailArrive", () => {
  it("plays once: the ring in the sender's tint, the line, said once politely; it never takes focus", () => {
    applyMotion("full");
    const a = arrival({ from: "creative", place: "Spring launch" });
    const before = document.activeElement;
    show({ arrival: a });
    const o = overlay();
    expect(o?.dataset.from).toBe("creative");
    expect(o?.getAttribute("aria-hidden")).toBe("true");
    expect(o?.querySelector(".mini-trail-arrive-ring")).toBeTruthy();
    expect(o?.querySelector(".mini-trail-arrive-line")?.textContent).toBe("From CreativeSpring launch");
    expect(o?.querySelector(".mini-trail-arrive-line")?.getAttribute("title")).toBe("From Creative · Spring launch");
    expect(region()?.getAttribute("aria-live")).toBe("polite");
    expect(region()?.textContent).toBe("From Creative: Spring launch");
    expect(document.activeElement).toBe(before);
    expect(o?.querySelector("button, a, [tabindex]")).toBeNull();
    // The thing lifts into place, once.
    expect(thing.hasAttribute(TRAIL_ARRIVING_ATTR)).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(thing.hasAttribute(TRAIL_ARRIVING_ATTR)).toBe(false);
    expect(trailArrivePlayed(a.key)).toBe(true);

    // A re-render, and the same arrival handed in again (a remount), play nothing more.
    show({ arrival: { ...a } });
    expect(thing.hasAttribute(TRAIL_ARRIVING_ATTR)).toBe(false);
    act(() => { vi.advanceTimersByTime(TRAIL_ARRIVE_HOLD_MS - 500); });
    expect(overlay()?.hasAttribute("data-leaving")).toBe(true);
    act(() => { vi.advanceTimersByTime(TRAIL_ARRIVE_LEAVE_MS); });
    expect(overlay()).toBeNull();
    expect(region()?.textContent).toBe("");
    act(() => { render(null, root); });
    show({ arrival: a });
    expect(overlay()).toBeNull();
    expect(region()?.textContent).toBe("");
  });

  it("plays a new arrival after an earlier one", () => {
    show({ arrival: arrival({ place: "One" }) });
    show({ arrival: arrival({ from: "builder", place: "Two" }) });
    expect(overlay()?.dataset.from).toBe("builder");
    expect(region()?.textContent).toBe("From Builder: Two");
  });

  it("keeps still with reduced motion: no lift, the ring drawn still", () => {
    applyMotion("reduced");
    show({ arrival: arrival() });
    expect(overlay()?.hasAttribute("data-still")).toBe(true);
    expect(thing.hasAttribute(TRAIL_ARRIVING_ATTR)).toBe(false);
    expect(region()?.textContent).toBe("From Canvas: Launch board");
  });

  it("is skipped in a hidden window, and not played later when it shows", () => {
    applyFrameHidden(true);
    const a = arrival();
    show({ arrival: a });
    expect(overlay()).toBeNull();
    expect(region()?.textContent).toBe("");
    expect(thing.hasAttribute(TRAIL_ARRIVING_ATTR)).toBe(false);
    applyFrameHidden(false);
    show({ arrival: { ...a } });
    expect(overlay()).toBeNull();
  });

  it("ends when the window is hidden while it plays", () => {
    show({ arrival: arrival() });
    expect(overlay()).toBeTruthy();
    act(() => { applyFrameHidden(true); });
    expect(overlay()).toBeNull();
    expect(region()?.textContent).toBe("");
  });

  it("rings a painted thing where it is drawn, and a whole screen from its edge", () => {
    show({ arrival: arrival(), rect: () => ({ x: 40, y: 200, w: 300, h: 120 }) });
    const at = document.querySelector<HTMLElement>(".mini-trail-arrive-at");
    expect(at?.style.transform).toBe("translate(40px, 200px)");
    expect(at?.style.width).toBe("300px");
    act(() => { render(null, root); });
    show({ arrival: arrival(), edge: true });
    expect(overlay()?.hasAttribute("data-edge")).toBe(true);
  });

  it("stays quiet to screen readers where the app says it already", () => {
    show({ arrival: arrival(), announce: false });
    expect(overlay()).toBeTruthy();
    expect(region()).toBeNull();
  });

  it("draws no line where the app's own note says the same words, and still lands and rings the thing", () => {
    show({ arrival: arrival(), line: false });
    expect(overlay()?.querySelector(".mini-trail-arrive-line")).toBeNull();
    expect(overlay()?.querySelector(".mini-trail-arrive-ring")).toBeTruthy();
    expect(region()?.textContent).toBe("From Canvas: Launch board");
  });
});

describe("trailArrive.css", () => {
  const css = readFileSync("src/trailArrive.css", "utf8");
  it("outlines in a system colour with forced colours", () => {
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*\.mini-trail-arrive-ring \{[^}]*outline-color: Highlight/);
  });
  it("keeps still with reduced motion, stops in a hidden frame, and uses the kit's motion tokens only", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.mini-trail-arrive-ring \{ animation-name: mini-trail-arrive-still; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/:root\[data-frame-hidden\] \.mini-trail-arrive \{ display: none; \}/);
    expect(css).not.toMatch(/\d+m?s\b(?![^/]*\*\/)/);
    for (const t of ["--dur-settle", "--ease-settle", "--motion-shift", "--motion-settle", "--dur-loop-slow"]) expect(css).toContain(t);
  });
});
