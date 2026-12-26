// "Earlier times of a meeting" (earlier.ts): the thread of a repeating event, read from the agenda's room.
import { describe, expect, it } from "vitest";
import { doneId, readLeft, stepId, outcomeId, type NextStep } from "../src/cameOfIt";
import { EARLIER_MOST, againText, carriedSteps, earlierSaid, earlierTimes, isHere } from "../src/earlier";
import type { Person, ScheduleEvent } from "../src/model";
import { POINT_MAX, homesOf, linkId, pointId, readTalk, tickId, type TalkEntry } from "../src/talk";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" };
const at = (d: number, h = 12) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const daily: ScheduleEvent = { title: "Standup", kind: "meeting", start: at(1), end: at(1, 13), host: asha, attendees: [me], repeat: "daily" };
const place = (d: number) => ({ event: "a", start: at(d), of: at(1) });
let seq = 0;
const entry = (id: string, value: unknown, by = asha.id): TalkEntry => ({ id, value, by, seq: ++seq });
const point = (n: number, d: number) => entry(pointId(key(n), asha.id), { text: `Point ${n}`, ...place(d), at: n, name: "Asha" });
const tick = (n: number) => entry(tickId(pointId(key(n), asha.id)), { done: true });
const outcome = (n: number, d: number) => entry(outcomeId(pointId(key(n), asha.id), at(d)), { text: `Outcome ${n}`, ...place(d), at: n, name: "Asha", about: `Point ${n}` });
const step = (n: number, d: number) => entry(stepId(key(n), asha.id), { text: `Step ${n}`, ...place(d), at: n, name: "Asha", who: me });
const read = (entries: TalkEntry[], events: Map<string, ScheduleEvent>, meeting: { event: string; start: number }) => {
  const names = new Map<string, string>();
  return earlierTimes({ talk: readTalk(entries, events, names), left: readLeft(entries, homesOf(entries, events), names, at(20)), events, meeting });
};

describe("the thread", () => {
  const entries = [point(1, 5), tick(1), outcome(1, 5), point(2, 5), step(3, 6), point(4, 7), tick(4), point(5, 8), step(6, 9)];
  it("has the dates before this one that left something, the latest first", () => {
    const list = read(entries, new Map([["a", daily]]), { event: "a", start: at(8) });
    expect(list.map((e) => [e.day, earlierSaid(e)])).toEqual([["2024-02-06", "1 next step"], ["2024-02-05", "1 decided, 1 not talked about"]]);
    expect(list[1]).toMatchObject({ event: "a", start: at(5), decided: [{ text: "Outcome 1", about: "Point 1" }], open: [{ text: "Point 2" }] });
  });
  it("is empty for the first time, and for another event", () => {
    expect(read(entries, new Map([["a", daily]]), { event: "a", start: at(1) })).toEqual([]);
    expect(read(entries, new Map([["a", daily], ["b", { ...daily, repeat: "none" as const }]]), { event: "b", start: at(8) })).toEqual([]);
  });
  it("goes on over a date that became an event by itself, and from the series that later dates became", () => {
    const { repeat: _repeat, ...once } = daily;
    const alone: ScheduleEvent = { ...once, start: at(5, 15), end: at(5, 16) };
    const moved = new Map<string, ScheduleEvent>([["a", { ...daily, skipped: ["2024-02-05"] }], ["x", alone]]);
    const linked = [...entries, entry(linkId("x"), { event: "a", start: at(5), of: at(1) })];
    expect(read(linked, moved, { event: "a", start: at(8) }).map((e) => [e.event, e.day])).toEqual([["a", "2024-02-06"], ["x", "2024-02-05"]]);
    const split = new Map<string, ScheduleEvent>([["a", { ...daily, until: "2024-02-06" }], ["y", { ...daily, start: at(7), end: at(7, 13) }]]);
    const onwards = [...entries, entry(linkId("y"), { event: "a", start: at(7), of: at(1), onwards: true })];
    expect(read(onwards, split, { event: "y", start: at(10) }).map((e) => [e.event, e.day])).toEqual([["y", "2024-02-09"], ["y", "2024-02-08"], ["a", "2024-02-06"], ["a", "2024-02-05"]]);
  });
  it("stops at the most", () => {
    const many = Array.from({ length: 40 }, (_, i) => entry(stepId(key(100 + i), asha.id), { text: "S", event: "a", start: at(1 + i), of: at(1), at: i, name: "Asha", who: me }));
    expect(read(many, new Map([["a", daily]]), { event: "a", start: at(60) })).toHaveLength(EARLIER_MOST);
  });
});

describe("talking about it again", () => {
  it("says whose the step was, and never more than a point holds", () => {
    const s = { text: "Send the numbers", who: asha } as NextStep;
    expect(againText(s)).toBe("Send the numbers (Asha)");
    const long = againText({ ...s, text: "x".repeat(200) });
    expect(long.length).toBeLessThanOrEqual(POINT_MAX);
    expect(long).toMatch(/… \(Asha\)$/);
  });
  it("knows what is on the list already, however it is written", () => {
    expect(isHere("Send the numbers (Asha)", [{ text: "send  the numbers (asha)" }])).toBe(true);
    expect(isHere("Send the numbers", [{ text: "Send the numbers (Asha)" }])).toBe(false);
  });
});

describe("the steps that stay open", () => {
  const carried = (entries: TalkEntry[], d: number, now: number, events = new Map([["a", daily]])) => {
    const names = new Map<string, string>();
    return carriedSteps({ talk: readTalk(entries, events, names), left: readLeft(entries, homesOf(entries, events), names, now), events, meeting: { event: "a", start: at(d), end: at(d, 13) }, now }).map((c) => [c.start, c.step.text]);
  };
  const done = (n: number) => entry(doneId(stepId(key(n), asha.id)), { done: true, at: 1, name: "Rico" });
  const entries = [step(1, 5), step(2, 5), done(2), step(3, 7)];
  it("stand at the time that comes next, the latest first, without the ones that are done", () => {
    expect(carried(entries, 8, at(7, 15))).toEqual([[at(7), "Step 3"], [at(5), "Step 1"]]);
    // Also while it is on.
    expect(carried(entries, 8, at(8, 12) + 1)).toHaveLength(2);
    expect(carried([...entries, done(1), done(3)], 8, at(7, 15))).toEqual([]);
  });
  it("are not on a later time, one that is over, or an event that does not repeat", () => {
    expect(carried(entries, 9, at(7, 15))).toEqual([]);
    expect(carried(entries, 8, at(8, 14))).toEqual([]);
    expect(carried(entries, 1, at(1, 9), new Map([["a", { ...daily, repeat: "none" as const }]]))).toEqual([]);
  });
});
