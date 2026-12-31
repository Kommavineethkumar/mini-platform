import { expect, it } from "vitest";
import { daysOf } from "../src/searchTime";

const NONE = { from: "", to: "" };
it("is whole months and years, over the end of a year and in a leap year", () => {
  expect(daysOf("month", "2028-02-10", NONE)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  expect(daysOf("last-month", "2027-01-31", NONE)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(daysOf("last-month", "2026-03-31", NONE)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  expect(daysOf("year", "2026-12-31", NONE)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  expect(daysOf("last-year", "2027-01-01", NONE)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  expect(daysOf("any", "2027-01-01", NONE)).toEqual({});
});
it("takes the person's days, one side open or both, and says when they are the wrong way round", () => {
  expect(daysOf("days", "2026-12-20", { from: "2026-12-03", to: "" })).toEqual({ from: "2026-12-03" });
  expect(daysOf("days", "2026-12-20", { from: "", to: "2026-12-03" })).toEqual({ to: "2026-12-03" });
  expect(daysOf("days", "2026-12-20", { from: "2026-12-03", to: "2026-12-03" })).toEqual({ from: "2026-12-03", to: "2026-12-03" });
  expect(daysOf("days", "2026-12-20", { from: "2026-12-03", to: "2026-12-02" })).toContain("The last day is before the first");
});
