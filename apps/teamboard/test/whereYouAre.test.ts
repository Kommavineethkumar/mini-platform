// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { dueInfo } from "../src/core";
import { dueWords } from "../src/howGoing";
import { dayWords as listDay } from "../src/listTasks";
import { shortDay } from "../src/plan";
import { dayWords } from "../src/report";

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    dueInfo("2027-01-08", "2026-12-24")?.label,
    dueInfo("2027-12-08", "2026-12-24")?.label,
    dueWords("2027-03-04"),
    listDay("2027-01-08", "2026-12-24"),
    shortDay("2027-01-08"),
    dayWords("2026-12-24"),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Due 8 Jan", "Due 8 Dec 2027", "4 March 2027", "Fri, 8 Jan, 2027", "8 Jan", "Thu 24 Dec"]);
  expect(said("US")).toEqual(["Due Jan 8", "Due Dec 8, 2027", "March 4, 2027", "Fri, Jan 8, 2027", "Jan 8", "Thu, Dec 24"]);
});
