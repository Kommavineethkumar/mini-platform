// A focus ring that draws: `--focus-ring` is a colour, so as a shadow it draws nothing (developer/ui-guidelines.md, "Focus is visible").
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the size names in Test draw a focus ring (a colour is not a shadow, so the old rule drew nothing)", () => {
  const css = readFileSync(new URL("../src/ui/TestFix.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.bd-dev-name:focus-visible \{ outline: 2px solid var\(--focus-ring\)/);
  expect(css + readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")).not.toMatch(/box-shadow: var\(--focus-ring\)/);
});
