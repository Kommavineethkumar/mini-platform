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

it("several days are one event over them, and a colon after a date is no time", () => {
  const all = find("Dec 29: Submit the report\nJan 5 to 9: Lisbon\nMon to Wed off site\n12 Jan 10:00 Review").rows;
  expect(all.map((r) => [r.title, r.date, r.last, r.start])).toEqual([["Submit the report", "2026-12-29", "", ""], ["Lisbon", "2027-01-05", "2027-01-09", ""], ["off site", "2026-12-28", "2026-12-30", ""], ["Review", "2027-01-12", "", "10:00"]]);
  const [, lisbon] = all;
  if (!lisbon) throw new Error("no row");
  expect(rowEvent(lisbon, { host, from: undefined })).toMatchObject({ start: new Date(2027, 0, 5).getTime(), end: new Date(2027, 0, 10).getTime() });
  expect(rowProblem({ ...lisbon, last: "2027-01-02" })).toBe("The last day is before the first one.");
  expect(rowProblem({ ...lisbon, last: "2027-03-02" })).toBe("An event lasts at most 14 days.");
  // One that is going on is not over, and a time typed into a row cleared of its last day is an hour again.
  expect(find("Dec 21 to 26: Camp\nDec 29: Pack\nDec 30: Go").rows[0]).toMatchObject({ title: "Camp", date: "2026-12-21", last: "2026-12-26" });
  expect(rowEvent({ ...lisbon, last: "", start: "10:00" }, { host, from: undefined })).toMatchObject({ start: new Date(2027, 0, 5, 10).getTime(), end: new Date(2027, 0, 5, 11).getTime() });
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

describe("a week typed as people write one", () => {
  const plan = "Mon\n9 Gym\n10-11 Team meeting\n2pm Dentist\nTue\n9:30 Standup 15 min\nWed\n11-12:30 Write report\nThu\n10 Review with Ben\n7pm New year dinner";
  const late = new Date(2026, 11, 24, 23, 5).getTime();
  const at = (text: string, when = late) => findMany({ text, title: "", reads: true }, { now: when, weekStart: 1, stored: [] });
  it("reads an hour by itself under a day, and puts the days in one week", () => {
    const m = at(plan);
    expect(m.rows.map((r) => [r.title, r.date, r.start, r.length])).toEqual([
      ["Gym", "2026-12-28", "09:00", null], ["Team meeting", "2026-12-28", "10:00", 60], ["Dentist", "2026-12-28", "14:00", null], ["Standup", "2026-12-29", "09:30", 15],
      ["Write report", "2026-12-30", "11:00", 90], ["Review with Ben", "2026-12-31", "10:00", null], ["New year dinner", "2026-12-31", "19:00", null],
    ]);
    expect(m.past).toBe(0);
    expect(m.rows[0]).toMatchObject({ line: "9 Gym", under: "Mon" });
  });
  it("leaves days that are in no order, or begin today, where they are", () => {
    const days = (text: string, when?: number) => at(text, when).rows.map((r) => r.date.slice(5));
    expect(days("Tue 4pm Swim\nMon 4pm Drums\nFri 4pm Club")).toEqual(["12-29", "12-28", "12-25"]);
    expect(days("Thu 4pm Swim\nFri 4pm Club\nSat 4pm Drums", now)).toEqual(["12-24", "12-25", "12-26"]);
    expect(days("Fri 4pm Club\nSat 4pm Drums\nMon 4pm Swim")).toEqual(["12-25", "12-26", "12-28"]);
    expect(days("Mon 28 Dec 4pm Club\nThu 7 Jan 4pm Drums")).toEqual(["12-28", "01-07"]);
  });
  it("takes a number for an hour only beside real times, and in the order of the day", () => {
    expect(at("Mon 28 Dec\n1 Buy milk\n2 Call Ana").rows).toEqual([]);
    expect(at("Mon 28 Dec\n15:00 Check in\n2 bags to leave\n6 people for dinner").rows.map((r) => r.title)).toEqual(["Check in"]);
    expect(at("9 Gym\n10:00 Museum").rows).toEqual([]);
  });
});
