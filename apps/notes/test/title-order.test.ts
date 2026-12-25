// Notes sorted by title: numbers stand in number order, so "Week 2" comes before "Week 10".
import { expect, it } from "vitest";
import { type Note, noteOrder, sortNotes, titleOf } from "../src/core";

it("puts Week 2 before Week 10, by both ways of sorting", () => {
  const notes = ["Week 10", "week 2", "Plan", "Week 1"].map((text, i) => ({ id: `n_${i}`, text, pinned: false, createdAt: 1, updatedAt: 1 }) as Note);
  const want = ["Plan", "Week 1", "week 2", "Week 10"];
  expect(sortNotes(notes, "title").map((n) => n.text)).toEqual(want);
  expect([...notes].sort(noteOrder("title", (n: Note) => titleOf(n.text))).map((n) => n.text)).toEqual(want);
});
