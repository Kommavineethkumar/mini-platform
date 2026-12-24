// A meeting that landed on time set aside: what counts as one, where the time could go, and the words.
import { describe, expect, it } from "vitest";
import { FOCUS_NOTE, FOCUS_TITLE } from "../src/holdFocus";
import { LEFT, isAllDay, isPlanned, landed, landedSaid, lookRange, moveLabel, movedAllSaid, movesFor, noTimeSaid, pairsIn, placeRange, plain, readKnown, withKnown, type Pair } from "../src/landedOn";
import { MINUTE, addDays, expandEvents, startOfDay, type Occurrence, type ScheduleEvent, type Stored } from "../src/model";
import { COMMON, type WorkHours } from "../src/workHours";

// Wednesday 7 February 2024.
const at = (d: number, h = 0, m = 0, month = 1) => new Date(2024, month, d, h, m).getTime();
const now = at(7, 9, 5);
const week = { start: at(5), end: at(12) };
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const about = (task = "t1", title = "Write the launch post") => ({ app: "dev.mini.teamboard", task, title });
const event = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Design review", kind: "meeting", start: at(7, 14), end: at(7, 15), host: asha, attendees: [me], ...o });
const team = (id: string, o: Partial<ScheduleEvent> = {}): Stored => ({ id, value: event(o), private: false, readOnly: false });
const plan = (id: string, o: Partial<ScheduleEvent> = {}): Stored =>
  ({ id, value: event({ title: "Write the launch post", kind: "build", host: me, attendees: [], about: about(), ...o }), private: true, readOnly: false });
const pairs = (stored: Stored[], o: { now?: number; allMine?: boolean; week?: typeof week } = {}): Pair[] =>
  pairsIn({ stored, allMine: o.allMine ?? false, me, now: o.now ?? now, range: lookRange(o.week ?? week, o.now ?? now) });
const names = (p: Pair[]) => p.map((x) => `${x.meeting.eventId} on ${x.block.eventId}`);
const moves = (stored: Stored[], o: { now?: number; due?: number | null; allMine?: boolean; week?: typeof week; hours?: WorkHours } = {}) => {
  const t = o.now ?? now, found = pairs(stored, o);
  return movesFor(found, { taken: expandEvents(stored, placeRange(found, t)), now: t, due: () => o.due ?? null, hours: o.hours });
};
const stamps = (times: Record<string, number>) => (o: Occurrence) => times[o.eventId] ?? 0;

describe("what landed on what", () => {
  it("is an event the person hosts or is asked to, over time set aside for a task or held for focus", () => {
    const focus = plan("f", { title: FOCUS_TITLE, notes: FOCUS_NOTE, start: at(8, 10), end: at(8, 12) });
    delete focus.value.about;
    expect(names(pairs([
      plan("p"), team("r"), focus, team("mine", { host: me, attendees: [], start: at(8, 11), end: at(8, 11, 30) }),
      team("not-theirs", { attendees: [] }), team("beside", { start: at(7, 15), end: at(7, 16) }), plan("other-task", { about: about("t2") }),
    ]))).toEqual(["r on other-task", "r on p", "mine on f"]);
  });
  it("is never an ordinary Only me event that is landed on, and never said of a shared one", () => {
    const { about: _, ...plain } = plan("x").value;
    expect(pairs([{ ...plan("x"), value: plain }, team("r")])).toEqual([]);
    expect(isPlanned({ value: plan("p").value, private: false }, false)).toBe(false);
    expect(isPlanned({ value: plan("p").value, private: false }, true)).toBe(true);
  });
  it("leaves out whole days and anything as long as one", () => {
    expect(pairs([plan("p"), team("trip", { start: at(7), end: at(8) }), team("long", { start: at(6, 9), end: at(8, 17) })])).toEqual([]);
    // Midnight to midnight is 23 hours on Sunday 10 March and 25 on Sunday 3 November (where the clocks change).
    expect(isAllDay({ start: at(10, 0, 0, 2), end: at(11, 0, 0, 2) })).toBe(true);
    expect(isAllDay({ start: at(3, 0, 0, 10), end: at(4, 0, 0, 10) })).toBe(true);
  });
  it("leaves out time that has begun or passed", () => {
    expect(names(pairs([plan("p"), team("r")], { now: at(7, 13, 59) }))).toEqual(["r on p"]);
    expect(pairs([plan("p"), team("r")], { now: at(7, 14) })).toEqual([]);
    expect(pairs([plan("p"), team("r")], { now: at(7, 18) })).toEqual([]);
  });
  it("looks at the week shown, a week ahead from today, and never at a week that has passed", () => {
    const monday = [plan("p", { start: at(12, 9), end: at(12, 10) }), team("r", { start: at(12, 9), end: at(12, 10) })];
    expect(pairs(monday)).toHaveLength(1);
    expect(pairs([plan("p", { start: at(20, 9), end: at(20, 10) }), team("r", { start: at(20, 9), end: at(20, 10) })])).toEqual([]);
    expect(lookRange({ start: at(1), end: at(5) }, now)).toBeNull();
    expect(lookRange({ start: at(19), end: at(26) }, now)).toEqual({ start: at(19), end: at(26) });
  });
});

