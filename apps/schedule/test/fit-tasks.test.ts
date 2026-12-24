// "Fit my tasks" (Labs): where tasks go, and what comes back when they cannot. The rules are checked together over many made-up
// weeks, in several time zones, then one at a time.
import { describe, expect, it } from "vitest";
import {
  ASK_MOST, DAY_MOST, FIT_DAYS, GAP, PIECE_LEAST, deadlineOf, fitRange, fitTasks, lengthOf, nextOpen, overWhat, parseLengths, readFitAsk, withLength,
  type FitAsk, type FitTask, type Fitted,
} from "../src/fitTasks";
import { overlaps } from "../src/freeTime";
import { MINUTE, addDays, atMinute, dayFromKey, dayKey, isWeekend, minuteOfDay, startOfDay, type Span } from "../src/model";
import { USUAL } from "../src/workHours";

const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
// February 2024: the 5th is a Monday.
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const span = (d: number, h1: number, h2: number): Span => ({ start: at(d, 0, h1 * 60), end: at(d, 0, h2 * 60) });
const task = (id: string, o: Partial<FitTask> = {}): FitTask => ({ id, minutes: 60, ...o });
const plan = (o: Partial<FitAsk>): Fitted => fitTasks({ tasks: [], busy: [], blocks: [], now: at(5, 7), hours: USUAL, ...o });
const said = (f: Fitted) => f.placed.map((p) => `${p.taskId}${p.parts > 1 ? `/${p.part}` : ""} ${new Date(p.start).getDate()} ${minuteOfDay(p.start) / 60}-${minuteOfDay(p.end) / 60}`);
const near = (f: Fitted) => f.short.map((s) => [s.taskId, ...s.near.map((p) => `${new Date(p.start).getDate()} ${minuteOfDay(p.start) / 60}`)]);
const full = (d: number) => span(d, 8, 18);

/** Every rule that holds whatever was asked. */
function holds(o: FitAsk, f: Fitted) {
  const all = [...f.placed, ...f.short.flatMap((s) => s.near)].sort((a, b) => a.start - b.start);
  const byDay = new Map<string, number>();
  for (const b of o.blocks) byDay.set(dayKey(b.start), (byDay.get(dayKey(b.start)) ?? 0) + b.end - b.start);
  for (const p of all) {
    expect(p.start).toBeGreaterThanOrEqual(o.now);
    expect(new Date(p.start).getMinutes() % 15).toBe(0);
    const day = startOfDay(p.start);
    if (day !== o.only) expect(isWeekend(day)).toBe(false);
    expect(p.start).toBeGreaterThanOrEqual(atMinute(day, 480));
    expect(p.end).toBeLessThanOrEqual(atMinute(day, 1080));
    expect(o.busy.some((b) => overlaps(b, p))).toBe(false);
    for (const b of [...o.blocks, ...all.filter((x) => x !== p)]) expect(overlaps({ start: b.start - GAP * MINUTE, end: b.end + GAP * MINUTE }, p)).toBe(false);
    byDay.set(dayKey(day), (byDay.get(dayKey(day)) ?? 0) + p.end - p.start);
  }
  for (const [day, used] of byDay) if (all.some((p) => dayKey(p.start) === day)) expect(used, day).toBeLessThanOrEqual(DAY_MOST * MINUTE);
  for (const t of o.tasks) {
    const mine = f.placed.filter((p) => p.taskId === t.id), short = f.short.find((s) => s.taskId === t.id);
    expect(mine.length > 0, t.id).toBe(!short);
    const parts = short ? short.near : mine;
    expect(parts.length).toBeLessThanOrEqual(2);
    if (parts.length) expect(parts.reduce((n, p) => n + p.end - p.start, 0)).toBe(lengthOf(t.minutes) * MINUTE);
    if (parts.length === 2) for (const p of parts) expect(p.end - p.start).toBeGreaterThanOrEqual(PIECE_LEAST * MINUTE);
    const by = deadlineOf(t);
    if (by !== null && by > o.now && o.only === undefined) {
      for (const p of mine) expect(p.end).toBeLessThanOrEqual(by);
      for (const p of short?.near ?? []) expect(p.start).toBeGreaterThanOrEqual(by);
    }
  }
}

