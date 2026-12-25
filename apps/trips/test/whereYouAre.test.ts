// Dates go by "Where you are" in Mini's Settings: the page has it as `miniHome`, the worker as `miniCountry`.
import { afterEach, expect, it } from "vitest";
import { dateText, dayName, dayTitle, rangeText } from "../src/days";

const here = globalThis as { miniHome?: { country: string }; miniCountry?: string };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });
const said = () => [dateText("2028-05-14", "2026-12-10"), dayName("2027-05-14"), dayTitle("2027-05-14"), rangeText("2027-05-14", "2027-05-21", "2026-12-10"), rangeText("2028-05-28", "2028-06-03", "2026-12-10"), rangeText("2026-12-28", "2027-01-03", "2026-12-10")];

it("writes a date in the order of the country, in the page and in the worker", () => {
  const dayFirst = ["14 May 2028", "Friday 14 May", "Fri 14 May", "14 to 21 May", "28 May to 3 June 2028", "28 December 2026 to 3 January 2027"], monthFirst = ["May 14, 2028", "Friday, May 14", "Fri, May 14", "May 14 to 21", "May 28 to June 3, 2028", "December 28, 2026 to January 3, 2027"];
  expect(said()).toEqual(dayFirst);
  here.miniHome = { country: "US" };
  expect(said()).toEqual(monthFirst);
  here.miniHome = { country: "IN" };
  expect(said()).toEqual(dayFirst);
  delete here.miniHome;
  here.miniCountry = "US";
  expect(said()).toEqual(monthFirst);
});
