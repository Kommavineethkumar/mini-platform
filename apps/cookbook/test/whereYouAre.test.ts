// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dayAndMonth, dayInWords, rangeWords } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dayAndMonth("2026-12-24", "2026-12-10"), dayInWords("2026-12-31", "2026-12-10"), rangeWords("2026-12-24", "2026-12-30", "2026-12-10"), rangeWords("2026-12-28", "2027-01-03", "2026-12-10")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["24 December", "Thursday 31 December", "24 to 30 December", "28 December to 3 January 2027"], monthFirst = ["December 24", "Thursday, December 31", "December 24 to 30", "December 28 to January 3, 2027"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
