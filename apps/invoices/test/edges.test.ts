// How the app meets the edges of its pane (docs: the edge rules of 26 December 2026): one line where two parts meet, nothing cut square.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string): string => readFileSync(join(import.meta.dirname, "..", file), "utf8");

it("in a wide pane the line over the buttons ends with the form's edges", () => {
  const css = read("src/styles.css");
  expect(css).toMatch(/@container page \(min-width: 760px\) \{ \.save-bar \{ border-top-color: transparent;/);
});
