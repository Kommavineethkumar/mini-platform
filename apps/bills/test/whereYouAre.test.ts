// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dateText, fullDate, spokenDates, whenText } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dateText("2026-12-25", "2026-12-10"), dateText("2028-01-05", "2026-12-10"), fullDate("2026-12-25"), whenText("2026-12-13", "2026-12-10"), spokenDates(`Rent, was due ${dateText("2026-12-01", "2026-12-10")}`)];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["25 Dec", "5 Jan 2028", "25 December 2026", "in 3 days, 13 Dec", "Rent, was due 1 December"], monthFirst = ["Dec 25", "Jan 5, 2028", "December 25, 2026", "in 3 days, Dec 13", "Rent, was due December 1"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
