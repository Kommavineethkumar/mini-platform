// "Earlier times of a meeting" (earlier.ts): the thread of a repeating event, read from the agenda's room.
import { describe, expect, it } from "vitest";
import { doneId, readLeft, stepId, outcomeId, type NextStep } from "../src/cameOfIt";
import { EARLIER_MOST, againText, earlierSaid, earlierTimes, isHere, sinceLast, sinceSaid } from "../src/earlier";
import type { Person, ScheduleEvent } from "../src/model";
import { KEEP_LEFT_DAYS, POINT_MAX, followId, homesOf, lastTime, linkId, pointId, readTalk, staleTalk, tickId, type TalkEntry } from "../src/talk";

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

describe("since last time", () => {
  const carried = (entries: TalkEntry[], d: number, now: number, events = new Map([["a", daily]])) => {
    const names = new Map<string, string>();
    return sinceLast({ talk: readTalk(entries, events, names), left: readLeft(entries, homesOf(entries, events), names, now), events, meeting: { event: "a", start: at(d), end: at(d, 13) }, now }).map((c) => [c.start, c.step.text]);
  };
  const done = (n: number, when = at(6)) => entry(doneId(stepId(key(n), asha.id)), { done: true, at: when, name: "Rico" });
  const entries = [step(1, 5), step(2, 5), done(2), step(3, 7)];
  it("stand at the time that comes next, the latest first, and after them what is done since", () => {
    expect(carried(entries, 8, at(7, 15))).toEqual([[at(7), "Step 3"], [at(5), "Step 1"]]);
    // Also while it is on.
    expect(carried(entries, 8, at(8, 12) + 1)).toHaveLength(2);
    // Step 2 was done before last time: old news. Step 1 was ticked off since.
    expect(carried([...entries, done(1, at(7, 20)), done(3)], 8, at(7, 21))).toEqual([[at(7), "Step 3"], [at(5), "Step 1"]]);
  });
  it("are not on a later time, one that is over, or an event that does not repeat", () => {
    expect(carried(entries, 9, at(7, 15))).toEqual([]);
    expect(carried(entries, 8, at(8, 14))).toEqual([]);
    expect(carried(entries, 1, at(1, 9), new Map([["a", { ...daily, repeat: "none" as const }]]))).toEqual([]);
  });
});

describe("a follow-up", () => {
  const { repeat: _repeat, ...plain } = daily;
  const once = (d: number, h = 12): ScheduleEvent => ({ ...plain, start: at(d, h), end: at(d, h + 1) });
  const follow = (id: string, event: string, start: number, of = start) => entry(followId(id), { event, start, of });
  const left = (n: number, event: string, d: number) => entry(stepId(key(n), asha.id), { text: `Step ${n}`, event, start: at(d), of: at(d), at: n, name: "Asha", who: me });
  const since = (entries: TalkEntry[], events: Map<string, ScheduleEvent>, event: string, now: number) => {
    const names = new Map<string, string>(), e = events.get(event) as ScheduleEvent;
    return sinceLast({ talk: readTalk(entries, events, names), left: readLeft(entries, homesOf(entries, events), names, now), events, meeting: { event, start: e.start, end: e.end }, now });
  };
  const chain = new Map([["a", once(5)], ["b", once(7)], ["c", once(9)]]);
  const hops = [follow("b", "a", at(5)), follow("c", "b", at(7)), left(1, "a", 5), left(2, "b", 7), entry(doneId(stepId(key(2), asha.id)), { done: true, at: at(8), name: "Rico" })];
  it("has what every meeting before it left, however many follow-ups ago", () => {
    const list = since(hops, chain, "c", at(8));
    expect(list.map((c) => [c.start, c.step.text])).toEqual([[at(5), "Step 1"], [at(7), "Step 2"]]);
    expect(sinceSaid(list)).toBe("Since last time: 1 done, 1 still open");
    expect(read(hops, chain, { event: "c", start: at(9) }).map((e) => e.event)).toEqual(["b", "a"]);
    // At the one that comes next, and only there.
    expect(since(hops, chain, "b", at(6)).map((c) => c.step.text)).toEqual(["Step 1"]);
    expect(since(hops, chain, "c", at(6))).toEqual([]);
    expect(sinceSaid([])).toBe("");
  });
  it("is one row with a series it goes on from, whose next date has what the follow-up left", () => {
    const weekly = new Map<string, ScheduleEvent>([["a", { ...daily, repeat: "weekly" }], ["b", once(3)]]);
    const both = [follow("b", "a", at(1)), left(1, "a", 1), left(2, "b", 3)], names = new Map<string, string>();
    const at8 = sinceLast({ talk: readTalk(both, weekly, names), left: readLeft(both, homesOf(both, weekly), names, at(4)), events: weekly, meeting: { event: "a", start: at(8), end: at(8, 13) }, now: at(4) });
    expect(at8.map((c) => c.step.text)).toEqual(["Step 2", "Step 1"]);
  });
  it("offers the points that were not reached, as the next time of a series does", () => {
    const talk = readTalk([follow("b", "a", at(5)), entry(pointId(key(7), asha.id), { text: "Hiring", event: "a", start: at(5), of: at(5), at: 1, name: "Asha" })], chain, new Map());
    expect(lastTime(talk, { event: "b", day: "2024-02-07", start: at(7), end: at(7, 13) }, chain, at(6))?.points.map((p) => p.text)).toEqual(["Hiring"]);
    expect(talk.follows("b")).toMatchObject({ event: "a", day: "2024-02-05" });
    expect(talk.follows("a")).toBeNull();
  });
  it("goes round no circle, and leaves out what is malformed, itself or about an event that is not here", () => {
    const round = [...hops, follow("a", "c", at(9)), follow("b", "b", at(7))];
    expect([...readTalk(round, chain).family("a")].sort()).toEqual(["a", "b", "c"]);
    const bad = [entry(followId("b"), { event: "a" }), entry(followId("c"), "a"), entry(followId("gone"), { event: "a", start: at(5), of: at(5) })];
    expect([...readTalk(bad, chain).family("a")]).toEqual(["a"]);
    // The meeting before it was deleted: it is still a meeting, and shows nothing of the other.
    const without = new Map([...chain].filter(([id]) => id !== "a"));
    expect(since(hops, without, "b", at(6))).toEqual([]);
    expect(readTalk(hops, without).follows("b")).toBeNull();
  });
  it("its entry goes once its event is gone, or when nothing before it is kept any more", () => {
    const [mine] = hops, all = [mine as TalkEntry], there = (id: string) => chain.has(id);
    expect(staleTalk(all, asha.id, at(20), chain, there)).toEqual([]);
    expect(staleTalk(all, me.id, at(20), new Map(), () => false)).toEqual([]);
    expect(staleTalk(all, asha.id, at(20), new Map(), () => false)).toEqual([followId("b")]);
    expect(staleTalk(all, asha.id, at(7) + (KEEP_LEFT_DAYS + 1) * 86_400_000, chain, there)).toEqual([followId("b")]);
  });
});
