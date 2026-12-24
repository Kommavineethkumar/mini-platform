// Take turns: who leads each date, whatever happens to the dates, the series and the people. Pure.
import { describe, expect, it } from "vitest";
import { endBefore, fromDate } from "../src/laterDates";
import { oneOf } from "../src/oneDate";
import { MINUTE, addDays, dayKey, expandEvents, shiftSeries, skipDay, startOnDay, type Person, type ScheduleEvent } from "../src/model";
import { DAY, linkId, readTalk, type Link, type TalkEntry } from "../src/talk";
import {
  TAKERS_MAX, countedLinks, countedOn, heldId, isTurnsId, namesSaid, readTurns, staleTurns, swapId, turnsId, turnsProblem, withOrder, type Swap, type Taker, type TurnsKept,
} from "../src/turns";

const asha: Person = { id: "u1", name: "Asha" }, ben: Person = { id: "u2", name: "Ben" }, cat: Person = { id: "u3", name: "Cat" };
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const at = (month: number, day: number, hour = 10) => new Date(2024, month - 1, day, hour).getTime();
const HOUR = 60 * MINUTE;
/** Tuesday 6 February 2024. */
const T = at(2, 6);
const weekly = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: T, end: T + HOUR, host: asha, attendees: [ben, cat], repeat: "weekly", ...o });
let seq = 0;
const entry = (id: string, value: unknown, by = "u1", o: Partial<TalkEntry> = {}): TalkEntry => ({ id, value, by, seq: ++seq, at: T, ...o });
type Events = Map<string, ScheduleEvent>;
const only = (e: ScheduleEvent): Events => new Map([["e", e]]);
const kept = (e: ScheduleEvent, people: Taker[] = [asha, ben, cat], o: { start?: number; first?: number; key?: number } = {}): TurnsKept =>
  ({ name: "Asha", at: 0, orders: [{ key: key(o.key ?? 1), start: o.start ?? e.start, of: e.start, first: o.first ?? 0, people }] });
const on = (e: ScheduleEvent, people?: Taker[]) => entry(turnsId("e"), kept(e, people));
const swap = (n: number, from: Person, to: Person, a: number, b: number, by = from.id, turns = 1) => entry(swapId(key(100 + n), by), { turns: key(turns), a, b, from, to, name: from.name, at: 0 } satisfies Swap, by);
/** Who leads the first `count` dates of an event, by the day of the month. */
const leaders = (entries: TalkEntry[], events: Events, o: { now?: number; id?: string; count?: number; left?: (p: Taker) => boolean } = {}) => {
  const { now = T - DAY, id = "e", count = 6 } = o, turns = readTurns(entries, events, { now, ...(o.left ? { left: o.left } : {}) }), value = events.get(id) as ScheduleEvent;
  return expandEvents([{ id, value, private: false, readOnly: true }], { start: value.start, end: addDays(value.start, 1200) }).slice(0, count)
    .map((x) => `${dayKey(x.value.start).slice(5)} ${turns.of(id, x.day)?.leader?.name ?? "nobody"}`);
};
const names = (list: string[]) => list.map((x) => x.split(" ")[1]);

