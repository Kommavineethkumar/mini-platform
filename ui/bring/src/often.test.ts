import { expect, it } from "vitest";
import { readOften } from "./often";

it("reads how often as people and tools write it", () => {
  const says = (cell: string) => { const r = readOften(cell); return r && r !== "once" ? `${r.every} ${r.unit}` : r; };
  for (const [cell, want] of [
    ["Monthly", "1 month"], ["per month", "1 month"], ["/mo", "1 month"], ["mo", "1 month"], ["every month", "1 month"], ["a year", "1 year"], ["Annually", "1 year"], ["Annual", "1 year"], ["Every 2 Weeks", "2 week"], ["bi-weekly", "2 week"], ["every other week", "2 week"],
    ["Quarterly", "3 month"], ["every quarter", "3 month"], ["semi-annual", "6 month"], ["half yearly", "6 month"], ["Twice a year", "6 month"], ["12 mo", "12 month"], ["6mo", "6 month"], ["30 days", "30 day"], ["30 day(s)", "30 day"], ["every three months", "3 month"], ["1y", "1 year"], ["every day", "1 day"], ["3-month", "3 month"], ["Weekly.", "1 week"],
  ] as const) expect(says(cell), cell).toBe(want);
  expect(["One time", "one-off", "never", "does not repeat"].map(says)).toEqual(["once", "once", "once", "once"]);
  for (const cell of ["", "90", "0 days", "sometimes", "constructor", "__proto__", "every blue moon", "x".repeat(1000)]) expect(says(cell), cell).toBeNull();
});
