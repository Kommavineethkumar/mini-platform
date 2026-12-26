// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`, and a worker as `miniCountry`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { daysUntilWidget } from "../src/daysUntil";
import { dayWords } from "../src/eventsText";
import type { Stored } from "../src/model";
import { dayWords as freeDay } from "../src/shareFree";
import { glanceOf } from "../src/widgets";

const NOW = new Date(2026, 11, 24, 9).getTime(), day = (month: number, date: number, year = 2027) => new Date(year, month - 1, date).getTime();
const trip = (start: number, end: number) => ({ id: "e1", value: { title: "Trip", start, end }, private: false, readOnly: true } as unknown as Stored);
const dates = (start: number, end: number) => { const w = daysUntilWidget([trip(start, end)], NOW); return w.kind === "list" ? w.items?.[0]?.subtitle : undefined; };

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return inWorker();
}
function inWorker(): unknown[] {
  return [
    dates(day(1, 8), day(1, 9)),
    dates(day(1, 8), day(1, 15)),
    dates(day(1, 29), day(2, 3)),
    dayWords("2026-12-24T10:00"),
    freeDay(NOW),
    glanceOf({ start: day(1, 8), end: day(1, 9) }, NOW).text,
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Fri 8 Jan 2027", "Fri 8 to Thu 14 Jan 2027", "Fri 29 Jan to Tue 2 Feb 2027", "Thu 24 Dec", "Thu 24 Dec", "Next on 8 Jan"]);
  expect(said("US")).toEqual(["Fri, Jan 8, 2027", "Fri, Jan 8 to Thu, Jan 14, 2027", "Fri, Jan 29 to Tue, Feb 2, 2027", "Thu, Dec 24", "Thu, Dec 24", "Next on Jan 8"]);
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
