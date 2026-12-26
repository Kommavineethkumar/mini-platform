// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dateText, fullDate } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dateText("2026-11-02", "2026-12-10"), dateText("2025-11-02", "2026-12-10"), fullDate("2026-11-02")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["2 Nov", "2 Nov 2025", "2 November 2026"], monthFirst = ["Nov 2", "Nov 2, 2025", "November 2, 2026"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