/** The same numbers every run. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; };
}

describe("placing", () => {
  it("fills the first open times, due first, at quarter hours with ten minutes between blocks", () => {
    const f = plan({ tasks: [task("later", { due: "2024-02-09" }), task("none"), task("soon", { due: "2024-02-06" })] });
    expect(said(f)).toEqual(["soon 5 8-9", "later 5 9.25-10.25", "none 5 10.5-11.5"]);
    expect(f.short).toEqual([]);
  });

  it("goes around events, needs no gap beside them, and starts on a quarter hour after an odd end", () => {
    const f = plan({ busy: [span(5, 8, 9), { start: at(5, 10), end: at(5, 11, 5) }], tasks: [task("a"), task("b")] });
    expect(said(f)).toEqual(["a 5 9-10", "b 5 11.25-12.25"]);
  });

  it("keeps the asked order between equal due dates, and puts a time of day before the end of that day", () => {
    const f = plan({ tasks: [task("b", { due: "2024-02-07" }), task("a", { due: "2024-02-07" }), task("c", { due: "2024-02-07", dueMinute: 720 })] });
    expect(said(f).map((x) => x.split(" ")[0])).toEqual(["c", "b", "a"]);
  });

  it("puts at most four hours of task blocks on a day, counting the ones already there", () => {
    const there = span(5, 13, 16);
    const f = plan({ busy: [there], blocks: [there], tasks: [task("a"), task("b")] });
    expect(said(f)).toEqual(["a 5 8-9", "b 6 8-9"]);
    expect(said(plan({ tasks: [1, 2, 3, 4, 5].map((n) => task(`t${n}`)) })).filter((x) => x.includes(" 5 "))).toHaveLength(4);
  });

  it("keeps ten minutes before a block that is there, too", () => {
    const there = span(5, 9, 10);
    expect(said(plan({ busy: [there], blocks: [there], tasks: [task("a"), task("b", { minutes: 45 })] }))).toEqual(["a 5 10.25-11.25", "b 5 8-8.75"].sort((x, y) => (x.includes("8-") ? -1 : y.includes("8-") ? 1 : 0)));
  });

  it("never starts in the past, and rounds up from now", () => {
    expect(said(plan({ now: at(5, 9, 1), tasks: [task("a")] }))).toEqual(["a 5 9.25-10.25"]);
    expect(said(plan({ now: at(5, 17, 20), tasks: [task("a")] }))).toEqual(["a 6 8-9"]);
  });

  it("leaves weekends alone, unless the day was asked for", () => {
    expect(said(plan({ now: at(9, 17, 30), tasks: [task("a")] }))).toEqual(["a 12 8-9"]);
    expect(said(plan({ now: at(9, 17, 30), only: at(10, 0), tasks: [task("a")] }))).toEqual(["a 10 8-9"]);
  });

  it("says what does not fit before its date, with the nearest time after it", () => {
    const f = plan({ busy: [full(5), full(6)], tasks: [task("a", { due: "2024-02-06" }), task("b", { due: "2024-02-07" })] });
    expect(said(f)).toEqual(["b 7 8-9"]);
    expect(near(f)).toEqual([["a", "7 9.25"]]);
    // Due on a Saturday: the time before it is the week, the time after it is Monday.
    expect(near(plan({ busy: [5, 6, 7, 8, 9].map(full), tasks: [task("a", { due: "2024-02-10" })] }))).toEqual([["a", "12 8"]]);
  });

  it("gives a task due earlier today, or before today, the first open time", () => {
    const now = at(5, 11);
    expect(said(plan({ now, tasks: [task("later", { due: "2024-02-05" }), task("nine", { due: "2024-02-05", dueMinute: 540 }), task("old", { due: "2024-01-30" })] })))
      .toEqual(["old 5 11-12", "nine 5 12.25-13.25", "later 5 13.5-14.5"]);
    // Due today with the working day over: there is no time before its date is out.
    expect(near(plan({ now: at(5, 18, 5), tasks: [task("a", { due: "2024-02-05" })] }))).toEqual([["a", "6 8"]]);
  });

  it("ends a task by its time of day", () => {
    expect(near(plan({ now: at(5, 9), tasks: [task("a", { due: "2024-02-05", dueMinute: 585 })] }))).toEqual([["a", "5 9.75"]]);
    expect(said(plan({ now: at(5, 9), tasks: [task("a", { due: "2024-02-05", dueMinute: 600 })] }))).toEqual(["a 5 9-10"]);
  });

  it("looks in the week shown first, and before it when the task needs that", () => {
    const from = at(12, 0);
    expect(said(plan({ from, tasks: [task("none"), task("next", { due: "2024-02-14" }), task("sooner", { due: "2024-02-08" })] }))).toEqual(["sooner 5 8-9", "next 12 8-9", "none 12 9.25-10.25"]);
    expect(said(plan({ from, busy: [full(12), full(13)], tasks: [task("next", { due: "2024-02-13" })] }))).toEqual(["next 5 8-9"]);
  });
});

describe("splitting", () => {
  /** Open from 9 to 10 on Monday and from 14 to 15 on Tuesday, nothing else before Wednesday. */
  const gaps = [span(5, 8, 9), span(5, 10, 18), span(6, 8, 14), span(6, 15, 18)];
  it("splits in two only what no open time holds whole", () => {
    expect(said(plan({ busy: gaps, tasks: [task("long", { minutes: 120, due: "2024-02-06" })] }))).toEqual(["long/1 5 9-10", "long/2 6 14-15"]);
    expect(said(plan({ busy: gaps, tasks: [task("hour", { due: "2024-02-06" })] }))).toEqual(["hour 5 9-10"]);
    expect(said(plan({ busy: gaps, tasks: [task("long", { minutes: 120 })] }))).toEqual(["long 7 8-10"]);
  });
  it("never makes a piece under half an hour, nor three", () => {
    const thirds = [span(5, 8, 9), span(5, 9.75, 11), span(5, 11.75, 14), span(5, 14.75, 18), full(6)];
    // Three open times of 45 minutes hold 90 minutes in two, and not two hours.
    expect(said(plan({ busy: thirds, tasks: [task("a", { minutes: 90, due: "2024-02-06" })] }))).toEqual(["a/1 5 9-9.75", "a/2 5 11-11.75"]);
    expect(near(plan({ busy: thirds, tasks: [task("a", { minutes: 120, due: "2024-02-06" })] }))).toEqual([["a", "7 8"]]);
    // 45 minutes cannot be two halves of 30.
    const small = [span(5, 8, 9), span(5, 9.5, 11), span(5, 11.5, 18), full(6)];
    expect(near(plan({ busy: small, tasks: [task("a", { minutes: 45, due: "2024-02-06" })] }))).toEqual([["a", "7 8"]]);
    expect(said(plan({ busy: small, tasks: [task("a", { minutes: 60, due: "2024-02-06" })] }))).toEqual(["a/1 5 9-9.5", "a/2 5 11-11.5"]);
  });
  it("shortens the first piece when the rest would otherwise be too small for its place", () => {
    // 75 minutes open, then 45: ninety minutes go in as 60 and 30, not 75 and 15.
    const busy = [span(5, 8, 9), span(5, 10.25, 12), span(5, 12.75, 18), full(6)];
    expect(said(plan({ busy, tasks: [task("a", { minutes: 90, due: "2024-02-06" })] }))).toEqual(["a/1 5 9-10", "a/2 5 12-12.5"]);
  });
  it("splits over two days when only the four hours a day stand in the way", () => {
    const there = span(5, 8, 11);
    expect(said(plan({ busy: [there, full(6)], blocks: [there], tasks: [task("a", { minutes: 120, due: "2024-02-06" })] }))).toEqual([]);
    const both = [span(5, 8, 11), span(6, 8, 11)];
    expect(said(plan({ busy: both, blocks: both, tasks: [task("a", { minutes: 120, due: "2024-02-06" })] }))).toEqual(["a/1 5 11.25-12.25", "a/2 6 11.25-12.25"]);
  });
});

