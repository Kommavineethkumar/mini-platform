import { describe, expect, it } from "vitest";
import { findActions, findIn } from "./findIn";

const menu = ["Open", "Rename…", "Copy its path", "Show in Files", "Mark as done", "Move to Trash"].map((title, i) => ({ id: String(i), title }));
const titles = (q: string) => findActions(menu, q).map((a) => a.title);

describe("finding an action in the menu", () => {
  it("takes the other words people have for it", () => {
    expect(titles("delete")).toEqual(["Move to Trash"]);
    expect(titles("reveal")).toEqual(["Show in Files"]);
    expect(titles("complete")).toEqual(["Mark as done"]);
  });
  it("forgives a slip when nothing has the words as typed", () => {
    expect(titles("renmae")).toEqual(["Rename…"]);
    expect(titles("delte")).toEqual(["Move to Trash"]);
  });
  it("puts what is called by the word before what only means it", () => {
    expect(findActions([{ id: "t", title: "Move to Trash" }, { id: "d", title: "Delete for good" }], "delete").map((a) => a.id)).toEqual(["d", "t"]);
  });
  it("finds nothing for words that are no slip of anything", () => expect(titles("zebra")).toEqual([]));
});

describe("finding a row on a screen", () => {
  const lists = [[{ id: "a", title: "Team calendar" }], [{ id: "b", title: "Calls" }, { id: "c", title: "Colander" }]];
  const find = (q: string) => findIn(lists, q, (x) => x).map((l) => l.map((x) => x.title));
  it("forgives a slip, in every section at once", () => expect(find("calender")).toEqual([["Team calendar"], []]));
  it("does not guess while any section has the words", () => expect(find("cal")).toEqual([["Team calendar"], ["Calls"]]));
});