describe("on purpose or not", () => {
  const both = pairs([plan("p"), team("r")]), key = both[0]?.key ?? "";
  it("speaks of a meeting that changed after the time was set aside, and not of one that was there", () => {
    expect(landed(both, {}, stamps({ p: 100, r: 200 }))).toEqual({ pairs: both, found: { [key]: "landed" } });
    expect(landed(both, {}, stamps({ p: 200, r: 100 })).pairs).toEqual([]);
    expect(landed(both, {}, stamps({ p: 200, r: 200 })).pairs).toEqual([]);
  });
  it("counts as on purpose when it cannot tell", () => {
    expect(landed(both, {}, stamps({ r: 200 })).pairs).toEqual([]);
    expect(landed(both, {}, stamps({ p: 200 })).pairs).toEqual([]);
  });
  it("remembers it, so a later edit of either changes nothing", () => {
    const planned = landed(both, {}, stamps({ p: 200, r: 100 })).found;
    expect(landed(both, planned, stamps({ p: 200, r: 300 }))).toEqual({ pairs: [], found: {} });
    expect(landed(both, { [key]: "landed" }, stamps({ p: 400, r: 300 })).pairs).toEqual(both);
  });
  it("speaks again when a meeting planned over on purpose is moved to another time over it", () => {
    const planned = landed(both, {}, stamps({ p: 200, r: 100 })).found;
    expect(landed(pairs([plan("p"), team("r", { end: at(7, 16) })]), planned, stamps({ p: 200, r: 300 })).pairs).toHaveLength(1);
  });
  it("stays quiet about a pair that was left, until the planned time itself is moved", () => {
    const left = { [key]: LEFT };
    expect(landed(both, left, stamps({ p: 100, r: 200 })).pairs).toEqual([]);
    expect(landed(pairs([plan("p"), team("r", { end: at(7, 16) })]), left, stamps({ p: 100, r: 300 })).pairs).toEqual([]);
    const later = { start: at(8, 14), end: at(8, 15) };
    expect(landed(pairs([plan("p", later), team("r", later)]), left, stamps({ p: 100, r: 300 })).pairs).toHaveLength(1);
  });
  it("is one thing to leave for time that repeats, not one for each date", () => {
    const daily = pairs([plan("p", { repeat: "daily" }), team("r", { repeat: "weekdays" })]);
    expect(daily.map((p) => p.block.day)).toEqual(["2024-02-07", "2024-02-08", "2024-02-09", "2024-02-12", "2024-02-13"]);
    expect(new Set(daily.map((p) => p.key)).size).toBe(1);
  });
  it("keeps what was left through a read and a write, and drops what is not its own", () => {
    expect(withKnown({ a: LEFT, b: "landed" }, { a: "landed", b: LEFT })).toEqual({ a: LEFT, b: LEFT });
    expect(readKnown({ a: LEFT, b: 3, c: "x".repeat(81) })).toEqual({ a: LEFT });
    expect(readKnown("nonsense")).toEqual({});
    expect(Object.keys(withKnown({}, Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`k${i}`, LEFT]))))).toHaveLength(300);
  });
});

