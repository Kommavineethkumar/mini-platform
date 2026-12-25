// The file list's order: folders first, and numbers in number order, as Files has them.
import { expect, it } from "vitest";
import { sortEntries } from "../src/files";

it("puts list-2 before list-10, and folders before files", () => {
  const names = ["list-10.csv", "b", "list-2.csv", "List-1.csv", "a"];
  const entries = names.map((name) => ({ name, kind: name.length === 1 ? "dir" : "file" })) as unknown as Parameters<typeof sortEntries>[0];
  expect(sortEntries(entries).map((e) => e.name)).toEqual(["a", "b", "List-1.csv", "list-2.csv", "list-10.csv"]);
});
