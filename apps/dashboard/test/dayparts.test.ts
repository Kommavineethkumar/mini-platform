// A dashboard for each part of the day (Labs): the parts by the clock, what is read back, which tiles wait, and the words.
import { expect, it } from "vitest";
import { exportDoc } from "../src/core/doc";
import { parseParts, partAt, partOf, partsOf, waitingAt, waitingLine, withPart } from "../src/core/dayparts";
import type { Instance } from "../src/core/types";

const clock = (id: string): Instance => ({ id, ref: { t: "builtin", id: "clock" }, size: "s" });
const needs: Instance = { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "m" };

it("goes by the local clock: before 12, 12 to 5 PM, after 5 PM", () => {
  const at = (h: number, m = 0) => partAt(new Date(2026, 2, 29, h, m).getTime()); // a day the clocks change in much of Europe
  expect([at(0), at(11, 59), at(12), at(16, 59), at(17), at(23, 59)]).toEqual(["morning", "morning", "day", "day", "evening", "evening"]);
});

it("reads back only known parts under tile ids", () => {
  expect(parseParts({ a: "morning", b: "night", "c d": "day", e: 3, f: "evening" })).toEqual({ a: "morning", f: "evening" });
  for (const v of [null, undefined, "x", 4, ["morning"]]) expect(parseParts(v)).toEqual({});
});

it("keeps, changes and forgets", () => {
  const r = withPart(withPart({}, "a", "morning"), "b", "evening");
  expect(withPart(r, "a", null)).toEqual({ b: "evening" });
  expect(partsOf(r, [clock("a")])).toEqual({ a: "morning" });
  expect(exportDoc({ v: 1, items: [clock("a")], customs: {}, edited: true, seeded: [] })).not.toContain("morning");
});

it("tiles for another part wait; Needs you never does", () => {
  const r = { a: "morning", b: "evening", n: "evening" } as const;
  const items = [clock("a"), clock("b"), clock("c"), needs];
  expect([...waitingAt(r, items, "day").keys()]).toEqual(["a", "b"]);
  expect([...waitingAt(r, items, "evening").keys()]).toEqual(["a"]);
  expect(partOf(r, needs)).toBeNull();
  expect(partOf({}, clock("toString"))).toBeNull();
});

it("says what comes next first", () => {
  const w = new Map([["a", "morning"], ["b", "evening"], ["c", "evening"]] as const);
  expect(waitingLine(w, "day")).toBe("2 more for the evening and 1 for the morning");
  expect(waitingLine(new Map([["a", "day"]] as const), "morning")).toBe("1 more for the middle of the day");
  expect(waitingLine(new Map(), "day")).toBe("");
});