describe("where it could go", () => {
  const to = (stored: Stored[], o: Parameters<typeof moves>[1] = {}) => moves(stored, o).map((m) => m.to?.start ?? null);
  it("is later the same day first", () => {
    expect(to([plan("p"), team("r")])).toEqual([at(7, 15)]);
    expect(to([plan("p"), team("r"), team("next", { start: at(7, 15), end: at(7, 15, 20) })])).toEqual([at(7, 15, 30)]);
  });
  it("is as near before it as there is when the rest of the day is taken", () => {
    expect(to([plan("p"), team("r", { end: at(7, 18) })])).toEqual([at(7, 13)]);
  });
  it("is the next working day after that, and a day before when it is due then", () => {
    const full = [plan("p"), team("r", { start: at(7, 9), end: at(7, 18) })];
    expect(to(full)).toEqual([at(8, 8)]);
    const friday = [plan("p", { start: at(9, 14), end: at(9, 15) }), team("r", { start: at(9, 8), end: at(9, 18) })];
    expect(to(friday)).toEqual([at(12, 8)]);
    expect(to(friday, { due: at(10) })).toEqual([at(8, 8)]);
  });
  it("is in the person's own working hours, past their day off", () => {
    const short = { from: 10 * 60, to: 15 * 60 };
    expect(to([plan("p"), team("r")], { hours: { days: COMMON.days.map((d) => d && short), lunch: null } })).toEqual([at(7, 13)]);
    const full = [plan("p"), team("r", { start: at(7, 9), end: at(7, 18) })], late = { from: 11 * 60, to: 18 * 60 };
    expect(to(full, { hours: { days: COMMON.days.map((d, i) => (i === 4 ? null : d && late)), lunch: null } })).toEqual([at(9, 11)]);
  });
  it("is never after the task is due", () => {
    const full = [plan("p"), team("r", { start: at(7, 9), end: at(7, 18) })];
    expect(to(full, { due: at(8) })).toEqual([null]);
    expect(to([plan("p"), team("r")], { due: at(7, 15, 30) })).toEqual([at(7, 13)]);
    // Set aside after its date anyway: there is no "before" left to keep.
    expect(to(full, { due: at(7, 10) })).toEqual([at(8, 8)]);
  });
  it("puts each in a place of its own, never on top of another", () => {
    const two = [plan("p"), plan("q", { start: at(7, 16), end: at(7, 17), about: about("t2") }), team("r"), team("s", { start: at(7, 16), end: at(7, 17) })];
    expect(to(two)).toEqual([at(7, 15), at(7, 17)]);
    const close = [plan("p"), plan("q", { start: at(7, 14, 30), end: at(7, 15, 30), about: about("t2") }), team("r", { end: at(7, 15, 30) })];
    expect(to(close)).toEqual([at(7, 15, 30), at(7, 16, 30)]);
  });
  it("does not go by an all-day event the time already lay under", () => {
    expect(to([plan("p"), team("r"), team("fair", { start: at(7), end: at(8) })])).toEqual([at(7, 15)]);
    expect(to([plan("p"), team("r", { start: at(7, 9), end: at(7, 18) }), team("off", { start: at(8), end: at(9) })])).toEqual([at(9, 8)]);
  });
  it("keeps a block on a weekend on its own day", () => {
    expect(to([plan("p", { start: at(10, 10), end: at(10, 11) }), team("r", { start: at(10, 10), end: at(10, 11) })])).toEqual([at(10, 11)]);
  });
  it("keeps the length and the clock on the days the clocks change", () => {
    for (const [month, day] of [[2, 10], [9, 27], [10, 3], [2, 31]] as const) {
      const sunday = at(day, 0, 0, month), t = addDays(sunday, -2) + 9 * 60 * MINUTE;
      const when = { start: at(day, 9, 0, month), end: at(day, 10, 0, month) };
      const [m] = moves([plan("p", when), team("r", when)], { now: t, week: { start: addDays(sunday, -6), end: addDays(sunday, 1) } });
      expect(m?.to).toEqual({ start: at(day, 10, 0, month), end: at(day, 11, 0, month) });
    }
  });
  it("counts one block with two meetings over it once", () => {
    const [m, ...more] = moves([plan("p", { end: at(7, 16) }), team("r"), team("s", { title: "Budget", start: at(7, 15), end: at(7, 16) })]);
    expect(more).toEqual([]);
    expect(m?.meetings.map((x) => x.eventId)).toEqual(["r", "s"]);
  });
});

