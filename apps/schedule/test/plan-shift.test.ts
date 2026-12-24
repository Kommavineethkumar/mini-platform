// "Plans that move with the day" (Labs): what became of the time set aside, and where it could go.
import { describe, expect, it } from "vitest";
import { FOCUS_NOTE, FOCUS_TITLE } from "../src/holdFocus";
import { MINUTE, expandEvents, addDays, startOfDay, type ScheduleEvent, type Span, type Stored } from "../src/model";
import {
  aroundOf, coveredBlocks, coveredKey, coveredMark, coveredSaid, dayIsEnding, delaysFor, laterDay, missedPress, missedSaid, missedToday, movesFor, ownBlocks, parseLeft, restOfToday, runLate, runLateSaid,
  toOffer, whereSaid, withLeft, type Covered,
} from "../src/planShift";
import { overlaps } from "../src/freeTime";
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
const tasksOf = (...list: BoardTask[]) => new Map(list.map((t) => [t.id, t]));
const when = (s: Span | null | undefined) => (s ? `${new Date(s.start).getDate()} ${new Date(s.start).getHours()}:${String(new Date(s.start).getMinutes()).padStart(2, "0")}` : null);
/** Everything at once, as the screen puts it together. */
const see = (stored: Stored[], now: number, tasks: BoardTask[] = []) => {
  const blocks = ownBlocks(stored, false), all = taken(stored, now), done = new Set(tasks.filter((t) => t.done).map((t) => t.id));
  const covered = coveredBlocks(blocks, all, now);
  const offers = (writtenAt: (id: string) => number | undefined = () => undefined) => toOffer(covered, { done, now, writtenAt });
  const moves = (list: Covered[] = offers()) => movesFor(list.map((c) => c.block), tasksOf(...tasks), aroundOf(list.map((c) => c.block), blocks, all, now));
  const rest = restOfToday(blocks, missedToday(blocks, tasks, blocksOf(stored, false, startOfDay(now)), now), done, now);
  return { blocks, all, covered, offers, moves, rest, late: (by: Parameters<typeof runLate>[1]) => runLate(rest, by, aroundOf(rest, blocks, all, now)) };
};
const moved = (l: ReturnType<ReturnType<typeof see>["late"]>) => l.moves.map((m) => `${m.block.id} ${when(m.to)}`);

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

