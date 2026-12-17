// @vitest-environment happy-dom
// Shapes with the neutral look (frames, plain rectangles) are boundaries on the board: their outline must come from a
// token that keeps 3:1 against the ground in every theme, not from the hairline used for list rules (about 1.8:1).
import { describe, expect, it } from "vitest";
import { readPalette } from "../src/palette";

describe("palette", () => {
  it("draws neutral outlines with the faint ink, not the hairline", () => {
    const el = document.createElement("div");
    el.style.setProperty("--faint", "rgb(10, 20, 30)");
    el.style.setProperty("--hair3", "rgba(0, 0, 0, 0.24)");
    document.body.append(el);
    const pal = readPalette(el);
    expect(pal.fills.neutral.stroke).toBe("rgb(10, 20, 30)");
    el.remove();
  });
});

describe("palette shade", () => {
  it("reads the soft shade stickies rest on, and leaves it out for a theme without one", () => {
    const el = document.createElement("div");
    document.body.append(el);
    expect(readPalette(el).shadow).toBeUndefined();
    el.style.setProperty("--scrim-picker", "rgba(0, 0, 0, 0.17)");
    expect(readPalette(el).shadow).toBe("rgba(0, 0, 0, 0.17)");
    el.remove();
  });
});
