// First run's band (frame/Frame.tsx `Gate`) is a spacer and "Skip for now". The spacer has to take the free room, or the
// escape hatch slides to the band's left edge, away from the window's corner where it is meant to sit.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

it("the first-run band's spacer pushes Skip for now to the right", () => {
  expect(css).toMatch(/\.setup-band > \.grow \{[^}]*flex: 1\b/);
});