describe("whose turn it is", () => {
  it("goes round by the dates of a weekly series, from the first date it was turned on for", () => {
    const e = weekly();
    expect(leaders([on(e)], only(e))).toEqual(["02-06 Asha", "02-13 Ben", "02-20 Cat", "02-27 Asha", "03-05 Ben", "03-12 Cat"]);
    // Turned on later, the dates before it have nobody.
    expect(leaders([entry(turnsId("e"), kept(e, [ben, asha], { start: at(2, 20) }))], only(e), { count: 4 })).toEqual(["02-06 nobody", "02-13 nobody", "02-20 Ben", "02-27 Asha"]);
    expect(readTurns([entry(turnsId("e"), kept(e, [ben, asha], { start: at(2, 20) }))], only(e), { now: T }).series("e")?.begins?.day).toBe("2024-02-20");
  });
  it("goes from Friday to Monday on weekdays, and through short months", () => {
    const weekdays = weekly({ repeat: "weekdays", start: at(2, 8), end: at(2, 8, 11) });
    expect(leaders([on(weekdays)], only(weekdays), { count: 4 })).toEqual(["02-08 Asha", "02-09 Ben", "02-12 Cat", "02-13 Asha"]);
    const monthly = weekly({ repeat: "monthly", start: at(1, 31), end: at(1, 31, 11) });
    expect(leaders([on(monthly)], only(monthly), { count: 5 })).toEqual(["01-31 Asha", "02-29 Ben", "03-31 Cat", "04-30 Asha", "05-31 Ben"]);
    // Turned on in the short month, the 29th is the first.
    expect(leaders([entry(turnsId("e"), kept(monthly, [ben, asha], { start: at(2, 29) }))], only(monthly), { count: 4 })).toEqual(["01-31 nobody", "02-29 Ben", "03-31 Asha", "04-30 Ben"]);
  });
  it("counts days and not hours over a change of the clocks", () => {
    const was = process.env.TZ;
    try {
      // Each daily series begins the day before the clocks change, in March and in the autumn, by night and in the lost or doubled hour.
      for (const [zone, month, day] of [["America/New_York", 3, 9], ["America/New_York", 11, 2], ["Europe/Berlin", 3, 30], ["Europe/Berlin", 10, 26]] as const) {
        process.env.TZ = zone;
        const before = new Date(2024, month - 1, day).getTimezoneOffset(), after = new Date(2024, month - 1, day + 2).getTimezoneOffset();
        expect(before, `the clocks change in ${zone}`).not.toBe(after);
        for (const hour of [0, 2, 23]) {
          const start = at(month, day, hour), daily = weekly({ repeat: "daily", start, end: start + 30 * MINUTE });
          expect(names(leaders([on(daily)], only(daily), { now: start - DAY, count: 6 })), `${zone} ${month} ${hour}`).toEqual(["Asha", "Ben", "Cat", "Asha", "Ben", "Cat"]);
          // Turned on for the third date, once the clocks have changed.
          const later = entry(turnsId("e"), kept(daily, [ben, asha], { start: at(month, day + 2, hour) }));
          expect(names(leaders([later], only(daily), { now: start - DAY, count: 5 })), `${zone} ${month} ${hour}`).toEqual(["nobody", "nobody", "Ben", "Asha", "Ben"]);
        }
        const long = weekly({ start: at(3, 5, 1), end: at(3, 5, 2) });
        expect(names(leaders([on(long)], only(long), { count: 40 })), zone).toEqual(Array.from({ length: 40 }, (_, i) => ["Asha", "Ben", "Cat"][i % 3]));
      }
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
  it("says nothing of an event that does not repeat, is gone, or never had it", () => {
    const { repeat: _repeat, ...once } = weekly();
    expect(readTurns([on(once)], only(once), { now: T }).of("e", "2024-02-06")).toBeNull();
    expect(readTurns([on(once)], only(once), { now: T }).series("e")).toBeNull();
    expect(readTurns([on(once)], new Map(), { now: T }).all).toEqual([]);
    const e = weekly(), none = readTurns([], only(e), { now: T });
    expect(none.of("e", "2024-02-06")).toBeNull();
    expect(none.series("e")).toMatchObject({ kept: null, people: [], next: { day: "2024-02-13" } });
  });
});

describe("a date that is deleted", () => {
  it("is not counted while it is ahead: everyone after it moves up, and nobody leads twice in a row", () => {
    const e = weekly({ skipped: ["2024-02-13"] });
    expect(leaders([on(e)], only(e), { count: 4 })).toEqual(["02-06 Asha", "02-20 Ben", "02-27 Cat", "03-05 Asha"]);
    // Two people, and every other date gone: still one after the other.
    const two = weekly({ skipped: ["2024-02-13", "2024-02-27", "2024-03-12"] });
    expect(names(leaders([on(two, [asha, ben])], only(two), { count: 5 }))).toEqual(["Asha", "Ben", "Asha", "Ben", "Asha"]);
    // The first date of the order too.
    const first = weekly({ skipped: ["2024-02-06"] });
    expect(leaders([on(first)], only(first), { count: 2 })).toEqual(["02-13 Asha", "02-20 Ben"]);
  });
  it("keeps its number once it has begun, so what comes after stays", () => {
    const e = weekly({ skipped: ["2024-02-13"] }), mark = entry(heldId("e", at(2, 13)), { event: "e", start: at(2, 13), of: T });
    expect(leaders([on(e), mark], only(e), { now: at(2, 14), count: 3 })).toEqual(["02-06 Asha", "02-20 Cat", "02-27 Asha"]);
    // The mark follows the series, like everything else kept for a date.
    const moved = shiftSeries(e, { start: T, end: T + HOUR }, { start: at(2, 8), end: at(2, 8, 11) });
    expect(leaders([entry(turnsId("e"), kept(e)), mark], only(moved), { count: 3 })).toEqual(["02-08 Asha", "02-22 Cat", "02-29 Asha"]);
    // A mark for a date that is there says nothing.
    const back = weekly();
    expect(leaders([on(back), mark], only(back), { count: 3 })).toEqual(["02-06 Asha", "02-13 Ben", "02-20 Cat"]);
  });
});

describe("a date or a series that moves", () => {
  it("takes the turns of a moved series along", () => {
    const e = weekly({ skipped: ["2024-02-20"] }), moved = shiftSeries(e, { start: T, end: T + HOUR }, { start: at(2, 8, 15), end: at(2, 8, 16) });
    expect(leaders([entry(turnsId("e"), kept(e))], only(moved), { count: 4 })).toEqual(["02-08 Asha", "02-15 Ben", "02-29 Cat", "03-07 Asha"]);
    const month = weekly({ repeat: "monthly", start: at(1, 30), end: at(1, 30, 11) }), late = shiftSeries(month, month, { start: at(1, 31), end: at(1, 31, 11) });
    const order = entry(turnsId("e"), kept(month, [ben, asha], { start: at(2, 29) }));
    expect(leaders([order], only(late), { count: 3 })).toEqual(["01-31 nobody", "02-29 Ben", "03-31 Asha"]);
  });
  it("starts with the next date there is when the series now falls on other days", () => {
    const order = entry(turnsId("e"), kept(weekly(), [ben, asha], { start: at(2, 13) })), e = weekly({ every: 2 });
    expect(leaders([order], only(e), { count: 4 })).toEqual(["02-06 nobody", "02-20 Ben", "03-05 Asha", "03-19 Ben"]);
  });
  it("leaves a date that was changed alone its number and its leader, wherever it went", () => {
    const e = skipDay(weekly(), "2024-02-13") as ScheduleEvent, link = entry(linkId("x"), { event: "e", start: at(2, 13), of: T } satisfies Link);
    // It moved past the date after it.
    const alone = { ...oneOf(weekly(), { start: at(2, 13), end: at(2, 13, 11) }), start: at(2, 21), end: at(2, 21, 11) };
    const events: Events = new Map([["e", e], ["x", alone]]), all = [on(e), link];
    expect(leaders(all, events, { count: 3 })).toEqual(["02-06 Asha", "02-20 Cat", "02-27 Asha"]);
    expect(leaders(all, events, { id: "x" })).toEqual(["02-21 Ben"]);
    expect(readTurns(all, events, { now: T }).of("x", "2024-02-21")).toMatchObject({ series: "e", n: 1, absent: false });
    // The day in its key is the one of the event as it is; a link nobody wrote for it means the date is only gone.
    expect(leaders([on(e)], events, { count: 3 })).toEqual(["02-06 Asha", "02-20 Ben", "02-27 Cat"]);
    // Deleted afterwards, it is a deleted date.
    expect(leaders(all, only(e), { count: 3 })).toEqual(["02-06 Asha", "02-20 Ben", "02-27 Cat"]);
    // Its own people can be others: that is said, never hidden.
    expect(readTurns(all, new Map([["e", e], ["x", { ...alone, attendees: [cat] }]]), { now: T }).of("x", "2024-02-21")).toMatchObject({ leader: { name: "Ben" }, absent: true });
  });
  it("counts on in the series that later dates became, with the swaps, and is as before when that is undone", () => {
    const e = weekly({ skipped: ["2024-02-13", "2024-03-12"] }), day = "2024-02-27", start = at(2, 27);
    const alone = entry(linkId("x"), { event: "e", start: at(3, 12), of: T } satisfies Link), single = { ...oneOf(e, { start: at(3, 13), end: at(3, 13, 11) }) };
    const before = [on(e), swap(1, cat, asha, 2, 3), alone], events: Events = new Map([["e", e], ["x", single]]);
    expect(leaders(before, events)).toEqual(["02-06 Asha", "02-20 Ben", "02-27 Asha", "03-05 Cat", "03-19 Cat", "03-26 Asha"]);
    expect(leaders(before, events, { id: "x" })).toEqual(["03-13 Ben"]);

    const rest = endBefore(e, day) as ScheduleEvent, later = fromDate(e, { start, end: start + HOUR }) as ScheduleEvent;
    const moved = shiftSeries(later, { start, end: start + HOUR }, { start: at(2, 28, 14), end: at(2, 28, 15) });
    const link = entry(linkId("f"), { event: "e", start, of: T, onwards: true } satisfies Link);
    const on2 = entry(turnsId("f"), countedOn(readTurns(before, events, { now: T }), { event: "e", series: e, day }, moved.start, key(9)));
    const split: Events = new Map([["e", rest], ["f", moved], ["x", single]]), all = [...before, link, on2];
    expect(leaders(all, split)).toEqual(["02-06 Asha", "02-20 Ben"]);
    expect(leaders(all, split, { id: "f", count: 4 })).toEqual(["02-28 Asha", "03-06 Cat", "03-20 Cat", "03-27 Asha"]);
    expect(leaders(all, split, { id: "x" })).toEqual(["03-13 Ben"]);
    // Undone: the series is whole again, and what was written for the other says nothing.
    expect(leaders(all, events)).toEqual(leaders(before, events));
    // Turned on for a date after the split, it begins there in the new one.
    const ahead = [entry(turnsId("e"), kept(e, [ben, cat], { start: at(3, 5) }))];
    const child = entry(turnsId("f"), countedOn(readTurns(ahead, only(e), { now: T }), { event: "e", series: e, day }, moved.start, key(9)));
    expect(leaders([...ahead, link, child], split, { id: "f", count: 3 })).toEqual(["02-28 nobody", "03-06 Ben", "03-20 Cat"]);
    // Nothing to count on with.
    expect(countedOn(readTurns([], only(e), { now: T }), { event: "e", series: e, day }, start, key(9))).toBeNull();
  });
});

describe("changing the order", () => {
  it("starts at the next date that has not begun, and leaves what has passed", () => {
    const e = weekly(), now = at(2, 20, 11), turns = readTurns([on(e)], only(e), { now }), series = turns.series("e");
    expect(series).toMatchObject({ next: { day: "2024-02-27" }, from: { start: at(2, 27), of: T }, begins: null });
    // Whoever is next comes first.
    expect(series?.people.map((p) => p.name)).toEqual(["Asha", "Ben", "Cat"]);
    const next = withOrder(series as never, e, [cat, asha], { key: key(2), name: "Ben", now, place: series?.from as never });
    expect(leaders([entry(turnsId("e"), next)], only(e), { now })).toEqual(["02-06 Asha", "02-13 Ben", "02-20 Cat", "02-27 Cat", "03-05 Asha", "03-12 Cat"]);
    expect(turnsProblem(turnsId("e"), next)).toBeNull();
    // Again before that date: only the last word counts.
    const again = readTurns([entry(turnsId("e"), next)], only(e), { now }).series("e");
    expect(withOrder(again as never, e, [ben, cat], { key: key(3), name: "Ben", now, place: again?.from as never }).orders.map((x) => x.key)).toEqual([key(1), key(3)]);
  });
  it("does not take a date from whoever led it early", () => {
    // The date of the 20th was held on the 12th.
    const e = weekly({ skipped: ["2024-02-20"] }), link = entry(linkId("x"), { event: "e", start: at(2, 20), of: T } satisfies Link);
    const events: Events = new Map([["e", e], ["x", oneOf(e, { start: at(2, 12), end: at(2, 12, 11) })]]);
    expect(readTurns([on(e), link], events, { now: at(2, 12, 12) }).series("e")).toMatchObject({ next: { day: "2024-02-27" } });
    expect(readTurns([on(e), link], events, { now: at(2, 9) }).series("e")).toMatchObject({ next: { day: "2024-02-13" } });
  });
  it("forgets orders whose dates are long past, and holds a bounded number", () => {
    const e = weekly({ repeat: "daily" });
    let value: TurnsKept | null = null;
    for (let i = 0; i < 40; i++) {
      const now = T + i * DAY - HOUR, series = readTurns(value ? [entry(turnsId("e"), value)] : [], only(e), { now }).series("e");
      value = withOrder(series as never, e, [asha, ben], { key: key(i), name: "Asha", now, place: series?.from as never });
      expect(turnsProblem(turnsId("e"), value)).toBeNull();
    }
    expect(value?.orders).toHaveLength(12);
    const now = T + 400 * DAY, series = readTurns([entry(turnsId("e"), value)], only(e), { now }).series("e");
    expect(withOrder(series as never, e, [asha, ben], { key: key(99), name: "Asha", now, place: series?.from as never }).orders).toHaveLength(2);
  });
  it("has no next date once the series is over", () => {
    const e = weekly({ until: "2024-02-20" });
    expect(readTurns([on(e)], only(e), { now: at(2, 21) }).series("e")).toMatchObject({ next: null, from: null });
  });
});

describe("somebody who leaves", () => {
  it("is out from the next date on, and nobody else leads twice in a row", () => {
    const e = weekly({ attendees: [ben] }), now = at(2, 14);
    // Cat was next. What has passed stays.
    const read = leaders([on(e)], only(e), { now, count: 6 });
    expect(read).toEqual(["02-06 Asha", "02-13 Ben", "02-20 Asha", "02-27 Ben", "03-05 Asha", "03-12 Ben"]);
    const series = readTurns([on(e)], only(e), { now }).series("e");
    expect(series?.gone.map((p) => p.name)).toEqual(["Cat"]);
    // Written down, it is the same, also when it is read weeks later.
    const settled = entry(turnsId("e"), withOrder(series as never, e, series?.people ?? [], { key: key(2), name: "Ben", now, place: series?.from as never }));
    expect(leaders([settled], only(e), { now, count: 6 })).toEqual(read);
    expect(leaders([settled], only(e), { now: at(3, 1), count: 6 })).toEqual(read);
    expect(readTurns([settled], only(e), { now }).series("e")?.gone).toEqual([]);
  });
  it("is out when they left the workspace, and leaves a typed name and whoever was never on its list", () => {
    const e = weekly({ attendees: [ben, { id: "name:dee", name: "Dee" }] }), takers: Taker[] = [{ ...asha, team: true }, { ...ben, team: true }, { id: "name:dee", name: "Dee" }];
    const left = (p: Taker) => !!p.team && p.id !== "u1";
    expect(names(leaders([on(e, takers)], only(e), { left, count: 4 }))).toEqual(["Asha", "Dee", "Asha", "Dee"]);
  });
  it("can leave one person, or nobody, and never a name that is gone", () => {
    const e = weekly({ attendees: [cat] });
    expect(names(leaders([on(e, [ben, asha])], only(e), { count: 3 }))).toEqual(["Asha", "Asha", "Asha"]);
    expect(names(leaders([on(e, [ben])], only(e), { count: 2 }))).toEqual(["nobody", "nobody"]);
    expect(readTurns([on(e, [ben])], only(e), { now: T - DAY }).of("e", "2024-02-06")).toMatchObject({ leader: null });
  });
  it("goes on in a series that split off after they left", () => {
    const e = weekly({ attendees: [ben] }), turns = readTurns([on(e)], only(e), { now: T - DAY });
    const value = countedOn(turns, { event: "e", series: e, day: "2024-02-20" }, at(2, 20), key(5));
    expect(value?.orders).toEqual([{ key: key(5), start: at(2, 20), of: at(2, 20), first: 2, people: [asha, ben] }]);
  });
});

describe("a swap", () => {
  const e = weekly();
  it("trades two dates and nothing else", () => {
    expect(leaders([on(e), swap(1, asha, ben, 3, 1)], only(e))).toEqual(["02-06 Asha", "02-13 Asha", "02-20 Cat", "02-27 Ben", "03-05 Ben", "03-12 Cat"]);
    const turns = readTurns([on(e), swap(1, asha, ben, 3, 1)], only(e), { now: T });
    expect(turns.of("e", "2024-02-13")?.swap).toMatchObject({ from: asha, to: ben, by: "u1", undo: true, other: { day: "2024-02-27" } });
    expect(turns.of("e", "2024-02-20")?.swap).toBeNull();
    // Once the first of the two has begun there is no way back.
    expect(readTurns([on(e), swap(1, asha, ben, 3, 1)], only(e), { now: at(2, 13, 10) }).of("e", "2024-02-27")?.swap).toMatchObject({ undo: false });
  });
  it("offers each of the others with their next date", () => {
    const turns = readTurns([on(e)], only(e), { now: T + HOUR }), mine = turns.of("e", "2024-02-27");
    expect(turns.offers(mine as never).map((o) => [o.person.name, o.date.day, o.turn])).toEqual([["Ben", "2024-02-13", 1], ["Cat", "2024-02-20", 2]]);
    // A series that ends has no date to give after it.
    const short = weekly({ until: "2024-02-13" }), few = readTurns([on(short)], only(short), { now: T - DAY });
    expect(few.offers(few.of("e", "2024-02-06") as never).map((o) => o.person.name)).toEqual(["Ben"]);
  });
  it("of two that cross, only the first counts", () => {
    // Asha gives the 6th for Ben's 13th, while Ben gives that 13th for Cat's 20th.
    const first = swap(1, asha, ben, 0, 1), second = swap(2, ben, cat, 1, 2), turns = readTurns([on(e), first, second], only(e), { now: T - DAY });
    expect(leaders([on(e), first, second], only(e), { count: 3 })).toEqual(["02-06 Ben", "02-13 Asha", "02-20 Cat"]);
    expect([turns.counts(first.id), turns.counts(second.id)]).toEqual([true, false]);
    // One that is not stored yet comes after every other.
    expect(leaders([on(e), { ...first, pending: true }, second], only(e), { count: 3 })).toEqual(["02-06 Asha", "02-13 Cat", "02-20 Ben"]);
  });
  it("can be built on, and then only the last can be undone", () => {
    const first = swap(1, asha, ben, 0, 1), second = swap(2, asha, cat, 1, 2), turns = readTurns([on(e), first, second], only(e), { now: T - DAY });
    expect(leaders([on(e), first, second], only(e), { count: 3 })).toEqual(["02-06 Ben", "02-13 Cat", "02-20 Asha"]);
    expect(turns.of("e", "2024-02-06")?.swap).toMatchObject({ id: first.id, undo: false });
    expect(turns.of("e", "2024-02-20")?.swap).toMatchObject({ id: second.id, undo: true });
  });
  it("counts only from the person who gives their turn", () => {
    expect(names(leaders([on(e), swap(1, asha, ben, 0, 1, "u3")], only(e), { count: 2 }))).toEqual(["Asha", "Ben"]);
    expect(names(leaders([on(e), { ...swap(1, asha, ben, 0, 1), by: "u3" }], only(e), { count: 2 }))).toEqual(["Asha", "Ben"]);
    expect(names(leaders([on(e), swap(1, ben, asha, 0, 1)], only(e), { count: 2 }))).toEqual(["Asha", "Ben"]);
  });
  it("goes into a new order as it stands, and past dates keep it", () => {
    const now = at(2, 14), all = [on(e), swap(1, ben, cat, 1, 2)], series = readTurns(all, only(e), { now }).series("e");
    // Cat led the 13th, and Ben owes the 20th.
    expect(series?.people.map((p) => p.name)).toEqual(["Ben", "Asha", "Cat"]);
    const next = withOrder(series as never, e, series?.people ?? [], { key: key(2), name: "Ben", now, place: series?.from as never });
    expect(leaders([entry(turnsId("e"), next), all[1] as TalkEntry], only(e), { now, count: 5 })).toEqual(["02-06 Asha", "02-13 Cat", "02-20 Ben", "02-27 Asha", "03-05 Cat"]);
  });
  it("does not trade into a date somebody is not on", () => {
    const s = weekly({ skipped: ["2024-02-13"] }), link = entry(linkId("x"), { event: "e", start: at(2, 13), of: T } satisfies Link);
    const events: Events = new Map([["e", s], ["x", { ...oneOf(s, { start: at(2, 13), end: at(2, 13, 11) }), attendees: [ben] }]]), turns = readTurns([on(s), link], events, { now: T + HOUR });
    // Cat is not on the 13th, so Ben, who leads it, gives it to Asha.
    expect(turns.offers(turns.of("x", "2024-02-13") as never).map((o) => o.person.name)).toEqual(["Asha"]);
  });
});

describe("what is in the room", () => {
  const e = weekly();
  it("drops what is malformed, and the agenda leaves it alone", () => {
    const good = kept(e), order = good.orders[0] as (typeof good.orders)[number];
    for (const bad of [null, 4, {}, { ...good, orders: [] }, { ...good, orders: "x" }, { ...good, name: "x".repeat(81) }, { ...good, orders: [{ ...order, first: -1 }] }, { ...good, orders: [{ ...order, key: "a b" }] },
      { ...good, orders: [{ ...order, people: [asha, asha] }] }, { ...good, orders: [{ ...order, people: [{ id: "", name: "x" }] }] }, { ...good, orders: Array(13).fill(order) },
      { ...good, orders: [{ ...order, people: Array.from({ length: TAKERS_MAX + 1 }, (_, i) => ({ id: `u${i}`, name: "x" })) }] }, { ...good, orders: [{ ...order, start: "now" }] }]) {
      expect(turnsProblem(turnsId("e"), bad)).toBeTruthy();
      expect(readTurns([entry(turnsId("e"), bad)], only(e), { now: T }).all).toEqual([]);
    }
    for (const bad of [{ a: 1, b: 1 }, { a: -1 }, { turns: 4 }, { from: null }]) expect(turnsProblem(swapId(key(1), "u1"), { ...(swap(1, asha, ben, 0, 1).value as Swap), ...bad })).toBeTruthy();
    expect(turnsProblem(heldId("e", T), { event: "e" })).toBeTruthy();
    expect([turnsId("e"), swapId(key(1), "u1"), heldId("e", T)].every(isTurnsId)).toBe(true);
    expect([linkId("e"), "p~x", "o~x", "x"].some(isTurnsId)).toBe(false);
    expect(readTalk([on(e), swap(1, asha, ben, 0, 1)], only(e)).all).toEqual([]);
    // Links and marks that are nonsense count for nothing.
    expect(names(leaders([on(e), entry(linkId("x"), null), entry(heldId("e", T), { event: 4 })], only(e), { count: 2 }))).toEqual(["Asha", "Ben"]);
  });
  it("lets go of its own leftovers, keeps what later turns are built on, and waits before it takes another's", () => {
    const all = [on(e), swap(1, asha, ben, 0, 1), swap(2, asha, ben, 5, 6), swap(3, asha, ben, 0, 1, "u1", 7), swap(4, ben, asha, 0, 1, "u2", 7), entry(turnsId("gone"), kept(e)), entry(heldId("gone", T), { event: "gone", start: T, of: T })];
    const stale = (now: number, me = "u1") => staleTurns(all, me, now, readTurns(all, only(e), { now }), (id) => id === "e");
    expect(stale(T)).toEqual([all[3]?.id, all[5]?.id]);
    // Long after: one that never counted, and what somebody else left without its turns.
    expect(stale(T + 60 * DAY)).toEqual([all[2]?.id, all[3]?.id, all[4]?.id, all[5]?.id]);
    expect(stale(T + 60 * DAY)).not.toContain(all[1]?.id);
    // A mark goes once nothing counts it.
    expect(staleTurns([all[6] as TalkEntry], "u1", T, readTurns([], only(e), { now: T }), (id) => id === "e")).toEqual([all[6]?.id]);
  });
  it("keeps the links it counts with", () => {
    const s = weekly({ skipped: ["2024-02-13"] }), link = entry(linkId("x"), { event: "e", start: at(2, 13), of: T } satisfies Link), events: Events = new Map([["e", s], ["x", oneOf(s, { start: at(2, 13), end: at(2, 13, 11) })]]);
    expect([...countedLinks([on(s), link], readTurns([on(s), link], events, { now: T + 200 * DAY }))]).toEqual([link.id]);
    expect([...countedLinks([link], readTurns([link], events, { now: T }))]).toEqual([]);
  });
  it("names people in words", () => {
    expect([[asha], [asha, ben], [asha, ben, cat], [asha, ben, cat, asha]].map(namesSaid)).toEqual(["Asha", "Asha and Ben", "Asha, Ben and Cat", "Asha, Ben and 2 others"]);
    expect(startOnDay(weekly(), "2024-02-13")).toBe(at(2, 13));
  });
});
