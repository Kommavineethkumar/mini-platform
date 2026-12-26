// What to talk about: whose point an entry is, which time of an event it belongs to, what is offered from last time, and what goes. Pure.
import { describe, expect, it } from "vitest";
import { MINUTE, addDays, dayKey, type Person, type ScheduleEvent } from "../src/model";
import {
  AGENDA_MAX, BATCH_MAX, KEEP_DAYS, POINT_MAX, addOps, lastTime, linesOf, linesProblem, linkId, moveOps, newsOf, placeId, pointId, rankId, readTalk, removeOps,
  staleTalk, talkProblem, tickId, type Meeting, type Point, type TalkEntry, type TalkOp,
} from "../src/talk";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const HOUR = 60 * MINUTE;
const weeksOn = (start: number, n: number) => addDays(start, 7 * n) + (start - addDays(start, 0));
const asha: Person = { id: "u1", name: "Asha" };
const ben: Person = { id: "u2", name: "Ben" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: at(6, 10), end: at(6, 11), host: asha, attendees: [ben], ...o });
const weekly = (o: Partial<ScheduleEvent> = {}) => event({ repeat: "weekly", ...o });
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
let seq = 0;
const entry = (id: string, value: unknown, by = "u1"): TalkEntry => ({ id, value, by, seq: ++seq });
const point = (n: number, o: Partial<Point> & { who?: Person; by?: string } = {}): TalkEntry => {
  const { who = asha, by = who.id, ...rest } = o;
  return entry(pointId(key(n), who.id), { text: `Point ${n}`, event: "e", start: at(6, 10), of: at(6, 10), at: n * 1000, name: who.name, ...rest }, by);
};
const pid = (n: number, who = asha) => pointId(key(n), who.id);
const only = (e: ScheduleEvent, id = "e") => new Map([[id, e]]);
const texts = (entries: TalkEntry[], events: Map<string, ScheduleEvent>, day = at(6, 10), id = "e") => readTalk(entries, events).of(id, dayKey(day)).map((p) => p.text);
/** As the Portal does with a batch. */
const apply = (entries: TalkEntry[], ops: TalkOp[], by = "u1") => ops.reduce((all, o) => [...all.filter((e) => e.id !== o.id), ...(o.op === "set" ? [entry(o.id, o.value, by)] : [])], entries);
const meeting = (e: ScheduleEvent, start = e.start, id = "e"): Meeting => ({ event: id, day: dayKey(start), start, end: start + (e.end - e.start) });

describe("whose point it is", () => {
  it("takes the person the Portal recorded, and drops a point under someone else's id", () => {
    expect(texts([point(1), point(2, { who: ben }), point(3, { who: asha, by: "u2" })], only(event()))).toEqual(["Point 1", "Point 2"]);
    const [p] = readTalk([point(1, { name: "Old name" })], only(event()), new Map([["u1", "Asha R"]])).all;
    expect(p).toMatchObject({ by: "u1", name: "Asha R", done: false });
  });
  it("drops what is malformed", () => {
    const bad = [{ text: "" }, { text: "x".repeat(POINT_MAX + 1) }, { start: "now" }, { at: Number.NaN }, { event: 4 }].map((o, i) => point(i + 1, o as Partial<Point>));
    expect(readTalk([...bad, entry(pid(9), null), entry("p~short~u1", bad[0]?.value), entry("x", {})], only(event())).all).toEqual([]);
    expect(talkProblem(tickId(pid(1)), { done: 1 })).toBeTruthy();
    expect(talkProblem(rankId(pid(1)), { at: Infinity })).toBeTruthy();
    expect(talkProblem(placeId(pid(1)), { event: "e" })).toBeTruthy();
    expect(talkProblem("other", {})).toBeTruthy();
    // A bad mark beside a good point is no mark.
    expect(readTalk([point(1), entry(tickId(pid(1)), "yes")], only(event())).all[0]?.done).toBe(false);
  });
  it("anyone's tick counts, and says whose it is", () => {
    expect(readTalk([point(1), entry(tickId(pid(1)), { done: true }, "u2")], only(event())).all[0]).toMatchObject({ done: true, tickedBy: "u2", by: "u1" });
  });
});

