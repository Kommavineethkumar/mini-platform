// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { momentOf } from "../src/database/cells";
import { stretchWords } from "../src/logs/timeline";

const at = new Date(2026, 2, 4, 9, 5, 7).getTime(), log = Date.UTC(2026, 11, 24, 14, 2) / 1000;

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    momentOf(at),
    momentOf(at, true),
    stretchWords(log, log + 86_400, true),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["4 Mar 2026, 09:05", "4 Mar 2026, 09:05:07", "24 Dec, 14:02 to 25 Dec, 14:02"]);
  expect(said("US")).toEqual(["Mar 4, 2026, 09:05", "Mar 4, 2026, 09:05:07", "Dec 24, 14:02 to Dec 25, 14:02"]);
});
