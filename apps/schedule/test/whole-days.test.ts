// Whole days: read from words, told apart, and placed in the week's All day row.
import { describe, expect, it } from "vitest";
import { newDraft } from "../src/form";
import { printedOf } from "../src/print/sheets";
import { readStretch, readTyped } from "../src/stretch";
import { chipsOf, opensAs, typedDraft } from "../src/typeEvent";
import { addedSaid, movedSaid } from "../src/undo";
import { barsOf, fromTo, isWholeDays, movedDays, wholeSaid, wholeSpan } from "../src/wholeDays";
import { atMinute, dayKey, eventProblem, type Occurrence, type ScheduleEvent } from "../src/model";

const NOW = new Date(2026, 11, 24, 9, 5).getTime(); // a Thursday
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const read = (line: string, now = NOW) => { const s = readStretch(line, { now, weekStart: 1, names: [] }); return s && [dayKey(s.first), dayKey(s.last), s.typed.title]; };

describe("a stretch of days in words", () => {
  it.each([
    ["Lisbon, Jan 5 to 9", "2027-01-05", "2027-01-09", "Lisbon"],
    ["Jan 5-9: Lisbon", "2027-01-05", "2027-01-09", "Lisbon"],
    ["Lisbon from January 5th to 9th", "2027-01-05", "2027-01-09", "Lisbon"],
    ["Lisbon 5 to 9 Jan", "2027-01-05", "2027-01-09", "Lisbon"],
    ["Mon 4 – Fri 8 January 2027 Autumn camp", "2027-01-04", "2027-01-08", "Autumn camp"],
    ["Skiing Dec 30 to Jan 2", "2026-12-30", "2027-01-02", "Skiing"],
    ["Skiing 30 Dec until 2 Jan", "2026-12-30", "2027-01-02", "Skiing"],
    ["Skiing Wed Dec 30 – Sat Jan 2, 2027", "2026-12-30", "2027-01-02", "Skiing"],
    ["Fair 2027-03-01 to 2027-03-03", "2027-03-01", "2027-03-03", "Fair"],
    ["Off site Mon to Wed", "2026-12-28", "2026-12-30", "Off site"],
    ["Mon-Wed off site", "2026-12-28", "2026-12-30", "off site"],
    ["Visit Friday through Sunday", "2026-12-25", "2026-12-27", "Visit"],
  ])("%s", (line, first, last, title) => { expect(read(line)).toEqual([first, last, title]); });

  it("takes the stretch that is going on for this one, and one that is over for next year's", () => {
    expect(read("Camp Dec 21 to 26")).toEqual(["2026-12-21", "2026-12-26", "Camp"]);
    expect(read("Camp Dec 10 to 12")).toEqual(["2027-12-10", "2027-12-12", "Camp"]);
    expect(read("Skiing Dec 30 to Jan 2", new Date(2027, 0, 1, 9).getTime())).toEqual(["2026-12-30", "2027-01-02", "Skiing"]);
  });

  it.each([
    "Jan 5 to 9pm", "Call Jan 5 - 9:30", "Mon to Wed 9am to 5pm", "Every Mon to Wed", "Jan 9 to 5", "Read pages 5 to 9", "Room 3-5 Jan 9",
    "Term Jan 5 to Mar 20", "Jan 5 to 9 people", "Feb 30 to Feb 31", "Dec 29", "Lunch", "Talk to Wed and Mon", "From 5 to 9",
  ])("leaves “%s” alone", (line) => { expect(read(line)).toBeNull(); });
});

const event = (start: number, end: number): ScheduleEvent => ({ title: "x", kind: "meeting", start, end, host: { id: "me", name: "Me" }, attendees: [] });
const occ = (id: string, start: number, end: number): Occurrence => ({ id, eventId: id, value: event(start, end), day: dayKey(start), repeating: false, private: false, readOnly: false });

it("a typed line with several days opens the form as those days", () => {
  const t = readTyped("Trip to Porto Jan 5 to 9", { now: NOW, weekStart: 1, names: [] }), d = typedDraft(newDraft(NOW), t);
  expect(d).toMatchObject({ title: "Trip to Porto", date: "2027-01-05", lastDay: "2027-01-09" });
  expect(opensAs(d, NOW, true)).toBe("Opens as Tue, Jan 5, 2027 to Sat, Jan 9, 2027, all day.");
  expect(readTyped("Lunch Jan 5 1pm", { now: NOW, weekStart: 1, names: [] }).last).toBeUndefined();
});

it.each([
  ["Dentist tomorrow all day", "Dentist", "2026-12-25", "2026-12-25", "Opens as Fri, Dec 25, all day."],
  ["Hall booked all-day Jan 2", "Hall booked", "2027-01-02", "2027-01-02", "Opens as Sat, Jan 2, 2027, all day."],
  ["All day: stock count, Mon", "stock count", "2026-12-28", "2026-12-28", "Opens as Mon, Dec 28, all day."],
  ["Working from home the whole day", "Working from home", "2026-12-24", "2026-12-24", "Opens as Thu, Dec 24, all day."],
  ["Fair, Mon to Wed, all day", "Fair", "2026-12-28", "2026-12-30", "Opens as Mon, Dec 28 to Wed, Dec 30, all day."],
])("“%s” is a whole day", (line, title, date, lastDay, says) => {
  const t = readTyped(line, { now: NOW, weekStart: 1, names: [] }), d = typedDraft(newDraft(NOW), t);
  expect(d).toMatchObject({ title, date, lastDay });
  expect(opensAs(d, NOW, true)).toBe(says);
  expect(chipsOf(t, NOW, true)[0]?.text).toBe(says.slice("Opens as ".length, -1).replace(", all day", lastDay > date ? "" : ", all day"));
});

