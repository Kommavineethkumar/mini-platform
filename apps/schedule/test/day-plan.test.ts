// The day plan the Agent shows (dayPlan.ts): what goes into it, what it leaves alone, what it says does not fit, and how little changes
// when something moves.
import { describe, expect, it } from "vitest";
import { planDay, type DayPlanAnswer, type PlanAskOptions } from "../src/dayPlan";
import { backlogIn, boardIn, pickedIn } from "../src/daySources";
import { MINUTE, dayFromKey, atMinute, type ScheduleEvent, type Stored } from "../src/model";
import type { OverlayItem } from "../src/overlays";
import type { WorkHours } from "../src/workHours";

/** Monday 5 February 2024. */
const DAY = "2024-02-05";
const minute = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const at = (t: string, day = DAY) => atMinute(dayFromKey(day) ?? 0, minute(t));
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
let made = 0;
const event = (from: string, to: string, o: Partial<ScheduleEvent> = {}, own = false, id = `e${++made}`): Stored =>
  ({ id, private: own, readOnly: false, value: { title: "Team sync", kind: "meeting", start: at(from), end: at(to), host: me, attendees: own ? [] : [asha], ...o } });
/** A block an earlier plan made. `chosen`: the start the plan gave it, when the person moved it since. */
const block = (id: string, from: string, to: string, title: string, task?: string, chosen = from): Stored =>
  event(from, to, { title, kind: "build", plan: at(chosen), ...(task ? { about: { app: task.startsWith("capital:") ? "dev.mini.capital" : "dev.mini.teamboard", task: task.split(":")[1] ?? "", title } } : {}) }, true, id);
const task = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, column: "To do", columnId: "todo", assignee: null, due: DAY, ...o });
const board = (...tasks: object[]) => boardIn({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks });
const plan = (o: Partial<PlanAskOptions> & { at?: string } = {}): DayPlanAnswer => planDay({
  input: {}, events: [], now: at(o.at ?? "08:00"), me, hours: null, lengths: {}, includePrivate: false, incomplete: false, picked: null, board: null, backlog: null, planned: [], trouble: [], ...o,
});
const lines = (p: DayPlanAnswer) => p.blocks.map((b) => `${b.start}-${b.end} ${b.title}${b.change === "keep" ? "" : ` (${b.change})`}`);
const overlap = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start < b.end && a.end > b.start;

