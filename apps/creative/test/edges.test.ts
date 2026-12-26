// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("A Welcome home tile keeps its round corners and its shadow", () => {
  const css = read("src/LiveRooms.css");
  expect(css).not.toMatch(/\.live-tile\b[^{]*\{[^}]*overflow:\s*(hidden|clip)/);
});

it("the bar of Home stays on one line in a narrow pane", () => {
  const css = read("src/styles.css");
  expect(css).toContain(".creative-app:is(.home, .session) > .bar { column-gap: var(--sp-1); }");
});
