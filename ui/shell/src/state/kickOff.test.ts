// Kicking off a project, as rules: what a project is called new for, what counts as said, and the times when everybody could meet.
import { describe, expect, it } from "vitest";
import { AIM_MAX, KICK_ID, NEWS_MS, aboutProject, cleanAim, isBare, isNews, kickIn, kickValue } from "./kickOff";
import { crewTimes, kickEvent, type Goer } from "./kickOffTimes";

const NOW = new Date(2027, 0, 5, 9, 5).getTime(), HOUR = 36e5;
const at = (d: number, h: number) => new Date(2027, 0, d, h).getTime();

describe("the project", () => {
  it("is bare when it is new and says nothing", () => {
    const p = (o: object = {}) => aboutProject({ project: { description: "", targetDate: null, status: "active", createdAt: NOW - HOUR, ...o } });
    expect(p({ description: " Ship it\r\nsoon ", targetDate: "2027-02-01" })).toEqual({ aim: "Ship it\nsoon", due: "2027-02-01", closed: false, madeAt: NOW - HOUR });
    expect([p(), p({ description: "Ship" }), p({ status: "completed" }), p({ createdAt: NOW - NEWS_MS })].map((x) => x && isBare(x, NOW))).toEqual([true, false, false, false]);
    expect([aboutProject({}), aboutProject(null)]).toEqual([null, null]);
  });
});

describe("what was said", () => {
  const entry = (value: unknown, by = "asha") => ({ id: KICK_ID, value, seq: 3, by, at: NOW });
  it("comes back as it was said, and is nothing when it says nothing", () => {
    expect(kickIn([entry(kickValue({ byName: " Asha ", aim: "One\n\n\n\ntwo\u202e", due: "2027-02-01", event: "e1" }))])).toEqual({ by: { id: "asha", name: "Asha" }, at: NOW, aim: "One\n\ntwo", due: "2027-02-01", event: "e1", seq: 3 });
    for (const v of [null, "x", { v: 2, aim: "x" }, { v: 1, aim: 4, due: "soon", event: {} }]) expect(kickIn([entry(v)])).toBeNull();
    expect([kickIn([entry(kickValue({ byName: "A", aim: "x", due: null, event: null }), "")]), kickIn([])]).toEqual([null, null]);
  });
  it("is cut, but a longer description that is there already is not", () => {
    const long = "x".repeat(AIM_MAX + 50);
    expect([cleanAim(long).length, cleanAim(long, long.length).length]).toEqual([AIM_MAX, long.length]);
  });
  it("is news for two weeks, and not for who said it", () => {
    const k = kickIn([entry(kickValue({ byName: "A", aim: "x", due: null, event: null }))]);
    expect(k && [isNews(k, "ben", NOW), isNews(k, "asha", NOW), isNews(k, "ben", NOW + NEWS_MS)]).toEqual([true, false, false]);
  });
});

describe("a time for everybody", () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const goer = (id: string, name: string, hours?: [number, number]): Goer => ({ id, name, ...(hours ? { hours: { from: hours[0] * 60, to: hours[1] * 60, zone } } : {}) });
  const me = goer("asha", "Asha"), ben = goer("ben", "Ben"), cal = goer("cal", "Cal");
  const meeting = (who: Goer, from: number, to: number) => ({ id: `${who.id}${from}`, value: { title: "Busy", kind: "meeting", start: from, end: to, host: { id: who.id, name: who.name }, attendees: [] } });
  const times = (them: Goer[], events: { id: string; value: unknown }[] = [], minutes = 60) => crewTimes({ events, busy: [], me, them, now: NOW, minutes });
  it("is one when nobody is busy", () => {
    const free = times([ben, cal]).slots[0], later = times([ben, cal], [meeting(ben, at(5, 9), at(5, 12)), meeting(cal, at(5, 12), at(5, 15))]).slots[0];
    expect(free.start).toBeLessThan(at(5, 10));
    expect(later.start).toBeGreaterThanOrEqual(at(5, 15));
    expect(free.end - free.start).toBe(HOUR);
  });
  it("keeps to the hours people wrote, and says for whom a time is early or late when none suits all", () => {
    const suits = times([goer("ben", "Ben", [14, 18]), cal]);
    expect([suits.slots.every((s) => new Date(s.start).getHours() >= 14 && !s.off), suits.slots.length > 0, suits.goes.startsWith("In the usual hours of everyone who wrote theirs.")]).toEqual([true, true, true]);
    const none = times([goer("ben", "Ben", [6, 10]), goer("cal", "Cal", [14, 20])]);
    expect(none.goes).toMatch(/^No time is in everybody’s usual hours\./);
    expect(none.slots.length).toBeGreaterThan(0);
    expect(none.slots.every((s) => /^Early or late for (Ben|Cal|Ben and Cal)$/.test(s.off ?? ""))).toBe(true);
  });
  it("becomes an event with everybody on it", () => {
    expect(kickEvent({ place: "Atlas", me, them: [ben, goer("cal", "Cal", [9, 12])], slot: { start: 1, end: 2 }, aim: "Ship", live: true })).toEqual({ title: "Kick-off: Atlas", kind: "meeting", start: 1, end: 2, host: { id: "asha", name: "Asha" }, attendees: [{ id: "ben", name: "Ben" }, { id: "cal", name: "Cal" }], notes: "Ship", live: true });
  });
});
