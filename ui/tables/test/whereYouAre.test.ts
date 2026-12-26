// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`, and a worker as `miniCountry`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { showDate, showPeriod } from "../src/ask/show";

const day = Date.UTC(2026, 2, 2), at = day + 9 * 3_600_000;

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return inWorker();
}
function inWorker(): unknown[] {
  return [
    showDate(day),
    showDate(at, undefined, true),
    showDate(day, "week"),
    showPeriod({ from: day, to: day + 3 * 86_400_000 - 1 }),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["2 Mar 2026", "2 Mar 2026, 09:00", "Week of 2 Mar 2026", "2 Mar 2026 to 4 Mar 2026"]);
  expect(said("US")).toEqual(["Mar 2, 2026", "Mar 2, 2026, 09:00", "Week of Mar 2, 2026", "Mar 2, 2026 to Mar 4, 2026"]);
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
