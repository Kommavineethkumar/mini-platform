import { describe, expect, it } from "vitest";
import {
  THINGS_SHOWN, blockId, blocksOf, boardThings, freeIn, isLate, layOut, nextPlanDay, notesThings, planEvent, roomsOf, shifted, suggest, takenBy, thingsFor, whySaid,
  withLength, withThing, without, type Layout, type Thing,
} from "../src/planDay";
import { MINUTE, addDays, dayKey, expandEvents, startOfDay, type ScheduleEvent, type Span, type Stored } from "../src/model";
import { freeLeft } from "../src/lengths";

// Wednesday 7 February 2024.
const on = (h: number, m = 0, d = 7) => new Date(2024, 1, d, h, m).getTime();
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const DAY = on(0), KEY = "2024-02-07";
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const span = (a: number, b: number): Span => ({ start: a, end: b });
const clockOf = (ts: number) => { const d = new Date(ts); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const thing = (key: string, o: Partial<Thing> = {}): Thing => ({ key, source: "board", id: key, title: key, why: "day", due: KEY, minutes: 45, open: { app: "dev.mini.teamboard", view: "main", params: { task: key } }, ...o });
const lands = (list: readonly Thing[], l: Layout, rooms: ReturnType<typeof roomsOf>) => layOut(list, l, rooms).placed.map((p) => `${p.thing.key} ${clockOf(p.start)}-${clockOf(p.end)}`);
const stored = (id: string, o: Partial<ScheduleEvent>, isPrivate = false): Stored => ({ id, value: { title: id, kind: "meeting", start: on(9), end: on(10), host: me, attendees: [], ...o }, private: isPrivate, readOnly: false });

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const board = (tasks: object[], more: object = {}) => ({ board: { columns, ...more }, tasks });
const task = (id: string, o: object = {}) => ({ id, title: id, columnId: "todo", column: "To do", assignee: "Rico", due: null, ...o });

describe("what there is to plan", () => {
  it("takes tasks past their date, due that day or under way, and leaves the rest of the board alone", () => {
    const out = boardThings(board([
      task("late", { due: "2024-02-02" }), task("today", { due: KEY }), task("at3", { due: `${KEY}T15:00` }), task("going", { columnId: "doing", column: "Doing" }),
      task("goingLater", { columnId: "doing", column: "Doing", due: "2024-02-20" }), task("next week", { due: "2024-02-14" }), task("someday"),
      task("finished", { columnId: "done", column: "Done", due: "2024-02-01" }),
    ]), KEY, false);
    expect(out?.map((t) => `${t.id} ${t.why}`)).toEqual(["late overdue", "today day", "at3 timed", "going going", "goingLater going"]);
    expect(out?.[2]?.at).toBe(15 * 60);
  });

  it("does not call work begun that waits in a planned column, whatever its place", () => {
    const wide = { columns: [{ id: "b", name: "Backlog" }, { id: "t", name: "To do" }, { id: "d", name: "Building" }, { id: "z", name: "Shipped" }] };
    const out = boardThings({ board: wide, tasks: [task("a", { columnId: "t", column: "To do" }), task("b", { columnId: "d", column: "Building" }), task("c", { columnId: "z", column: "Shipped" })] }, KEY, false);
    expect(out?.map((t) => t.id)).toEqual(["b"]);
  });

  it("leaves a bot's cards on a personal board to the bot", () => {
    const tasks = [task("mine", { due: KEY, assignee: null }), task("bots", { due: KEY, assignee: "bot:u1/helper" }), task("agents", { due: KEY, assignee: "agent:Tidy" })];
    expect(boardThings(board(tasks), KEY, true)?.map((t) => t.id)).toEqual(["mine"]);
  });

  it("cannot be read from an answer of another shape", () => {
    expect(boardThings({ nope: 1 }, KEY, false)).toBeNull();
    expect(notesThings({ nope: 1 }, KEY)).toBeNull();
  });

  it("takes to-dos of the last two weeks from Notes, and names them by their words, not their line", () => {
    const todo = (line: number, text: string, due: string) => ({ id: `n1:${line}`, noteId: "n1", note: "Trip", text, due, open: `${line}:${text}` });
    const a = notesThings({ todos: [todo(3, "Book the van", KEY), todo(4, "Old one", "2023-06-01"), todo(5, "Tomorrow", "2024-02-08")] }, KEY);
    const b = notesThings({ todos: [todo(9, "Book the van", KEY)] }, KEY);
    expect(a?.map((t) => t.title)).toEqual(["Book the van"]);
    expect(b?.[0]?.key).toBe(a?.[0]?.key);
    expect(a?.[0]?.minutes).toBe(15);
  });

  const answers = { board: board([task("a", { due: KEY }), task("moved", { due: "2024-03-01" })]), notes: undefined, day: KEY, personal: false, now: on(13) };
  it("leaves out what is on the calendar still to come, and brings back what was planned, passed and is still open", () => {
    const ahead = thingsFor({ ...answers, before: [{ key: "board:a", day: KEY, minutes: 45, block: span(on(15), on(15, 45)) }] });
    expect(ahead).toEqual([]);
    const passed = thingsFor({ ...answers, before: [
      { key: "board:a", day: KEY, minutes: 90, block: span(on(9), on(10, 30)) }, { key: "board:moved", day: "2024-02-06", minutes: 30, block: span(on(9, 0, 6), on(9, 30, 6)) },
      { key: "board:gone", day: "2024-02-06", minutes: 30, block: span(on(9, 0, 6), on(9, 30, 6)) },
    ] });
    expect(passed.map((t) => [t.id, t.minutes, t.carried])).toEqual([["a", 90, KEY], ["moved", 30, "2024-02-06"]]);
    expect(whySaid(must(passed[0]), on(13), true)).toBe("Planned earlier today, still open");
    expect(whySaid(must(passed[1]), on(13), true)).toBe("Planned yesterday, still open");
  });
  it("offers a thing again when its block was deleted", () => {
    expect(thingsFor({ ...answers, before: [{ key: "board:a", day: KEY, minutes: 45 }] }).map((t) => [t.id, t.carried])).toEqual([["a", undefined]]);
  });
  it("leaves out a task with time set aside for it from Board or the River", () => {
    expect(thingsFor({ ...answers, before: [], booked: new Set(["a"]) })).toEqual([]);
    const both = { key: "board:a", day: KEY, minutes: 45, block: span(on(9), on(9, 45)) };
    expect(thingsFor({ ...answers, before: [both], booked: new Set(["a"]) }), "planned again after a first block passed").toEqual([]);
  });
  it("puts what is due at a time first, then past its date, due today, and under way", () => {
    const all = board([task("g", { columnId: "doing" }), task("d", { due: KEY }), task("o2", { due: "2024-02-05" }), task("t", { due: `${KEY}T16:00` }), task("o1", { due: "2024-02-01" })]);
    expect(thingsFor({ ...answers, board: all, before: [] }).map((t) => t.id)).toEqual(["t", "o1", "o2", "d", "g"]);
  });
});

describe("the time there is", () => {
  it("counts from the next quarter hour, and leaves a moment after a meeting", () => {
    const rooms = roomsOf([span(on(10), on(11)), span(on(12), on(12, 50))], DAY, on(8, 7));
    expect(rooms.map((r) => `${clockOf(r.first)}-${clockOf(r.end)}`)).toEqual(["8:15-10:00", "11:15-12:00", "13:00-18:00"]);
  });
  it("plans a Saturday when that is the day asked for", () => {
    const sat = new Date(2024, 1, 10).getTime();
    expect(freeIn(roomsOf([], sat, sat))).toBe(600 * MINUTE);
  });
  it("has none in overlapping meetings that cover the day, nor once it is over", () => {
    expect(roomsOf([span(on(7), on(13)), span(on(12), on(19))], DAY, on(6))).toEqual([]);
    expect(roomsOf([], DAY, on(18))).toEqual([]);
    expect(roomsOf([], DAY, on(17, 50))).toEqual([]);
  });
  it("goes by the events this person is on, a repeating one included, and not by a note about the whole day", () => {
    const events = [
      stored("daily", { start: on(9, 0, 5), end: on(9, 30, 5), repeat: "weekdays" }),
      stored("theirs", { host: asha, start: on(11), end: on(12) }),
      stored("with me", { host: asha, attendees: [me], start: on(14), end: on(15) }),
      stored("birthday", { start: DAY, end: addDays(DAY, 1) }),
      stored("conference", { start: on(16, 0, 7), end: on(12, 0, 9) }),
    ];
    const all = expandEvents(events, { start: DAY, end: addDays(DAY, 1) });
    expect(takenBy(all, me).map((o) => o.eventId).sort()).toEqual(["conference", "daily", "with me"]);
    expect(takenBy(all, null)).toHaveLength(4);
  });
  it("does not count a meeting this person is not coming to", () => {
    const all = expandEvents([stored("no", { host: asha, attendees: [me] }), stored("yes", { host: asha, attendees: [me] })], { start: DAY, end: addDays(DAY, 1) });
    expect(takenBy(all, me, (o) => o.eventId === "no").map((o) => o.eventId)).toEqual(["yes"]);
  });
  it("skips the weekend for the next day to plan", () => {
    expect(dayKey(nextPlanDay(on(0, 0, 7)))).toBe("2024-02-08");
    expect(dayKey(nextPlanDay(on(0, 0, 9)))).toBe("2024-02-12");
    expect(dayKey(nextPlanDay(on(0, 0, 10)))).toBe("2024-02-12");
  });
});

describe("the plan it starts from", () => {
  it("lays things around the meetings with gaps, and keeps time open", () => {
    const rooms = roomsOf([span(on(9), on(10)), span(on(13), on(14))], DAY, on(8));
    const list = [thing("a", { why: "overdue" }), thing("b"), thing("c", { why: "going", minutes: 60 })];
    const l = suggest(list, rooms);
    expect(lands(list, l, rooms)).toEqual(["a 8:00-8:45", "b 10:15-11:00", "c 14:15-15:15"]);
  });
  it("never uses more than three quarters of the free time, nor five hours of an open day", () => {
    for (const [taken, now] of [[[], on(8)], [[span(on(8), on(15))], on(8)], [[span(on(9), on(16))], on(8)], [[], on(16, 40)]] as [Span[], number][]) {
      const rooms = roomsOf(taken, DAY, now);
      const list = Array.from({ length: 20 }, (_, i) => thing(`t${i}`));
      const laid = layOut(list, suggest(list, rooms), rooms);
      const used = laid.placed.reduce((s, p) => s + p.minutes, 0);
      expect(laid.over).toEqual([]);
      expect(used).toBeGreaterThan(0);
      expect(used).toBeLessThanOrEqual(Math.min(300, Math.max(45, (freeIn(rooms) / MINUTE) * 0.8)));
    }
  });
  it("ends what is due at a time before it, even when that part of the day is not the first choice", () => {
    const rooms = roomsOf([span(on(10), on(12))], DAY, on(8));
    const list = [thing("t", { why: "timed", at: 9 * 60 + 30 }), thing("x", { why: "going", minutes: 120 })];
    const laid = layOut(list, suggest(list, rooms), rooms);
    expect(clockOf(must(laid.placed[0]).start)).toBe("8:00");
    expect(laid.placed.some(isLate)).toBe(false);
  });
  it("still plans something whose time has passed, and says so", () => {
    const rooms = roomsOf([], DAY, on(14));
    const list = [thing("t", { why: "timed", at: 13 * 60 })];
    const laid = layOut(list, suggest(list, rooms), rooms);
    expect(laid.placed).toHaveLength(1);
    expect(isLate(must(laid.placed[0]))).toBe(true);
  });
  it("gives a long thing the time there is when no part of the day holds it whole", () => {
    const rooms = roomsOf([span(on(8), on(12, 45)), span(on(13, 45), on(17))], DAY, on(8));
    const list = [thing("big", { minutes: 120 }), thing("next", { minutes: 30 })];
    const l = suggest(list, rooms);
    expect(lands(list, l, rooms)).toEqual(["big 13:00-13:45", "next 17:15-17:45"]);
    const three = [...list, thing("last", { minutes: 90 })];
    expect(withThing(three, l, rooms, "last")).toBeNull();
    const less = without(l, "next");
    expect(lands(three, must(withThing(three, less, rooms, "last")), rooms)).toEqual(["big 13:00-13:45", "last 17:15-18:00"]);
  });
  it("leaves a long thing for another day rather than cut it when other things have the place", () => {
    const rooms = roomsOf([span(on(9, 30), on(10)), span(on(11), on(18))], DAY, on(8));
    const l = suggest([thing("first", { minutes: 90 }), thing("long", { minutes: 90, why: "going" })], rooms);
    expect(l).toEqual({ order: ["first"], minutes: {}, from: {} });
  });
  it("puts quick to-dos into one block, in the short part of the day", () => {
    const rooms = roomsOf([span(on(9), on(10))], DAY, on(8));
    const q = (k: string) => thing(k, { source: "notes", minutes: 15 });
    const list = [thing("big", { minutes: 90 }), q("one"), q("two"), q("three")];
    const placed = layOut(list, suggest(list, rooms), rooms).placed;
    const blocks = blocksOf(placed);
    expect(blocks.map((b) => `${b.title} ${clockOf(b.start)}-${clockOf(b.end)}`)).toEqual(["3 quick things 8:00-8:45", "big 10:15-11:45"]);
    expect(planEvent(must(blocks[0]), me)).toMatchObject({ attendees: [], host: me, notes: "- one\n- two\n- three" });
  });
  it("lands where it says, and never on a meeting, for many days", () => {
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let run = 0; run < 400; run++) {
      const day = addDays(DAY, rand(360));
      const taken = Array.from({ length: rand(6) }, () => { const a = new Date(day).setHours(7 + rand(11), rand(12) * 5, 0, 0); return span(a, a + (10 + rand(150)) * MINUTE); });
      const now = new Date(day).setHours(6 + rand(12), rand(60), 0, 0);
      const rooms = roomsOf(taken, day, now);
      const list = Array.from({ length: rand(9) }, (_, i) => thing(`t${i}`, { minutes: must([15, 30, 45, 60, 90, 120][rand(6)]), ...(rand(4) === 0 ? { why: "timed" as const, at: 60 * (9 + rand(8)) } : {}) }));
      let l = suggest(list, rooms);
      for (let step = 0; step < 4 && l.order.length > 0; step++) {
        const key = must(l.order[rand(l.order.length)]);
        l = [shifted(list, l, rooms, key, "earlier"), shifted(list, l, rooms, key, "later"), withLength(list, l, rooms, key, must([30, 90][rand(2)])), without(l, key)][rand(4)] ?? l;
      }
      const placed = layOut(list, l, rooms).placed;
      expect(freeIn(rooms)).toBeLessThanOrEqual(freeLeft(taken, day, now));
      placed.forEach((p, i) => {
        expect(p.start).toBeGreaterThanOrEqual(Math.max(now, new Date(day).setHours(8, 0, 0, 0)));
        expect(p.end).toBeLessThanOrEqual(new Date(day).setHours(18, 0, 0, 0));
        expect(new Date(p.start).getMinutes() % 15).toBe(0);
        for (const t of taken) expect(p.start < t.end && p.end > t.start).toBe(false);
        if (i > 0) expect(p.start).toBeGreaterThanOrEqual(must(placed[i - 1]).end);
      });
    }
  });
  it("starts at eight on the days the clocks change", () => {
    for (let d = 0; d < 366; d++) {
      const day = addDays(new Date(2024, 0, 1).getTime(), d);
      const list = [thing("a")], rooms = roomsOf([], day, day);
      expect(clockOf(must(layOut(list, suggest(list, rooms), rooms).placed[0]).start)).toBe("8:00");
      expect(startOfDay(must(rooms[0]).end)).toBe(day);
    }
  });
});

