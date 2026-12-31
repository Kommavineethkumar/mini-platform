import { describe, expect, it } from "vitest";
import { farText, findByName, fromStore, newCountdown, NAME_MAX, rowOf, rowsOf, summary, tooOld, withFields, type Countdown, type Fields } from "../src/core";
import { addDays, addMonths, dateText, daysBetween, isDay, nextYearly, spanText, timeText, workingDays } from "../src/days";
import { pastedLines } from "../src/pasted";
import { readLine } from "../src/read";

const TODAY = "2026-12-24", at = (h = 10, m = 0, d = 24) => new Date(2026, 11, d, h, m).getTime();
const make = (f: Fields & { text?: string }): Countdown => newCountdown("a", f, TODAY);
const row = (f: Fields, now = at()) => rowOf(make({ name: "Exam", ...f }), now);

describe("days", () => {
  it("knows which days exist", () => {
    expect([isDay("2028-02-29"), isDay("2027-02-29"), isDay("2027-13-01"), isDay("2027-04-31"), isDay("1799-01-01"), isDay(5)]).toEqual([true, false, false, false, false, false]);
  });
  it("counts across a clock change without skipping a day", () => {
    expect(daysBetween("2027-03-27", "2027-03-29")).toBe(2);
    expect(addDays("2027-10-30", 2)).toBe("2027-11-01");
  });
  it("counts Monday to Friday, after the first day and with the last", () => {
    expect(workingDays("2026-12-24", "2026-12-25")).toBe(1); // Thursday to Friday
    expect(workingDays("2026-12-25", "2026-12-27")).toBe(0); // a weekend
    expect(workingDays("2026-12-25", "2026-12-28")).toBe(1);
    expect(workingDays("2026-12-24", "2027-01-24")).toBe(21);
    for (let n = 0; n < 15; n++) { let slow = 0; for (let i = 1; i <= n; i++) if (new Date(2026, 11, 24 + i).getDay() % 6) slow++; expect(workingDays(TODAY, addDays(TODAY, n))).toBe(slow); }
  });
  it("tells years, months and days by the calendar", () => {
    expect(spanText("2026-01-01", TODAY)).toBe("11 months, 23 days");
    expect(spanText("2019-09-12", TODAY)).toBe("7 years, 3 months, 12 days");
    expect(spanText("2027-01-31", "2027-02-28")).toBe("1 month");
    expect(spanText("2027-01-31", "2027-03-01")).toBe("1 month, 1 day");
    expect(spanText("2024-02-29", "2025-02-28")).toBe("1 year");
    expect(spanText(TODAY, TODAY)).toBe("");
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
  });
  it("brings a yearly date round, 29 February on the 28th when there is none", () => {
    expect(nextYearly("2020-12-24", TODAY)).toBe(TODAY);
    expect(nextYearly("2020-12-23", TODAY)).toBe("2027-12-23");
    expect(nextYearly("2024-02-29", TODAY)).toBe("2027-02-28");
    expect(nextYearly("2024-02-29", "2027-03-01")).toBe("2028-02-29");
  });
  it("does not bring a yearly date round before it was there for the first time", () => {
    expect(nextYearly("2028-06-06", TODAY)).toBe("2028-06-06"); expect(nextYearly("2028-06-06", "2028-06-07")).toBe("2029-06-06");
    expect(row({ name: "Wedding", text: "Wedding 6 June 2028 every year" } as Fields)).toMatchObject({ day: "2028-06-06", when: "Tuesday 6 June 2028 · every year" });
    // 29 February without a year is no first time: it is the 28th in a year that has none.
    expect(readLine("Mum's birthday 29 Feb", TODAY)).toMatchObject({ date: "2024-02-29", yearly: true });
    expect(nextYearly("2028-02-29", TODAY)).toBe("2027-02-28");
  });
  it("writes days and times in words", () => {
    expect(dateText("2027-03-14", TODAY)).toBe("Sunday 14 March 2027");
    expect(dateText("2026-12-31", TODAY)).toBe("Thursday 31 December");
    expect(["00:00", "09:05", "12:00", "17:30"].map(timeText)).toEqual(["12 am", "9:05 am", "12 pm", "5:30 pm"]);
  });
});

