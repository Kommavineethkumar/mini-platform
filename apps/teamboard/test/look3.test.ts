// Seen on screen: "COMMENTS" in capitals under "Steps" and "Linked work" in an open task, and an empty date that looked set.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("writes every heading in an open task as its words are, like Steps and Linked work", () => {
  expect(css).toMatch(/\.sheet-body \.cap \{[^}]*text-transform: none/);
});

it("says No date in an empty date field, until someone is in it, and once where the field writes it itself", () => {
  expect(css).toMatch(/\.inp\[type="date"\]\[data-empty\]:not\(:focus, \.date-none \*\)::before \{ content: "No date"/);
  expect(css).toMatch(/\.inp\[type="date"\]\[data-empty\]:not\(:focus, \.date-none \*\)::-webkit-datetime-edit \{ opacity: 0/);
});

it("keeps the faces of who has a card open above the card under it", () => {
  expect(css).toMatch(/\.task-wrap:has\(\.t-here\) \{ z-index: 1/);
});

it("gives the count's place in a narrow head to the teammates who are here", () => {
  expect(css).toMatch(/@media \(max-width: 480px\) \{ \.tb-head-count:has\(~ \.tb-team > \.presence-stack\) \{ display: none/);
});

it("gives Recent activity in the head a full place to press and round corners for its focus ring", () => {
  expect(css).toMatch(/\.tb-team > \.collab-disclosure > summary \{[^}]*min-width: var\(--icon-hit\); border-radius: var\(--r-md\)/);
});
