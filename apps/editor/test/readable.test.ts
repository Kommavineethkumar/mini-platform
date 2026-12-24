import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

it("no Editor rule draws text in a fill colour or dims it under 4.5:1", () => {
  expect(unreadable("src")).toEqual([]);
});
it("forced colours outline the picked line of Find in files", () => {
  expect(readFileSync("src/styles.css", "utf8")).toMatch(/\.ed \.fif \[aria-selected="true"\][^{]*\{ outline: 1px solid Highlight/);
});