describe("a line in plain words", () => {
  const read = (s: string) => readLine(s, TODAY);
  it.each<[string, object]>([
    ["Exam 14 March", { name: "Exam", date: "2027-03-14", other: "2026-03-14" }],
    ["Wedding 6 June 2027 5 pm", { name: "Wedding", date: "2027-06-06", time: "17:00" }],
    ["Stopped smoking 1 Jan", { name: "Stopped smoking", date: "2026-01-01", up: true, other: "2027-01-01" }],
    ["Trip to Norway on July 3rd, 2027 at 7:30am", { name: "Trip to Norway", date: "2027-07-03", time: "07:30" }],
    ["New Year 1 January every year", { name: "New Year", date: "2027-01-01", yearly: true }],
    ["Deadline 29 January working days", { name: "Deadline", date: "2027-01-29", weekdays: true, other: "2026-01-29" }],
    ["Dentist tomorrow 09:15", { name: "Dentist", date: "2026-12-25", time: "09:15" }],
    ["Holiday in 3 weeks", { name: "Holiday", date: "2027-01-14" }],
    ["Moved here 2 years ago", { name: "Moved here", date: "2024-12-24", up: true }],
    ["Party next friday at noon", { name: "Party", date: "2026-12-25", time: "12:00" }],
    ["Exam 2027-03-14", { name: "Exam", date: "2027-03-14" }],
    ["Exam 14.03.2027", { name: "Exam", date: "2027-03-14" }],
    ["Married 6 June 2015", { name: "Married", date: "2015-06-06", up: true }],
    ["days until Christmas 25 Dec", { name: "Christmas", date: "2026-12-25", other: "2025-12-25" }],
    ["Started running today", { name: "Started running", date: TODAY, up: true }],
  ])("reads “%s”", (line, want) => expect(read(line)).toEqual(want));
  it("leaves a day it cannot tell to the person", () => {
    expect(read("Exam")).toEqual({ name: "Exam", date: "" });
    expect(read("Exam 31 February 2027")).toMatchObject({ date: "" });
    expect(read("Exam 3/4/2027")).toEqual({ name: "Exam 3/4/2027", date: "" });
    expect(read("  ")).toBeNull();
  });
  it("reads a year of two figures, and never takes the end of a date for another one", () => {
    const at = (line: string) => { const r = read(line); return [r?.name, r?.date]; };
    expect(["Exam 14/3/27", "Dad's birthday 14/3/58", "Exam 14.3.27", "Exam 3/4/27"].map(at)).toEqual([["Exam", "2027-03-14"], ["Dad's birthday", "1958-03-14"], ["Exam", "2027-03-14"], ["Exam 3/4/27", ""]]);
    expect(["Exam 3.4.", "Exam am 14. 3. 9:30", "Version 14.3 party 5 May"].map((l) => at(l)[1])).toEqual(["2027-04-03", "2027-03-14", "2027-05-05"]);
    // A heading or a number of a version is no day.
    expect(["1.2. Prices and dates", "Release of 1.2. tomorrow", "Read 3.2. by Friday", "Chapter 2.2.30"].map((l) => at(l)[1])).toEqual(["", "2026-12-25", "2026-12-25", ""]);
  });
  it("reads Christmas and New Year with a year, and an hour written 17h or 17.30", () => {
    const at = (line: string) => { const r = readLine(line, "2026-12-31"); return [r?.name, r?.date, r?.time]; };
    expect(["Christmas 2027", "New Year 2028", "NYE", "New Year's Eve party 11 pm"].map(at)).toEqual([["Christmas 2027", "2027-12-25", undefined], ["New Year 2028", "2028-01-01", undefined], ["NYE", "2026-12-31", undefined], ["New Year's Eve party", "2026-12-31", "23:00"]]);
    expect(["Exam 14 March at 17h", "Exam 14 March at 17.30", "Exam 14 March at 9h15", "Exam in 3 days time", "12h race 5 May"].map(at)).toEqual([["Exam", "2027-03-14", "17:00"], ["Exam", "2027-03-14", "17:30"], ["Exam", "2027-03-14", "09:15"], ["Exam", "2027-01-03", undefined], ["12h race", "2027-05-05", undefined]]);
  });
  it("does not take a name apart", () => {
    expect(read("Marathon in Monaco 9 May 2027")?.name).toBe("Marathon in Monaco");
    expect(read("Sundance film 4 May 2027")?.name).toBe("Sundance film");
    expect(read("Room 12 painting 4 May 2027")?.name).toBe("Room 12 painting");
  });
  it("counts to the first of several days, and to the last once they have begun", () => {
    const at = (line: string) => { const r = readLine(line, "2026-12-25"); return [r?.name, r?.date, r?.other]; };
    expect([at("Trip to Goa 9 to 13 January"), at("Goa Jan 9-13, 2028"), at("Conference Dec 28 to Jan 3"), at("School holiday 20 Dec to 4 Jan"), at("Leave 20 Dec 2026 to 4 Jan 2027")]).toEqual([
      ["Trip to Goa", "2027-01-09", "2026-01-09"], ["Goa", "2028-01-09", undefined], ["Conference", "2026-12-28", "2025-12-28"], ["School holiday", "2027-01-04", "2026-12-20"], ["Leave", "2027-01-04", "2026-12-20"]]);
    // Hours, not days.
    expect(readLine("Party May 5 to 9 pm", "2026-12-25")).toMatchObject({ date: "2027-05-05", time: "21:00" });
  });
  it("leaves the weekday beside a date out of the name, but not one that is the name", () => {
    const at = (line: string) => { const r = readLine(line, "2026-12-25"); return [r?.name, r?.date]; };
    expect([at("Fri 8 Jan school starts"), at("School starts Friday, 8 January 2027"), at("Exam on Monday 11 January 2027"), at("Good Friday 26 March")]).toEqual([["school starts", "2027-01-08"], ["School starts", "2027-01-08"], ["Exam", "2027-01-11"], ["Good Friday", "2027-03-26"]]);
  });
  it("knows other ways to say a day", () => {
    const at = (line: string) => { const r = readLine(line, "2026-12-25"); return [r?.name, r?.date]; };
    expect([at("Exam 14/3"), at("Rent due on the 5th"), at("Rent the 31st"), at("Sale ends tonight"), at("14 days until exam"), at("Christmas"), at("New Year’s Eve")]).toEqual([
      ["Exam", "2027-03-14"], ["Rent due", "2027-01-05"], ["Rent", "2026-12-31"], ["Sale ends", "2026-12-25"], ["exam", "2027-01-08"], ["Christmas", "2026-12-25"], ["New Year’s Eve", "2026-12-31"]]);
    for (const line of ["24/7 support", "Exam 3/4", "Christmas party", "The 5th element"]) expect(at(line), line).toEqual([line, ""]);
  });
  it("counts to the start of a stretch of hours, not to its end", () => {
    const time = (s: string) => { const r = read(`Exam 30 Dec ${s}`); return [r?.name, r?.time]; };
    expect(["9 - 11 am", "1:30 to 3pm", "11-1 pm", "9am - 5pm", "10:00-12:30", "10 pm to 1 am", "5 pm"].map(time)).toEqual([["Exam", "09:00"], ["Exam", "13:30"], ["Exam", "11:00"], ["Exam", "09:00"], ["Exam", "10:00"], ["Exam", "22:00"], ["Exam", "17:00"]]);
    expect(read("Dinner 30 Dec 3-5 people")).toMatchObject({ name: "Dinner, 3-5 people" });
  });
  it("reads a short year at the end of the line as the year", () => {
    expect([read("Exam 5 Jan 28"), read("Exam Jan 5, 28"), read("Exam 5 Jan '28")]).toEqual(Array(3).fill({ name: "Exam", date: "2028-01-05" }));
    expect(read("Dinner 5 Jan 12")).toMatchObject({ name: "Dinner, 12", date: "2027-01-05" });
  });
  it("keeps 29 February", () => {
    expect(read("Exam 29 Feb")).toMatchObject({ date: "2028-02-29", other: "2024-02-29" });
    expect(row({ ...read("Birthday 29 Feb every year") })).toMatchObject({ day: "2027-02-28", date: "2024-02-29" });
  });
});

