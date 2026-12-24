// What falls inside days a person is away (daysAway.ts): which events can be marked, when the tick is offered, and the three groups.
import { describe, expect, it } from "vitest";
import { aroundAway, awayKey, awaySaid, canBeAway, countsSaid, fallsIn, isOwn, lineSaid, readMarks, saysAway, timeBack, timesOf, withMark, withSaid } from "../src/daysAway";
import { openTimesFor } from "../src/openTime";
import { labsOf } from "../src/labs";
import type { Occurrence, Person, ScheduleEvent, Stored } from "../src/model";
import type { PlanTask } from "../src/taskBlocks";
import type { WorkHours } from "../src/workHours";

// Wednesday 7 February 2024, nine o'clock.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = on(7, 9);
const me: Person = { id: "u1", name: "Rico" }, ben: Person = { id: "u3", name: "Ben" }, asha: Person = { id: "u2", name: "Asha" };
const ev = (id: string, o: Partial<ScheduleEvent>, own = false): Stored => ({ id, private: own, readOnly: false, value: { title: id, kind: "meeting", start: on(12, 10), end: on(12, 11), host: me, attendees: [], ...o } });
const trip = ev("trip", { title: "Holiday", start: on(12), end: on(17) }, true);
const task = (id: string, due: string, o: Partial<PlanTask> = {}): PlanTask => ({ id, title: id, done: false, mine: true, due, ...o });
const find = (stored: Stored[], tasks: PlanTask[] = [], o: { allMine?: boolean; now?: number; declined?: (x: Occurrence) => boolean } = {}) =>
  fallsIn({ days: trip.value, except: "trip", stored: [trip, ...stored], me, allMine: o.allMine ?? false, now: o.now ?? now, declined: o.declined ?? (() => false), tasks });

describe("which days", () => {
  it("takes whole days that do not repeat, of the person's own", () => {
    expect(canBeAway(trip.value)).toBe(true);
    expect(canBeAway({ ...trip.value, start: on(12, 9) })).toBe(false);
    expect(canBeAway({ ...trip.value, end: on(13), repeat: "weekly" })).toBe(false);
    expect(isOwn(ev("a", {}), me, false)).toBe(true);
    expect(isOwn(ev("a", { host: ben }), me, false)).toBe(false);
    expect(isOwn(ev("a", { host: ben }, true), me, false)).toBe(true);
  });
  it.each(["Off", "Holiday", "Vacation", "Leave", "Away", "Out of office", "OOO", "Day off", "Asha away", "Friday off", "Annual leave", "Bank holiday", "PTO", "holidays!"])("offers the tick for “%s”", (t) => expect(saysAway(t)).toBe(true));
  it.each(["Kick-off", "Project kickoff", "Sign off", "Leave for Berlin", "Offsite", "Team away day", "Holiday party", "Plan the vacation", "Take away", "Release", "", "Maple Leaf"])("does not for “%s”", (t) => expect(saysAway(t)).toBe(false));
  it("keeps marks by the event's id, a hundred at most, and reads anything else as none", () => {
    expect(readMarks({ v: 1, ids: ["a", 3, "", "a", "b"] })).toEqual(["a", "b"]);
    for (const v of [null, 3, "x", [], { ids: "a" }]) expect(readMarks(v)).toEqual([]);
    expect(withMark(["a", "b"], "a", true)).toEqual(["b", "a"]);
    expect(withMark(["a", "b"], "a", false)).toEqual(["b"]);
    expect(withMark(Array.from({ length: 100 }, (_, i) => `e${i}`), "new", true)).toHaveLength(100);
    expect(awayKey("team/a b")).toBe("schedule.away.v1/team%2Fa%20b");
  });
  it("is off until its switch is a plain yes", () => {
    expect(labsOf({}).away).toBe(false);
    expect(labsOf({ labsAway: "yes" }).away).toBe(false);
    expect(labsOf({ labsAway: true }).away).toBe(true);
  });
});

describe("before and after", () => {
  it("is back on the first working day after, and goes on the last one before", () => {
    expect(aroundAway({ start: on(9), end: on(10) }, { now })).toEqual({ back: on(12), before: on(8) });
    expect(aroundAway(trip.value, { now })).toEqual({ back: on(19), before: on(9) });
  });
  it("has no day before when the days begin today, or after a weekend that is on now", () => {
    expect(aroundAway({ start: on(7), end: on(8) }, { now }).before).toBeNull();
    expect(aroundAway(trip.value, { now: on(10, 9) }).before).toBeNull();
  });
  it("goes by the person's own hours, and by other days they are away", () => {
    const nine = { from: 540, to: 1020 }, sunday: WorkHours = { days: [nine, nine, nine, nine, nine, null, null], lunch: null };
    expect(aroundAway(trip.value, { now, hours: sunday })).toEqual({ back: on(18), before: on(11) });
    expect(aroundAway(trip.value, { now, others: [{ start: on(19), end: on(20) }, { start: on(9), end: on(10) }] })).toEqual({ back: on(20), before: on(8) });
  });
});

