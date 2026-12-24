// Where what is left of today goes when the day has changed (restOfDay.ts).
import { afterEach, describe, expect, it } from "vitest";
import { FOCUS_NOTE, FOCUS_TITLE } from "../src/holdFocus";
import { MINUTE, expandEvents, type ScheduleEvent, type Span, type Stored } from "../src/model";
import { blockOfRunning, coversDay, findAnother, fixedToday, fromTomorrow, layOut, mineKind, mineToday, moves, onNow, overlapKey, overlapped, overrun, overrunKey, readQuiet, readRunning, withQuiet, type Fixed, type LayAsk, type Mine } from "../src/restOfDay";

const zone = process.env.TZ;
afterEach(() => { process.env.TZ = zone; });

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
// Wednesday 7 February 2024.
const at = (h: number, m = 0, d = 7) => new Date(2024, 1, d, h, m).getTime();
const block = (id: string, start: number, end: number, o: Partial<Mine> = {}): Mine => ({ id, title: id, kind: "task", private: true, start, end, ...o });
const fixed = (id: string, start: number, end: number): Fixed => ({ id, title: id, start, end });
const said = (s: Span | null) => (s ? `${new Date(s.start).toTimeString().slice(0, 5)}-${new Date(s.end).toTimeString().slice(0, 5)}` : "none");
/** Each block with where it goes, in the order of the day. */
const lay = (o: Partial<LayAsk> & Pick<LayAsk, "blocks" | "now">) => layOut({ fixed: [], later: 30, ...o }).map((p) => `${p.block.id} ${said(p.to)}`);
const stored = (id: string, o: Partial<ScheduleEvent>, s: Partial<Stored> = {}): Stored =>
  ({ id, private: true, readOnly: false, value: { title: id, kind: "build", start: at(10), end: at(11), host: me, attendees: [], ...o }, ...s });
const about = { app: "dev.mini.teamboard", task: "t1", title: "Budget sheet" };

describe("what may move", () => {
  const kind = (o: Partial<ScheduleEvent>, s: Partial<Stored> = {}, allMine = false) => mineKind(stored("a", o, s), allMine, me);

  it("takes along time set aside for a task and held focus time, and nothing else by itself", () => {
    expect(kind({ about })).toBe("task");
    expect(kind({ about: { app: "dev.mini.notes", task: "n1", title: "Call the florist" } })).toBe("task");
    expect(kind({ title: FOCUS_TITLE, notes: FOCUS_NOTE })).toBe("held");
    // From "Block out my week", for this week alone; its Lunch stays where it is.
    expect(kind({ title: FOCUS_TITLE })).toBe("held");
    expect(kind({ title: "Lunch", kind: "meeting" })).toBe("own");
    // Renamed, or for something else: it is an event of the person's own by now.
    expect(kind({ title: "Dentist", notes: FOCUS_NOTE })).toBe("own");
    expect(kind({ title: "Dentist" })).toBe("own");
    expect(kind({ about: { app: "dev.mini.bills", task: "b1", title: "Pay" } })).toBe("own");
  });
  it("never offers a meeting, a shared event, a series, a call, an event from a calendar file or a read-only one", () => {
    expect(kind({ about }, { private: false })).toBeNull();
    expect(kind({ about, attendees: [asha] })).toBeNull();
    expect(kind({ about, repeat: "daily" })).toBeNull();
    expect(kind({ about, link: "https://call.example/x" })).toBeNull();
    expect(kind({ about }, { id: "ics-0123456789abcdef" })).toBeNull();
    expect(kind({ about }, { readOnly: true })).toBeNull();
  });
  it("in a schedule of this person's alone, goes by who is on the event", () => {
    expect(kind({ about }, { private: false }, true)).toBe("task");
    expect(kind({ title: "Lunch", attendees: [{ id: "name:ben", name: "Ben" }] }, { private: false }, true)).toBeNull();
    expect(kind({ title: "Site visit", host: asha }, { private: false }, true)).toBeNull();
    expect(kind({ title: "Dentist", attendees: [me] }, { private: false }, true)).toBe("own");
  });
  it("lists today's, soonest first, with one from last night that is still on, and none that lasts the whole day", () => {
    const all = [
      stored("late", { about, start: at(16), end: at(17) }), stored("early", { about, start: at(9), end: at(10) }), stored("tomorrow", { about, start: at(9, 0, 8), end: at(10, 0, 8) }),
      stored("night", { about, start: at(23, 0, 6), end: at(1) }), stored("holiday", { title: "Holiday", start: at(0), end: at(0, 0, 8) }),
    ];
    expect(mineToday(all, { allMine: false, me, now: at(0, 30) }).map((b) => b.id)).toEqual(["night", "early", "late"]);
    expect(mineToday(all, { allMine: false, me, now: at(12) }).map((b) => b.id)).toEqual(["early", "late"]);
  });
  it("counts an event of the whole day as in nobody's way", () => {
    const taken = expandEvents([stored("holiday", { start: at(0), end: at(0, 0, 8) }), stored("trip", { start: at(0, 0, 6), end: at(12) }), stored("a", {})], { start: at(0), end: at(0, 0, 8) });
    expect(fixedToday(taken, new Set(["a"]), at(9)).map((f) => f.title)).toEqual(["trip"]);
    expect(coversDay({ start: at(0), end: at(23) }, at(0))).toBe(false);
  });
});