describe("an event on a block", () => {
  const now = at(5, 9);
  it("is seen with what lies on it, and says whether it covers or only overlaps it", () => {
    const { covered } = see([block("a", at(5, 13)), meeting("Design review", at(5, 13), at(5, 14, 30))], now);
    expect(covered.map((c) => coveredSaid(c, now))).toEqual(["“Design review” now covers your time for “Work a”."]);
    expect(covered.map(coveredMark)).toEqual(["Overlaps Design review"]);
    const partly = see([focus("f", at(6, 13)), meeting("One", at(6, 14), at(6, 14, 30)), meeting("Two", at(6, 14, 30), at(6, 16))], now).covered;
    expect(partly.map((c) => coveredSaid(c, now))).toEqual(["“One” and 1 more now overlap your focus time tomorrow."]);
    const first = see([focus("f", at(8, 13)), meeting("One", at(8, 14), at(8, 14, 30))], now).covered[0];
    expect(first && coveredSaid(first, now)).toBe("“One” now overlaps your focus time on Thursday.");
  });
  it("is no clash when it only touches it, is over, says something about the whole day, or is another block of theirs", () => {
    expect(see([block("a", at(5, 13)), meeting("Before", at(5, 12), at(5, 13)), meeting("After", at(5, 14), at(5, 15))], now).covered).toEqual([]);
    expect(see([block("a", at(5, 7)), meeting("Early", at(5, 7), at(5, 8))], now).covered).toEqual([]);
    expect(see([block("a", at(5, 13)), meeting("Birthday", at(5, 0), at(6, 0))], now).covered).toEqual([]);
    expect(see([block("a", at(5, 13)), focus("f", at(5, 13)), block("w", at(5, 13), 60, {}, { repeat: "weekly" })], now).covered).toEqual([]);
  });
  it("is offered a move only while the block is ahead, its task is open, and the event came after the block", () => {
    const stored = [block("a", at(5, 13)), block("b", at(5, 8, 30)), block("c", at(5, 15)), meeting("M", at(5, 8), at(5, 17))];
    const s = see(stored, now, [task("c", { done: true })]);
    expect(s.offers().map((c) => c.block.id)).toEqual(["a"]);
    // Written after the event was: the person put it there with the event in sight.
    expect(s.offers((id) => ({ a: 200, M: 100 })[id]).map((c) => c.block.id)).toEqual([]);
    expect(s.offers((id) => ({ a: 100, M: 200 })[id]).map((c) => c.block.id)).toEqual(["a"]);
  });
  it("left alone once is not asked about again, until the block or what lies on it changes", () => {
    const key = (stored: Stored[]) => see(stored, now).covered.map(coveredKey)[0];
    const one = key([block("a", at(5, 13)), meeting("M", at(5, 13), at(5, 14))]);
    expect(key([block("a", at(5, 13)), meeting("M", at(5, 13), at(5, 14))])).toBe(one);
    expect(key([block("a", at(5, 13)), meeting("N", at(5, 13), at(5, 14))])).not.toBe(one);
    expect(key([block("a", at(5, 13, 15)), meeting("M", at(5, 13), at(5, 14))])).not.toBe(one);
    expect(withLeft(withLeft([], ["x", "y"]), ["x"])).toEqual(["y", "x"]);
    expect(parseLeft([1, "x", null])).toEqual(["x"]);
    expect(parseLeft("x")).toEqual([]);
  });
});

describe("where a covered block goes", () => {
  const now = at(5, 9);
  it("to the next open time after it that day, around meetings and ten minutes from other blocks", () => {
    const s = see([block("a", at(5, 13)), meeting("M", at(5, 13), at(5, 14)), meeting("N", at(5, 14, 30), at(5, 15)), block("b", at(5, 15))], now);
    expect(s.moves().map((m) => when(m.to))).toEqual(["5 16:15"]);
  });
  it("else earlier that day, else before the task is due, else to the next open time", () => {
    const rest = [meeting("M", at(5, 13), at(5, 18)), meeting("Tue", at(6, 8), at(6, 18))];
    expect(see([block("a", at(5, 13)), ...rest], now).moves().map((m) => when(m.to))).toEqual(["5 9:00"]);
    const full = [...rest, meeting("Mon", at(5, 8), at(5, 13))];
    expect(see([block("a", at(5, 13)), ...full], now, [task("a", { due: "2024-02-08" })]).moves().map((m) => when(m.to))).toEqual(["7 8:00"]);
    expect(see([block("a", at(5, 13)), ...full], now, [task("a", { due: "2024-02-06" })]).moves().map((m) => when(m.to))).toEqual(["7 8:00"]);
  });
  it("never two to the same place, and a full day of blocks is no reason to leave the day", () => {
    const s = see([block("a", at(5, 10)), block("b", at(5, 11, 15)), block("c", at(5, 13), 180), meeting("M", at(5, 10), at(5, 12, 30))], now);
    expect(s.moves().map((m) => `${m.block.id} ${when(m.to)}`)).toEqual(["a 5 16:15", "b 5 9:00"]);
  });
  it("a block on a Saturday can stay on that Saturday, and nothing is offered when nothing is open", () => {
    expect(see([block("a", at(10, 10)), meeting("M", at(10, 10), at(10, 11))], now).moves().map((m) => when(m.to))).toEqual(["10 11:00"]);
    expect(see([block("a", at(5, 10)), meeting("Away", at(5, 8), at(5, 8) + 100 * 86_400_000)], now).moves().map((m) => m.to)).toEqual([null]);
  });
});