describe("what a countdown says", () => {
  it("is in days, then in hours and minutes on the last day", () => {
    expect(row({ date: "2027-03-14" })).toMatchObject({ group: "coming", count: "80", unit: "days", when: "Sunday 14 March 2027", text: "Exam: in 80 days, Sunday 14 March 2027" });
    expect(row({ date: "2026-12-25" })).toMatchObject({ count: "1", unit: "day", when: "Tomorrow" });
    expect(row({ date: TODAY, time: "17:00" })).toMatchObject({ count: "7", unit: "hours", when: "Today, 5 pm" });
    expect(row({ date: TODAY, time: "11:00" })).toMatchObject({ count: "1", unit: "hour" });
    expect(row({ date: TODAY, time: "10:20" })).toMatchObject({ count: "20", unit: "minutes" });
    expect(row({ date: "2026-12-25", time: "09:00" })).toMatchObject({ count: "23", unit: "hours", when: "Tomorrow, 9 am" });
    expect(row({ date: "2026-12-25", time: "11:00" })).toMatchObject({ count: "1", unit: "day" });
  });
  it("says today the whole day, and is passed the next", () => {
    expect(row({ date: TODAY })).toMatchObject({ group: "coming", count: "Today", unit: "", when: "Thursday 24 December" });
    expect(row({ date: TODAY, time: "09:00" })).toMatchObject({ group: "coming", count: "Today" });
    expect(row({ date: TODAY }, at(0, 1, 25))).toMatchObject({ group: "passed", count: "1", unit: "day ago" });
  });
  it("counts up when that was chosen", () => {
    expect(row({ date: TODAY, up: true })).toMatchObject({ group: "since", count: "Today" });
    expect(row({ date: TODAY, time: "17:00", up: true })).toMatchObject({ group: "coming", count: "7" });
    expect(row({ date: "2026-12-26", up: true }, at(1, 0, 28))).toMatchObject({ group: "since", count: "2", unit: "days", when: "Since Saturday 26 December" });
    expect(row({ date: "2026-01-01", up: true })).toMatchObject({ count: "357", when: "11 months, 23 days · since Thursday 1 January" });
  });
  it("counts working days only", () => {
    expect(row({ date: "2027-01-29", weekdays: true })).toMatchObject({ count: "26", unit: "working days" });
    expect(row({ date: "2026-12-25", time: "09:00", weekdays: true })).toMatchObject({ count: "1", unit: "working day" });
  });
  it("comes round every year and never passes", () => {
    expect(row({ date: "2020-12-24", yearly: true })).toMatchObject({ count: "Today", group: "coming" });
    expect(row({ date: "2020-12-24", yearly: true }, at(0, 0, 25))).toMatchObject({ count: "364", day: "2027-12-24", when: "Friday 24 December 2027 · every year · 7 years" });
  });
  it("lists coming ones by when, the others latest first", () => {
    const all = [["Old", "2020-01-01", false], ["Recent", "2026-12-20", false], ["Since", "2025-01-01", true], ["Far", "2028-01-01", false], ["Near", "2026-12-26", false]].map(([name, date, up], i) => ({ ...make({ name: String(name), date: String(date), up: !!up }), id: String(i) }));
    const rows = rowsOf(all, at());
    expect(rows.map((r) => r.name)).toEqual(["Near", "Far", "Since", "Recent", "Old"]);
    expect(summary(rows)).toBe("2 coming up, 1 counting up");
    expect(summary([])).toBe("Nothing coming up");
  });
});

