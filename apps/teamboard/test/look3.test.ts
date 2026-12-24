// Seen on screen: "COMMENTS" in capitals under "Steps" and "Linked work" in an open task, and an empty date that looked set.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("writes every heading in an open task as its words are, like Steps and Linked work", () => {
  expect(css).toMatch(/\.sheet-body \.cap \{[^}]*text-transform: none/);
});

it("says No date in an empty date field, until someone is in it", () => {
  expect(css).toMatch(/\.inp\[type="date"\]\[data-empty\]:not\(:focus\)::before \{ content: "No date"/);
  expect(css).toMatch(/\.inp\[type="date"\]\[data-empty\]:not\(:focus\)::-webkit-datetime-edit \{ opacity: 0/);
});
