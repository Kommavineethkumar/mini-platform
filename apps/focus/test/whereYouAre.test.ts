// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`, and a worker as `miniCountry`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { digestText } from "../src/digestText";

const digest = { rangeDays: 7, days: [{ date: "2026-12-24", completed: 1, focusedMinutes: 50 }], totals: { completed: 1, focusedMinutes: 50 } };

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return inWorker();
}
function inWorker(): unknown[] {
  return [
    digestText(digest).split("\n").at(-1),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["- Thu 24 Dec: 50 min"]);
  expect(said("US")).toEqual(["- Thu, Dec 24: 50 min"]);
});

it("is the same in a worker, which is told the country alone", () => {
  const here = globalThis as { miniHome?: unknown; miniCountry?: string };
  for (const country of ["IN", "US"]) {
    const page = said(country);
    delete here.miniHome;
    here.miniCountry = country;
    expect(inWorker()).toEqual(page);
    delete here.miniCountry;
  }
});