describe("running late", () => {
  const day = [block("a", at(5, 10)), block("b", at(5, 11)), meeting("Lunch talk", at(5, 12), at(5, 13)), block("c", at(5, 16))];
  it("moves the first block and what it pushes, in order, over the meetings, and leaves what need not move", () => {
    const s = see(day, at(5, 10, 12));
    expect(s.rest.map((b) => b.id)).toEqual(["a", "b", "c"]);
    // Back to back they stay back to back; the hour that no longer fits before the talk goes after it.
    expect(moved(s.late("now"))).toEqual(["a 5 10:15", "b 5 13:00"]);
    expect(moved(s.late("60"))).toEqual(["a 5 11:00", "b 5 13:00"]);
    expect(runLateSaid(s.late("60"), new Set())).toBe("2 blocks move later today. Meetings stay where they are.");
  });
  it("keeps the order of two blocks when the first jumps over a meeting", () => {
    const s = see([block("a", at(5, 10), 90), block("b", at(5, 13)), meeting("M", at(5, 11, 45), at(5, 12, 45))], at(5, 10, 20));
    expect(moved(s.late("30"))).toEqual(["a 5 12:45", "b 5 14:30"]);
  });
  it("offers each delay once, and starting now only when the time has come", () => {
    const open = [block("a", at(5, 10)), block("b", at(5, 11))];
    const offered = (stored: Stored[], now: number, tasks: BoardTask[] = []) => { const s = see(stored, now, tasks); return delaysFor(s.rest, aroundOf(s.rest, s.blocks, s.all, now)); };
    expect(offered(open, at(5, 9))).toEqual(["15", "30", "60"]);
    expect(offered(open, at(5, 10, 5))).toEqual(["now", "30", "60"]);
    expect(offered(open, at(5, 10, 40))).toEqual(["now", "60"]);
    // One that is over counts from now, and when another has started, from that one.
    expect(offered(open, at(5, 11, 10), [task("a"), task("b")])).toEqual(["now", "30", "60"]);
    expect(moved(see(open, at(5, 11, 10), [task("a"), task("b")]).late("60"))).toEqual(["a 5 12:00", "b 5 13:00"]);
    expect(offered(open, at(5, 12, 10), [task("a"), task("b")])).toEqual(["now", "15", "30", "60"]);
    // In a meeting until two, it is all the same.
    expect(offered([...open, meeting("M", at(5, 10), at(5, 14))], at(5, 10, 40))).toEqual(["now"]);
  });
  it("gives what no longer fits today the next day, in order", () => {
    const s = see([block("a", at(5, 15), 120), block("b", at(5, 17)), meeting("T", at(6, 8), at(6, 9)), block("x", at(6, 9))], at(5, 15, 50));
    const l = s.late("now");
    expect(moved(l)).toEqual(["a 5 16:00"]);
    expect(l.over.map((m) => `${m.block.id} ${when(m.to)}`)).toEqual(["b 6 10:15"]);
    expect(runLateSaid(l, new Set())).toBe("1 block moves later today, 1 goes to another day. Meetings stay where they are.");
    expect(runLateSaid(l, new Set(["b"]))).toBe("1 block moves later today, 1 comes off. Meetings stay where they are.");
  });
  it("counts a block that passed with its task open, and not one whose task is done", () => {
    const tasks = [task("a"), task("b", { done: true }), task("c")];
    const s = see(day, at(5, 11, 20), tasks);
    expect(s.rest.map((b) => b.id)).toEqual(["a", "c"]);
    expect(moved(s.late("now"))).toEqual(["a 5 13:00"]);
  });
  it("never puts a block on a meeting, on another block or out of order, whatever the day", () => {
    let seed = 7;
    const roll = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let run = 0; run < 400; run++) {
      const stored: Stored[] = [];
      for (let t = 8 * 4 + roll(4); t < 17 * 4; t += 2 + roll(8)) {
        const start = at(5, 0, t * 15), long = (1 + roll(6)) * 15;
        stored.push(roll(2) ? block(`b${t}`, start, long) : meeting(`m${t}`, start, start + long * MINUTE));
        t += long / 15;
      }
      const now = at(5, 8, roll(560)), s = see(stored, now);
      const l = s.late((["now", "15", "30", "60"] as const)[roll(4)] ?? "now");
      const meetings = stored.filter((x) => !x.private).map((x) => x.value as Span);
      const end = new Map(l.moves.map((m) => [m.block.id, m.to]));
      const final = s.rest.filter((b) => !l.over.some((m) => m.block.id === b.id)).map((b): Span => end.get(b.id) ?? b.value);
      for (const m of l.moves) {
        expect(m.to.start).toBeGreaterThanOrEqual(now);
        expect(m.to.end - m.to.start).toBe(m.block.value.end - m.block.value.start);
        expect(m.to.end).toBeLessThanOrEqual(at(5, 18));
        expect(meetings.some((x) => overlaps(x, m.to))).toBe(false);
      }
      for (const [i, x] of final.entries()) { const next = final[i + 1]; if (next) expect(x.end).toBeLessThanOrEqual(next.start); }
    }
  });
});

