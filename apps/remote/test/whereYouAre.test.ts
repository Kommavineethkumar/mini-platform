// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { dayLabel } from "../src/sayland";

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    dayLabel(new Date(2026, 11, 11)),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Fri, 11 Dec"]);
  expect(said("US")).toEqual(["Fri, Dec 11"]);
});