describe("a day that was asked for", () => {
  it("puts tasks on that day only, whatever their dates, and offers the nearest time after it", () => {
    const f = plan({ only: at(7, 0), tasks: [task("a", { due: "2024-02-05" }), task("b"), task("c", { minutes: 120 }), task("d", { minutes: 30 })] });
    expect(said(f)).toEqual(["a 7 8-9", "b 7 9.25-10.25", "c 7 10.5-12.5"]);
    expect(near(f)).toEqual([["d", "8 8"]]);
  });
  it("offers the next working day when today's is over", () => {
    expect(near(plan({ now: at(9, 19), only: at(9, 0), tasks: [task("a")] }))).toEqual([["a", "12 8"]]);
  });
});

describe("large and odd weeks", () => {
  it("has no room at all: everything comes back, and nothing is offered past the days that were read", () => {
    const busy = [{ start: at(1, 0), end: addDays(at(5, 0), FIT_DAYS + 30) }];
    const f = plan({ busy, tasks: [task("a", { due: "2024-02-07" }), task("b"), task("c", { due: "2024-01-01" })] });
    expect(f).toEqual({ placed: [], short: [{ taskId: "c", near: [] }, { taskId: "a", near: [] }, { taskId: "b", near: [] }] });
    expect(fitRange(at(5, 9), at(12, 0))).toEqual({ start: at(5, 0), end: addDays(at(12, 0), FIT_DAYS + 1) });
  });

  it("places forty tasks quickly, four hours a day", () => {
    const o: FitAsk = { tasks: Array.from({ length: 40 }, (_, i) => task(`t${i}`)), busy: [], blocks: [], now: at(5, 7), hours: USUAL };
    const began = performance.now();
    const f = fitTasks(o);
    expect(performance.now() - began).toBeLessThan(1000);
    expect(f.short).toEqual([]);
    expect(f.placed).toHaveLength(40);
    expect(new Set(f.placed.map((p) => dayKey(p.start))).size).toBe(10);
    holds(o, f);
    expect(fitTasks(o)).toEqual(f);
  });

  for (const zone of ["America/New_York", "Asia/Kolkata", "Australia/Lord_Howe", "Asia/Kathmandu", "Europe/London", "America/St_Johns"]) {
    it(`holds every rule over busy weeks and changes of clocks in ${zone}`, () => inZone(zone, () => {
      // Weeks with a change of clocks (March, April, October, November), a new year and a leap day.
      for (const [i, day] of ["2024-03-08", "2024-03-29", "2024-04-05", "2024-10-04", "2024-10-25", "2024-11-01", "2024-12-30", "2024-02-28"].entries()) {
        for (let k = 0; k < 6; k++) {
          const roll = dice(i * 100 + k + 1);
          const first = dayFromKey(day) ?? 0;
          const now = atMinute(first, 420 + roll(700));
          const busy = Array.from({ length: 6 + roll(30) }, () => { const start = atMinute(addDays(first, roll(12)), 420 + roll(130) * 5); return { start, end: start + (10 + roll(24) * 10) * MINUTE }; });
          const blocks = Array.from({ length: roll(4) }, (_, n) => { const start = atMinute(addDays(first, n), 540 + roll(20) * 15); return { start, end: start + 60 * MINUTE }; });
          const tasks = Array.from({ length: 1 + roll(12) }, (_, n) => task(`t${n}`, {
            minutes: [15, 30, 45, 60, 90, 120][roll(6)],
            ...(roll(4) ? { due: dayKey(addDays(first, roll(10) - 2)) } : {}), ...(roll(5) === 0 ? { dueMinute: 540 + roll(500) } : {}),
          } as Partial<FitTask>));
          const o: FitAsk = { tasks, busy: [...busy, ...blocks], blocks, now, hours: USUAL, ...(roll(4) === 0 ? { only: addDays(first, roll(6)) } : roll(3) === 0 ? { from: addDays(first, 7) } : {}) };
          holds(o, fitTasks(o));
        }
      }
    }));
  }

  it("keeps the working day on the clock when clocks change", () => {
    inZone("America/New_York", () => {
      // Clocks go forward on Sunday 10 March 2024.
      const f = fitTasks({ tasks: [task("a"), task("b", { minutes: 120 })], busy: [], blocks: [], now: new Date(2024, 2, 8, 17, 30).getTime(), hours: USUAL });
      expect(f.placed.map((p) => [dayKey(p.start), minuteOfDay(p.start)])).toEqual([["2024-03-11", 480], ["2024-03-11", 555]]);
    });
    inZone("Asia/Kathmandu", () => {
      const f = fitTasks({ tasks: [task("a")], busy: [], blocks: [], now: new Date(2024, 1, 5, 9, 1).getTime(), hours: USUAL });
      expect(new Date(f.placed[0]?.start ?? 0).getMinutes()).toBe(15);
    });
  });
});

