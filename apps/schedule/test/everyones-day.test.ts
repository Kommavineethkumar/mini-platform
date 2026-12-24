import { expect, it } from "vitest";
import { busyOn, columnsOf, named, newIn, openSaid, openTogether, peopleHere, togetherGoesBy } from "../src/everyonesDay";
import { MINUTE, addDays, expandEvents, startOfDay, type Person, type ScheduleEvent } from "../src/model";
import { USUAL } from "../src/workHours";

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" }, ben = { id: "u3", name: "Ben" }, zed = { id: "u4", name: "Zed" };
// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const ev = (id: string, o: Partial<ScheduleEvent>, isPrivate = false) =>
  ({ id, private: isPrivate, readOnly: false, value: { title: id, kind: "meeting" as const, host: me, attendees: [] as Person[], start: 0, end: 1, ...o } });
const dayOf = (list: ReturnType<typeof ev>[], day = on(7, 0)) => expandEvents(list, { start: day, end: addDays(day, 1) });
const names = (p: Person[]) => p.map((x) => x.name);
const spans = (s: { start: number; end: number }[]) => s.map((x) => [x.start, x.end]);

it("puts people with something on that day first, then everyone else this schedule names, by name", () => {
  const list = [
    ev("old", { start: on(1, 9), end: on(1, 10), attendees: [ben, asha] }),
    ev("now", { start: on(7, 9), end: on(7, 10), host: zed, attendees: [me] }),
    ev("mine", { start: on(7, 9), end: on(7, 10), attendees: [{ id: "u9", name: "Only in my own event" }] }, true),
  ];
  expect(names(peopleHere(list, dayOf(list), me))).toEqual(["Zed", "Asha", "Ben"]);
  expect(peopleHere([], [], me)).toEqual([]);
});

it("knows one person typed by name and picked by id, and this person's own typed name", () => {
  const list = [
    ev("a", { start: on(7, 9), end: on(7, 10), attendees: [{ id: "name:asha", name: "asha" }, { id: "name:rico", name: "Rico" }] }),
    ev("b", { start: on(7, 11), end: on(7, 12), attendees: [asha] }),
  ];
  expect(peopleHere(list, dayOf(list), me)).toEqual([asha]);
  expect(columnsOf(dayOf(list), me, [asha], false)[1]?.events.map((o) => o.value.title)).toEqual(["a", "b"]);
});

it("keeps an Only me event in this person's own column, whoever it names", () => {
  const list = [ev("shared", { start: on(7, 11), end: on(7, 12), host: asha }), ev("mine", { start: on(7, 9), end: on(7, 10), attendees: [asha] }, true)];
  const [own, hers] = columnsOf(dayOf(list), me, [asha], false);
  expect(own?.events.map((o) => o.value.title)).toEqual(["mine"]);
  expect(hers?.events.map((o) => o.value.title)).toEqual(["shared"]);
  // A local schedule is all this person's.
  expect(columnsOf(dayOf(list), me, [asha], true)[0]?.events).toHaveLength(2);
});

it("marks only when nobody shown is busy: working hours, from now on, half an hour or more", () => {
  const list = [
    ev("a", { start: on(7, 9), end: on(7, 12), host: asha }),
    ev("b", { start: on(7, 12, 15), end: on(7, 14), host: ben }),
    ev("n", { start: on(6, 22), end: on(7, 8, 20), host: zed }),
  ];
  const open = (people: Person[], now = on(6, 9)) => spans(openTogether(columnsOf(dayOf(list), me, people, false), on(7, 0), now, USUAL));
  expect(open([asha, ben, zed])).toEqual([[on(7, 8, 30), on(7, 9)], [on(7, 14), on(7, 18)]]);
  expect(open([ben])).toEqual([[on(7, 8), on(7, 12, 15)], [on(7, 14), on(7, 18)]]);
  expect(open([asha], on(7, 15, 5))).toEqual([[on(7, 15, 15), on(7, 18)]]);
  expect(open([], on(8, 0))).toEqual([]);
  expect(openTogether(columnsOf([], me, [], false), on(10, 0), on(6, 9), USUAL)).toEqual([]);
});

