// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dateText, fullDate } from "../src/days";
import { spanText } from "../src/equipment";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dateText("2026-11-02", "2026-12-10"), fullDate("2026-11-02"), spanText({ from: "2027-01-03", to: "2027-01-05" }, "2026-12-10"), spanText({ from: "2026-12-30", to: "2027-01-02" }, "2026-12-10"), spanText({ from: "2027-01-03", to: "2027-01-03" }, "2026-12-10")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["2 Nov", "2 November 2026", "3 to 5 Jan", "30 Dec to 2 Jan", "3 Jan"], monthFirst = ["Nov 2", "November 2, 2026", "Jan 3 to 5", "Dec 30 to Jan 2", "Jan 3"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