describe("the rest of the day, later", () => {
  it("lets what is on go on, and pushes blocks that follow one another", () => {
    expect(lay({ now: at(10, 40), blocks: [block("a", at(10), at(11)), block("b", at(11), at(12)), block("c", at(12), at(12, 30))] }))
      .toEqual(["a 10:00-11:30", "b 11:30-12:30", "c 12:30-13:00"]);
  });
  it("uses up a break first, keeps ten minutes of it, and leaves what need not move", () => {
    expect(lay({ now: at(10, 40), blocks: [block("a", at(10), at(11)), block("b", at(11, 20), at(12)), block("c", at(14), at(15))] }))
      .toEqual(["a 10:00-11:30", "b 11:40-12:20", "c 14:00-15:00"]);
  });
  it("flows around a meeting in the middle, never cutting a block in two", () => {
    expect(lay({ now: at(10, 40), blocks: [block("a", at(10), at(11)), block("b", at(11), at(12)), block("c", at(13), at(14))], fixed: [fixed("Design review", at(12), at(13))] }))
      .toEqual(["a 10:00-11:30", "b 13:00-14:00", "c 14:10-15:10"]);
  });
  it("stops what is on when a meeting starts, and leaves the rest of its time open after it", () => {
    const [a, b] = layOut({ now: at(10, 40), later: 30, blocks: [block("a", at(10), at(11)), block("b", at(12, 15), at(13))], fixed: [fixed("Design review", at(11, 10), at(12))] });
    expect([said(a?.to ?? null), a?.stops]).toEqual(["10:00-11:10", { for: "Design review", open: 20 }]);
    // Until 12:20 the twenty minutes are used up; the break there was is over the meeting's end already.
    expect(said(b?.to ?? null)).toBe("12:30-13:15");
  });
  it("with nothing on, starts the next one later and the others only as far as they must", () => {
    expect(lay({ now: at(10, 40), blocks: [block("a", at(11), at(12)), block("b", at(12), at(13)), block("c", at(15), at(16))] }))
      .toEqual(["a 11:30-12:30", "b 12:30-13:30", "c 15:00-16:00"]);
  });
  it("starts again from now, on five minutes, with the whole of what is on", () => {
    expect(lay({ now: at(10, 41), later: "now", blocks: [block("a", at(10), at(11)), block("b", at(11), at(12))] })).toEqual(["a 10:45-11:45", "b 11:45-12:45"]);
  });
  it("takes a block that has passed along first when it is among them", () => {
    expect(lay({ now: at(13), later: "now", blocks: [block("a", at(9), at(10)), block("b", at(13), at(14)), block("c", at(15), at(16))] }))
      .toEqual(["b 13:00-14:00", "a 14:00-15:00", "c 15:00-16:00"]);
  });
  it("names what has no room before the end of the working day, and still places a shorter one", () => {
    expect(lay({ now: at(15, 40), later: 60, blocks: [block("a", at(15), at(16)), block("b", at(16), at(17, 30)), block("c", at(17, 30), at(18))] }))
      .toEqual(["a 15:00-17:00", "c 17:30-18:00", "b none"]);
  });
  it("keeps the order while everything fits, and lets a short block take a gap only when that makes room today", () => {
    const blocks = [block("a", at(10, 20), at(11)), block("b", at(11), at(12)), block("c", at(13, 15), at(14)), block("d", at(14), at(15, 30)), block("e", at(16, 45), at(18))];
    const stay = [fixed("Design review", at(12), at(12, 45)), fixed("Dentist", at(15, 45), at(16, 30))], now = at(10, 40);
    expect(lay({ now, later: 15, blocks, fixed: stay })).toEqual(["a 10:20-11:15", "c 11:15-12:00", "b 12:45-13:45", "d 14:00-15:30", "e 16:45-18:00"]);
    expect(layOut({ now, later: 15, blocks, fixed: stay }).find((p) => p.block.id === "c")?.before).toBe("b");
    expect(lay({ now, later: 15, blocks: blocks.slice(0, 4), fixed: stay })).toEqual(["a 10:20-11:15", "b 12:45-13:45", "c 13:55-14:40", "d 16:30-18:00"]);
    // Not even then past the end of the working day.
    const late = [block("a", at(15), at(16)), block("b", at(16), at(17, 45)), block("c", at(17), at(18))];
    expect(lay({ now: at(15, 30), later: 60, blocks: late, fixed: [fixed("Van", at(18, 30), at(19))] })).toEqual(["a 15:00-17:00", "c 17:00-18:00", "b none"]);
    expect(lay({ now: at(15, 30), later: 60, blocks: [...late.slice(0, 2), block("c", at(16, 45), at(18))], fixed: [fixed("Van", at(18, 30), at(19))] })).toEqual(["a 15:00-17:00", "b none", "c none"]);
    // Something of the person's own that they ticked is not brought forward.
    expect(lay({ now, later: 15, blocks: blocks.map((b) => (b.id === "c" ? { ...b, kind: "own" as const } : b)), fixed: stay })).toContain("e none");
  });
  it("lets a block that was planned in the evening go on in the evening, but not past midnight", () => {
    expect(lay({ now: at(20, 10), blocks: [block("a", at(20), at(21)), block("b", at(21), at(22))] })).toEqual(["a 20:00-21:30", "b 21:30-22:30"]);
    expect(lay({ now: at(23, 10), later: 60, blocks: [block("a", at(23), at(23, 30)), block("b", at(23, 30), at(23, 50))] })).toEqual(["a 23:00-00:00", "b none"]);
    // One that already runs into tomorrow stays as it is.
    expect(lay({ now: at(23, 40), blocks: [block("a", at(23, 30), at(0, 30, 8))] })).toEqual(["a 23:30-00:30"]);
  });
  it("goes by the block Focus is on, though its time is over, and by none when Focus is on something else", () => {
    const blocks = [block("a", at(10), at(11)), block("b", at(11), at(12))], now = at(11, 5);
    expect(onNow(blocks, now)?.id).toBe("b");
    expect(lay({ now, blocks, later: 15, on: "a" })).toEqual(["a 10:00-11:15", "b 11:15-12:15"]);
    expect(lay({ now, blocks: blocks.slice(1), later: 15, on: null })).toEqual(["b 11:15-12:15"]);
  });
  it("moves a block that something landed on, though being late alone would not touch it", () => {
    expect(lay({ now: at(9), blocks: [block("a", at(9), at(9, 30)), block("b", at(14), at(15))], fixed: [fixed("Call", at(14, 30), at(15))] })).toEqual(["a 09:00-10:00", "b 15:00-16:00"]);
  });
  it("has nothing to say with no blocks left", () => { expect(layOut({ now: at(17), later: 30, blocks: [], fixed: [] })).toEqual([]); });

  it("keeps lengths and the clock on the days the clocks change", () => {
    process.env.TZ = "Europe/Berlin";
    // 31 March 2024: two in the morning is three. 27 October: three is two again. Both are Sundays, where the working hours are the same.
    for (const [m, d] of [[2, 31], [9, 27]] as const) {
      const on = (h: number, min = 0) => new Date(2024, m, d, h, min).getTime();
      expect(lay({ now: on(8, 40), blocks: [block("a", on(8), on(9)), block("b", on(9), on(10, 30)), block("c", on(16, 30), on(18))] })).toEqual(["a 08:00-09:30", "b 09:30-11:00", "c 16:30-18:00"]);
      expect(lay({ now: on(17), blocks: [block("c", on(16, 30), on(17, 30)), block("d", on(17, 30), on(18))] })).toEqual(["c 16:30-18:00", "d none"]);
    }
    const night = (h: number, min = 0) => new Date(2024, 2, 31, h, min).getTime();
    const [a] = layOut({ now: night(1, 40), later: "now", blocks: [block("a", night(1, 30), night(3, 30))], fixed: [] });
    expect([said(a?.to ?? null), ((a?.to?.end ?? 0) - (a?.to?.start ?? 0)) / MINUTE]).toEqual(["01:40-03:40", 60]);
  });
});

