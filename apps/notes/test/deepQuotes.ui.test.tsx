// @vitest-environment happy-dom
// A line of thousands of ">" (a banner pasted from a log, a mail quoted without end) opens like any other note.
import { render } from "preact";
import { expect, it } from "vitest";
import { Markdown } from "../src/markdown";

it("draws quotes inside quotes up to a point, and the marks past it as words", () => {
  const root = document.createElement("div");
  render(<Markdown note text={`Log\n${">".repeat(20_000)} the end\nAfter`} />, root);
  expect(root.querySelectorAll("blockquote")).toHaveLength(40);
  expect(root.textContent).toContain("> the end");
  expect(root.textContent).toContain("After");
  render(<Markdown note text={"Mail\n> one\n> > two\n> > > three"} />, root);
  expect(root.querySelectorAll("blockquote")).toHaveLength(3);
});