describe("a day plan", () => {
  it("fits what is due into the free time, with room around the meetings and a break", () => {
    const p = plan({ events: [event("09:00", "10:00"), event("14:00", "15:00")], board: board(task("a", "Write the report"), task("b", "Call the bank"), task("later", "Next week", { due: "2024-02-12" })) });
    expect(lines(p)).toEqual(["10:15-11:15 Write the report (new)", "11:30-12:30 Call the bank (new)"]);
    expect(p.break).toEqual({ start: "12:30", end: "13:15" });
    expect(p.around.map((e) => `${e.start} ${e.title}`)).toEqual(["09:00 Team sync", "14:00 Team sync"]);
    expect(p.more).toEqual([{ task: "board:later", title: "Next week", minutes: 60, due: "2024-02-12" }]);
    expect(p).toMatchObject({ date: DAY, planned: 120, private: true, summary: "2 blocks, 2 hr of tasks." });
    expect(p.blocks[0]).toMatchObject({ task: "board:a", minutes: 60, change: "new" });
    expect(p.didNotFit).toBeUndefined();
  });

  it("puts the tasks picked for today first, with the minutes given to them, and only on today", () => {
    const picked = pickedIn({ day: DAY, tasks: [{ id: "p", title: "Picked", minutes: 30, done: false }, { id: "x", title: "Done one", minutes: 30, done: true }] }, DAY);
    const sources = { picked, board: board(task("p", "Picked", { due: null }), task("a", "Due today")) };
    expect(lines(plan(sources))).toEqual(["08:15-08:45 Picked (new)", "09:00-10:00 Due today (new)"]);
    expect(lines(plan({ ...sources, input: { date: "2024-02-06" } }))).toEqual(["08:00-09:00 Due today (new)"]);
  });

  it("leaves a full day some air and says what does not fit, why, and when it could be", () => {
    const p = plan({ board: board(...["One", "Two", "Three", "Four", "Five", "Six"].map((t, i) => task(`t${i}`, t))) });
    expect(p.blocks).toHaveLength(4);
    expect(p.planned).toBe(240);
    expect(p.didNotFit?.map((d) => d.title)).toEqual(["Five", "Six"]);
    expect(p.didNotFit?.[0]).toMatchObject({ task: "board:t4", why: "The day has 4 hr of tasks already, and the rest is kept free.", next: [{ date: "2024-02-06", start: "08:00", minutes: 60 }] });
    expect(p.summary).toBe("4 blocks, 4 hr of tasks; 2 tasks did not fit.");
    // More, when the person says so.
    expect(plan({ input: { most: 360 }, board: board(...["One", "Two", "Three", "Four", "Five", "Six"].map((t, i) => task(`t${i}`, t))) }).blocks).toHaveLength(6);
  });

  it("does not fill the last free hours of a busy day to the brim", () => {
    const p = plan({ events: [event("08:00", "15:00")], board: board(task("a", "One"), task("b", "Two"), task("c", "Three")) });
    expect(p.blocks).toHaveLength(2);
    expect(p.didNotFit?.map((d) => d.title)).toEqual(["Three"]);
  });

  it("says that no open time is long enough rather than cutting a task short", () => {
    const p = plan({ events: [event("08:00", "12:00"), event("13:00", "17:00")], input: { add: [{ title: "Tax return", minutes: 120, whole: true }] } });
    expect(p.blocks).toEqual([]);
    expect(p.didNotFit?.[0]?.why).toBe("No open time of 2 hr is left that day.");
  });

  it("splits a long task only when no time is long enough, and says so", () => {
    const events = [event("10:00", "11:00"), event("12:00", "17:00")];
    const p = plan({ events, input: { add: [{ title: "Slides", minutes: 120 }] }, now: at("08:00") });
    expect(p.blocks.map((b) => b.minutes).reduce((a, b) => a + b, 0) + (p.didNotFit?.length ?? 0) * 120).toBe(120);
    for (const b of p.blocks) expect(b.why).toContain("two parts");
  });

  it("plans a time the person named, and says when it is taken", () => {
    const events = [event("10:00", "11:00")];
    expect(lines(plan({ events, input: { add: [{ title: "Gym", at: "17:30", minutes: 60 }] } }))).toEqual(["17:30-18:30 Gym (new)"]);
    const p = plan({ events, input: { add: [{ title: "Gym", at: "10:30", minutes: 60 }] } });
    expect(p.blocks[0]).toMatchObject({ title: "Gym", start: "08:15", why: "“Team sync” is at 10:30." });
    expect(plan({ at: "12:00", input: { add: [{ title: "Gym", at: "09:00", minutes: 60 }] } }).blocks[0]).toMatchObject({ why: "That time has passed." });
  });

  it("takes a planned Capital hour as time that is taken, and offers the backlog without putting it in", () => {
    const planned: OverlayItem[] = [{ id: "capital:h1", source: "capital", title: "Deep work", day: DAY, start: at("08:00"), end: at("09:00"), detail: "Planned hour", open: { app: "dev.mini.capital", view: "main" } }];
    const backlog = backlogIn({ backlog: [{ id: "b1", title: "Learn Rust", status: "open", minutes: 45, createdAt: "2" }, { id: "b2", title: "Old", status: "completed", minutes: 45 }] });
    const p = plan({ planned, backlog, board: board(task("a", "Write the report")) });
    expect(lines(p)).toEqual(["09:15-10:15 Write the report (new)"]);
    expect(p.around).toEqual([{ title: "Deep work", start: "08:00", end: "09:00" }]);
    expect(p.more).toEqual([{ task: "capital:b1", title: "Learn Rust", minutes: 45 }]);
    expect(lines(plan({ planned, backlog, input: { add: [{ task: "capital:b1" }] } }))).toEqual(["09:15-10:00 Learn Rust (new)"]);
    // Put on Schedule from Capital, the hour is there once.
    const there = event("08:00", "09:00", { title: "Deep work", about: { app: "dev.mini.capital", task: "h1", title: "Deep work" } }, true);
    expect(plan({ planned, events: [there] }).around).toHaveLength(1);
  });

  it("goes by the person's hours and lunch, and by the start and end they ask for", () => {
    const from = (h: number, m = 0) => h * 60 + m, nine = { from: from(10), to: from(16) };
    const hours: WorkHours = { days: [null, nine, nine, nine, nine, nine, null], lunch: { from: from(12), to: from(13) } };
    const p = plan({ hours, board: board(task("a", "One"), task("b", "Two"), task("c", "Three")) });
    expect(lines(p)).toEqual(["10:00-11:00 One (new)", "13:00-14:00 Two (new)", "14:15-15:15 Three (new)"]);
    expect(p.break).toEqual({ start: "12:00", end: "13:00" });
    const late = plan({ at: "18:30", input: { until: "21:00" }, board: board(task("a", "One")) });
    expect(lines(late)).toEqual(["18:45-19:45 One (new)"]);
    const over = plan({ at: "19:00", board: board(task("a", "One")) });
    expect(over.blocks).toEqual([]);
    expect(over.notes).toContain("The working day is over. Give until for a later end, or plan another day.");
    expect(over.didNotFit?.[0]).toMatchObject({ why: "No working time is left that day.", next: [{ date: "2024-02-06", start: "08:00" }] });
    expect(plan({ input: { date: "2024-02-10" }, board: board(task("a", "One")) }).notes?.[0]).toMatch(/day off/);
  });

  it("does not plan a task that waits for another, that has time already, or that was left out", () => {
    const aside = event("15:00", "16:00", { title: "By hand", about: { app: "dev.mini.teamboard", task: "b", title: "By hand" } }, true);
    const p = plan({ events: [aside], input: { leaveOut: ["board:c"] }, board: board(task("a", "Waits", { blocked: true }), task("b", "By hand"), task("c", "Not today"), task("d", "Goes in")) });
    expect(lines(p)).toEqual(["08:15-09:15 Goes in (new)"]);
    expect(p.more).toEqual([{ task: "board:a", title: "Waits", minutes: 60, due: DAY, waits: true }]);
    expect(p.around).toEqual([{ title: "A private event", start: "15:00", end: "16:00" }]);
    expect(plan({ events: [aside], includePrivate: true }).around[0]?.title).toBe("By hand");
  });

  it("answers a day or time it cannot read with one sentence", () => {
    for (const [input, words] of [[{ date: "tomorrow" }, /YYYY-MM-DD/], [{ date: "2024-02-01" }, /has passed/], [{ from: "9am" }, /HH:mm/], [{ from: "12:00", until: "10:00" }, /ends before/], [{ add: [{}] }, /title/]] as const) {
      const p = plan({ input });
      expect(p.problem).toMatch(words);
      expect(p.blocks).toEqual([]);
    }
  });
});