describe("another time for one block", () => {
  it("is the next open one after it, else one before it, and moves nothing else", () => {
    const b = block("b", at(14), at(15)), call = fixed("Call", at(14, 30), at(15, 30));
    const other = (f: Fixed[], now = at(9, 2)) => said(findAnother({ blocks: [b], fixed: f, now })[0]?.to ?? null);
    expect(other([call, fixed("c", at(16), at(17))])).toBe("17:00-18:00");
    expect(other([fixed("busy", at(11), at(18)), call])).toBe("09:05-10:05");
    expect(other([fixed("busy", at(9), at(18))])).toBe("none");
  });
  it("gives two blocks two times", () => {
    expect(findAnother({ blocks: [block("a", at(10), at(11)), block("b", at(11), at(12))], fixed: [fixed("Workshop", at(10), at(12))], now: at(9, 30) }).map((p) => said(p.to))).toEqual(["12:00-13:00", "13:00-14:00"]);
  });
});

it("gives the longest the first choice when that finds room for more of them today", () => {
  const found = findAnother({ blocks: [block("a", at(13, 15), at(14)), block("b", at(14), at(15, 30))], now: at(10, 20),
    fixed: [fixed("x", at(10), at(12, 45)), fixed("Supplier call", at(13, 30), at(14, 15)), fixed("Dentist", at(15, 45), at(18))] });
  expect(found.map((p) => `${p.block.id} ${said(p.to)}`)).toEqual(["a 12:45-13:30", "b 14:15-15:45"]);
});

