import { describe, expect, it } from "vitest";
import { coming, contentOn, dateAt, dueNow, filled, following, from, nextOf, nth, periodIn, periodOf, readRepeat, type Repeat, rhythmText, type Rhythm, skipped, stateOfRepeat, templateFrom, type Unit, weekday } from "../src/repeat";

const every = (n: number, unit: Unit, first: string, day = Number(first.slice(8))): Rhythm => ({ every: n, unit, first, day });
const dates = (r: Rhythm, n: number): (string | null)[] => Array.from({ length: n }, (_x, i) => dateAt(r, i));
const repeat = (more: Partial<Repeat> = {}): Repeat => ({
  v: 1, id: "r1", ...every(1, "month", "2026-01-01"), at: 0, dueDays: 14, period: "begins", made: [], rev: 1,
  template: { client: { name: "Tern Films", address: "", taxNumber: "" }, currency: "EUR", lines: [{ what: "Rent for {month} {year}", quantity: 1000, price: 90000 }], taxes: [], inclusive: false, note: "" }, ...more,
});

describe("the dates", () => {
  it("keeps the 31st where a month has one, and takes the last day where it has none", () => {
    expect(dates(every(1, "month", "2026-12-31"), 5)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(dates(every(1, "month", "2028-01-30"), 3)).toEqual(["2028-01-30", "2028-02-29", "2028-03-30"]);
    expect(dates(every(1, "month", "2027-02-28", 31), 3)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(dates(every(1, "month", "2027-02-28"), 2)).toEqual(["2027-02-28", "2027-03-28"]);
  });
  it("counts weeks across the end of a year, and quarters and years over leap days", () => {
    expect(dates(every(2, "week", "2026-12-21"), 3)).toEqual(["2026-12-21", "2027-01-04", "2027-01-18"]);
    expect(dates(every(1, "quarter", "2026-11-30"), 4)).toEqual(["2026-11-30", "2027-02-28", "2027-05-30", "2027-08-30"]);
    expect(dates(every(1, "year", "2028-02-29"), 5)).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
    expect(dates(every(12, "month", "2026-06-15"), 2)).toEqual(["2026-06-15", "2027-06-15"]);
  });
  it("says how often in words", () => {
    expect([every(1, "month", "2026-01-01"), every(3, "month", "2026-01-22"), every(1, "month", "2026-01-31"), every(1, "month", "2026-02-28", 31), every(1, "week", "2026-12-21"), every(2, "week", "2026-12-20"), every(1, "quarter", "2026-01-03"), every(1, "year", "2026-03-05"), every(1, "year", "2026-02-28", 31)].map(rhythmText))
      .toEqual(["Monthly on the 1st", "Every 3 months on the 22nd", "Monthly on the last day", "Monthly on the last day", "Weekly on Monday", "Every 2 weeks on Sunday", "Every quarter on the 3rd", "Every year on 5 March", "Every year on the last day of February"]);
    expect([11, 12, 13, 21, 23].map(nth)).toEqual(["11th", "12th", "13th", "21st", "23rd"]);
    expect(weekday("1970-01-01")).toBe("Thursday");
  });
  it("ends on a day, after a number, or never", () => {
    expect(coming(repeat({ endOn: "2026-02-01" }), 5)).toEqual(["2026-01-01", "2026-02-01"]);
    expect(coming(repeat({ endAfter: 3, at: 1, made: [{ on: "2026-01-01", id: "a" }] }), 5)).toEqual(["2026-02-01", "2026-03-01"]);
    expect(stateOfRepeat(repeat({ endAfter: 1, at: 1, made: [{ on: "2026-01-01", id: "a" }] }))).toBe("ended");
    expect(stateOfRepeat(repeat({ ended: "2026-01-05" }))).toBe("ended");
    expect(stateOfRepeat(repeat({ paused: true }))).toBe("paused");
  });
  it("knows what is due today at midnight, and nothing while it is paused or the clock is behind", () => {
    expect(dueNow(repeat(), "2026-01-01")).toEqual(["2026-01-01"]);
    expect(dueNow(repeat(), "2025-12-31")).toEqual([]);
    expect(dueNow(repeat(), "2026-03-31")).toEqual(["2026-01-01", "2026-02-01", "2026-03-01"]);
    expect(dueNow(repeat({ paused: true }), "2026-03-31")).toEqual([]);
    expect(dueNow(repeat({ endAfter: 2 }), "2026-03-31")).toHaveLength(2);
  });
  it("never comes back to a date that became an invoice", () => {
    const r = repeat({ made: [{ on: "2026-01-01", id: "a" }, { on: "2026-02-01", id: "b" }] });
    expect(dueNow(r, "2026-03-01")).toEqual(["2026-03-01"]);
    expect(nextOf(from(r, "2026-02-01"))).toBe("2026-03-01");
    expect(nextOf(skipped(repeat()))).toBe("2026-02-01");
  });
});

describe("words that follow the date", () => {
  const month = repeat();
  it("fills in the time that begins, or the one before", () => {
    expect(filled("Rent for {month} {year}", month, "2026-12-01")).toBe("Rent for December 2026");
    expect(filled("Hours {Month} {year}, {quarter}", { ...month, period: "before" }, "2027-01-01")).toBe("Hours December 2026, Q4");
    expect(filled("{dates}", month, "2026-12-01")).toBe("1 Dec 2026 to 31 Dec 2026");
    expect(filled("{dates}", { ...every(2, "week", "2026-12-21"), period: "before" }, "2027-01-04")).toBe("21 Dec 2026 to 3 Jan 2027");
    expect(filled("{city} {month", month, "2026-12-01")).toBe("{city} {month");
    expect(periodOf({ ...every(1, "month", "2026-12-31"), period: "begins" }, "2027-02-28")).toEqual({ start: "2027-02-28", end: "2027-03-30" });
  });
  it("finds the month an invoice names", () => {
    const p = { start: "2026-12-01", end: "2026-12-31" };
    expect(following("Rent December 2026", p)).toBe("Rent {month} {year}");
    expect(following("December rent, not December 2025 or May", p)).toBe("{month} rent, not December 2025 or May");
    expect(following("Q4 2026 and Q4", p)).toBe("{quarter} {year} and Q4");
    expect(periodIn(["Hours in November"], month, "2026-12-01")).toBe("before");
    expect(periodIn(["Rent December"], month, "2026-12-01")).toBe("begins");
    expect(periodIn(["Logo"], month, "2026-12-01")).toBeNull();
  });
  it("lets a year that stands by itself follow where an invoice comes once a year", () => {
    const year = { start: "2026-03-01", end: "2027-02-28" };
    expect(following("Hosting 2026, order 2026-014, €2026.50, 2026/27, 2025 - 2026, 2026 – 2027", year)).toBe("Hosting {year}, order 2026-014, €2026.50, 2026/27, 2025 - 2026, 2026 – 2027");
    expect(following("March 2026 (2026).", year)).toBe("{month} {year} ({year}).");
    expect(following("Hosting 2026", { start: "2026-03-01", end: "2026-03-31" })).toBe("Hosting 2026");
    const yearly = every(1, "year", "2026-03-01");
    expect(["Hosting 2026", "Accounts 2025", "Accounts 2024"].map((t) => periodIn([t], yearly, "2026-03-01"))).toEqual(["begins", "before", null]);
  });
  it("puts them on the invoice of a date, and takes them back from one that was edited", () => {
    const now = contentOn(month, "2026-02-01");
    expect(now).toMatchObject({ date: "2026-02-01", due: "2026-02-15", lines: [{ what: "Rent for February 2026" }] });
    const edited = { ...now, lines: [{ what: "Rent for February 2026", quantity: 1000, price: 95000 }, { what: "Parking February 2026", quantity: 1000, price: 5000 }] };
    expect(templateFrom(edited, month, "2026-02-01").lines).toEqual([{ what: "Rent for {month} {year}", quantity: 1000, price: 95000 }, { what: "Parking {month} {year}", quantity: 1000, price: 5000 }]);
  });
});

it("reads what it kept, and nothing that a guess would change", () => {
  const r = repeat({ endAfter: 5, made: [{ on: "2026-01-01", id: "a" }], at: 1 });
  expect(readRepeat(JSON.parse(JSON.stringify(r)))).toEqual(r);
  for (const odd of [{ v: 2 }, { endOn: "soon" }, { made: [{ day: 1 }] }, { unit: "day" }, { first: "2026-02-30" }, { at: -1 }, { template: null }]) expect(readRepeat({ ...r, ...odd }), JSON.stringify(odd)).toBeNull();
});
