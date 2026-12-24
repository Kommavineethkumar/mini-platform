// "Time for your dates" (Labs): the hours offered, the event one becomes, and what is said when the date moves.
import { expect, it } from "vitest";
import { aboutDate, asideBlock, asideDraft, asideFor, asideTimes, dateAsked, dateGone, isAhead, movedBy, movedDateSaid, movedDates, withDate } from "../src/dateTime";
import { eventProblem, type ScheduleEvent, type Stored } from "../src/model";
import { readOrigin } from "../src/origin";
import type { OverlayItem } from "../src/overlays";
import { COMMON } from "../src/workHours";

const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const me = { id: "u1", name: "Rico" };
const NOW = at(5, 7); // Monday 5 February 2024
const trip = (o: Partial<OverlayItem> = {}): OverlayItem => ({ id: "app:dev.mini.trips:t1", source: "app", from: "Trips", title: "Tuscany", day: "2024-02-08", open: { app: "dev.mini.trips", view: "main", params: { trip: "t1" } }, ...o });
const span = (d: number, h: number) => ({ start: at(d, h), end: at(d, h + 1) });
const mine = (value: ScheduleEvent, o: Partial<Stored> = {}): Stored => ({ id: "e1", value, private: true, readOnly: false, ...o });
const kept = (d = 7) => mine(asideBlock(trip(), me, span(d, 9)));
const one = <T,>(list: (T | undefined)[]): T => { const [x] = list; if (x === undefined) throw new Error("There is none."); return x; };
const all = (...stored: Stored[]) => ({ stored, allMine: false });

it("offers open hours up to the date, around what is there, and never after a booking starts", () => {
  expect(asideTimes(trip(), [], NOW).map((s) => s.start)).toEqual([at(5, 8), at(5, 12), at(6, 8)]);
  expect(asideTimes(trip(), [{ start: at(5, 8), end: at(5, 18) }], NOW)[0]?.start).toBe(at(6, 8));
  // Months away: the week before it, not this one.
  expect(asideTimes(trip({ day: "2024-02-29" }), [], NOW)[0]?.start).toBe(at(23, 8));
  expect(asideTimes(trip({ day: "2024-02-05", start: at(5, 9), end: at(5, 10) }), [], NOW).map((s) => s.start)).toEqual([at(5, 8)]);
  // Today, with the working day over.
  expect(asideTimes(trip({ day: "2024-02-05" }), [], at(5, 20))).toEqual([]);
});

it("offers them in the person's own working hours, on the days they work and outside lunch", () => {
  const late = { from: 11 * 60, to: 13 * 60 }; // Monday off; lunch takes the second hour of each day.
  const hours = { days: COMMON.days.map((d, i) => (i === 1 ? null : d && late)), lunch: { from: 12 * 60, to: 13 * 60 } };
  expect(asideTimes(trip(), [], NOW, hours).map((s) => s.start)).toEqual([at(6, 11), at(7, 11), at(8, 11)]);
});

it("makes an event only the person sees, that opens the trip and knows its day", () => {
  const e = asideBlock(trip(), me, span(7, 9));
  expect(eventProblem(e)).toBeNull();
  expect(e).toMatchObject({ title: "Tuscany", kind: "build", attendees: [], about: { app: "dev.mini.trips", task: "t1", title: "Tuscany", day: "2024-02-08" } });
  expect(readOrigin(e.from)).toEqual({ app: "dev.mini.trips", title: "Tuscany", back: { view: "main", params: { trip: "t1" } } });
});

it("keeps an id with spaces apart from another, and does without one that is too long", () => {
  const birthday = trip({ id: "app:dev.mini.trips:p1/date/Ravi's birthday" }), other = trip({ id: "app:dev.mini.trips:p1/date/Ravi's%20birthday" });
  expect(aboutDate(birthday)?.task).toBe("p1/date/Ravi's%20birthday");
  expect(aboutDate(other)?.task).not.toBe(aboutDate(birthday)?.task);
  const long = trip({ id: `app:dev.mini.trips:${"a ".repeat(64)}` });
  expect(aboutDate(long)).toBeNull();
  expect(eventProblem(asideBlock(long, me, span(7, 9)))).toBeNull();
});

it("fills in the form at the first open hour, else on the day itself, else soon", () => {
  expect(asideDraft(trip(), span(6, 10), NOW, "me")).toMatchObject({ title: "Tuscany", date: "2024-02-06", start: "10:00", end: "11:00", visibility: "me", from: { app: "dev.mini.trips" } });
  expect(asideDraft(trip(), undefined, NOW, "me")).toMatchObject({ date: "2024-02-08", start: "09:00" });
  expect(asideDraft(trip({ day: "2024-02-05" }), undefined, at(5, 20, 10), "me")).toMatchObject({ date: "2024-02-05", start: "20:30" });
});

it("only opens a date that is over", () => {
  expect(isAhead(trip({ day: "2024-02-03" }), NOW)).toBe(false);
  expect(isAhead(trip({ day: "2024-02-03", until: "2024-02-05" }), NOW)).toBe(true);
  expect(isAhead(trip({ day: "2024-02-05", start: at(5, 5), end: at(5, 6) }), NOW)).toBe(false);
});