describe("the words", () => {
  const said = (stored: Stored[], o: Parameters<typeof moves>[1] & { drawn?: boolean; open?: boolean } = {}) =>
    plain(landedSaid(moves(stored, o), { now, inSight: () => o.drawn ?? true, ...(o.open ? { open: true } : {}) }));
  const label = (stored: Stored[], o: Parameters<typeof moves>[1] = {}) => moveLabel(moves(stored, o), now, true);
  it("name the meeting and what the time was for", () => {
    expect(said([plan("p"), team("r")])).toBe("Design review now covers your time for Write the launch post.");
    expect(said([plan("p"), team("r")], { open: true })).toBe("Design review now covers this time.");
    expect(said([plan("p", { end: at(7, 16) }), team("r")])).toBe("Design review now takes part of your time for Write the launch post.");
    const { about: _, ...held } = plan("f", { title: FOCUS_TITLE, notes: FOCUS_NOTE }).value;
    expect(said([{ ...plan("f"), value: held }, team("r")])).toBe("Design review now covers your focus time.");
    expect(label([plan("p"), team("r")])).toEqual({ label: "Move to 3 PM" });
  });
  it("say the day when it is not in sight, and when the new time is on another", () => {
    const friday = { start: at(9, 14), end: at(9, 15) };
    expect(said([plan("p", friday), team("r", friday)], { drawn: false })).toBe("Design review now covers your time for Write the launch post on Friday.");
    expect(label([plan("p"), team("r", { start: at(7, 9), end: at(7, 18) })])).toEqual({ label: "Move to Thu 8 AM" });
  });
  it("count when there are several", () => {
    const two = [plan("p"), plan("q", { start: at(7, 16), end: at(7, 17), about: about("t2") }), team("r"), team("s", { start: at(7, 16), end: at(7, 17) })];
    expect(said(two)).toBe("2 meetings now cover planned time.");
    expect(label(two)).toEqual({ label: "Move both", title: "To 3 PM and 5 PM" });
    expect(said([plan("p"), plan("q", { about: about("t2") }), team("r")])).toBe("Design review now covers 2 planned times.");
    expect(movedAllSaid([{ from: at(7, 14), to: at(7, 15) }, { from: at(7, 16), to: at(8, 9) }], now, true)).toBe("Moved to 3 PM and Thu 9 AM");
  });
  it("say it when no open time is left", () => {
    const full = [plan("p"), team("r", { start: at(7, 9), end: at(7, 18) })];
    expect(said(full, { due: at(8) })).toBe("Design review now covers your time for Write the launch post. No open time left before it is due today.");
    expect(label(full, { due: at(8) })).toBeNull();
    expect(noTimeSaid({ by: at(10) }, now)).toBe("No open time left before it is due on Friday.");
    expect(noTimeSaid({ by: null }, now)).toBe("No open time in the next 4 weeks.");
    const some = [...full, plan("q", { start: at(9, 9), end: at(9, 10), about: about("t2") }), team("s", { start: at(9, 9), end: at(9, 10) })];
    const found = pairs(some), list = movesFor(found, { taken: expandEvents(some, placeRange(found, now)), now, due: (b) => (b.eventId === "p" ? at(8) : null) });
    expect(plain(landedSaid(list, { now, inSight: () => true }))).toBe("2 meetings now cover planned time. No open time left for 1 of them.");
    expect(moveLabel(list, now, true)?.label).toBe("Move 1 of 2");
  });
  it("cut a very long name", () => {
    expect(said([plan("p"), team("r", { title: "x".repeat(120) })])).toBe(`${"x".repeat(59)}… now covers your time for Write the launch post.`);
  });
});

it("starts from the beginning of today when it reads what is taken", () => {
  expect(placeRange([], now).start).toBe(startOfDay(now));
});
