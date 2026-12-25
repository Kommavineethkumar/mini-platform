// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dueText, longDay, shortDay } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [longDay("2026-12-17"), shortDay("2026-12-17", "2026-12-10"), shortDay("2027-01-03", "2026-12-10"), dueText("2026-12-29", "2026-12-10")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["17 December 2026", "17 Dec", "3 Jan 2027", "Due 29 Dec"], monthFirst = ["December 17, 2026", "Dec 17", "Jan 3, 2027", "Due Dec 29"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
