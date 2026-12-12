// Visual pass at 390×800 and a third pane: the native workspace select was cut mid-word ("Active worl") because the
// item count took its room. Under 480px the count is visually hidden (still read by screen readers), not removed.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("hides the toolbar's item count visually, not from screen readers, under 480px", () => {
  const rule = css.match(/@media \(max-width: 480px\) \{ \.toolbar\.unified \.location-count \{([^}]*)\}/);
  expect(rule?.[1]).toContain("clip-path: inset(50%)");
  expect(rule?.[1]).not.toContain("display: none");
});