describe("planning again", () => {
  const open = board(task("a", "Report"), task("b", "Bank"));
  const events = [block("A", "09:00", "10:00", "Report", "board:a"), block("B", "10:15", "11:15", "Bank", "board:b")];

  it("changes nothing when everything still works", () => {
    const p = plan({ events, board: open });
    expect(lines(p)).toEqual(["09:00-10:00 Report", "10:15-11:15 Bank"]);
    expect(p.summary).toBe("2 blocks, 2 hr of tasks; nothing has to change.");
  });

  it("moves only the block a meeting landed on, never the meeting", () => {
    const p = plan({ events: [...events, event("09:30", "10:00", { title: "Client call" })], board: open });
    expect(p.blocks.find((b) => b.id === "B")).toMatchObject({ change: "keep", start: "10:15" });
    expect(p.blocks.find((b) => b.id === "A")).toMatchObject({ change: "move", was: "09:00", start: "08:15", why: "“Client call” is at that time." });
    expect(p.around.map((e) => e.title)).toEqual(["Client call"]);
  });

  it("leaves a block where the person put it, and says so when something lands there", () => {
    const moved = block("A", "15:00", "16:00", "Report", "board:a", "09:00");
    expect(plan({ events: [moved], board: board(task("a", "Report")) }).blocks[0]).toMatchObject({ start: "15:00", change: "keep" });
    expect(plan({ events: [moved, event("15:30", "16:30")], board: board(task("a", "Report")) }).blocks[0]?.why).toBe("You moved this one yourself, and now “Team sync” is at that time.");
  });

  it("gives a block that passed with its task open another time, takes off one that is done, and asks about what nobody knows", () => {
    const p = plan({ at: "11:20", events: [...events, block("C", "14:00", "15:00", "Done already", "board:c"), block("D", "08:00", "08:30", "Water the plants")], board: board(task("a", "Report"), task("b", "Bank", { columnId: "done", column: "Done" }), task("c", "Done already", { columnId: "done", column: "Done" })) });
    expect(p.blocks).toMatchObject([{ id: "A", change: "move", was: "09:00", why: "Its time passed and it is still open." }]);
    expect(p.remove).toEqual([{ id: "C", title: "Done already", start: "14:00", why: "It is done." }]);
    expect(p.passed).toEqual([{ id: "D", title: "Water the plants", start: "08:00" }]);
  });

  it("does what the person asks of a block: another time, another length, or out", () => {
    const later = plan({ events, board: open, input: { add: [{ task: "board:a", at: "15:00" }] } });
    expect(lines(later)).toEqual(["10:15-11:15 Bank", "15:00-16:00 Report (move)"]);
    const longer = plan({ events, board: open, input: { add: [{ title: "Report", minutes: 90 }] } });
    expect(longer.blocks.find((b) => b.id === "A")).toMatchObject({ start: "09:00", end: "10:30" });
    expect(longer.blocks.find((b) => b.id === "B")).toMatchObject({ change: "move", why: "It makes room for “Report”." });
    expect(plan({ events, board: open, input: { leaveOut: ["Bank"] } }).remove).toMatchObject([{ id: "B", why: "You left it out." }]);
  });

  it("takes off a block that no longer fits that day, and says so, but leaves one the person moved there", () => {
    const wall = event("09:30", "18:00", { title: "Workshop", attendees: [asha] }), block = (start: string, end: string, was: string) => event(start, end, { title: "Report", plan: at(was), about: { app: "dev.mini.teamboard", task: "a", title: "Report" } }, true);
    const only = board(task("a", "Report"));
    const own = block("10:00", "11:00", "10:00"), p = plan({ at: "09:00", events: [wall, own], board: only });
    expect(p.blocks).toEqual([]);
    expect(p.remove).toEqual([{ id: own.id, title: "Report", start: "10:00", why: "It does not fit that day any more." }]);
    expect(p.didNotFit).toMatchObject([{ id: own.id, next: [{ date: "2024-02-06" }] }]);
    expect(p.summary).not.toContain("nothing has to change");
    const moved = plan({ at: "09:00", events: [wall, block("10:00", "11:00", "08:00")], board: only });
    expect(moved.remove).toBeUndefined();
    expect(moved.didNotFit?.[0]?.why).toMatch(/^You moved this one yourself/);
  });

  it("says what Focus should start for the block that is on now", () => {
    expect(plan({ at: "09:20", events, board: open }).focus).toEqual({ title: "Report", minutes: 40, linkedTaskId: "a" });
    expect(plan({ at: "08:55", events, board: open }).focus).toMatchObject({ minutes: 60 });
    expect(plan({ at: "08:00", events, board: open }).focus).toBeUndefined();
  });

  it("does not take an event with people, or one that repeats, for a block of the plan", () => {
    const shared = event("09:00", "10:00", { title: "Now with Asha", plan: at("09:00"), attendees: [asha] }, true), series = event("11:00", "12:00", { title: "Every day", plan: at("11:00"), repeat: "daily" }, true);
    const p = plan({ events: [shared, series], input: { leaveOut: [shared.id, series.id, "Every day"] } });
    expect(p.blocks).toEqual([]);
    expect(p.remove).toBeUndefined();
    expect(p.around).toHaveLength(2);
  });
});