describe("blocks that slipped", () => {
  it("each takes the next open time of its own length, whole", () => {
    const there = span(5, 9, 10);
    expect(nextOpen({ lengths: [60, 50, 300].map((m) => m * MINUTE), busy: [there, span(5, 11, 12)], blocks: [there], now: at(5, 8, 20), hours: USUAL })
      .map((s) => s && [new Date(s.start).getDate(), minuteOfDay(s.start), (s.end - s.start) / MINUTE])).toEqual([[5, 720, 60], [5, 795, 50], null]);
  });
});

describe("lengths", () => {
  it("are whole quarter hours", () => {
    expect([15, 25, 45, 60, 100, 240, 600, 0, -5, Number.NaN, "60", null].map(lengthOf)).toEqual([15, 30, 45, 60, 105, 240, 240, 60, 60, 60, 60, 60]);
  });
  it("are remembered per task, the oldest forgotten", () => {
    expect(parseLengths({ a: 30, b: 31, "with space": 30, c: "60", d: 90 })).toEqual({ a: 30, d: 90 });
    for (const bad of [null, [], "x", 4]) expect(parseLengths(bad)).toEqual({});
    let was: Record<string, number> = {};
    for (let i = 0; i < 320; i++) was = withLength(was, `t${i}`, 30);
    expect(Object.keys(was)).toHaveLength(300);
    expect(was.t0).toBeUndefined();
    expect(Object.keys(withLength({ a: 30, b: 45 }, "a", 90))).toEqual(["b", "a"]);
  });
  it("finds what a block would lie over", () => {
    expect(overWhat(span(5, 9, 10), [span(5, 10, 11)])).toBeNull();
    expect(overWhat(span(5, 9, 10.5), [span(5, 10, 11)])).toEqual(span(5, 10, 11));
  });
});

