import { expect, it } from "vitest";
import { endingOf, lostEnding, withEnding } from "../src/nameEnding";

it("knows an ending from a dot in the words", () => {
  expect(["lease.txt", "a.b.PDF", "song.mp3", "plan v1.2", "notes", ".gitignore", "a.", "x.somethinglong"].map(endingOf)).toEqual([".txt", ".PDF", ".mp3", "", "", "", "", ""]);
});

it("offers back only an ending that is gone, not one that was changed", () => {
  expect(lostEnding("lease.txt", "flat lease")).toBe(".txt");
  expect(lostEnding("lease.txt", "plan v1.2 ")).toBe(".txt");
  expect(lostEnding("lease.txt", "lease.md")).toBe("");
  expect(lostEnding("Makefile", "Make")).toBe("");
  expect(lostEnding("lease.txt", "  ")).toBe("");
  expect(withEnding("flat lease. ", ".txt")).toBe("flat lease.txt");
});