describe("which time of the event", () => {
  it("each date of a series has its own", () => {
    const e = weekly(), next = weeksOn(e.start, 1), all = [point(1), point(2, { start: next })];
    expect(texts(all, only(e))).toEqual(["Point 1"]);
    expect(texts(all, only(e), next)).toEqual(["Point 2"]);
  });
  it("follows an event that moves to another day, and a series that does", () => {
    expect(texts([point(1)], only(event({ start: at(8, 15), end: at(8, 16) })), at(8, 15))).toEqual(["Point 1"]);
    const e = weekly({ start: at(7, 9), end: at(7, 10) });
    expect(texts([point(1, { start: weeksOn(at(6, 10), 1) })], only(e), at(14, 9))).toEqual(["Point 1"]);
  });
  it("goes with a date that was changed alone, and back when that is undone", () => {
    const next = weeksOn(at(6, 10), 1), series = weekly({ skipped: [dayKey(next)] }), alone = event({ start: at(15, 16), end: at(15, 17) });
    const all = [point(1), point(2, { start: next }), entry(linkId("n"), { event: "e", start: next, of: at(6, 10) })];
    const events = new Map([["e", series], ["n", alone]]);
    expect(texts(all, events, at(15, 16), "n")).toEqual(["Point 2"]);
    expect(texts(all, events)).toEqual(["Point 1"]);
    expect(texts(all, only(weekly()), next)).toEqual(["Point 2"]);
  });
  it("goes with every later date when those became a series of their own, twice too, and back when that is undone", () => {
    const [first, second, third] = [1, 2, 3].map((n) => weeksOn(at(6, 10), n)) as [number, number, number];
    const all = [point(1), point(2, { start: first }), point(3, { start: second }), point(4, { start: third }), entry(linkId("n"), { event: "e", start: first, of: at(6, 10), onwards: true })];
    const from = (n: number, h: number) => weekly({ start: at(6 + 7 * n, h), end: at(6 + 7 * n, h + 1) });
    const events = new Map([["e", weekly({ count: 1 })], ["n", from(1, 16)]]);
    expect(texts(all, events)).toEqual(["Point 1"]);
    expect([1, 2, 3].map((n) => texts(all, events, at(6 + 7 * n, 16), "n"))).toEqual([["Point 2"], ["Point 3"], ["Point 4"]]);
    const again = [...all, entry(linkId("m"), { event: "n", start: at(27, 16), of: at(13, 16), onwards: true })];
    const both = new Map([...events, ["m", from(3, 9)] as const]);
    expect(texts(again, both, at(20, 16), "n")).toEqual(["Point 3"]);
    expect(texts(again, both, at(27, 9), "m")).toEqual(["Point 4"]);
    expect(texts(all, only(weekly()), second)).toEqual(["Point 3"]);
    // Kept as long as that series is there, since its dates go on.
    expect(staleTalk(again, "u1", weeksOn(at(6, 10), 9), both, (id) => both.has(id))).not.toContain(linkId("n"));
  });
  it("shows nothing of an event that is gone", () => { expect(readTalk([point(1)], new Map()).all).toEqual([]); });
});

describe("last time", () => {
  const e = weekly(), next = weeksOn(e.start, 1), third = weeksOn(e.start, 2), now = at(8, 9);
  const of = (entries: TalkEntry[], m = meeting(e, next), events = only(e), t = now) => lastTime(readTalk(entries, events), m, events, t);
  const tick = (n: number) => entry(tickId(pid(n)), { done: true });

  it("offers what was not ticked off, for the next one only", () => {
    const all = [point(1), tick(1), point(2), point(3)];
    expect(of(all)).toMatchObject({ start: e.start, points: [{ text: "Point 2" }, { text: "Point 3" }] });
    expect(of(all, meeting(e, third))).toBeNull();
    // Still going on, all ticked off, or no series: nothing.
    expect(of(all, meeting(e, next), only(e), at(6, 10, 30))).toBeNull();
    expect(of([point(1), tick(1)])).toBeNull();
    expect(of(all, meeting(event(), next), only(event()))).toBeNull();
  });
  it("offers nothing older once those were brought on", () => {
    const old = point(1, { start: e.start }), later = point(2, { start: next }), t = weeksOn(now, 1);
    const brought = entry(placeId(pid(2)), { event: "e", start: third, of: e.start });
    expect(of([old, later], meeting(e, third), only(e), t)?.points.map((p) => p.text)).toEqual(["Point 2"]);
    expect(of([old, later, brought], meeting(e, third), only(e), t)).toBeNull();
  });
  it("counts a date that was deleted at once, and one that was changed alone", () => {
    const later = weeksOn(e.start, 1), skipped = weekly({ skipped: [dayKey(later)] });
    expect(of([point(1, { start: later })], meeting(skipped, third), only(skipped), now)?.points).toHaveLength(1);
    const events = new Map([["e", skipped], ["n", event({ start: at(12, 9), end: at(12, 10) })]]);
    const all = [point(1, { start: later }), entry(linkId("n"), { event: "e", start: later, of: e.start })];
    expect(of(all, meeting(skipped, third), events, at(13, 9))?.points).toHaveLength(1);
    // And the date that stands alone is offered what the series left.
    expect(of([point(5), entry(linkId("n"), { event: "e", start: later, of: e.start })], meeting(event({ start: at(12, 9), end: at(12, 10) }), at(12, 9), "n"), events, now)?.points).toHaveLength(1);
  });
});

