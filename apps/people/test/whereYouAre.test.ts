// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dayWords } from "../src/core/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dayWords({ month: 5, day: 4 }), dayWords({ month: 5, day: 4, year: 1990 })];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["4 May", "4 May 1990"], monthFirst = ["May 4", "May 4, 1990"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
