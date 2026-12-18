// @vitest-environment happy-dom
// Hop in (hop.ts): a session grows out of the row, ticket or bar that was pressed to open it, and simply appears under
// reduced motion.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOP_FRESH_MS, hopFrom, hopInsets, insetClip, playHop, takeHop, tokenMs } from "../src/hop";

function box(top: number, left: number, width: number, height: number): Element {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ top, left, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  return el;
}

afterEach(() => {
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-motion-off");
  takeHop();
  for (const r of document.querySelectorAll(".creative-hop-ring")) r.remove();
});

describe("remembering the press", () => {
  it("keeps the pressed box once, and only while it is fresh", () => {
    hopFrom(box(100, 20, 300, 48), 1000);
    expect(takeHop(1200)).toEqual({ top: 100, left: 20, width: 300, height: 48, at: 1000 });
    expect(takeHop(1200)).toBeNull();
    hopFrom(box(100, 20, 300, 48), 1000);
    expect(takeHop(1000 + HOP_FRESH_MS + 1)).toBeNull();
  });

  it("keeps nothing under reduced motion, with motion off, or for a box with no size", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    hopFrom(box(100, 20, 300, 48), 1000);
    expect(takeHop(1000)).toBeNull();
    document.documentElement.removeAttribute("data-motion");
    document.documentElement.setAttribute("data-motion-off", "");
    hopFrom(box(100, 20, 300, 48), 1000);
    expect(takeHop(1000)).toBeNull();
    document.documentElement.removeAttribute("data-motion-off");
    hopFrom(box(100, 20, 0, 0), 1000);
    expect(takeHop(1000)).toBeNull();
    hopFrom(null, 1000);
    expect(takeHop(1000)).toBeNull();
  });

  it("forgets an older press when a new one is not kept", () => {
    hopFrom(box(100, 20, 300, 48), 1000);
    hopFrom(box(100, 20, 0, 0), 1001);
    expect(takeHop(1002)).toBeNull();
  });
});

describe("the insets that clip the screen to the press", () => {
  it("measures from each edge of the screen, never below 0", () => {
    expect(hopInsets({ top: 100, left: 20, width: 300, height: 48 }, { top: 0, left: 0, width: 800, height: 600 }))
      .toEqual({ t: 100, r: 480, b: 452, l: 20 });
    expect(hopInsets({ top: -10, left: -5, width: 900, height: 700 }, { top: 0, left: 0, width: 800, height: 600 }))
      .toEqual({ t: 0, r: 0, b: 0, l: 0 });
  });

  it("gives nothing when the press lies outside the screen", () => {
    expect(hopInsets({ top: 700, left: 0, width: 100, height: 40 }, { top: 0, left: 0, width: 800, height: 600 })).toBeNull();
  });

  it("writes a rounded inset clip", () => {
    expect(insetClip({ t: 1, r: 2, b: 3, l: 4 }, "10px")).toBe("inset(1px 2px 3px 4px round 10px)");
  });

  it("reads a duration token in ms or s", () => {
    expect(tokenMs("240ms", 0)).toBe(240);
    expect(tokenMs(" .3s", 0)).toBe(300);
    expect(tokenMs("", 99)).toBe(99);
    expect(tokenMs(undefined, 99)).toBe(99);
  });
});

describe("playing the hop", () => {
  it("grows the screen out of the pressed box and spreads a ring that goes when it ends", () => {
    const screen = box(0, 0, 800, 600) as HTMLElement;
    const animate = vi.fn(() => ({ onfinish: null, oncancel: null }) as unknown as Animation);
    screen.animate = animate;
    const ringAnim: { onfinish: (() => void) | null } = { onfinish: null };
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    const had = proto.animate;
    proto.animate = function (this: HTMLElement) { return ringAnim; };
    try {
      expect(playHop(screen, { top: 100, left: 20, width: 300, height: 48, at: 0 })).toBe(true);
      const frames = (animate.mock.calls[0] as unknown[])[0] as { clipPath: string; opacity: number }[];
      expect(frames[0]?.clipPath).toMatch(/^inset\(100px 480px 452px 20px round /);
      expect(frames[1]?.clipPath).toBe("inset(0px 0px 0px 0px round 0px)");
      const ring = document.querySelector<HTMLElement>(".creative-hop-ring");
      expect(ring?.getAttribute("aria-hidden")).toBe("true");
      expect(ring?.style.getPropertyValue("--hop-x")).toBe("170px");
      ringAnim.onfinish?.();
      expect(document.querySelector(".creative-hop-ring")).toBeNull();
    } finally {
      proto.animate = had;
    }
  });

  it("does nothing without a press, under reduced motion, or where nothing can animate", () => {
    const screen = box(0, 0, 800, 600) as HTMLElement;
    expect(playHop(screen, null)).toBe(false);
    (screen as unknown as { animate: unknown }).animate = undefined;
    expect(playHop(screen, { top: 100, left: 20, width: 300, height: 48, at: 0 })).toBe(false);
    screen.animate = vi.fn() as unknown as HTMLElement["animate"];
    document.documentElement.setAttribute("data-motion", "reduced");
    expect(playHop(screen, { top: 100, left: 20, width: 300, height: 48, at: 0 })).toBe(false);
    expect(screen.animate).not.toHaveBeenCalled();
  });
});
