// "Plans that move with the day" (Labs): what became of the time set aside, and where it could go.
import { describe, expect, it } from "vitest";
import { FOCUS_NOTE, FOCUS_TITLE } from "../src/holdFocus";
import { MINUTE, expandEvents, addDays, startOfDay, type ScheduleEvent, type Span, type Stored } from "../src/model";
import { aroundOf, dayIsEnding, laterDay, missedPress, missedSaid, missedToday, otherTimes, ownBlocks, parseLeft, whereSaid, withLeft } from "../src/planShift";
import { blocksOf, type BoardTask } from "../src/taskBlocks";

// February 2024: the 5th is a Monday.
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const ev = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: 0, end: 1, host: me, attendees: [], ...o });
const block = (id: string, start: number, minutes = 60, o: Partial<Stored> = {}, v: Partial<ScheduleEvent> = {}): Stored =>
  ({ id, private: true, readOnly: false, value: ev({ title: `Work ${id}`, kind: "build", start, end: start + minutes * MINUTE, about: { app: "dev.mini.teamboard", task: id, title: `Work ${id}` }, ...v }), ...o });
const focus = (id: string, start: number, minutes = 120): Stored => ({ id, private: true, readOnly: false, value: ev({ title: FOCUS_TITLE, notes: FOCUS_NOTE, start, end: start + minutes * MINUTE }) });
const meeting = (id: string, start: number, end: number, v: Partial<ScheduleEvent> = {}, o: Partial<Stored> = {}): Stored => ({ id, private: false, readOnly: false, value: ev({ title: id, host: asha, attendees: [me], start, end, ...v }), ...o });
const taken = (stored: Stored[], now: number) => expandEvents(stored, { start: startOfDay(now), end: addDays(startOfDay(now), 60) });
const task = (id: string, o: Partial<BoardTask> = {}): BoardTask => ({ id, title: `Work ${id}`, column: "To do", done: false, mine: true, ...o });
const when = (s: Span | null | undefined) => (s ? `${new Date(s.start).getDate()} ${new Date(s.start).getHours()}:${String(new Date(s.start).getMinutes()).padStart(2, "0")}` : null);
/** Everything at once, as the screen puts it together. */
const see = (stored: Stored[], now: number) => ({ blocks: ownBlocks(stored, false), all: taken(stored, now) });

describe("the person's own blocks", () => {
  it("are time for a Board task and held focus time, and never another event, a shared one, one that repeats or one they cannot change", () => {
    const stored = [
      block("a", at(5, 10)), focus("f", at(5, 14)),
      { ...block("shared", at(5, 11)), private: false }, block("weekly", at(5, 12), 60, {}, { repeat: "weekly" }), block("locked", at(5, 13), 60, { readOnly: true }),
      { id: "dentist", private: true, readOnly: false, value: ev({ title: "Dentist", start: at(5, 15), end: at(5, 16) }) },
      { ...focus("renamed", at(5, 16)), value: ev({ title: "Focus on tax", notes: FOCUS_NOTE, start: at(5, 16), end: at(5, 17) }) },
    ];
    expect(ownBlocks(stored, false).map((b) => b.id)).toEqual(["a", "f"]);
    // A schedule of this person's alone keeps its blocks in the one room there is.
    expect(ownBlocks(stored, true).map((b) => b.id)).toEqual(["a", "shared", "f"]);
  });
});

describe("the end of the day", () => {
  it("is the last working hour and what comes after it", () => {
    expect([at(5, 16, 59), at(5, 17), at(5, 21)].map((t) => dayIsEnding(t))).toEqual([false, true, true]);
  });
  it("brings up today's blocks that passed with their tasks open, and gives them the next working day", () => {
    const tasks = [task("a"), task("b"), task("done", { done: true }), task("again"), task("old")];
    const stored = [block("a", at(9, 9)), block("b", at(9, 11)), block("done", at(9, 13)), block("again", at(9, 14)), { ...block("more", at(12, 14)), value: { ...block("again", at(12, 14)).value } }, block("old", at(8, 9))];
    const now = at(9, 17, 5), s = see(stored, now);
    const list = missedToday(s.blocks, tasks, blocksOf(stored, false, startOfDay(now)), now);
    expect(list.map((b) => b.id)).toEqual(["a", "b"]);
    const moves = laterDay(list, aroundOf(list, s.blocks, s.all, now));
    expect(moves.map((m) => when(m.to))).toEqual(["12 8:00", "12 9:15"]);
    expect(missedSaid(list)).toBe("2 things did not happen today.");
    expect(missedSaid(list.slice(0, 1))).toBe("“Work a” did not happen today.");
    expect(missedPress(moves, now)).toBe("Move to Monday");
    expect(missedPress(moves, at(11, 17))).toBe("Move to tomorrow");
    // Another time for one of them is never its own, a meeting, or right beside another block.
    const [a] = list, around = aroundOf(a ? [a] : [], s.blocks, s.all, now);
    const others = otherTimes({ at: a?.value ?? { start: 0, end: 0 }, busy: around.busy, blocks: around.blocks, from: startOfDay(now), now });
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((o) => o.start >= now && o.end - o.start === 60 * MINUTE)).toBe(true);
  });
});

it("a shared block for quick to-dos is moved for what is left of it, and is done when all of them are", () => {
  const about = { app: "dev.mini.notes", task: "n1", title: "Call Sam", also: [{ task: "n1", title: "Buy stamps" }, { task: "n2", title: "Post it" }] };
  const quick = block("q", at(5, 9), 45, {}, { title: "3 quick things", about });
  const keys = ownBlocks([quick], false)[0]?.of.map((t) => t.key) ?? [];
  expect(keys).toHaveLength(3);
  const todo = (i: number, done: boolean) => task(keys[i] ?? "", { done, title: "x" });
  const now = at(5, 17, 5), missed = (tasks: BoardTask[]) => missedToday(ownBlocks([quick], false), tasks, blocksOf([quick], false, startOfDay(now)), now);
  expect(missed([todo(0, false), todo(1, true), todo(2, false)]).map((b) => [b.value.title, (b.value.end - b.value.start) / MINUTE, b.of.length])).toEqual([["2 quick things", 30, 2]]);
  expect(missed([todo(0, true), todo(1, true), todo(2, true)])).toEqual([]);
});

it("what was left as it is is remembered once, newest last, and anything else that is there is left out", () => {
  expect(withLeft(withLeft([], ["x", "y"]), ["x"])).toEqual(["y", "x"]);
  expect(parseLeft([1, "x", null])).toEqual(["x"]);
  expect(parseLeft("x")).toEqual([]);
});

it("says where a block would go in the fewest words that are true", () => {
  const from = { start: at(5, 13), end: at(5, 14) }, to = (d: number, h: number) => ({ start: at(d, h), end: at(d, h + 1) });
  expect([to(5, 15), to(6, 9), to(8, 9), to(20, 9)].map((s) => whereSaid(s, from, at(5, 9), true))).toEqual(["3 PM", "tomorrow, 9 AM", "Thu, 9 AM", "Tue, Feb 20, 9 AM"]);
  expect(whereSaid(to(8, 15), to(8, 9), at(5, 9), false)).toBe("15:00");
});
