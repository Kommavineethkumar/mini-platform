// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { dayWords } from "../src/runtime/plan";

const at = (day: number) => new Date(2027, 0, day, 9).getTime();

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    dayWords(at(8), at(4)),
    dayWords(at(5), at(4)),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Fri, 8 Jan", "Tomorrow"]);
  expect(said("US")).toEqual(["Fri, Jan 8", "Tomorrow"]);
});
