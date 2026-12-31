// Days that come round every week or month, how far along one is, the moments on the way, and the steps.
import { describe, expect, it } from "vitest";
import { newCountdown, rowOf, withFields, type Fields } from "../src/core";
import { nextEvery } from "../src/days";
import { readLine } from "../src/read";
import { alongOf, clockParts, inOtherWords, marksOf, momentFor, nextStep, startOf } from "../src/way";

const TODAY = "2026-12-24", NOW = new Date(2026, 11, 24, 12).getTime();
/** Added on 14 November 2026. */
const ID = `${new Date(2026, 10, 14, 9).getTime().toString(36)}abc123`;
const row = (f: Fields & { text?: string }) => rowOf(newCountdown(ID, f, TODAY), NOW);

describe("every week and every month", () => {
  it("finds the next one, and the last day of a month without that day", () => {
    expect([nextEvery("2026-12-01", "week", TODAY), nextEvery("2026-12-24", "week", TODAY), nextEvery("2027-02-01", "month", TODAY)]).toEqual(["2026-12-29", TODAY, "2027-02-01"]);
    expect([nextEvery("2026-01-31", "month", "2027-02-02"), nextEvery("2026-01-31", "month", "2027-03-01"), nextEvery("2026-12-05", "month", TODAY)]).toEqual(["2027-02-28", "2027-03-31", "2027-01-05"]);
  });
  it.each([
    ["Rent on the 1st every month", "Rent", "2027-01-01", "month"], ["Rent every 5th", "Rent", "2027-01-05", "month"], ["Payday 28 January monthly", "Payday", "2027-01-28", "month"],
    ["Quiz night every Friday 8 pm", "Quiz night", "2026-12-25", "week"], ["Bins every week on Tuesday", "Bins", "2026-12-29", "week"],
  ])("reads “%s”", (line, name, date, every) => { expect(readLine(line, TODAY)).toMatchObject({ name, date, every }); expect(readLine(line, TODAY)?.up).toBeUndefined(); });
  it("leaves other lines as they were", () => {
    expect(readLine("Wedding 5 June every year", TODAY)).toMatchObject({ yearly: true }); expect(readLine("Wedding 5 June every year", TODAY)?.every).toBeUndefined();
    expect(readLine("Exam Friday", TODAY)?.every).toBeUndefined();
  });
  it("comes round in one way, never counts up, and says so", () => {
    const c = newCountdown(ID, { name: "Rent", date: "2026-11-01", every: "month", up: true }, TODAY), r = rowOf(c, NOW);
    expect([c.up, r.day, r.group, r.when]).toEqual([undefined, "2027-01-01", "coming", "Friday 1 January 2027 · every month"]);
    expect(withFields(c, { yearly: true })).toMatchObject({ yearly: true }); expect(withFields(c, { yearly: true }).every).toBeUndefined();
    expect(withFields(withFields(c, { yearly: true }), { every: "week" }).yearly).toBeUndefined();
    expect(() => withFields(c, { every: "day" as never })).toThrow("every week or every month");
  });
});

