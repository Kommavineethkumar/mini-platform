import { expect, it } from "vitest";
import { daysInARow, readRun, withPast } from "../src/daysInARow";

it("goes over a new year, a leap day and back from yesterday, and stops at a gap", () => {
  expect(daysInARow(new Set(["2026-12-30", "2026-12-31", "2027-01-01"]), "2027-01-01")).toBe(3);
  expect(daysInARow(new Set(["2028-02-28", "2028-02-29", "2028-03-01"]), "2028-03-02")).toBe(3);
  expect(daysInARow(new Set(["2026-12-29", "2026-12-31"]), "2027-01-01")).toBe(1);
  expect(daysInARow(new Set(["2026-12-29"]), "2027-01-01")).toBe(0);
});
it("goes on into the days whose blocks have made room, where they touch", () => {
  const run = { from: "2026-11-01", to: "2026-12-29" };
  expect(daysInARow(new Set(["2026-12-30", "2026-12-31"]), "2026-12-31", run)).toBe(61);
  expect(daysInARow(new Set(["2026-12-31"]), "2026-12-31", run)).toBe(1);
});
it("keeps the last days in a row of what made room, however it comes", () => {
  expect(withPast(null, ["2026-12-31", "2026-12-30", "2026-12-31"])).toEqual({ from: "2026-12-30", to: "2026-12-31" });
  expect(withPast({ from: "2026-12-01", to: "2026-12-31" }, ["2027-01-01"])).toEqual({ from: "2026-12-01", to: "2027-01-01" });
  expect(withPast({ from: "2026-12-01", to: "2026-12-31" }, ["2027-01-02"])).toEqual({ from: "2027-01-02", to: "2027-01-02" });
  for (const v of [null, 3, {}, { from: "x", to: "y" }, { from: "2026-12-31", to: "2026-12-01" }]) expect(readRun(v)).toBeNull();
});
