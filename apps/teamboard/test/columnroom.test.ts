// Room in a column (Labs), the pure part: the numbers kept on this device, and what a header reads.
import { expect, it } from "vitest";
import { columnRoomKey, overBy, overNote, parseColumnRoom, roomCount, roomLabel, validRoom, withRoom } from "../src/columnRoom";

it("keeps whole numbers from 1 to 99 and drops the rest", () => {
  expect(parseColumnRoom({ columns: { a: 3, b: 0, c: "4", d: 2.5, e: 100, f: 99, g: null } })).toEqual({ a: 3, f: 99 });
  for (const bad of [null, undefined, 3, [], {}, { columns: [3] }, { columns: "x" }]) expect(parseColumnRoom(bad)).toEqual({});
  expect([1, 99, 0, 100, 1.5, Number.NaN, "3", null].map(validRoom)).toEqual([true, true, false, false, false, false, false, false]);
});
it("sets and removes one column's number", () => { expect([withRoom({ a: 3 }, "b", 2), withRoom({ a: 3, b: 2 }, "a", null)]).toEqual([{ a: 3, b: 2 }, { b: 2 }]); });
it("reads as words", () => {
  expect([overBy(4, 3), overBy(3, 3), overBy(9, null)]).toEqual([1, 0, 0]);
  expect([roomCount(4, 3, 4), roomCount(4, 3, 2), roomCount(4, null, 4), roomCount(4, null, 2), roomCount(0, null, 0)]).toEqual(["4 of 3", "2 shown, 4 of 3", "4", "2 of 4", "0"]);
  expect(roomLabel("Doing", 1, null)).toBe("Doing: 1 card. Set how many it should hold");
  expect(roomLabel("Doing", 4, 3)).toBe("Doing: 4 cards, and you want at most 3. 1 over. Change how many it should hold");
  expect([overNote("Doing", 4, 3), overNote("Doing", 3, 3), overNote("Doing", 4, null)]).toEqual(["Doing now holds 4, 1 over the 3 you set.", "", ""]);
});
it("has one key per board", () => { expect([columnRoomKey({}), columnRoomKey({ project: "acct/prj_1" })]).toEqual(["teamboard.columnroom.workspace", "teamboard.columnroom.prj_1"]); });
