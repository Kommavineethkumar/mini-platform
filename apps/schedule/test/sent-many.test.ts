// Several events from one text: which lines are one, on which day, and what each becomes.
import { describe, expect, it } from "vitest";
import { MANY_MAX, findMany, isMany, manySaid, rowEvent, rowProblem } from "../src/sentMany";
import type { Stored } from "../src/model";

const now = new Date(2026, 11, 24, 9, 5).getTime(), host = { id: "u1", name: "Rico" };
const find = (text: string, title = "Trip", stored: Stored[] = [], reads = true) => findMany({ text, title, reads }, { now, weekStart: 1, stored });
const rows = (text: string, title?: string) => find(text, title).rows.map((r) => [r.title, r.date, r.start, r.length]);

describe("an itinerary", () => {
  const text = "# Lisbon\n\n## Mon 28 Dec\n- 10:40 Flight TP 1337\n- 15:00 Check in at Casa do Rio\n\n## Tue 29 Dec\n- 9:30-11:00 Walk through Alfama\n- Dinner with Ana 8pm\n\nPack the adapter";
  it("gives each line with a time to the day over it", () => {
    expect(rows(text)).toEqual([
      ["Flight TP 1337", "2026-12-28", "10:40", null], ["Check in at Casa do Rio", "2026-12-28", "15:00", null],
      ["Walk through Alfama", "2026-12-29", "09:30", 90], ["Dinner with Ana", "2026-12-29", "20:00", null],
    ]);
    expect(find(text).list).toBe(true);
    expect(find(text).rows[0]).toMatchObject({ under: "Mon 28 Dec", line: "10:40 Flight TP 1337" });
  });
  it("a named day heads the times under it, and is a whole day with none", () => {
    expect(rows("Day 1: Mon 28 Dec\n10:00 Museum\nDay 2: Tue 29 Dec\n11:00 Market")).toEqual([["Museum", "2026-12-28", "10:00", null], ["Market", "2026-12-29", "11:00", null]]);
    expect(rows("Fri 8 Jan: Porto\nSat 9 Jan: Home again")).toEqual([["Porto", "2027-01-08", "", null], ["Home again", "2027-01-09", "", null]]);
  });
});

it("a course plan, as a table and as a list", () => {
  expect(rows("| Date | Topic |\n|---|---|\n| 11 Jan | Line and shape |\n| 18 Jan | Light |\n| 25 Jan | Colour |")).toEqual([["Line and shape", "2027-01-11", "", null], ["Light", "2027-01-18", "", null], ["Colour", "2027-01-25", "", null]]);
  expect(rows("1. Jan 11, 6pm: Line and shape\n2. Jan 18, 6pm: Light")).toEqual([["Line and shape", "2027-01-11", "18:00", null], ["Light", "2027-01-18", "18:00", null]]);
});

it("a match list; what is over is left out and counted", () => {
  const m = find("Sat 5 Dec 2026 15:00 Rovers v United\nSat 9 Jan 15:00 United v Rovers\nSat 16 Jan 12:30 Rovers v City", "Fixtures");
  expect(m.rows.map((r) => r.title)).toEqual(["United v Rovers", "Rovers v City"]);
  expect(m.past).toBe(1);
  expect(manySaid(m)).toContain("1 line is over and left out.");
});

it("a text that mentions days is no list, and one day is not several", () => {
  const m = find("We talked about the hall and how to pay for it.\nPriya calls Tue 29 Dec at 10:00.\nThe deposit is due Fri 8 Jan.\nNobody knows who has the key.\nAsk Tom, or his sister.\nThe piano stays.");
  expect(isMany(m)).toBe(true);
  expect(m.list).toBe(false);
  expect(isMany(find("Call Tue 29 Dec 10am\nBring the plan"))).toBe(false);
  expect(find("No days here at all").rows).toEqual([]);
});

it("reads nothing from the notes of an event another app named, nor from a repeating line", () => {
  expect(find("Mon 28 Dec 10:00 A\nTue 29 Dec 10:00 B", "x", [], false).rows).toEqual([]);
  expect(rows("Every Monday 10am choir\nMon 28 Dec 10am dentist")).toEqual([["dentist", "2026-12-28", "10:00", null]]);
});

it("holds at most so many, and says how many are left", () => {
  const m = find(Array.from({ length: MANY_MAX + 3 }, (_, i) => `2027-01-10 ${String(8 + (i % 10)).padStart(2, "0")}:00 Talk number ${i}`).join("\n"));
  expect(m.rows).toHaveLength(MANY_MAX);
  expect(m.rest).toBe(3);
});

describe("a row", () => {
  const [row] = find("Mon 28 Dec 10:00 Dentist\nTue 29 Dec Office closed").rows;
  if (!row) throw new Error("no row");
  it("becomes an hour, or a whole day without a time", () => {
    const at = new Date(2026, 11, 28, 10).getTime();
    expect(rowEvent(row, { host, from: undefined })).toEqual({ title: "Dentist", kind: "meeting", start: at, end: at + 3_600_000, host, attendees: [] });
    expect(rowEvent({ ...row, start: "" }, { host, from: undefined })).toMatchObject({ start: new Date(2026, 11, 28).getTime(), end: new Date(2026, 11, 29).getTime() });
    expect(rowEvent({ ...row, length: 90 }, { host, from: undefined })?.end).toBe(at + 90 * 60_000);
  });
  it("says what it still needs", () => {
    expect(rowProblem({ ...row, title: " " })).toBe("Give it a title.");
    expect(rowProblem({ ...row, date: "" })).toBe("Choose a date.");
    expect(rowEvent({ ...row, title: "" }, { host, from: undefined })).toBeNull();
  });
  it("starts unticked when the same is there already", () => {
    const value = rowEvent(row, { host, from: undefined });
    if (!value) throw new Error("no event");
    const again = find("Mon 28 Dec 10:00 dentist\nTue 29 Dec Office closed", "x", [{ id: "e", value, private: false, readOnly: false } as Stored]).rows;
    expect(again.map((r) => [r.include, r.there])).toEqual([[false, true], [true, false]]);
  });
});
