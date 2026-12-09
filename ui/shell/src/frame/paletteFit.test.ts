import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fitting, moreAt, scrollToShow } from "./paletteFit";

describe("palette head at narrow widths", () => {
  it("marks which ends of the scope row hide tabs", () => {
    expect(moreAt(0, 300, 300)).toEqual({ start: false, end: false });
    expect(moreAt(0, 300, 500)).toEqual({ start: false, end: true });
    expect(moreAt(100, 300, 500)).toEqual({ start: true, end: true });
    expect(moreAt(200, 300, 500)).toEqual({ start: true, end: false });
  });

  it("scrolls just enough to show the selected tab with room beside it", () => {
    expect(scrollToShow(0, 300, 50, 60)).toBe(0); // already in view
    expect(scrollToShow(0, 300, 400, 60)).toBe(184); // past the right edge: its right side + 24 at the edge
    expect(scrollToShow(200, 300, 100, 60)).toBe(76); // past the left edge
    expect(scrollToShow(200, 300, 10, 60)).toBe(0); // never negative
  });

  it("shows the longest placeholder that fits instead of cutting one", () => {
    const opts = ["Search apps, actions, clipboard, or ask", "Search apps, actions, or ask", "Search or ask"];
    const m = (s: string) => s.length * 8;
    expect(fitting(opts, 400, m)).toBe(opts[0]);
    expect(fitting(opts, 250, m)).toBe(opts[1]);
    expect(fitting(opts, 50, m)).toBe(opts[2]);
  });

  it("keeps the palette below macOS's window buttons, through the frame's reservation", () => {
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    expect(css).toContain(".shell.traffic { --pal-traffic-top: var(--frame-traffic-top, var(--traffic-h)); }");
    const pals = css.match(/\.palette \{ --pal-top:[^;]+;/g) ?? [];
    expect(pals.length).toBe(2);
    for (const p of pals) expect(p).toContain("calc(var(--pal-traffic-top, 0px) + 8px)");
  });
});
