// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dayOf, longDate, shortDate } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [shortDate(dayOf(2027, 1, 5), dayOf(2026, 12, 10)), longDate(dayOf(2026, 12, 24), dayOf(2026, 12, 10)), longDate(dayOf(2024, 12, 24), dayOf(2026, 12, 10))];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["5 January", "Thursday 24 December", "Tuesday 24 December 2024"], monthFirst = ["January 5", "Thursday, December 24", "Tuesday, December 24, 2024"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
