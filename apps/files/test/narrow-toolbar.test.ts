// Visual pass at 390×800 and a third pane: the native workspace select was cut mid-word ("Active worl") because the
// item count took its room. The line under the list says it too, so the count is visually hidden at every width (still read by
// screen readers), not removed.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("hides the toolbar's item count visually, not from screen readers", () => {
  const rule = css.match(/^\.toolbar\.unified \.location-count \{([^}]*)\}/m);
  expect(rule?.[1]).toContain("clip-path: inset(50%)");
  expect(rule?.[1]).not.toContain("display: none");
});