describe("what is kept", () => {
  it("counts up from a day that is behind, unless told not to", () => {
    expect(make({ name: "Moved", date: "2020-01-01" }).up).toBe(true);
    expect(make({ name: "Moved", date: "2020-01-01", up: false }).up).toBeUndefined();
    expect(make({ text: "Exam 14 March", name: "Final exam" })).toMatchObject({ name: "Final exam", date: "2027-03-14" });
  });
  it("trims, limits and says what is wrong", () => {
    expect(make({ name: "  a   b ", date: "2027-01-01" }).name).toBe("a b");
    expect(make({ name: "x".repeat(500), date: "2027-01-01" }).name).toHaveLength(NAME_MAX);
    expect(() => make({ date: "2027-01-01" })).toThrow("Give it a name");
    expect(() => make({ text: "Exam" })).toThrow("Say the day too");
    expect(() => make({ name: "Exam", date: "2027-02-30" })).toThrow("does not exist");
    expect(() => make({ name: "Exam", date: "2027-02-20", time: "5 pm" })).toThrow("24-hour clock");
    expect(() => make({ name: "Exam", date: "2027-02-20", tone: "red" as "pink" })).toThrow("The colour is one of");
  });
  it("lets a field go when it is given empty", () => {
    const c = make({ name: "Exam", date: "2027-02-20", time: "09:00", note: "Room 4", tone: "blue" });
    expect(withFields(c, { time: "", note: "", tone: "" })).toEqual({ v: 1, id: "a", name: "Exam", date: "2027-02-20" });
  });
  it("skips what is not a countdown in the store", () => {
    for (const junk of [null, 5, "x", {}, { id: "a" }, { id: "a", name: "x", date: "soon" }]) expect(fromStore(junk)).toBeNull();
  });
  it("finds one by words of its name, and says so when several fit", () => {
    const all = [{ name: "Maths exam" }, { name: "Physics exam" }, { name: "Exam" }, { name: "Café" }];
    expect(findByName(all, "exam").name).toBe("Exam");
    expect(findByName(all, "cafe").name).toBe("Café");
    expect(() => findByName(all.slice(0, 2), "exam")).toThrow("Several fit: Maths exam, Physics exam");
    expect(() => findByName(all, "trip")).toThrow("There is no countdown called “trip”");
  });
  it("keeps deleted ones 30 days", () => expect([tooOld("2026-11-24", TODAY), tooOld("2026-11-23", TODAY)]).toEqual([false, true]));
});

