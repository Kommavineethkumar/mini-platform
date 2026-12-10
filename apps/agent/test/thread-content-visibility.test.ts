import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A long chat keeps every turn in the DOM (find-in-page, selection and scroll-to-item rely on it), so old turns skip
// layout and paint instead of being unmounted.
const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
const rule = css.match(/([^{}\n]*\.ag-thread > \[data-item\][^{}]*)\{([^}]*content-visibility[^}]*)\}/);

describe("agent thread old turns", () => {
  it("skips off-screen work on every row but the newest few", () => {
    expect(rule).not.toBeNull();
    expect(rule![1]).toContain(":nth-last-child(n+9)");
    expect(rule![2]).toMatch(/content-visibility: auto/);
  });

  it("keeps a row fully rendered while it holds focus, so an open menu is not contained", () => {
    expect(rule![1]).toContain(":not(:focus-within)");
  });

  it("remembers the measured height once a row has been seen", () => {
    expect(rule![2]).toMatch(/contain-intrinsic-size: auto \d+px/);
  });
});
