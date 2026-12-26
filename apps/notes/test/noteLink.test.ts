// A link to a note: what is copied, which one a press is on, and where a copy's title is.
import { expect, it } from "vitest";
import { linkTo, noteLinkAt, titleSpan } from "../src/noteLink";

it("links to a note by its title, unless the title cannot stand in a link", () => {
  expect(linkTo(" Trip plan ")).toBe("[[Trip plan]]");
  for (const title of ["", "Plan [old]", "a | b"]) expect(linkTo(title)).toBeNull();
});

it("finds the link a press is on, and none in code or beside it", () => {
  const text = "See [[Trip plan]] and [[Shopping|the list]].\n`[[Code]]`";
  const at = (words: string) => noteLinkAt(text, text.indexOf(words) + 1);
  expect(at("Trip")).toBe("Trip plan");
  expect(at("the list")).toBe("Shopping");
  expect(at("and")).toBeUndefined();
  expect(at("Code")).toBeUndefined();
  expect(noteLinkAt("```\n[[Trip]]\n```", 8)).toBeUndefined();
});

it("knows where a title's words are", () => {
  const span = (text: string) => text.slice(...titleSpan(text));
  expect(span("# Copy of Plan\nwords")).toBe("Copy of Plan");
  expect(span("\n- Copy of milk")).toBe("Copy of milk");
  expect(span("Copy of Untitled")).toBe("Copy of Untitled");
});
