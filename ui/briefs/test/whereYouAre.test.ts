// The dates of a handed-over task go by "Where you are" (Settings, General), like the dates in every app.
import { afterEach, expect, it } from "vitest";
import { dateWords, movedWords, saidDay } from "../src/handover";

const here = globalThis as { miniHome?: { country: string } };
afterEach(() => { delete here.miniHome; });
const at = (m: number, d: number) => new Date(2027, m - 1, d, 12).getTime();
const said = (country: string) => {
  here.miniHome = { country };
  return [dateWords("2027-01-08"), movedWords("2027-01-04", "2027-01-08"), movedWords("2026-12-30", "2027-01-08"), movedWords("2026-01-05", "2027-01-08"), saidDay(at(1, 5), at(1, 20)), saidDay(at(1, 18), at(1, 20))];
};

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Friday 8 January", "Moved to Friday 8 January, was Monday 4", "Moved to Friday 8 January, was Wednesday 30 December", "Moved to Friday 8 January 2027, was Monday 5 January 2026", "5 January", "Monday"]);
  expect(said("US")).toEqual(["Friday, January 8", "Moved to Friday, January 8, was Monday, January 4", "Moved to Friday, January 8, was Wednesday, December 30", "Moved to Friday, January 8, 2027, was Monday, January 5, 2026", "January 5", "Monday"]);
});