describe("adding", () => {
  it("takes one point a line, without the marks of a list", () => {
    expect(linesOf("  Budget \n\n- Hiring\r\n2. Launch\n[ ] Names\n• Room")).toEqual(["Budget", "Hiring", "Launch", "Names", "Room"]);
    expect(linesOf("- 5 degrees")).toEqual(["- 5 degrees"]);
    expect(linesOf("2024 plan\n10.5 percent")).toEqual(["2024 plan", "10.5 percent"]);
    expect(linesOf(" \n ")).toEqual([]);
    expect(linesProblem(["ok", "x".repeat(POINT_MAX + 1)])).toBe(`Line 2 is too long. Keep each point under ${POINT_MAX} characters.`);
    expect(linesProblem(["x".repeat(POINT_MAX)])).toBeNull();
  });
  it("puts them after what is there, in the order they were written, whatever the clocks say", () => {
    let n = 10;
    const all = [point(1, { at: 9e9 })], events = only(event());
    const ops = addOps(["B", "A"], { place: { event: "e", start: at(6, 10), of: at(6, 10) }, points: readTalk(all, events).all, me: ben, now: 5, newKey: () => key(++n) });
    expect(ops.every((o) => o.op === "set" && talkProblem(o.id, o.value) === null)).toBe(true);
    expect(texts(apply(all, ops, "u2"), events)).toEqual(["Point 1", "B", "A"]);
  });
});

describe("order and removing", () => {
  const events = only(event()), all = [1, 2, 3, 4].map((n) => point(n));
  const moved = (entries: TalkEntry[], n: number, to: number) => apply(entries, moveOps(readTalk(entries, events).all, pid(n), to));
  it("moves a point anywhere with one entry, past the ends to the ends", () => {
    expect(texts(moved(all, 4, 0), events)).toEqual(["Point 4", "Point 1", "Point 2", "Point 3"]);
    expect(texts(moved(all, 1, 2), events)).toEqual(["Point 2", "Point 3", "Point 1", "Point 4"]);
    expect(texts(moved(all, 2, 99), events)).toEqual(["Point 1", "Point 3", "Point 4", "Point 2"]);
    expect(moveOps(readTalk(all, events).all, pid(1), 0)).toEqual([]);
    expect(moveOps(readTalk(all, events).all, pid(3), 1)).toHaveLength(1);
  });
  it("still finds a place after very many moves into one gap", () => {
    let now = all;
    for (let i = 0; i < 200; i++) now = moved(now, i % 2 ? 3 : 2, 1);
    expect(texts(now, events)).toEqual(["Point 1", "Point 3", "Point 2", "Point 4"]);
  });
  it("removes a point with what stands beside it", () => {
    const ids = new Set([pid(1), tickId(pid(1))]);
    expect(removeOps(pid(1), (id) => ids.has(id))).toEqual([{ op: "del", id: pid(1) }, { op: "del", id: tickId(pid(1)) }]);
  });
});

describe("what goes", () => {
  const DAY = 24 * HOUR, late = at(6, 10) + (KEEP_DAYS + 1) * DAY, gone = () => false, there = () => true;
  it("only this person's, a month after its day", () => {
    const all = [point(1), entry(tickId(pid(1)), { done: true }, "u2"), point(2, { who: ben })], events = only(event());
    expect(staleTalk(all, "u1", at(20, 10), events, there)).toEqual([]);
    expect(staleTalk(all, "u1", late, events, there)).toEqual([pid(1), tickId(pid(1))]);
  });
  it("keeps an open point of a series until a month after the next one", () => {
    const events = only(weekly()), all = [point(1), point(2), entry(tickId(pid(2)), { done: true })];
    expect(staleTalk(all, "u1", late, events, there)).toEqual([pid(2), tickId(pid(2))]);
    expect(staleTalk(all, "u1", late + 7 * DAY, events, there)).toHaveLength(3);
  });
  it("points of an event that is gone, but not of one this copy cannot read", () => {
    expect(staleTalk([point(1)], "u1", at(6, 12), new Map(), gone)).toEqual([pid(1)]);
    expect(staleTalk([point(1)], "u1", at(6, 12), new Map(), there)).toEqual([]);
  });
  it("marks beside no point, and links to no event; never more than one request holds", () => {
    expect(staleTalk([entry(rankId(pid(1)), { at: 1 }), entry(linkId("n"), { event: "e", start: 1, of: 1 })], "u1", at(6, 12), only(event()), (id) => id === "e")).toEqual([rankId(pid(1)), linkId("n")]);
    const many = Array.from({ length: 120 }, (_, i) => [point(i + 1), entry(tickId(pid(i + 1)), { done: true }), entry(rankId(pid(i + 1)), { at: i })]).flat();
    const out = staleTalk(many, "u1", at(6, 12), new Map(), gone);
    expect(out.length).toBeLessThanOrEqual(BATCH_MAX);
    // No mark is left without its point.
    expect(out.filter((id) => id.startsWith("p~"))).toHaveLength(16);
  });
});

it("says what someone else did, and nothing about yourself", () => {
  const events = only(event()), a = readTalk([point(1)], events).all;
  const b = readTalk([point(1), entry(tickId(pid(1)), { done: true }, "u2"), point(2, { who: ben }), point(3)], events).all;
  expect(newsOf(a, b, "u1")).toBe("Ben added “Point 2”. “Point 1” was ticked off.");
  expect(newsOf(b, b, "u1")).toBe("");
  expect(newsOf([], a, "u1")).toBe("");
  expect(AGENDA_MAX).toBeLessThanOrEqual(BATCH_MAX);
});
