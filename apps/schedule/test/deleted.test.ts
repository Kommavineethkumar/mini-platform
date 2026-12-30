// Recently deleted (src/deleted.ts): what is kept of a delete, for how long, and what puts it back.
import { expect, it } from "vitest";
import { backTo, daysLeft, isBack, readDeleted, whatGoes, writeDeleted } from "../src/deleted";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime(), me = { id: "u1", name: "Rico" };
const series: ScheduleEvent = { title: "Class", kind: "meeting", start: on(6, 10), end: on(6, 11), host: me, attendees: [], repeat: "weekly" };
const rows = [{ id: "a", value: series }], o = { key: "k", at: on(20) };

it("keeps an event for 30 days, and what cannot be read is left out", () => {
  const d = whatGoes(rows, "event", "", o);
  if (!d) throw new Error("nothing");
  expect(readDeleted(writeDeleted([d]), on(21))).toEqual([d]);
  expect(readDeleted(writeDeleted([d]), on(52))).toEqual([]);
  expect(readDeleted({ v: 1, deleted: [{ ...d, rows: [{ id: "a", value: {} }] }, null] }, on(21))).toEqual([]);
  expect([daysLeft(d, on(20)), daysLeft(d, on(49))]).toEqual([30, 1]);
  expect(isBack(d, () => undefined)).toBe(false);
  expect(isBack(d, () => series)).toBe(true);
  expect(backTo(d, () => undefined, () => "new")).toEqual([{ id: "a", value: series, ifSeq: 0 }]);
});

it("puts one date back into its series, or beside it when the series is gone", () => {
  const d = whatGoes(rows, "day", "2024-02-13", o);
  if (!d) throw new Error("nothing");
  expect(d.rows[0]?.value).toEqual({ title: "Class", kind: "meeting", start: on(13, 10), end: on(13, 11), host: me, attendees: [] });
  const now = { ...series, skipped: ["2024-02-13", "2024-02-20"] };
  expect([isBack(d, () => now), isBack(d, () => series)]).toEqual([false, true]);
  expect(backTo(d, () => ({ value: now, seq: 7 }), () => "new")).toEqual([{ id: "a", value: { ...series, skipped: ["2024-02-20"] }, ifSeq: 7 }]);
  expect(backTo(d, () => undefined, () => "new")).toMatchObject([{ id: "new", value: { start: on(13, 10) }, ifSeq: 0 }]);
});

it("puts a date and all later ones back as a series of their own", () => {
  const d = whatGoes(rows, "later", "2024-02-13", o), cut = { ...series, until: "2024-02-12" };
  if (!d) throw new Error("nothing");
  expect([isBack(d, () => cut), isBack(d, () => series)]).toEqual([false, true]);
  expect(backTo(d, () => ({ value: cut, seq: 7 }), () => "new")).toEqual([{ id: "new", value: { ...series, start: on(13, 10), end: on(13, 11) }, ifSeq: 0 }]);
});

it("knows that a date of a monthly event is back", () => {
  const monthly: ScheduleEvent = { ...series, repeat: "monthly" }, d = whatGoes([{ id: "a", value: monthly }], "day", "2024-03-06", o);
  if (!d) throw new Error("nothing");
  expect([isBack(d, () => ({ ...monthly, skipped: ["2024-03-06"] })), isBack(d, () => monthly)]).toEqual([false, true]);
});
