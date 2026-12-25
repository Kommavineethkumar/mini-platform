// What is already on at a time, and the next time that day with room.
import { describe, expect, it } from "vitest";
import type { Person, ScheduleEvent, Stored } from "../src/model";
import { sameTime, sameEvent, sameTimeSaid } from "../src/sameTime";

const at = (h: number, m = 0, d = 9) => new Date(2024, 1, d, h, m).getTime();
const me: Person = { id: "me", name: "Rico" }, asha: Person = { id: "asha", name: "Asha" };
const ev = (id: string, title: string, start: number, end: number, more: Partial<ScheduleEvent> = {}, own = false): Stored =>
  ({ id, private: own, readOnly: false, value: { title, kind: "meeting", start, end, host: me, attendees: [], ...more } });
const lunch = ev("lunch", "Lunch with Priya", at(12, 30), at(13, 30));
const ask = (stored: Stored[], start: number, end: number, o: Partial<Parameters<typeof sameTime>[0]> = {}) =>
  sameTime({ stored, except: "new", me, allMine: false, span: { start, end }, now: at(8), declined: () => false, ...o });

describe("sameTime", () => {
  it("names what is in the way and the next time that is as long and open", () => {
    const got = ask([lunch, ev("call", "Budget call", at(13, 30), at(14))], at(12, 45), at(13, 15));
    expect(got.events.map((o) => o.value.title)).toEqual(["Lunch with Priya"]);
    expect(got.next).toEqual({ start: at(14), end: at(14, 30) });
  });
  it("says nothing for events that only touch, and for the event itself", () => {
    expect(ask([lunch], at(13, 30), at(14)).events).toEqual([]);
    expect(ask([lunch], at(12, 30), at(13), { except: "lunch" }).events).toEqual([]);
  });
  it("counts only what takes this person's time", () => {
    const theirs = ev("theirs", "Asha's call", at(12, 30), at(13), { host: asha });
    expect(ask([theirs], at(12, 30), at(13)).events).toEqual([]);
    expect(ask([theirs], at(12, 30), at(13), { allMine: true }).events).toHaveLength(1);
    expect(ask([lunch], at(12, 30), at(13), { declined: (o) => o.eventId === "lunch" }).events).toEqual([]);
  });
  it("reads a repeating event on that day, and leaves out what fills whole days or has passed", () => {
    const daily = ev("daily", "Standup", at(9, 0, 1), at(9, 15, 1), { repeat: "daily" });
    expect(ask([daily], at(9), at(10)).events[0]?.value.start).toBe(at(9));
    expect(ask([ev("trip", "Trip", at(0, 0, 8), at(0, 0, 11))], at(9), at(10)).events).toEqual([]);
    expect(ask([lunch], at(12, 30), at(13), { now: at(14) }).events).toEqual([]);
  });
  it("offers no other time when none is left that day", () => {
    const got = ask([ev("late", "Release watch", at(18), at(21, 45))], at(20), at(21));
    expect(got.events).toHaveLength(1);
    expect(got.next).toBeNull();
  });
  it("says that the event itself is there already, by its name and time, also for whole days", () => {
    const trip = ev("trip", "Trip", at(0, 0, 8), at(0, 0, 9)), asked = (stored: Parameters<typeof ask>[0], start: number, end: number, title: string, except = "") => sameEvent({ stored, except, span: { start, end } }, title);
    const there = asked([lunch], at(12, 30), at(14), " lunch with priya ");
    expect(sameTimeSaid([], false, there)).toBe("“Lunch with Priya” is on your schedule already, 12:30 – 13:30.");
    expect(sameTimeSaid([], false, asked([trip], at(0, 0, 8), at(0, 0, 9), "Trip"))).toBe("“Trip” is on your schedule already.");
    expect(asked([lunch], at(12), at(14), "Lunch with Priya")).toBeUndefined();
    expect(asked([lunch], at(12, 30), at(14), "Lunch")).toBeUndefined();
    expect(asked([lunch], at(12, 30), at(14), "")).toBeUndefined();
    expect(asked([lunch], at(12, 30), at(14), "Lunch with Priya", "lunch")).toBeUndefined();
  });
  it("says the first and counts the rest", () => {
    const { events } = ask([lunch, ev("b", "Budget call", at(12, 45), at(13)), ev("c", "Check", at(13), at(13, 10))], at(12), at(14));
    expect(sameTimeSaid(events, false)).toBe("You also have “Lunch with Priya” then, 12:30 – 13:30, and 2 more events.");
    expect(sameTimeSaid(events.slice(0, 2), false)).toContain("and 1 more event.");
    expect(sameTimeSaid([], false)).toBe("");
  });
});
