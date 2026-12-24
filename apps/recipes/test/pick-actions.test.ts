import { expect, it } from "vitest";
import { pickGroups } from "../src/pickActions";

const NOTES = [{ id: "notes.create.v1", title: "Create a note", appId: "n", appName: "Notes" }, { id: "notes.list.v1", title: "List notes", appId: "n", appName: "Notes" }];
const BOARD = [{ id: "b.report.v1", title: "Write a board update", appId: "b", appName: "Board", description: "A note of what moved" }, { id: "b.create.v1", title: "Create a task", appId: "b", appName: "Board" }];
const ALL = [["n", NOTES], ["b", BOARD]] as const;
const ids = (r: ReturnType<typeof pickGroups>) => r.groups.map((g) => [g.id, ...g.list.map((a) => a.id)]);

it("puts what is ticked first, once", () => {
  const r = pickGroups(ALL, new Set(["b.create.v1"]), "");
  expect(r.chosen.map((a) => a.id)).toEqual(["b.create.v1"]);
  expect(ids(r)).toEqual([["n", "notes.create.v1", "notes.list.v1"], ["b", "b.report.v1"]]);
});
it("finds by every word, in the title, the app or what it says of itself", () => {
  expect(ids(pickGroups(ALL, new Set(), " CREATE board "))).toEqual([["b", "b.create.v1"]]);
  expect(ids(pickGroups(ALL, new Set(), "note"))).toEqual([["n", "notes.create.v1", "notes.list.v1"], ["b", "b.report.v1"]]);
  expect(pickGroups(ALL, new Set(["b.create.v1"]), "zebra")).toEqual({ chosen: [], groups: [] });
});