describe("what falls inside", () => {
  it("sorts it into what they are asked to, what they lead, their own time and their tasks", () => {
    const l = find([
      ev("asked", { host: ben, attendees: [me] }), ev("lead", { attendees: [ben, asha], start: on(13, 9), end: on(13, 10) }),
      ev("block", { about: { app: "dev.mini.teamboard", task: "t", title: "T" }, start: on(14, 9), end: on(14, 10) }, true),
      ev("others", { host: ben, attendees: [asha] }), ev("before", { host: ben, attendees: [me], start: on(9, 10), end: on(9, 11) }), ev("after", { host: ben, attendees: [me], start: on(17, 10), end: on(17, 11) }),
    ], [task("in", "2024-02-16"), task("late", "2024-02-17"), task("early", "2024-02-11"), task("done", "2024-02-13", { done: true }), task("bens", "2024-02-13", { mine: false }), { ...task("todo", "2024-02-13"), note: { id: "n", title: "N" } }]);
    expect([l.asked, l.hosted].map((g) => g.map((m) => m.key))).toEqual([["asked"], ["lead"]]);
    expect(l.blocks.map((b) => b.eventId)).toEqual(["block"]);
    expect(l.tasks.map((t) => t.id)).toEqual(["in"]);
    expect(countsSaid(l)).toBe("2 meetings, 1 task due, 1 block");
    expect(lineSaid(l, false)).toBe("While you are away: 2 meetings, 1 task due, 1 block");
    expect(l.hosted[0] && withSaid(l.hosted[0], me)).toBe("with Ben and 1 other");
    expect(l.asked[0] && withSaid(l.asked[0], me)).toBe("Ben hosts");
  });
  it("shows a meeting that repeats once, with its times in those days alone", () => {
    const [m] = find([ev("daily", { host: ben, attendees: [me], start: on(5, 9), end: on(5, 10), repeat: "weekdays" })]).asked;
    expect(m?.times.map((o) => o.day)).toEqual(["2024-02-12", "2024-02-13", "2024-02-14", "2024-02-15", "2024-02-16"]);
    expect(m && timesOf(m, true)).toBe("5 times, Mon, Feb 12 to Fri, Feb 16");
  });
  it("leaves out what was declined already, what is over, and other whole-day notes of their own", () => {
    expect(find([ev("a", { host: ben, attendees: [me] })], [], { declined: () => true }).asked).toEqual([]);
    const l = find([ev("a", {}), ev("note", { title: "Rent", start: on(13), end: on(14) })], [task("t", "2024-02-12"), task("u", "2024-02-13")], { now: on(13, 8) });
    expect(l.hosted).toEqual([]);
    expect(l.tasks.map((t) => t.id)).toEqual(["u"]);
  });
  it("calls them events where one has nobody else on it", () => expect(countsSaid(find([ev("Dentist", {})], [], { allMine: true }))).toBe("1 event"));
  it("says so when there is nothing, and when nothing is left", () => {
    expect(lineSaid(find([]), false)).toBe("Nothing falls in those days.");
    expect(lineSaid(find([]), true)).toBe("Nothing is left in those days.");
    expect(awaySaid(trip.value)).toBe("Mon, Feb 12 to Fri, Feb 16");
  });
});

describe("open time and whole days, by the rules there are", () => {
  it("finds the first open time once the person is back, never in another day off", () => {
    expect(timeBack(3_600_000, { busy: [trip.value, { start: on(19, 8), end: on(19, 12) }], back: on(19), now })).toEqual({ start: on(19, 12), end: on(19, 13) });
    expect(timeBack(3_600_000, { busy: [{ start: on(19), end: on(20) }], back: on(19), now })?.start).toBe(on(20, 8));
    expect(timeBack(11 * 3_600_000, { busy: [], back: on(19), now })).toBeNull();
  });
  it("a whole-day event already takes all of its days, marked or not", () => {
    const { times } = openTimesFor([trip], { minutes: 60, from: "2024-02-09", limit: 20 }, now, me);
    expect([...new Set(times.map((t) => t.start.slice(0, 10)))].slice(0, 3)).toEqual(["2024-02-09", "2024-02-19", "2024-02-20"]);
  });
});
