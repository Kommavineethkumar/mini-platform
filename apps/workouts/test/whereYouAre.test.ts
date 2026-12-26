// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dayTitle, onDay, weekTitle } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dayTitle("2026-12-03", "2026-12-10"), onDay("2026-12-03", "2026-12-10"), onDay("2026-12-10", "2026-12-10"), weekTitle("2026-11-16", "2026-12-10", 1), weekTitle("2025-12-29", "2026-12-10", 1)];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["Thursday 3 December", "on 3 December", "today", "16 to 22 November", "29 December 2025 to 4 January"], monthFirst = ["Thursday, December 3", "on December 3", "today", "November 16 to 22", "December 29, 2025 to January 4"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
