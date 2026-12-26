// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("the buttons of a notice stay inside a narrow pane", () => {
  const css = read("src/styles.css");
  expect(css).toMatch(/\.ed \.ed-ext > \.mini-banner-actions \{ box-sizing: border-box; flex: 1 0 100%/);
});
