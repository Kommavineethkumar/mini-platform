import { expect, it } from "vitest";
import { planDay } from "../src/dayPlan";
import { MINUTE, type Occurrence, type ScheduleEvent } from "../src/model";
import { openTimesFor } from "../src/openTime";
import { sameTime, sameTimeSaid } from "../src/sameTime";
import { dateKey, isLeaving, keptClear, leavingSaid, legsOf, readWays, storedWays, wayFor, waySaid, withWay } from "../src/travel";

const me = { id: "u1", name: "Rico" }, on = (h: number, m = 0) => new Date(2024, 1, 6, h, m).getTime();
const event = (from: number, to: number, title = "Dentist"): ScheduleEvent => ({ title, kind: "meeting", start: from, end: to, host: me, attendees: [] });
const stored = (id: string, value: ScheduleEvent) => ({ id, value, private: true, readOnly: false });
const occ = (id: string, value: ScheduleEvent) => ({ id, eventId: id, day: "2024-02-06", value }) as Occurrence;
const way = { there: 25, back: 30 };

it("keeps a few numbers for each event, and one date can differ, also with none", () => {
  const ways = withWay(withWay(readWays([["a", 25, 30], ["bad"], 7, ["b", 9999, -4]]), "a@2024-02-06", { there: 0, back: 0 }), "c", { there: 0, back: 0 });
  expect(storedWays(ways)).toEqual([["a", 25, 30], ["bad", 0, 0], ["b", 360, 0], [dateKey("a", "2024-02-06"), 0, 0]]);
  expect(wayFor(ways, occ("a", event(on(15), on(16))))).toBeNull();
  expect(wayFor(ways, { ...occ("a", event(on(15), on(16))), day: "2024-02-07" })).toEqual(way);
});

it("says when to leave, and nears it in Up next", () => {
  const v = event(on(15), on(15, 45));
  expect(waySaid(v, way, true)).toBe("Leave by 2:35 PM, back at 4:15 PM");
  expect(waySaid(v, { there: 0, back: 30 }, true)).toBe("Back at 4:15 PM");
  expect([isLeaving(v, way, on(14)), isLeaving(v, way, on(14, 5)), isLeaving(v, way, on(15)), isLeaving(v, null, on(14, 30))]).toEqual([false, true, false, false]);
  expect(leavingSaid(v, way, on(14, 15), true)).toEqual({ said: "Leave by 2:35 PM, in 20 min", now: false });
  expect(leavingSaid(v, way, on(14, 35), true).said).toBe("Leave now");
});

it("two ways may lie over each other, but not over the hours of an event", () => {
  expect(keptClear({ start: on(10), end: on(11) }, { there: 10, back: 30 }, { there: 20, back: 60 })).toEqual({ start: on(9), end: on(11, 30) });
  expect(legsOf(occ("a", event(on(15), on(16))), way).map((l) => l.title)).toEqual(["Travel to “Dentist”", "Travel back from “Dentist”"]);
});

it("counts as taken where the form looks for what is in the way, and says that it is the way", () => {
  const ask = (from: number, to: number) => sameTime({ stored: [stored("a", event(on(15), on(15, 45)))], except: "x", me, allMine: true, span: { start: from, end: to }, now: on(8), declined: () => false, holds: (o) => keptClear(o.value, way, null) });
  const found = ask(on(16), on(16, 30));
  expect(found.next).toEqual({ start: on(16, 15), end: on(16, 45) });
  expect(sameTimeSaid(found.events, true, undefined, { start: on(16), end: on(16, 30) })).toContain("Getting to “Dentist”");
  expect(ask(on(16, 15), on(17)).events).toEqual([]);
});

it("counts as taken for an app that asks for an open time, without a word on why", () => {
  const events = [stored("a", event(on(9), on(10)))], ask = (ways?: ReturnType<typeof readWays>) => openTimesFor(events, { minutes: 60, limit: 1, from: "2024-02-06" }, on(8, 40), me, false, undefined, ways);
  expect(ask().times[0]?.start).toBe("2024-02-06T10:00");
  const told = ask(readWays([["a", 25, 30]]));
  expect(told.times[0]?.start).toBe("2024-02-06T10:30");
  expect(JSON.stringify(told)).not.toMatch(/ravel|way/);
});

it("a day plan leaves the way free", () => {
  const plan = planDay({ input: { date: "2024-02-06", add: [{ title: "Write", minutes: 60, at: "14:40" }] }, events: [stored("a", event(on(15, 45), on(16)))], ways: readWays([["a", 30, 0]]), now: on(8), me, hours: null, lengths: {}, includePrivate: true, incomplete: false, planned: [], picked: [], trouble: [] } as unknown as Parameters<typeof planDay>[0]);
  const block = plan.blocks[0];
  expect(block && (block.start >= "16:00" || block.end <= "15:15")).toBe(true);
  expect(MINUTE).toBe(60_000);
});
