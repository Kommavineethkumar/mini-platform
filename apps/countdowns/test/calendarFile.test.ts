// The file other calendars read: its lines, how days come round, and what stays out.
import { expect, it } from "vitest";
import { calendarFile, daysIn } from "../src/calendarFile";
import { newCountdown, rowOf, search, type Fields } from "../src/core";

const NOW = new Date(2026, 11, 24, 10).getTime(), row = (id: string, f: Fields) => rowOf(newCountdown(id, { name: id, ...f }, "2026-12-24"), NOW);
const lines = (...rows: ReturnType<typeof row>[]) => calendarFile(rows, NOW).split("\r\n");

it("writes whole days, times, notes and steps", () => {
  const all = lines(row("Trip", { date: "2027-05-03", note: "Bring; the map,\nand shoes", steps: [{ id: "a", text: "Book", date: "2027-03-14" }, { id: "b", text: "Pack" }, { id: "c", text: "Pay", date: "2027-01-02", done: true }] }), row("Exam", { date: "2027-03-14", time: "09:30" }), row("Old", { date: "2026-01-01" }), row("Since", { date: "2026-01-01", up: true }));
  expect(all[0]).toBe("BEGIN:VCALENDAR"); expect(all.slice(-2)).toEqual(["END:VCALENDAR", ""]); expect(all.filter((l) => l.startsWith("SUMMARY"))).toEqual(["SUMMARY:Trip", "SUMMARY:Book (Trip)", "SUMMARY:Exam"]);
  for (const l of ["DTSTART;VALUE=DATE:20270503", "DTEND;VALUE=DATE:20270504", "DESCRIPTION:Bring\\; the map\\,\\nand shoes", "DTSTART;VALUE=DATE:20270314", "DTSTART:20270314T093000", "UID:Trip.a@countdowns.mini"]) expect(all).toContain(l);
  expect(daysIn([row("Trip", { date: "2027-05-03", steps: [{ id: "a", text: "Book", date: "2027-03-14" }] }), row("Old", { date: "2026-01-01", up: true })])).toBe(2);
});
it("says how each comes round, the last day of short months too", () => {
  const rule = (f: Fields) => lines(row("X", f)).find((l) => l.startsWith("RRULE"));
  expect(rule({ date: "1990-01-09", yearly: true })).toBe("RRULE:FREQ=YEARLY"); expect(rule({ date: "2024-02-29", yearly: true })).toBe("RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1"); expect(rule({ date: "2026-12-29", every: "week" })).toBe("RRULE:FREQ=WEEKLY");
  expect(rule({ date: "2026-12-05", every: "month" })).toBe("RRULE:FREQ=MONTHLY"); expect(rule({ date: "2026-10-30", every: "month" })).toBe("RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1"); expect(rule({ date: "2027-01-01" })).toBeUndefined();
});
it("goes on in the next line after 75 bytes, and cuts no letter in two", () => {
  const name = "Zoë’s 🎂 birthday ".repeat(6).trim(), all = lines(row("a", { name, date: "2027-01-09" })), bytes = new TextEncoder(); expect(Math.max(...all.map((l) => bytes.encode(l).length))).toBeLessThanOrEqual(75);
  expect(calendarFile([row("a", { name, date: "2027-01-09" })], NOW).replace(/\r\n /g, "")).toContain(`SUMMARY:${name}`);
});
it("finds by the name, the note and the steps, without case and accents", () => {
  const all = [{ name: "Zoë's birthday" }, { name: "Trip", note: "Lisbon", steps: [{ id: "a", text: "Book the hotel" }] }]; const names = (q: string) => search(all, q).map((r) => r.name);
  expect(names("ZOE")).toEqual(["Zoë's birthday"]); expect(names("lisbon hotel")).toEqual(["Trip"]); expect(names(" ")).toHaveLength(2); expect(names("nope")).toEqual([]);
});