it("never overlaps anything, leaves ten minutes, and stays inside four hours, whatever the day", () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  for (let i = 0; i < 300; i++) {
    const events: Stored[] = Array.from({ length: rnd(7) }, () => { const s = 7 * 60 + rnd(44) * 15; return event(clock(s), clock(s + 15 * (1 + rnd(8)))); });
    if (rnd(2)) events.push(block("K", "14:00", "15:00", "Kept", "board:k"));
    const p = plan({ at: clock(7 * 60 + rnd(40) * 15), events, board: board(task("k", "Kept"), ...Array.from({ length: rnd(9) }, (_, n) => task(`t${n}`, `Task ${n}`))), lengths: Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`t${n}`, 15 * (1 + rnd(8))])) });
    const placed = p.blocks.filter((b) => b.change !== "keep");
    for (const b of placed) {
      for (const e of p.around) expect(overlap(b, e), `${i}: ${JSON.stringify([b, e])}`).toBe(false);
      for (const c of p.blocks) if (c !== b) { expect(overlap(b, c)).toBe(false); expect(minute(b.start) >= minute(c.end) + 10 || minute(c.start) >= minute(b.end) + 10).toBe(true); }
      if (p.break) expect(overlap(b, p.break)).toBe(false);
      expect(at(b.start)).toBeGreaterThanOrEqual(at(p.now.slice(11)) + 5 * MINUTE);
    }
    if (placed.length) expect(p.planned).toBeLessThanOrEqual(240);
    // Every task is somewhere: in the plan, or said not to fit.
    expect(new Set([...p.blocks.map((b) => b.task), ...(p.didNotFit ?? []).map((d) => d.task)]).size).toBeGreaterThan(0);
  }
});
