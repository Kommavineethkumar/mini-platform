// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dayInWords, dayTitle } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dayTitle("2026-12-03", "2026-12-10"), dayTitle("2025-12-03", "2026-12-10"), dayInWords("2026-12-03", "2026-12-10")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["Thursday 3 December", "Wednesday 3 December 2025", "3 December"], monthFirst = ["Thursday, December 3", "Wednesday, December 3, 2025", "December 3"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
