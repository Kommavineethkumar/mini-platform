// Settings' search in a narrow pane (a third of a split, a phone): its matches are whole rows that scroll, and where the list has the
// pane to itself the title stays, so the field does not jump up as the first letter is typed.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");

it("a match keeps its height, and the title stays where the list has the pane to itself", () => {
  expect(css).toMatch(/^\.set-hit \{ flex: none;/m);
  expect(css).toMatch(/\.set-responsive\[data-drill="list"\] \.set-layout > nav:has\(\.set-hits\) \.set-title \{ display: block; \}/);
});