describe("the end of the day", () => {
  it("is the last working hour and what comes after it", () => {
    expect([at(5, 16, 59), at(5, 17), at(5, 21)].map(dayIsEnding)).toEqual([false, true, true]);
  });
  it("brings up today's blocks that passed with their tasks open, and gives them the next working day", () => {
    const tasks = [task("a"), task("b"), task("done", { done: true }), task("again"), task("old")];
    const stored = [block("a", at(9, 9)), block("b", at(9, 11)), block("done", at(9, 13)), block("again", at(9, 14)), { ...block("more", at(12, 14)), value: { ...block("again", at(12, 14)).value } }, block("old", at(8, 9))];
    const now = at(9, 17, 5), s = see(stored, now, tasks);
    const list = missedToday(s.blocks, tasks, blocksOf(stored, false, startOfDay(now)), now);
    expect(list.map((b) => b.id)).toEqual(["a", "b"]);
    const moves = laterDay(list, aroundOf(list, s.blocks, s.all, now));
    expect(moves.map((m) => when(m.to))).toEqual(["12 8:00", "12 9:15"]);
    expect(missedSaid(list)).toBe("2 things did not happen today.");
    expect(missedSaid(list.slice(0, 1))).toBe("“Work a” did not happen today.");
    expect(missedPress(moves, now)).toBe("Move to Monday");
    expect(missedPress(moves, at(11, 17))).toBe("Move to tomorrow");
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
  const covered = (tasks: BoardTask[]) => see([{ ...quick, value: { ...quick.value, start: at(6, 9), end: at(6, 9, 45) } }, meeting("M", at(6, 9), at(6, 10))], now, tasks);
  expect(covered([todo(0, true), todo(1, true), todo(2, false)]).offers()).toHaveLength(1);
  expect(covered([todo(0, true), todo(1, true), todo(2, true)]).offers()).toHaveLength(0);
});

it("says where a block would go in the fewest words that are true", () => {
  const from = { start: at(5, 13), end: at(5, 14) }, to = (d: number, h: number) => ({ start: at(d, h), end: at(d, h + 1) });
  expect([to(5, 15), to(6, 9), to(8, 9), to(20, 9)].map((s) => whereSaid(s, from, at(5, 9), true))).toEqual(["3 PM", "tomorrow, 9 AM", "Thu, 9 AM", "Tue, Feb 20, 9 AM"]);
  expect(whereSaid(to(8, 15), to(8, 9), at(5, 9), false)).toBe("15:00");
});
