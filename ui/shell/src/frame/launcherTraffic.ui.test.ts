import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// The All apps launcher at narrow widths sits at the top of the window: its search icon was drawn under macOS's window buttons.
describe("the All apps launcher under macOS's window buttons", () => {
  const css = readFileSync(new URL("./launcher.css", import.meta.url), "utf8");
  it("keeps its top edge below the buttons' corner, wide and narrow, through the kit's --traffic-clear", () => {
    expect(css).toMatch(/\.lc-panel \{ --lc-top: max\([^;]*var\(--traffic-clear\)\);/);
    expect(css).toMatch(/@media \(max-width: 720px\) \{\s*\.lc-panel \{ --lc-top: max\(calc\(var\(--safe-top\) \+ 8px\), var\(--traffic-clear\)\);/);
  });
  it("the kit gives --traffic-clear 0 off macOS and the corner plus 8px where the buttons are shown", () => {
    const tokens = readFileSync(new URL("../../../kit/src/tokens.css", import.meta.url), "utf8");
    expect(tokens).toContain(":root { --traffic-clear: 0px; }");
    expect(tokens).toContain(":root[data-traffic-room] { --traffic-clear: calc(var(--traffic-h, 40px) + 8px); }");
  });
});
