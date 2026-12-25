// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dateText, fullDate, spanText, weekdayDate } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dateText("2026-11-02", "2026-12-10"), dateText("2025-01-02", "2026-12-10"), weekdayDate("2026-12-28"), fullDate("2026-11-02"), spanText("2026-12-24", "2026-12-30"), spanText("2026-12-31", "2027-01-06")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["2 Nov", "2 Jan 2025", "Mon 28 Dec", "2 November 2026", "24 to 30 December", "31 December to 6 January"], monthFirst = ["Nov 2", "Jan 2, 2025", "Mon, Dec 28", "November 2, 2026", "December 24 to 30", "December 31 to January 6"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
