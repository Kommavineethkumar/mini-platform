// The months ahead: which day holds what, and how a month is laid out.
import { expect, it } from "vitest";
import { lastDay, monthsFrom, onDays } from "../src/calendar";
import { newCountdown, rowOf, type Fields } from "../src/core";

const NOW = new Date(2026, 11, 24, 10).getTime(), TODAY = "2026-12-24", FROM = "2026-12-01", TO = lastDay(TODAY);
const row = (id: string, f: Fields) => rowOf(newCountdown(id, { name: id, ...f }, TODAY), NOW);
const on = (...rows: ReturnType<typeof row>[]) => [...onDays(rows, FROM, TO)].map(([day, all]) => [day, all.map((x) => x.step?.text ?? x.row.id).join("+")]);

it("puts each countdown on its day, every time that it comes round", () => {
  expect(TO).toBe("2027-11-30"); expect(on(row("Exam", { date: "2027-03-14" }), row("Far", { date: "2028-01-01" }), row("Past", { date: "2026-12-05", up: true }))).toEqual([["2027-03-14", "Exam"], ["2026-12-05", "Past"]]);
  expect(on(row("Birthday", { date: "1990-12-10", yearly: true }))).toEqual([["2026-12-10", "Birthday"]]); expect(on(row("Leap", { date: "2024-02-29", yearly: true }))).toEqual([["2027-02-28", "Leap"]]);
  expect(on(row("Rent", { date: "2026-10-31", every: "month" })).slice(0, 3)).toEqual([["2026-12-31", "Rent"], ["2027-01-31", "Rent"], ["2027-02-28", "Rent"]]); expect(on(row("Bins", { date: "2026-12-29", every: "week" }))[1]?.[0]).toBe("2027-01-05");
});
it("puts steps that are still to do beside them, after the day itself", () => {
  expect(on(row("Trip", { date: "2027-05-03", steps: [{ text: "Book", date: "2027-03-14" }, { text: "Pack", date: "2027-05-03" }, { text: "Done", date: "2027-04-01", done: true }, { text: "Some day" }] }), row("Exam", { date: "2027-03-14" }))).toEqual([["2027-05-03", "Trip+Pack"], ["2027-03-14", "Exam+Book"]]);
});
it("lays a month out from the first day of the person's week, and counts what is in it", () => {
  const months = monthsFrom(TODAY, 1, onDays([row("Exam", { date: "2027-03-14" })], FROM, TO)); expect(months).toHaveLength(12);
  // 1 December 2026 is a Tuesday.
  expect(months[0]).toMatchObject({ key: "2026-12", name: "December 2026", before: 1, count: 0 }); expect(months[0]?.days).toHaveLength(31); expect(monthsFrom(TODAY, 0, new Map())[0]?.before).toBe(2); expect(months[2]?.days).toHaveLength(28); expect(months[3]?.count).toBe(1);
});