it("keeps 8 to 6 on the clock on every weekday of a year, clock changes included", () => {
  for (let d = startOfDay(on(1, 0)), i = 0; i < 366; i++, d = addDays(d, 1)) {
    const open = openTogether(columnsOf([], me, [], false), d, 0, USUAL).map((s) => [new Date(s.start).getHours(), new Date(s.end).getHours()]);
    expect(open).toEqual([0, 6].includes(new Date(d).getDay()) ? [] : [[8, 18]]);
  }
});

it("starts a new event at the quarter hour pressed, inside the open time", () => {
  const open = { start: on(7, 14), end: on(7, 18) };
  expect(newIn(open)).toEqual({ start: on(7, 14), end: on(7, 15) });
  expect(newIn(open, on(7, 15, 40))).toEqual({ start: on(7, 15, 30), end: on(7, 16, 30) });
  expect(newIn(open, on(7, 17, 59))).toEqual({ start: on(7, 17, 30), end: on(7, 18) });
  expect(newIn({ start: on(7, 9), end: on(7, 9) + 40 * MINUTE }, on(7, 9, 35))).toEqual({ start: on(7, 9), end: on(7, 9, 40) });
});

it("says why there is no mark, and what an empty column means", () => {
  const said = (day: number, now: number, open = 0) => openSaid({ open, day, now, hour12: true, hours: USUAL });
  expect(said(on(7, 0), on(7, 9), 2)).toContain("nobody shown is busy");
  expect(said(on(6, 0), on(7, 9))).toContain("has passed");
  expect(said(on(10, 0), on(7, 9))).toContain("working days only");
  expect(said(on(7, 0), on(7, 9))).toContain("left today");
  expect(said(on(8, 0), on(7, 9))).toContain("8 AM to 6 PM");
  expect(togetherGoesBy({ onlyMe: "counted", offline: false })).toBe("Only events on this schedule count. Other calendars are not visible here.");
  expect(togetherGoesBy({ onlyMe: "missing", offline: true })).toMatch(/not counted\. You are offline/);
  expect(named(["Asha", "Ben", "Zed"])).toBe("Asha, Ben and Zed");
});

it("counts the busy times people share, in their own column and in the times that are open", () => {
  const share = (person: Person, ...s: [number, number][]) => ({ person, spans: s.map(([start, end]) => ({ start, end })), to: on(28, 0), at: on(7, 0) });
  const list = [ev("a", { start: on(1, 9), end: on(1, 10), attendees: [asha, ben] })];
  const shared = busyOn([share(ben, [on(7, 9), on(7, 12)], [on(8, 9), on(8, 10)]), share(asha, [on(8, 9), on(8, 10)]), share(zed, [on(7, 13), on(7, 14)])], on(7, 0));
  expect(shared.map((b) => b.person.name)).toEqual(["Ben", "Zed"]);
  // Busy that day comes first; someone no event names has no column of their own.
  expect(names(peopleHere(list, [], me, shared))).toEqual(["Ben", "Asha"]);
  const columns = columnsOf([], me, [ben, asha], false, shared);
  expect(columns.map((c) => spans(c.busy))).toEqual([[], [[on(7, 9), on(7, 12)]], []]);
  expect(spans(openTogether(columns, on(7, 0), on(6, 9), USUAL))).toEqual([[on(7, 8), on(7, 9)], [on(7, 12), on(7, 18)]]);
  expect(togetherGoesBy({ onlyMe: "counted", offline: false, busy: { shared, missing: false, people: [ben, asha], me, now: on(7, 9), day: on(7, 0) } }))
    .toBe("Only events on this schedule and the busy times Ben shares count. Other calendars are not visible here.");
});
