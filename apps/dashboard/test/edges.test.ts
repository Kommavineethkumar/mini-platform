// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("no line is half a pixel wide: an ordinary screen loses it or draws it uneven", () => {
  const css = read("src/styles.css");
  expect(css).not.toMatch(/border[a-z-]*:\s*0?\.5px/);
});