it("finds the times set aside for a date, and none of a shared event that says the same", () => {
  expect(asideFor(all(kept()), trip(), NOW)).toHaveLength(1);
  expect(asideFor(all(mine(kept().value, { private: false })), trip(), NOW)).toEqual([]);
  expect(asideFor({ stored: [mine(kept().value, { private: false })], allMine: true }, trip(), NOW)).toHaveLength(1);
  expect(asideFor(all(kept()), trip({ id: "app:dev.mini.trips:t2" }), NOW)).toEqual([]);
  expect(asideFor(all(kept()), trip(), at(7, 11))).toEqual([]);
});

it("says a date moved, and offers the time moved by as many days", () => {
  const m = one(movedDates(all(kept()), [trip({ day: "2024-02-15" })], NOW));
  expect(m).toMatchObject({ was: "2024-02-08", to: span(14, 9) });
  expect(movedDateSaid(m, NOW, false)).toBe("“Tuscany” moved from Thu, Feb 8 to Thu, Feb 15 in Trips. Your time for it is Wed 09:00 – 10:00.");
  // Moved or left: it is not asked about again.
  for (const to of [m.to, null]) expect(movedDates(all(mine(withDate(m.event.value, m, to))), [m.item], NOW)).toEqual([]);
  expect(withDate(m.event.value, m, null).start).toBe(at(7, 9));
  expect(withDate(m.event.value, m, m.to)).toMatchObject({ ...span(14, 9), title: "Tuscany", about: { task: "t1", day: "2024-02-15" } });
});

it("offers no time that has passed", () => {
  expect(movedDates(all(kept()), [trip({ day: "2024-02-06" })], at(6, 7))[0]?.to).toBeNull();
});

it("leaves alone what did not move, is late, started, repeats, is shared or cannot be written", () => {
  const later = [trip({ day: "2024-02-15" })], e = kept().value;
  expect(movedDates(all(kept()), [trip()], NOW)).toEqual([]);
  expect(movedDates(all(kept()), [], NOW)).toEqual([]);
  // Due on the 8th and not done: on the 9th its app says "today".
  expect(movedDates(all(kept(12)), [trip({ day: "2024-02-09" })], at(9, 7))).toEqual([]);
  expect(movedDates(all(kept()), later, at(7, 9))).toEqual([]);
  expect(movedDates(all(mine({ ...e, repeat: "weekly" })), later, NOW)).toEqual([]);
  expect(movedDates(all(mine(e, { private: false })), later, NOW)).toEqual([]);
  expect(movedDates(all(mine(e, { readOnly: true })), later, NOW)).toEqual([]);
  // A Board task's time, and a day that is not one.
  const { day: _day, ...task } = one([e.about]);
  for (const about of [task, { ...task, day: "2024-02-31" }, { ...task, day: 7 as unknown as string }]) expect(movedDates(all(mine({ ...e, about })), later, NOW)).toEqual([]);
});

it("keeps the clock time over a change of the clocks", () => {
  const e = { start: new Date(2024, 2, 8, 9).getTime(), end: new Date(2024, 2, 8, 10).getTime() };
  expect(movedBy(e, 30)).toEqual({ start: new Date(2024, 3, 7, 9).getTime(), end: new Date(2024, 3, 7, 10).getTime() });
});

it("says a date is gone only when its app would have shown it", () => {
  const asked = { from: "2024-01-05", to: "2025-02-05" }, e = kept().value;
  expect(dateGone(e, [], asked, 300, NOW)).toBe(true);
  expect(dateGone(e, [trip({ day: "2024-03-01" })], asked, 300, NOW)).toBe(false);
  expect(dateGone(e, [trip({ id: "app:dev.mini.trips:t2" })], asked, 1, NOW)).toBe(false);
  expect(dateGone(e, [], { from: "2024-02-09", to: "2025-02-05" }, 300, NOW)).toBe(false);
  expect(dateGone(e, [], asked, 300, at(7, 11))).toBe(false);
});

it("reads what another app asks time for, once, and nothing that is not a date of its own", () => {
  const dateFor = { app: "dev.mini.trips", id: "t1", title: "Tuscany", day: "2024-02-08", open: { view: "main", params: { trip: "t1" } } };
  const it1 = dateAsked({ dateFor, at: NOW }, NOW);
  // The same date as the one Schedule reads itself, so the event follows it either way.
  expect(it1 && aboutDate(it1)).toEqual(aboutDate(trip()));
  expect(it1?.open).toEqual(trip().open);
  expect(dateAsked({ dateFor, at: NOW - 10 * 60_000 }, NOW)).toBeNull();
  for (const bad of [{ day: "2024-02-31" }, { title: " " }, { app: "trips" }, { id: "" }, { open: null }, { open: { view: "../x" } }]) expect(dateAsked({ dateFor: { ...dateFor, ...bad }, at: NOW }, NOW)).toBeNull();
  for (const bad of [null, {}, { dateFor: "t1", at: NOW }]) expect(dateAsked(bad, NOW)).toBeNull();
});
