// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { sinceWords } from "./sinceLooked";

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    sinceWords(new Date(2026, 2, 5).getTime(), new Date(2026, 11, 24).getTime()),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Since 5 Mar"]);
  expect(said("US")).toEqual(["Since Mar 5"]);
});