it("finds the next open time from tomorrow, over the weekend too", () => {
  const fri = (h: number, m = 0) => at(h, m, 9), mon = (h: number) => at(h, 0, 12);
  const found = fromTomorrow({ blocks: [block("a", fri(16), fri(17)), block("long", fri(10), fri(16))], busy: [{ start: mon(8), end: mon(9) }], held: [], now: fri(17) });
  expect(found.get("a")).toEqual({ start: mon(9), end: mon(10) });
  // Longer than a day holds of task time: there is no other time to offer.
  expect(found.has("long")).toBe(false);
  expect(moves(block("a", 1, 2), { start: 1, end: 2 })).toBe(false);
  expect(moves(block("a", 1, 2), null)).toBe(false);
});

describe("when the plan no longer holds", () => {
  const a = block("a", at(10), at(11), { title: "Budget sheet" }), b = block("b", at(11), at(12), { title: "Slides" });
  const session = (o: object = {}, answer: object = {}) => ({ status: "active", remainingSeconds: 1200, session: { title: "Budget sheet", linkedTaskId: "t1", status: "active", startedAt: new Date(at(10, 20)).toISOString(), endsAt: new Date(at(11, 20)).toISOString(), ...o }, ...answer });
  const tasks = (x: Mine) => (x.id === "a" ? ["t1"] : ["t2"]);

  it("says so once a block for a task lies over something else, and not for the person's other events", () => {
    const review = fixed("Design review", at(10, 30), at(11, 30));
    expect(overlapped([a, b, block("dentist", at(10), at(11), { kind: "own" })], [review], at(9)).map((o) => [o.block.id, o.with.title])).toEqual([["a", "Design review"], ["b", "Design review"]]);
    expect(overlapped([a, b], [review], at(11, 40))).toEqual([]);
    expect(overlapped([a], [fixed("Next", at(11), at(12))], at(9))).toEqual([]);
  });
  it("reads what Focus answers strictly, and a paused block as ending later", () => {
    expect(readRunning(session(), at(11))).toEqual({ title: "Budget sheet", task: "t1", start: at(10, 20), until: at(11, 20) });
    expect(readRunning(session({ remainingMs: 25 * MINUTE }, { status: "paused" }), at(11, 5))?.until).toBe(at(11, 30));
    for (const no of [null, {}, session({}, { status: "idle" }), session({ endsAt: "soon" }), session({ title: 3 }), session({ endsAt: new Date(at(10)).toISOString() })]) expect(readRunning(no, at(11))).toBeNull();
  });
  it("knows which block Focus is on by its task, else by its name", () => {
    const r = readRunning(session(), at(11));
    if (!r) throw new Error("no session");
    expect(blockOfRunning([a, b], tasks, r)?.id).toBe("a");
    expect(blockOfRunning([a, b], () => [], { title: " slides ", start: at(11), until: at(11, 30) })?.id).toBe("b");
    expect(blockOfRunning([a, b], tasks, { ...r, task: "t9" })).toBeUndefined();
  });
  it("offers the smallest step that is enough, and nothing while there is still room", () => {
    const r = { title: "Budget sheet", start: at(10, 20), until: at(11, 20) };
    expect(overrun([a, b], a, r, at(10, 50))).toMatchObject({ block: { id: "a" }, next: { id: "b" }, later: 30 });
    expect(overrun([a, b], a, { ...r, until: at(11, 10) }, at(10, 50))?.later).toBe(15);
    expect(overrun([a, block("c", at(11, 30), at(12))], a, r, at(10, 50))).toBeNull();
    expect(overrun([a, b], a, { ...r, until: at(11) }, at(10, 50))).toBeNull();
    // On something that was not planned, into the first block that was.
    expect(overrun([b], undefined, { title: "Email", start: at(10, 30), until: at(11, 10) }, at(11, 2))).toMatchObject({ block: undefined, next: { id: "b" }, later: 15 });
  });
  it("stays quiet for the rest of the day about what was dismissed, and about nothing else", () => {
    const [one] = overlapped([a], [fixed("m", at(10, 30), at(11))], at(9)), [moved] = overlapped([a], [fixed("m", at(10), at(11))], at(9));
    const late = overrun([a, b], a, { title: "x", start: at(10), until: at(11, 20) }, at(10, 50));
    if (!one || !moved || !late) throw new Error("nothing found");
    const q = withQuiet(withQuiet(readQuiet(undefined, at(9)), [overlapKey(one)]), [overrunKey(late)]);
    expect(readQuiet(JSON.parse(JSON.stringify(q)), at(17)).keys).toEqual([overlapKey(one), overrunKey(late)]);
    expect(q.keys).not.toContain(overlapKey(moved));
    expect(readQuiet(q, at(9, 0, 8)).keys).toEqual([]);
    expect(readQuiet({ day: "2024-02-07", keys: "no" }, at(9)).keys).toEqual([]);
  });
});
