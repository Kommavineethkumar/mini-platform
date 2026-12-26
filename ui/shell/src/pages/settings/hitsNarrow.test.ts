// Settings' search in a narrow pane (a third of a split, a phone): its matches are whole rows that scroll. They were pressed into a
// list 84px high, each printed over the next.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");

it("a match keeps its height, and has the pane where the list of sections has it", () => {
  expect(css).toMatch(/^\.set-hit \{ flex: none;/m);
  expect(css).toMatch(/\.set-responsive\[data-drill="list"\] \.set-layout \.set-hits \{ max-height: none; \}/);
  expect(css).not.toMatch(/\.set-hits \{ max-height: 84px/);
});
