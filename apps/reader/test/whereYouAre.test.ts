// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { whenWords as passedWhen } from "../src/passon/apps";
import { dayWords } from "../src/reviewwork/model";
import { whenWords } from "../src/sitting/time";

const now = new Date(2026, 11, 24, 9);

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    dayWords("2027-01-09", now),
    whenWords(new Date(2027, 0, 8, 9).getTime(), now.getTime()),
    passedWhen("2027-01-08T14:00", now.getTime()),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["9 Jan 2027", "Fri, 8 Jan, 9:00 AM", "Fri, 8 Jan, 2:00 PM"]);
  expect(said("US")).toEqual(["Jan 9, 2027", "Fri, Jan 8, 9:00 AM", "Fri, Jan 8, 2:00 PM"]);
});
