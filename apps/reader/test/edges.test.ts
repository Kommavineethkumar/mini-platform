// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("the heading of a found table keeps its line while rows pass under it", () => {
  const css = read("src/labs/labs.css");
  expect(css).toContain(".tbl-grid table { border-collapse: separate; border-spacing: 0; }");
});

it("the offer to fill in a form stands above the line on time left in a narrow pane", () => {
  const css = read("src/styles.css");
  expect(css).toMatch(/@media \(max-width: 720px\) \{ \.reader:has\(\.readleft\) \.fill-offer \{ bottom: calc\(var\(--sp-10\)/);
});
