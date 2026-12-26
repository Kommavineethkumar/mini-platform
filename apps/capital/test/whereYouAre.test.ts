// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import type { Row } from "../src/core";
import { plainSentences, twoWeeks } from "../src/sentences";

const hours = Array.from({ length: 8 }, (_, i) => ({ id: `h${i}`, date: i < 5 ? "2026-12-08" : "2026-12-01", status: "completed", category: "Learning", workMode: "human", startTime: "09:00", score: 3, output: "", interruptions: 0 }) as Row);

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    JSON.stringify(plainSentences(twoWeeks(hours, "2026-12-09"))).includes("3 Dec to 9 Dec"),
    JSON.stringify(plainSentences(twoWeeks(hours, "2026-12-09"))).includes("Dec 3 to Dec 9"),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual([true, false]);
  expect(said("US")).toEqual([false, true]);
});
