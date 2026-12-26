// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dateText, fullDate } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [fullDate("2027-03-14"), dateText("2027-03-14", "2026-12-10"), dateText("2026-12-25", "2026-12-10")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["14 March 2027", "Sunday 14 March 2027", "Friday 25 December"], monthFirst = ["March 14, 2027", "Sunday, March 14, 2027", "Friday, December 25"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