describe("what the person changes", () => {
  const rooms = roomsOf([span(on(10), on(13))], DAY, on(8));
  const list = [thing("a"), thing("b"), thing("c")];
  const l: Layout = { order: ["a", "b", "c"], minutes: {}, from: {} };
  it("closes up behind a thing that is left out, and finds room for one that is ticked", () => {
    expect(lands(list, l, rooms)).toEqual(["a 8:00-8:45", "b 9:00-9:45", "c 13:15-14:00"]);
    const less = without(l, "a");
    expect(lands(list, less, rooms)).toEqual(["b 8:00-8:45", "c 9:00-9:45"]);
    expect(lands(list, must(withThing(list, less, rooms, "a")), rooms)).toEqual(["b 8:00-8:45", "c 9:00-9:45", "a 13:15-14:00"]);
  });
  it("says there is no room when there is none, and changes nothing", () => {
    const small = roomsOf([span(on(9), on(18))], DAY, on(8));
    expect(withThing(list, { ...l, order: ["a"] }, small, "b")).toBeNull();
  });
  it("keeps a thing that no longer fits, for when there is room again", () => {
    const small = roomsOf([span(on(10), on(18))], DAY, on(8));
    const long = withLength(list, { ...l, order: ["a", "b"] }, small, "a", 90);
    expect(layOut(list, long, small).over.map((t) => t.key)).toEqual(["b"]);
    expect(layOut(list, withLength(list, long, small, "a", 45), small).over).toEqual([]);
  });
  it("lets a thing that got longer go further on rather than push others off the day or to another time", () => {
    const day = roomsOf([span(on(9, 30), on(10)), span(on(11), on(15))], DAY, on(8, 20));
    const some = [thing("quote"), thing("one", { minutes: 15 }), thing("two", { minutes: 15 }), thing("three", { minutes: 15 }), thing("page", { minutes: 60 })];
    const was = suggest(some, day);
    expect(lands(some, was, day)).toEqual(["quote 8:30-9:15", "one 10:15-10:30", "two 10:30-10:45", "three 10:45-11:00", "page 15:15-16:15"]);
    expect(lands(some, withLength(some, was, day, "quote", 60), day)[0], "it stays where it is when that costs nothing").toBe("quote 8:30-9:30");
    const long = withLength(some, was, day, "quote", 90);
    expect(lands(some, long, day)).toEqual(["one 10:15-10:30", "two 10:30-10:45", "three 10:45-11:00", "page 15:15-16:15", "quote 16:30-18:00"]);
  });
  it("moves a thing by half an hour through open time, then past its neighbour", () => {
    const late = must(shifted(list, l, rooms, "c", "later"));
    expect(lands(list, late, rooms)[2]).toBe("c 13:45-14:30");
    expect(lands(list, must(shifted(list, late, rooms, "c", "earlier")), rooms)[2]).toBe("c 13:15-14:00");
    expect(lands(list, must(shifted(list, l, rooms, "b", "earlier")), rooms)).toEqual(["b 8:00-8:45", "a 9:00-9:45", "c 13:15-14:00"]);
    expect(lands(list, must(shifted(list, l, rooms, "c", "earlier")), rooms)).toEqual(["a 8:00-8:45", "c 9:00-9:45", "b 13:15-14:00"]);
    expect(shifted(list, l, rooms, "a", "earlier")).toBeNull();
  });
  it("comes to an end both ways: every press moves it, until it cannot go further", () => {
    for (const way of ["earlier", "later"] as const) for (const key of ["a", "b", "c"]) {
      const startIn = (x: Layout) => must(layOut(list, x, rooms).placed.find((p) => p.thing.key === key)).start;
      let start = startIn(l), presses = 0;
      for (let at = shifted(list, l, rooms, key, way); at; at = shifted(list, at, rooms, key, way)) {
        expect(layOut(list, at, rooms).over).toEqual([]);
        const s = startIn(at);
        expect(way === "later" ? s > start : s < start).toBe(true);
        start = s;
        expect(++presses).toBeLessThan(40);
      }
      expect(clockOf(start)).toBe(way === "earlier" ? "8:00" : "17:15");
    }
  });
  it("does not join more than four quick things, nor a quick one to a long one", () => {
    const five = ["1", "2", "3", "4", "5"].map((k) => thing(k, { minutes: 15 }));
    const all = [...five, thing("long")];
    const blocks = blocksOf(layOut(all, { ...l, order: all.map((t) => t.key) }, roomsOf([], DAY, on(8))).placed);
    expect(blocks.map((b) => b.parts.length)).toEqual([4, 1, 1]);
  });
});

it("gives one thing one id a day, and another when that one is taken", () => {
  const id = blockId(KEY, "board:a", () => false);
  expect(blockId(KEY, "board:a", () => false)).toBe(id);
  expect(blockId(KEY, "board:b", () => false)).not.toBe(id);
  expect(blockId("2024-02-08", "board:a", () => false)).not.toBe(id);
  expect(blockId(KEY, "board:a", (x) => x === id)).toBe(`${id}-2`);
  expect(id).toMatch(/^plan-2024-02-07-[a-z0-9]+$/);
  expect(THINGS_SHOWN).toBeGreaterThan(5);
});
