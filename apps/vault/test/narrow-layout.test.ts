// Visual pass, Spine at 334px: the generated password shrank to one dot beside Show / Generate again / Copy. In a
// narrow pane the field keeps 12 characters and the buttons wrap to a second line.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("keeps the generated password at least 12 characters wide in a narrow pane", () => {
  const narrow = css.slice(css.indexOf("@media (max-width: 640px)"));
  expect(narrow).toMatch(/\.secret-box \{[^}]*flex-wrap: wrap/);
  expect(narrow).toMatch(/\.secret-box input \{[^}]*min-width: 12ch/);
});
