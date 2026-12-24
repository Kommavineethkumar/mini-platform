// Seen on screen: "COMMENTS" in capitals under "Steps" and "Linked work" in an open task.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("writes every heading in an open task as its words are, like Steps and Linked work", () => {
  expect(css).toMatch(/\.sheet-body \.cap \{[^}]*text-transform: none/);
});
