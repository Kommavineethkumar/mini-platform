import { expect, it } from "vitest";
import { expandEvents, type ScheduleEvent } from "../src/model";
import { dayWords, freeGoesBy, freeText, noneOpen, openTimes, workingDays, zoneWords } from "../src/shareFree";

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const ev = (id: string, o: Partial<ScheduleEvent>, isPrivate = false) =>
  ({ id, private: isPrivate, readOnly: false, value: { title: "Secret plan", kind: "meeting" as const, host: asha, attendees: [me], start: 0, end: 1, ...o } });
const occ = (list: ReturnType<typeof ev>[], from = on(1, 0), to = on(29, 0)) => expandEvents(list, { start: from, end: to });
const spans = (s: { start: number; end: number }[]) => s.map((x) => [x.start, x.end]);

it("looks at weekdays only, with today among them while its hours last", () => {
  expect(workingDays(on(7, 9), 3)).toEqual([on(7, 0), on(8, 0), on(9, 0)]);
  expect(workingDays(on(9, 18), 3)).toEqual([on(12, 0), on(13, 0), on(14, 0)]);
  expect(workingDays(on(10, 9), 1)).toEqual([on(12, 0)]);
  expect(workingDays(on(7, 9), 10)).toHaveLength(10);
});

it("keeps to working hours from now on, around what the person is on", () => {
  const list = [
    ev("a", { start: on(7, 12), end: on(7, 13) }),
    ev("b", { start: on(7, 14), end: on(7, 15), attendees: [] }), // Asha alone: not in the way
    ev("c", { start: on(8, 8), end: on(8, 17, 30), host: { id: "u9", name: "Zed" }, attendees: [] }, true), // Only me, whoever it names
  ];
  const at = (shortest: number) => spans(openTimes({ occurrences: occ(list), days: [on(7, 0), on(8, 0)], me, shortest, now: on(7, 9, 5) }));
  expect(at(60)).toEqual([[on(7, 9, 15), on(7, 12)], [on(7, 13), on(7, 18)]]);
  expect(at(30)).toEqual([[on(7, 9, 15), on(7, 12)], [on(7, 13), on(7, 18)], [on(8, 17, 30), on(8, 18)]]);
  expect(at(240)).toEqual([[on(7, 13), on(7, 18)]]);
  // A local schedule: every event is this person's.
  expect(spans(openTimes({ occurrences: occ(list), days: [on(7, 0)], me: null, shortest: 60, now: on(7, 9) }))).toEqual([[on(7, 9), on(7, 12)], [on(7, 13), on(7, 14)], [on(7, 15), on(7, 18)]]);
});

it("counts a repeating event on every day, and stays at 8 to 6 on a day the clocks change", () => {
  const daily = ev("d", { start: on(1, 12), end: on(1, 13), repeat: "weekdays" });
  const days = workingDays(new Date(2024, 2, 8, 7).getTime(), 10);
  const range = occ([daily], days[0], new Date(2024, 3, 1).getTime());
  const open = openTimes({ occurrences: range, days, me, shortest: 60, now: new Date(2024, 2, 8, 7).getTime() });
  expect(open).toHaveLength(20);
  for (const s of open) expect([8, 13]).toContain(new Date(s.start).getHours());
});

it("names days so that no reader swaps the day and the month, and zones as people do", () => {
  expect(dayWords(Date.UTC(2024, 1, 13, 12), "UTC")).toBe("Tue 13 Feb");
  const at = Date.UTC(2024, 1, 13);
  expect(zoneWords("Asia/Kolkata", at)).toBe("India time");
  expect(zoneWords("America/New_York", at)).toBe("Eastern time");
  expect(zoneWords("America/Phoenix", at)).toBe("Mountain standard time");
  expect(zoneWords("UTC", at)).toBe("UTC");
  expect(zoneWords("Not/AZone", at)).toBe("");
  expect(zoneWords("", at)).toBe("");
});

it("writes one line for each time, in the reader's clock", () => {
  const two = [{ start: on(13, 14), end: on(13, 16) }, { start: on(14, 9, 30), end: on(14, 12) }];
  expect(freeText(two, { own: "Asia/Kolkata" }, true)).toBe("I'm free (India time):\n- Tue 13 Feb, 2 PM to 4 PM\n- Wed 14 Feb, 9:30 AM to 12 PM");
  expect(freeText(two.slice(0, 1), { own: "" }, false)).toBe("I'm free:\n- Tue 13 Feb, 14:00 to 16:00");
  expect(freeText([], { own: "Asia/Kolkata" }, true)).toBe("");
});

it("gives another zone's time by its city, with the day there when it is another day", () => {
  const [a, b] = [on(13, 9), on(13, 11)];
  // A zone fourteen hours ahead of UTC and one eleven behind: at most one of them is on this machine's day at 9 AM.
  const said = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].map((other) => freeText([{ start: a, end: b }], { own: "UTC", other }, true));
  expect(said[0]).toMatch(/ in Kiritimati\)$/);
  expect(said.join("\n")).toMatch(/\((Mon 12|Wed 14) Feb, /);
  expect(freeText([{ start: a, end: b }], { own: "Asia/Kolkata", other: "Asia/Calcutta" }, true)).not.toContain(" in ");
});

it("says what the times go by", () => {
  const now = on(7, 9);
  expect(freeGoesBy({ onlyMe: "counted", offline: false, now, hour12: true })).toBe("Goes by the events you are on in this schedule and your Only me events, on weekdays from 8 AM to 6 PM. Other calendars are not visible here.");
  expect(freeGoesBy({ onlyMe: "missing", offline: true, now, hour12: true })).toMatch(/not counted\. You are offline/);
  expect(noneOpen(3, 120, now, true)).toBe("No open time of 2 hr or more in the next 3 working days, 8 AM to 6 PM.");
});

it("offers no time the team keeps free of meetings, and says that it is left out", () => {
  expect(spans(openTimes({ occurrences: [], kept: [{ start: on(7, 9), end: on(7, 12) }], days: [on(7, 0)], me, shortest: 60, now: on(7, 7) }))).toEqual([[on(7, 8), on(7, 9)], [on(7, 12), on(7, 18)]]);
  const by = { onlyMe: "counted", offline: false, now: on(7, 9), hour12: true } as const;
  expect(freeGoesBy({ ...by, kept: true })).toContain("Time kept free of meetings here is left out.");
  expect(freeGoesBy(by)).not.toContain("kept free");
});
