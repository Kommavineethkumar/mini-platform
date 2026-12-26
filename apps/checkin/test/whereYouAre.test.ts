// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`, and a worker as `miniCountry`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { describeSchedule, type ProjectCheck } from "../src/projectcheck";

const check = { status: "active", schedule: { weekday: 1, time: "09:00", timeZone: "UTC" } } as unknown as ProjectCheck;

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return inWorker();
}
function inWorker(): unknown[] {
  return [
    describeSchedule(check, Date.UTC(2026, 11, 24)).next?.split(" · ")[0],
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Mon 28 Dec, 09:00 UTC"]);
  expect(said("US")).toEqual(["Mon, Dec 28, 09:00 UTC"]);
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
