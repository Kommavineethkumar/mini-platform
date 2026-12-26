// A focus ring that draws: `--focus-ring` is a colour, so as a shadow it draws nothing (developer/ui-guidelines.md, "Focus is visible").
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the size names under Three sizes draw a focus ring (a colour is not a shadow, so the old rule drew nothing)", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.bd-size-name:focus-visible \{ outline: 2px solid var\(--focus-ring\)/);
  expect(css).not.toMatch(/box-shadow: var\(--focus-ring\)/);
});