describe("what another app asks for", () => {
  const now = at(5, 9);
  const ask = (v: unknown) => readFitAsk({ fit: typeof v === "string" ? v : JSON.stringify(v) }, now);
  it("reads the day and the tasks", () => {
    expect(ask({ day: "2024-02-07", tasks: [{ id: "t1", title: " Write  it ", minutes: 25 }, { id: "t2", title: "Send it" }] }))
      .toEqual({ day: at(7, 0), tasks: [{ id: "t1", title: "Write it", minutes: 30 }, { id: "t2", title: "Send it", minutes: 60 }] });
  });
  it("drops what is not a task, twice the same one, and more than twenty", () => {
    expect(ask({ tasks: [null, 4, { id: "", title: "x" }, { id: "a b", title: "x" }, { id: "a\nb", title: "x" }, { id: "t".repeat(201), title: "x" }, { id: "t1", title: "\u202e\u0000 " }, { id: "t2", title: "One" }, { id: "t2", title: "Two" }] })?.tasks)
      .toEqual([{ id: "t2", title: "One", minutes: 60 }]);
    expect(ask({ tasks: Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: "x" })) })?.tasks).toHaveLength(ASK_MOST);
    expect(ask({ tasks: [{ id: "t1", title: "x".repeat(500), minutes: 1e9 }] })?.tasks[0]).toEqual({ id: "t1", title: "x".repeat(120), minutes: 240 });
  });
  it("reads a day that has passed, or is none, as no day", () => {
    for (const day of ["2024-02-04", "2024-02-31", "tomorrow", 7, null, "2099-01-01"]) expect(ask({ day, tasks: [{ id: "a", title: "x" }] })?.day).toBeNull();
    expect(ask({ day: "2024-02-05", tasks: [{ id: "a", title: "x" }] })?.day).toBe(at(5, 0));
  });
  it("is nothing for anything else", () => {
    for (const v of ["{", "[]", "null", { tasks: "x" }, { tasks: [] }, " ".repeat(50_000)]) expect(ask(v)).toBeNull();
    for (const p of [null, undefined, {}, { fit: 4 }, { fit: { tasks: [] } }, "fit"]) expect(readFitAsk(p, now)).toBeNull();
  });
});