it.each(["Market 9am to 5pm all day Friday", "Workshop Fri 2 hours, not all day", "All-day-breakfast place Fri", "All day"])("“%s” is not", (line) => {
  expect(readTyped(line, { now: NOW, weekStart: 1, names: [] }).last).toBeUndefined();
});

describe("whole days", () => {
  it("are midnight to midnight, at most as long as an event may be, and move by days across a clock change", () => {
    const e = wholeSpan(day(2027, 1, 5), day(2027, 1, 9));
    expect(isWholeDays(e)).toBe(true);
    expect(isWholeDays({ start: atMinute(day(2027, 1, 5), 0), end: atMinute(day(2027, 1, 5), 60) })).toBe(false);
    expect(eventProblem(event(...(Object.values(wholeSpan(day(2027, 1, 1), day(2027, 6, 1))) as [number, number])))).toBeNull();
    expect(isWholeDays(movedDays(event(day(2027, 3, 26), day(2027, 3, 28)), 3))).toBe(true);
    expect(wholeSaid(wholeSpan(day(2027, 1, 5), day(2027, 1, 5)))).toBe("All day");
    expect(wholeSaid(e)).toMatch(/^All day, .*5.*9/);
  });

  it("share the rows of the week, and say when they go on past it", () => {
    const days = [4, 5, 6, 7, 8, 9, 10].map((d) => day(2027, 1, d));
    const bars = barsOf([
      occ("trip", day(2027, 1, 5), day(2027, 1, 8)), occ("late", day(2027, 1, 9), day(2027, 1, 14)), occ("over", day(2027, 1, 1), day(2027, 1, 6)),
      occ("gone", day(2027, 1, 1), day(2027, 1, 4)), occ("call", atMinute(day(2027, 1, 5), 600), atMinute(day(2027, 1, 5), 660)),
    ], days);
    expect(bars.map((b) => [b.o.id, b.from, b.to, b.row, b.before, b.after])).toEqual([
      ["over", 0, 1, 0, true, false], ["trip", 1, 3, 1, false, false], ["late", 5, 6, 0, false, true],
    ]);
  });
});

describe("an event with hours that goes on for days", () => {
  const at = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h).getTime();
  const camp = { start: at(2026, 12, 31, 9), end: at(2027, 1, 2, 10) };
  it("says on which day it ends, where its hours alone would read as one hour", () => {
    expect(fromTo(camp, true)).toBe("9 AM – Sat, Jan 2, 10 AM");
    expect(fromTo({ start: camp.start, end: at(2027, 1, 1, 9) }, false)).toBe("09:00 – Fri, Jan 1, 09:00");
    expect(fromTo({ start: at(2026, 12, 31, 23), end: at(2027, 1, 1, 1) }, true)).toBe("11 PM – 1 AM");
    expect(movedSaid({ start: camp.start, end: at(2027, 1, 1, 10) }, camp, false, NOW, true)).toBe("Now ends on Sat, Jan 2, 2027 at 10 AM");
    expect(movedSaid({ start: at(2026, 12, 31, 22), end: at(2026, 12, 31, 23) }, { start: at(2026, 12, 31, 22), end: at(2027, 1, 1, 0) }, false, NOW, true)).toBe("Now ends at 12 AM");
    expect(addedSaid(camp, NOW, true)).toBe("Added to Thu, Dec 31, 9 AM – Sat, Jan 2, 10 AM");
  });
  it("and on paper, on each of its days", () => {
    const host = { id: "me", name: "Ravi" }, value: ScheduleEvent = { title: "Camp", kind: "meeting", host, attendees: [], ...camp };
    const { sheets } = printedOf({ range: "week", at: camp.start, layout: "list", size: "a4", grey: false, notes: false, events: [{ id: "a", private: false, readOnly: false, value }], away: [], now: NOW, hour12: true, weekStart: 1, place: "Acme" });
    const said = sheets.flatMap((s) => s.ops).flatMap((o) => (o.k === "text" ? [o.s] : [])).join(" ");
    expect(said).toContain("9 AM – Sat, Jan 2, 10 AM Camp");
    expect(said).toContain("Goes on all day Camp");
    expect(said).toContain("Until 10 AM Camp");
  });
});

it.each([
  ["Goa 31/12 - 2/1", true, "Goa 2026-12-31 2027-01-02 none"], ["Goa 12/31 to 1/2", false, "Goa 2026-12-31 2027-01-02 none"], ["Goa 30/12/2026 - 2/1/2027", true, "Goa 2026-12-30 2027-01-02 none"],
  ["Swim every Tue 2pm 12/1 - 16/3", true, "Swim 2027-01-12 - weekly 2027-03-16"],
  // Two dates that are no stretch of days are read as before.
  ["Goa 1/2 - 3/4", true, "Goa 3/4 2027-02-01 - none"],
])("two dates in figures, over New Year, are the days from one to the other: %s", (line, dayFirst, is) => {
  const t = readTyped(line, { now: new Date(2026, 11, 31, 14, 23).getTime(), weekStart: 1, names: [], dayFirst, several: true });
  expect([t.title, dayKey(t.day ?? 0), t.last === undefined ? "-" : dayKey(t.last), t.repeat, t.until].join(" ").trim()).toBe(is);
});