describe("how far along", () => {
  it("counts from the day it was added, a day that was chosen, or the one before", () => {
    expect(alongOf(row({ name: "Exam", date: "2027-02-02" }), TODAY, NOW)).toMatchObject({ from: "2026-11-14", to: "2027-02-02" });
    const half = alongOf(row({ name: "Exam", date: "2027-01-03", start: "2026-12-14" }), TODAY, NOW);
    expect(half?.part).toBeCloseTo(0.525, 2);
    expect(startOf(row({ name: "Mum's birthday", date: "1960-02-03", yearly: true }), TODAY)).toBe("2026-02-03");
    // The one before 28 February was on the 31st or the 29th, and not a month or a year before the 28th.
    const at = (f: Fields, day: string) => startOf(rowOf(newCountdown(ID, { name: "Rent", ...f }, day), new Date(`${day}T12:00`).getTime()), day);
    expect(at({ date: "2026-10-31", every: "month" }, "2027-02-10")).toBe("2027-01-31"); expect(at({ date: "2026-10-31", every: "month" }, "2027-03-10")).toBe("2027-02-28");
    expect(at({ date: "2024-02-29", yearly: true }, "2028-06-01")).toBe("2028-02-29"); expect(at({ date: "2024-02-29", yearly: true }, "2027-06-01")).toBe("2027-02-28");
    expect(startOf(row({ name: "Bins", date: "2026-12-01", every: "week" }), TODAY)).toBe("2026-12-22");
    // Every year, for the first time in two: there was none before it, so it counts from the day it was added.
    expect(startOf(row({ name: "Wedding", date: "2028-06-06", yearly: true }), TODAY)).toBe("2026-11-14");
  });
  it("goes to the next round number when it counts up, and says nothing of what has passed", () => {
    expect(alongOf(row({ name: "Stopped smoking", date: "2026-01-01", up: true }), TODAY, NOW)).toMatchObject({ from: "2026-07-01", to: "2027-01-01", next: "1 year" });
    expect(alongOf(row({ name: "Interview", date: "2026-12-01", up: false }), TODAY, NOW)).toBeNull();
  });
  it("refuses a start that is not before the day, and lets go of one that no longer is", () => {
    const c = newCountdown(ID, { name: "Exam", date: "2027-03-14", start: "2027-01-01" }, TODAY);
    expect(() => withFields(c, { start: "2027-03-14" })).toThrow("before the day itself");
    expect(withFields(c, { date: "2026-12-30" }).start).toBeUndefined();
  });
});

describe("on the way", () => {
  const texts = (r: ReturnType<typeof row>) => marksOf(r, TODAY).map((m) => `${m.past ? "x" : "-"} ${m.text}`);
  it("puts round numbers, the person's own steps and the day in one order", () => {
    const r = row({ name: "Wedding", date: "2027-02-20", steps: [{ text: "Say thanks" }, { text: "Send the invitations", date: "2027-01-10" }, { text: "Book the hall", date: "2026-12-01", done: true }] });
    expect(texts(r)).toEqual(["x 100 days to go", "x Book the hall", "- Send the invitations", "- 1 month to go", "- 1 week to go", "- The day before", "- Wedding", "- Say thanks"].slice(1));
    expect(nextStep(r, TODAY)).toBe("Next: Send the invitations, Sunday 10 January 2027");
  });
  it("shows the last two round numbers behind and the next three when it counts up", () => {
    expect(texts(row({ name: "Stopped smoking", date: "2026-01-01", up: true }))).toEqual(["x Stopped smoking", "x 100 days", "x 6 months", "- 1 year", "- 500 days", "- 2 years"]);
  });
  it("gives no calendar days beside working days", () => { expect(texts(row({ name: "Launch", date: "2027-06-01", weekdays: true }))).toEqual(["- Launch"]); });
  it("checks the steps it is given", () => {
    expect(() => row({ name: "Wedding", date: "2027-02-20", steps: [{ text: " " }] })).toThrow("Say what the step is");
    expect(() => row({ name: "Wedding", date: "2027-02-20", steps: [{ text: "Hall", date: "2027-02-30" }] })).toThrow("does not exist");
    expect(row({ name: "Wedding", date: "2027-02-20", steps: [{ id: "a", text: "One" }, { id: "a", text: "Two" }] }).steps?.map((s) => s.id)).toEqual(["a", "ax"]);
  });
});

it("says the same length in other words, and by the second with a time", () => {
  expect(inOtherWords(row({ name: "Exam", date: "2027-03-14" }), TODAY)).toEqual(["2 months, 18 days", "11 weeks, 3 days", "56 working days"]);
  expect(inOtherWords(row({ name: "Dentist", date: "2026-12-29" }), TODAY)).toEqual([]);
  const at = momentFor(row({ name: "Flight", date: "2026-12-26", time: "13:30" })) as number;
  expect(clockParts(at - NOW)).toEqual({ days: 2, hours: 1, minutes: 30, seconds: 0 }); expect(momentFor(row({ name: "Exam", date: "2027-03-14" }))).toBeNull();
});
