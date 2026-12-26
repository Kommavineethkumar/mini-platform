// The board of notes by tag (labs), the pure part: which groups stand, what is in them, and what a move writes.
import { describe, expect, it } from "vitest";
import { view, type NoteView } from "../src/core";
import { FIRST_TAGS, boardOf, groupsOf, hueOf, movedBack, movedText, movedWords, newText, reorder } from "../src/tagboard/model";

const note = (id: string, text: string, updatedAt = 1): NoteView => view({ id, text, pinned: false, createdAt: 1, updatedAt });
const notes = [note("a", "A #home"), note("b", "B #home #trip"), note("c", "C"), note("d", "D #trip/lisbon")];
const shape = (b: ReturnType<typeof boardOf>) => b.columns.map((c) => [c.tag, c.items.map((n) => n.id).join("")]);

describe("which groups stand", () => {
  it("nobody chose: the notes without a tag, then the most used tags; a note stands under each of its tags", () => {
    expect(shape(boardOf(notes, null))).toEqual([["", "c"], ["home", "ab"], ["trip", "b"], ["trip/lisbon", "d"]]);
    expect(boardOf(notes, null).beyond).toBe(0);
  });
  it("only the first tags stand by themselves, and the rest are named with how many notes stand nowhere", () => {
    const many = Array.from({ length: FIRST_TAGS + 3 }, (_, i) => note(`n${i}`, `N #tag${String.fromCharCode(97 + i)}`));
    const b = boardOf(many, null);
    expect(b.columns).toHaveLength(FIRST_TAGS);
    expect([b.others.length, b.beyond]).toEqual([3, 3]);
  });
  it("chosen: in that order, also while one is empty; a filter leaves out the empty ones", () => {
    expect(shape(boardOf(notes, ["soon", "trip"]))).toEqual([["soon", ""], ["trip", "b"]]);
    expect(boardOf(notes, ["soon", "trip"]).beyond).toBe(3);
    expect(shape(boardOf(notes, ["soon", "trip"], true))).toEqual([["trip", "b"]]);
  });
  it("no tag anywhere: one group to begin with", () => { expect(shape(boardOf([], null))).toEqual([["", ""]]); });
  it("what was kept is read with care", () => {
    expect(groupsOf({ groups: ["home", "home", "", 4, "Not a tag"] })).toEqual(["home", ""]);
    expect(groupsOf(null)).toBeNull();
    expect(groupsOf({ groups: "home" })).toBeNull();
  });
  it("a tag has one of eight colours, always the same", () => {
    for (const t of ["home", "trip", "ملاحظات", ""]) { expect(hueOf(t)).toBe(hueOf(t)); expect(hueOf(t)).toBeGreaterThanOrEqual(0); expect(hueOf(t)).toBeLessThan(8); }
  });
  it("a group goes before another, or to the end", () => {
    expect(reorder(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorder(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(reorder(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });
});

describe("what a move writes", () => {
  it("one tag for the other, and every other word stays", () => {
    expect(movedText("Plan\n\nWords.\n\n#home #work", "home", "trip")).toEqual({ text: "Plan\n\nWords.\n\n#work #trip" });
    expect(movedText("Plan", "", "trip")).toEqual({ text: "Plan\n\n#trip" });
    expect(movedText("Plan\n\n#trip", "trip", "")).toEqual({ text: "Plan" });
    expect(movedText("Plan #home", "home", "trip", true)).toEqual({ text: "Plan #home\n\n#trip" });
  });
  it("back again, but never a tag it had before", () => {
    expect(movedBack("New\n\n#trip", "home", "trip", false, false)).toEqual({ text: "New\n\n#home" });
    expect(movedBack("New\n\n#trip", "home", "trip", false, true)).toEqual({ text: "New\n\n#trip #home" });
  });
  it("a new note in a group, and what is said", () => {
    expect(newText("Ferry\n", "trip")).toEqual({ text: "Ferry\n\n#trip" });
    expect(newText("Ferry", "")).toEqual({ text: "Ferry" });
    expect(movedWords(["A"], "home", "trip", false)).toBe("Moved “A” to #trip");
    expect(movedWords(["A", "B"], "", "trip", false)).toBe("Added #trip to 2 notes");
    expect(movedWords(["A"], "home", "", false)).toBe("Took #home off “A”");
  });
});