describe("what comes round by what it is", () => {
  const read = (s: string) => readLine(s, TODAY);
  it("counts to a birthday or an anniversary every year, without being told", () => {
    expect(read("Mum's birthday 3 Feb")).toEqual({ name: "Mum's birthday", date: "2027-02-03", yearly: true, usual: true });
    expect(read("Wedding anniversary 6 June 2007")).toEqual({ name: "Wedding anniversary", date: "2007-06-06", yearly: true, usual: true });
    expect(read("Birthday of Ann 9 May")).toMatchObject({ yearly: true, usual: true });
    // One that was said is not one that was taken for granted.
    expect(read("Mum's birthday 3 Feb every year")).not.toHaveProperty("usual");
  });
  it.each(["Dad's 60th birthday 9 May", "Birthday party 3 Feb", "Mum's birthday 3 Feb 2027", "Exam 14 March"])("counts to “%s” once", (line) => { expect(read(line)).not.toHaveProperty("yearly"); });
  it("says how old somebody will be, or how many years it is, when the year was given", () => {
    const mum = row({ name: "Mum's birthday", date: "1960-02-03", yearly: true });
    expect(mum).toMatchObject({ day: "2027-02-03", when: "Wednesday 3 February 2027 · 67 years old" }); expect(mum.text).toMatch(/, 67 years old$/);
    expect(row({ name: "Wedding anniversary", date: "2007-06-06", yearly: true }).when).toBe("Sunday 6 June 2027 · every year · 20 years");
    expect(row({ name: "Leo's birthday", date: "2026-02-03", yearly: true }).when).toMatch(/ · 1 year old$/);
  });
  it("says no years for a day written without its year, however long it is kept", () => {
    const kept = (date: string, now: number) => rowOf(newCountdown(`${at().toString(36)}abc123`, { name: "Birthday", date, yearly: true }, TODAY), now).when;
    expect(kept("2027-02-03", new Date(2030, 0, 5).getTime())).toBe("Sunday 3 February · every year");
    expect(kept("2024-02-29", new Date(2029, 0, 5).getTime())).toBe("Wednesday 28 February · every year");
    expect(kept("1996-02-29", at())).toMatch(/ · 31 years old$/);
  });
  it("tells a day more than a month away in months too", () => {
    const far = (date: string, x: Partial<Countdown> = {}) => farText(row({ date, ...x }), "2026-12-24");
    expect([far("2027-03-14"), far("2027-01-24"), far("2027-01-23"), far("2026-12-01")]).toEqual(["2 months, 18 days", "1 month", "", ""]);
    expect(far("2020-01-01", { up: true })).toBe("");
  });
});
describe("a list that was pasted", () => {
  const lines = (text: string) => pastedLines(text, "2026-12-24");
  it("is a countdown to a line, with the marks before the lines taken off", () => {
    expect(lines("- Mum's birthday 3 Feb\r\n\r\n2. Exam 14 March\n• Moved here 3 Aug 2024")).toEqual([
      { text: "Mum's birthday", fields: { name: "Mum's birthday", date: "2027-02-03", yearly: true, up: false } },
      { text: "Exam", fields: { name: "Exam", date: "2027-03-14", up: false } },
      { text: "Moved here", fields: { name: "Moved here", date: "2024-08-03", up: true } },
    ]);
  });
  it("keeps a line without a day, to say that it is left out", () => { expect(lines("Birthdays\nMum 3 Feb\nDad 9 May")?.map((l) => !!l.fields)).toEqual([false, true, true]); });
  it("is no list when fewer than two lines have a day, or there are too many", () => {
    expect(lines("Exam 14 March")).toBeNull(); expect(lines("The exam\nis on 14 March")).toBeNull(); expect(lines("Mum 3 Feb\n".repeat(101))).toBeNull();
  });
});
