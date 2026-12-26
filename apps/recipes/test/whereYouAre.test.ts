// Dates go by "Where you are" (Settings, General): a page has it as `miniHome`.
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { calendarWords } from "../src/calendar";
import { dateVars, formatWhen } from "../src/core";
import { untilWords } from "../src/pauseAll";
import { textList } from "../src/textList";
import { planWeek } from "../src/week";
import { timeWords } from "../src/whenFire";

const NOW = Date.UTC(2026, 11, 25, 10), at = (month: number, day: number, year = 2026) => Date.UTC(year, month - 1, day, 9);
const list = (start: string, end: string) => textList({ items: [{ start, end }], line: "{{item.start}}", dateFields: ["start", "end"] } as Parameters<typeof textList>[0], { tz: 0, now: NOW }).text;

function said(country: string): unknown[] {
  installHome(globalThis, homeOf({ country }));
  return [
    dateVars(NOW, 0).date,
    dateVars(NOW, 0).tomorrow,
    formatWhen(at(1, 8, 2027), 0, NOW).replace(/ \S+( [AP]M)?$/, ""),
    untilWords(Date.UTC(2027, 0, 4), { tz: 0 }, NOW),
    calendarWords({ kind: "once", date: "2027-01-05", at: "09:00" } as Parameters<typeof calendarWords>[0]).split(" at ")[0],
    timeWords("2026-12-24T10:00", "2026-12-24T10:45"),
    list("2026-12-28", "2026-12-28"),
    list("2026-12-28T00:00Z", "2026-12-31T00:00Z"),
    list("2026-12-30T00:00Z", "2027-01-03T00:00Z"),
    list("2026-12-28T14:30Z", "2026-12-28T15:30Z"),
    planWeek([], { tz: 0 }, NOW).days.slice(2, 4).map((d) => d.name),
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["25 December 2026", "2026-12-26", "Fri 8 Jan", "Monday 4 January", "Once, on Tuesday 5 January 2027", "24 December 2026, 10:00 to 10:45", "28 Dec", "28 to 30 Dec", "30 Dec to 2 Jan 2027", "28 Dec 14:30", ["Sun 27 Dec", "Mon 28 Dec"]]);
  expect(said("US")).toEqual(["December 25, 2026", "2026-12-26", "Fri, Jan 8,", "Monday, January 4", "Once, on Tuesday, January 5, 2027", "December 24, 2026, 10:00 to 10:45", "Dec 28", "Dec 28 to 30", "Dec 30 to Jan 2, 2027", "Dec 28, 14:30", ["Sun, Dec 27", "Mon, Dec 28"]]);
});
