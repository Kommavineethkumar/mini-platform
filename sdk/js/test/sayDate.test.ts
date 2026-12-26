// The order of a hand-written date follows "Where you are" (Settings, General), in a page and in a worker alike.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { countries } from "@mini/types/currencies";
import { homeOf } from "@mini/types/region";
import { beginsWithDate, monthFirst, sayDate, sayDaysOf, spokenDates } from "../src/days";

const here = globalThis as { miniHome?: unknown; miniCountry?: string };
const page = (country: string) => { here.miniHome = homeOf({ country }); };
afterEach(() => { delete here.miniHome; delete here.miniCountry; });

describe("the order of a date", () => {
  it("is the one Mini's own formatter has, for every country", () => {
    for (const country of countries()) {
      page(country);
      const parts = new Intl.DateTimeFormat(homeOf({ country }).dates, { day: "numeric", month: "long", year: "numeric" }).formatToParts(new Date(2026, 2, 5)).map((p) => p.type);
      expect([country, monthFirst()]).toEqual([country, parts.indexOf("month") < parts.indexOf("day")]);
    }
  });
  it("is the same in a worker, which is told the country alone", () => {
    for (const country of countries()) {
      page(country);
      const said = sayDate(25, "Dec", 2026, "Fri");
      delete here.miniHome;
      here.miniCountry = country;
      expect([country, sayDate(25, "Dec", 2026, "Fri")]).toEqual([country, said]);
      delete here.miniCountry;
    }
  });
  it("is the one a worker's Intl goes by where no locale is named", () => {
    const list = (path: string) => /MONTH_FIRST = [^"]*"([A-Z ]+)"/.exec(readFileSync(new URL(path, import.meta.url), "utf8"))?.[1];
    expect(list("../src/days.ts")).toMatch(/^[A-Z]{2}( [A-Z]{2})+$/);
    expect(list("../../../crates/mini-runtime/src/intl.js")).toBe(list("../src/days.ts"));
  });
  it("puts the day first where nothing is chosen", () => {
    expect(sayDate(25, "Dec")).toBe("25 Dec");
    page("US");
    expect(sayDate(25, "Dec")).toBe("Dec 25");
  });
});

describe("a date in words", () => {
  it("has its weekday, its year and its commas as they are written there", () => {
    const all = () => [sayDate(25, "Dec"), sayDate(25, "December", 2026), sayDate(25, "Dec", undefined, "Fri"), sayDate(25, "December", "2026", "Friday"), sayDaysOf(14, 21, "May"), sayDaysOf(14, 21, "May", 2028)];
    page("IN");
    expect(all()).toEqual(["25 Dec", "25 December 2026", "Fri 25 Dec", "Friday 25 December 2026", "14 to 21 May", "14 to 21 May 2028"]);
    page("US");
    expect(all()).toEqual(["Dec 25", "December 25, 2026", "Fri, Dec 25", "Friday, December 25, 2026", "May 14 to 21", "May 14 to 21, 2028"]);
  });
  it("is known by its beginning, and written out for a screen reader", () => {
    for (const country of ["GB", "US"]) {
      page(country);
      expect([sayDate(3, "May"), sayDate(3, "September", 2026)].map(beginsWithDate)).toEqual([true, true]);
    }
    expect(["today", "in 9 days", "tomorrow", "March"].map(beginsWithDate)).toEqual([false, false, false, false]);
    expect(spokenDates("Rent, was due Dec 22, Marc 3 of Sun 4")).toBe("Rent, was due December 22, Marc 3 of Sun 4");
    page("GB");
    expect(spokenDates("Rent, was due 22 Dec, 3 Sun")).toBe("Rent, was due 22 December, 3 Sun");
  });
});
