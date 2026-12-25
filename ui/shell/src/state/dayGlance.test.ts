import { describe, expect, it } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { readByTime } from "./byTime";
import { dayKey, gapsOn, lookAt, readDates, readEvents, readGlance, readRoutines, readTasks, readTodos, together, type Glance } from "./dayGlance";
import { askGlance, glanceSources } from "./dayGlanceAsk";
import { parseQuickAdd } from "./quickAdd";

// Thursday 24 December 2026, 11:20.
const NOW = new Date(2026, 11, 24, 11, 20).getTime();
const R = { now: NOW, order: "dmy" as const };
const day = (m: number, d: number, h = 0, min = 0, y = 2026) => new Date(y, m - 1, d, h, min).getTime();
const read = (q: string) => readGlance(q, R);
const said = (g: Glance | null) => (!g ? null : "from" in g ? [g.ask, dayKey(g.from), dayKey(g.to)].join(" ") : g.ask);

describe("reading the question", () => {
  it("takes a day by itself, in the words quick add reads days in", () => {
    expect(["today", "Tomorrow", "monday", "next friday", "14 jan", "Jan 14", "in 3 days", "2027-01-14", "today?"].map((q) => said(read(q)))).toEqual([
      "day 2026-12-24 2026-12-24", "day 2026-12-25 2026-12-25", "day 2026-12-28 2026-12-28", "day 2026-12-25 2026-12-25", "day 2027-01-14 2027-01-14", "day 2027-01-14 2027-01-14",
      "day 2026-12-27 2026-12-27", "day 2027-01-14 2027-01-14", "day 2026-12-24 2026-12-24",
    ]);
  });
  it("takes weeks, my day and agenda, alone or with a day", () => {
    expect(["this week", "next week", "my day", "agenda", "my agenda", "agenda tomorrow", "what's on monday", "what do I have next week", "due friday"].map((q) => said(read(q)))).toEqual([
      "week 2026-12-24 2026-12-27", "week 2026-12-28 2027-01-03", "day 2026-12-24 2026-12-24", "day 2026-12-24 2026-12-24", "day 2026-12-24 2026-12-24",
      "day 2026-12-25 2026-12-25", "day 2026-12-28 2026-12-28", "week 2026-12-28 2027-01-03", "day 2026-12-25 2026-12-25",
    ]);
  });
  it("ends this week and starts the next where the person's week starts, as finding by time does", () => {
    const at = (q: string, weekStart: number) => said(readGlance(q, { ...R, weekStart }));
    expect([at("this week", 0), at("next week", 0), at("free next week", 0)]).toEqual(["week 2026-12-24 2026-12-26", "week 2026-12-27 2027-01-02", "free 2026-12-27 2027-01-02"]);
    expect([at("this week", 6), at("next week", 6)]).toEqual(["week 2026-12-24 2026-12-25", "week 2026-12-26 2027-01-01"]);
    // Asked on a Sunday, and on the last day of a week that starts on one.
    expect([[27, 0], [27, 1], [26, 0]].map(([d, weekStart]) => said(readGlance("this week", { now: day(12, d as number, 9), order: "dmy", weekStart: weekStart as number })))).toEqual(["week 2026-12-27 2027-01-02", "week 2026-12-27 2026-12-27", "week 2026-12-26 2026-12-26"]);
    for (const weekStart of [0, 1, 6]) {
      const g = readGlance("next week", { ...R, weekStart }), t = readByTime("events next week", { ...R, weekStart });
      expect(g && "from" in g ? [g.from, g.to] : null).toEqual(t?.span ? [t.span.from, new Date(2027, 0, new Date(t.span.to).getDate() - 1).getTime()] : "no span");
    }
  });
  it("takes what's next, due, overdue and free", () => {
    expect(["what's next", "whats next?", "up next", "next meeting"].map((q) => said(read(q)))).toEqual(["next", "next", "next", "next"]);
    expect([read("due"), read("what's due"), read("overdue")]).toEqual([{ ask: "due", late: false }, { ask: "due", late: false }, { ask: "due", late: true }]);
    expect(["free", "free tomorrow", "am i free on friday?", "free next week"].map((q) => said(read(q)))).toEqual(["free 2026-12-24 2027-01-07", "free 2026-12-25 2026-12-25", "free 2026-12-25 2026-12-25", "free 2026-12-28 2027-01-03"]);
    expect(read("free")).toMatchObject({ loose: true });
  });
  it("leaves an ordinary search ordinary", () => {
    for (const q of ["", "to", "today's plan", "today notes", "next", "next tab", "due diligence", "free software", "sun", "mon", "sat", "3/4", "friday demo", "friday 3pm", "tomorrow morning run", "every monday", "week", "this weekend trip", "due diligence friday", "weekly", "may", "calendar"]) expect([q, read(q)]).toEqual([q, null]);
  });
  it("is never both a look and something to make", () => {
    for (const q of ["today", "tomorrow", "next friday", "14 jan", "this week", "what's next", "due", "due friday", "overdue", "free", "free tomorrow", "free friday", "agenda tomorrow", "my day", "in 3 days"]) { expect(read(q)).not.toBeNull(); expect(parseQuickAdd(q, R)).toBeNull(); }
    for (const q of ["lunch tomorrow 1pm", "send invoice by friday", "remind me tomorrow at 9 to call", "free friday 2pm"]) { expect(read(q)).toBeNull(); expect(parseQuickAdd(q, R)).not.toBeNull(); }
  });
});

const ev = (id: string, title: string, start: string, end: string, more: object = {}) => ({ id, title, start, end, day: start.slice(0, 10), ...more });
const events = (list: object[], more: object = {}, from = day(12, 24)) => readEvents({ events: list, truncated: false, ...more }, "dev.mini.schedule", from, NOW);
const BOARD = { board: { workspace: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] } };
const task = (id: string, due: string | null, more: object = {}) => ({ id, title: `Task ${id}`, column: "To do", columnId: "todo", due, assignee: null, ...more });

describe("what the apps say, as things", () => {
  it("keeps an Only me event for the person and marks it, and a busy block takes time without being shown", () => {
    const k = events([ev("a", "Doctor", "2026-12-24T15:00", "2026-12-24T16:00", { private: true }), { title: "A private event", start: "2026-12-24T17:00", end: "2026-12-24T18:00", busy: true }]);
    expect(k.things.map((t) => [t.title, t.hit?.facts])).toEqual([["Doctor", { private: true }]]);
    expect(k.busy).toHaveLength(2);
  });
  it("leaves out an event of a shared schedule that is not theirs, and says how many", () => {
    const k = events([ev("a", "Mine", "2026-12-24T15:00", "2026-12-24T16:00", { yours: true }), ev("b", "Theirs", "2026-12-24T15:00", "2026-12-24T16:00", { yours: false }), ev("c", "Not known", "2026-12-24T17:00", "2026-12-24T17:30")]);
    expect(k.things.map((t) => t.title)).toEqual(["Mine", "Not known"]);
    expect([k.others.length, k.busy.length]).toEqual([1, 2]);
  });
  it("shows an event that runs on from the day before, with no time of its own", () => {
    const k = events([ev("trip", "Trip", "2026-12-23T09:00", "2026-12-26T12:00")]);
    expect(k.things[0]).toMatchObject({ day: day(12, 24), at: null, hit: { params: { eventId: "trip", day: "2026-12-23" } } });
  });
  it("throws for a schedule it could not read, so it is named as not answering", () => {
    expect(() => events([], { problem: "Mini is locked." })).toThrow("locked");
  });
  it("leaves out tasks that are done or have no day, and other people's on a shared board", () => {
    const list = [task("a", "2026-12-24"), task("b", "2026-12-20"), task("c", null), task("d", "2026-12-24", { column: "Done", columnId: "done" }), task("e", "2026-12-24", { assignee: "Sam" }), task("f", "2026-12-24", { assignee: "Ana" })];
    expect(readTasks({ ...BOARD, tasks: list }, undefined, "b", NOW).things.map((t) => [t.ref, t.late, t.who])).toEqual([["a", false, ""], ["b", true, ""], ["e", false, "Sam"], ["f", false, "Ana"]]);
    const shared = readTasks({ ...BOARD, tasks: list }, { tasks: [list[4]] }, "b", NOW);
    expect(shared.things.map((t) => t.ref)).toEqual(["a", "b", "e"]);
    expect(shared.others).toEqual([day(12, 24)]);
  });
  it("opens a to-do's note at its line", () => {
    const k = readTodos({ todos: [{ id: "n1:2", noteId: "n1", note: "Groceries", text: "Buy milk", due: "2026-12-24", open: "2:abc" }], more: false }, "notes", NOW);
    expect(k.things[0]).toMatchObject({ title: "Buy milk", where: "Groceries", hit: { kind: "note", ref: "n1", title: "Groceries", params: { todo: "2:abc" } } });
  });
  it("knows a daily routine's later runs, and leaves out one that runs all day long or is off", () => {
    const at = day(12, 24, 17), r = (id: string, kind: string, more: object = {}) => ({ id, label: id, enabled: true, host: { nextAt: at }, schedule: { kind }, ...more });
    const k = readRoutines({ routines: [r("daily", "daily"), r("work", "weekdays"), r("fri", "days", { schedule: { kind: "days", days: [5] } }), r("cron", "cron"), r("hourly", "hours"), r("off", "daily", { enabled: false })] }, "rec", day(12, 26), NOW);
    expect(k.things.map((t) => `${t.ref} ${new Date(t.at ?? 0).getDate()} ${new Date(t.at ?? 0).getHours()}`)).toEqual(["daily 24 17", "daily 25 17", "daily 26 17", "work 24 17", "work 25 17", "fri 24 17", "fri 25 17", "cron 24 17"]);
  });
});

describe("free time", () => {
  const at = (h: number, m = 0) => day(12, 25, h, m), said = (g: { start: number; end: number }[]) => g.map((x) => [x.start, x.end].map((t) => new Date(t).toTimeString().slice(0, 5)).join("-"));
  it("is the open stretches of an hour or more in working hours, from a quarter hour on", () => {
    expect(said(gapsOn(day(12, 25), [{ start: at(9), end: at(10, 10) }, { start: at(10), end: at(10, 5) }, { start: at(11), end: at(12) }, { start: at(12, 50), end: at(15) }], NOW))).toEqual(["08:00-09:00", "15:00-18:00"]);
  });
  it("starts from now today, and a weekend has none", () => {
    expect(said(gapsOn(day(12, 24), [], NOW))).toEqual(["11:30-18:00"]);
    expect(gapsOn(day(12, 26), [], NOW)).toEqual([]);
  });
  it("goes by the person's own hours where Schedule has them, without lunch, and none on their day off", () => {
    const working = new Map([["2026-12-24", { off: false, parts: [{ from: 600, to: 780 }, { from: 840, to: 1140 }] }], ["2026-12-25", { off: true, parts: [] }], ["2026-12-26", { off: false, parts: [{ from: 1200, to: 1440 }] }]]);
    expect(said(gapsOn(day(12, 24), [], NOW, working))).toEqual(["11:30-13:00", "14:00-19:00"]);
    expect(gapsOn(day(12, 25), [], NOW, working)).toEqual([]);
    expect(said(gapsOn(day(12, 26), [], NOW, working))).toEqual(["20:00-00:00"]);
    // A day nothing is known of goes by the common hours.
    expect(said(gapsOn(day(12, 28), [], NOW, working))).toEqual(["08:00-18:00"]);
    expect(lookAt(read("free tomorrow") as Glance, { ...events([]), working }, NOW)).toMatchObject({ gaps: [], afterGap: { day: day(12, 26) } });
  });
  const loose = read("free") as Glance;
  it("asked without a day, answers with the first day that has any", () => {
    const full = events([ev("a", "Workshop", "2026-12-24T08:00", "2026-12-24T18:00")]);
    expect(lookAt(loose, full, NOW)).toMatchObject({ gaps: [{ day: day(12, 25) }], things: [] });
  });
  it("says the next free time after a day with none", () => {
    const g = read("free tomorrow") as Glance, look = lookAt(g, events([ev("a", "Workshop", "2026-12-25T08:00", "2026-12-25T18:00")]), NOW);
    expect([look.gaps, look.afterGap?.day, look.things.map((t) => t.title)]).toEqual([[], day(12, 28), ["Workshop"]]);
  });
  it("never calls a day free that Schedule did not answer for", () => {
    const g = read("free 14 jan") as Glance;
    const look = lookAt(g, events([ev("a", "Standup", "2027-01-14T09:00", "2027-01-14T09:15")], { truncated: true }, day(1, 14, 0, 0, 2027)), NOW);
    expect([look.gaps, look.incomplete]).toEqual([[], true]);
  });
});

describe("dates of the apps picked in Schedule", () => {
  const date = (o: object = {}) => ({ app: "dev.mini.trips", appName: "Trips", icon: "map", id: "t1", title: "Tuscany", day: "2026-12-26", until: "2026-12-28", detail: "Florence", open: { view: "main", params: { trip: "t1" } }, ...o });
  const at = (list: object[], from = day(12, 24)) => readDates({ dates: list }, from, NOW).things;
  it("are things of their day that open in their own app", () => {
    expect(at([date()])).toEqual([{ kind: "date", ref: "t1", title: "Tuscany", appId: "dev.mini.trips", day: day(12, 26), at: null, end: null, late: false, over: false, who: "", where: "Trips · Florence", date: { appName: "Trips", icon: "map", params: { trip: "t1" } } }]);
    expect(at([date({ until: undefined, day: "2026-12-24", time: "09:40", minutes: 90 })])[0]).toMatchObject({ at: day(12, 24, 9, 40), end: day(12, 24, 11, 10), over: true });
    // One that runs over the days asked about stands on the first of them; one that is over is not there.
    expect([at([date()], day(12, 27)).map((t) => t.day), at([date()], day(12, 29))]).toEqual([[day(12, 27)], []]);
    expect(at([date({ open: { view: "list", params: { a: 1 } } })])[0]?.date?.params).toEqual({});
    expect(at([date({ title: "" }), date({ day: "soon" }), date({ app: 7 }), null as unknown as object])).toEqual([]);
  });
  it("are part of a day and a week, and of nothing else that is asked", () => {
    const known = together([readDates({ dates: [date()] }, day(12, 24), NOW)]);
    const titles = (q: string) => { const l = lookAt(read(q) as Glance, known, NOW); return [...l.things, ...(l.after ? [l.after] : [])].map((t) => t.title); };
    expect(["14 jan", "this week", "saturday", "what's next", "due", "free saturday"].map(titles)).toEqual([[], ["Tuscany"], ["Tuscany"], [], [], []]);
  });
});

describe("picking what the question is about", () => {
  const known = together([
    events([ev("over", "Breakfast", "2026-12-24T08:00", "2026-12-24T09:00"), ev("on", "Standup", "2026-12-24T11:00", "2026-12-24T11:30"), ev("b", "Review", "2026-12-24T15:00", "2026-12-24T16:00"), ev("c", "Dinner", "2026-12-27T19:00", "2026-12-27T21:00")]),
    readTasks({ ...BOARD, tasks: [task("late", "2026-12-20"), task("now", "2026-12-24"), task("far", "2027-01-20")] }, undefined, "b", NOW),
  ]);
  const look = (q: string) => lookAt(read(q) as Glance, known, NOW);
  it("a day: late things apart, what has no time before what has", () => {
    expect([look("today").late.map((t) => t.ref), look("today").things.map((t) => t.ref)]).toEqual([["late"], ["now", "over", "on", "b"]]);
    expect(look("tomorrow")).toMatchObject({ late: [], things: [], after: { ref: "c" } });
  });
  it("what's next: what is on, the next event and the next thing due", () => {
    expect(look("what's next").things.map((t) => t.ref)).toEqual(["on", "b", "now"]);
  });
  it("due: the week ahead, and only late ones for overdue", () => {
    expect([look("due").late.length, look("due").things.map((t) => t.ref), look("due").after?.ref]).toEqual([1, ["now"], "far"]);
    expect([look("overdue").late.map((t) => t.ref), look("overdue").things]).toEqual([["late"], []]);
  });
});

describe("asking", () => {
  const act = (id: string, appId: string, appName: string, sideEffect = "none") => ({ id, appId, appName, title: id, sideEffect, input: {} }) as unknown as ActionInfo;
  const ALL = [act("schedule.events.list.v1", "s", "Schedule"), act("teamboard.tasks.list.v1", "b", "Board"), act("notes.todos.dated.v1", "n", "Notes"), act("platform.reminder.list.v1", "p", "Platform tools"), act("recipes.routines.list.v1", "r", "Recipes")];
  const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });
  const ctx = { workspace: "w" };
  it("asks Schedule for the working hours only about free time, and does without when it cannot say", async () => {
    const HOURS = { ...ALL[0], id: "schedule.hours.read.v1" } as (typeof ALL)[number], own = { own: true, days: [{ day: "2026-12-24", off: true, hours: [] }] };
    const run = async (q: string, hours: () => unknown) => {
      const calls: string[] = [];
      const r = await askGlance(read(q) as Glance, [...ALL, HOURS], async (x) => { calls.push(x.action); return x.action === HOURS.id ? ok(hours()) : ok({ events: [] }); }, ctx, NOW);
      return { r, asked: calls.includes(HOURS.id) };
    };
    expect((await run("today", () => own)).asked).toBe(false);
    const free = await run("free today", () => own);
    expect([free.asked, free.r.known.working?.get("2026-12-24")]).toEqual([true, { off: true, parts: [] }]);
    for (const none of [() => ({ ...own, own: false }), () => null, () => { throw new Error("no"); }]) {
      const { r } = await run("free today", none);
      expect([r.known.working, r.failed, r.missing]).toEqual([undefined, [], []]);
    }
  });
  it("asks only read-only actions that this question needs, in this workspace", async () => {
    const calls: InvokeRequest[] = [];
    await askGlance(read("due") as Glance, ALL, async (r) => { calls.push(r); return ok({}); }, ctx, NOW);
    expect(calls.map((c) => [c.action, c.context?.workspace])).toEqual([["teamboard.tasks.list.v1", "w"], ["notes.todos.dated.v1", "w"]]);
    expect(calls[1]?.input).toEqual({ today: "2026-12-24", from: "2026-11-24", to: "2027-01-23" });
    expect(glanceSources(read("today") as Glance, [act("schedule.events.list.v1", "s", "Schedule", "local")]).size).toBe(0);
  });
  it("names an app that fails and leaves out one that is not here", async () => {
    const r = await askGlance(read("today") as Glance, ALL.slice(0, 2), async (x) => { if (x.action.startsWith("schedule")) throw new Error("no"); return ok({ ...BOARD, tasks: [task("a", "2026-12-24")] }); }, ctx, NOW);
    expect([r.failed, r.missing, r.known.things.map((t) => t.hit?.workspace)]).toEqual([["Schedule"], ["event"], ["w"]]);
  });
  it("asks Schedule for the picked apps' dates, names one that kept silent, and does without them", async () => {
    const list = [ALL[0] as ActionInfo, act("schedule.dates.day.v1", "s", "Schedule")];
    const go = (dates: () => InvokeResponse) => askGlance(read("tomorrow") as Glance, list, async (r) => (r.action === "schedule.dates.day.v1" ? dates() : ok({ events: [] })), ctx, NOW);
    const r = await go(() => ok({ dates: [{ app: "dev.mini.bills", appName: "Bills", id: "b", title: "Rent", day: "2026-12-25" }], silent: ["Trips"] }));
    expect([r.known.things.map((t) => t.title), r.failed, r.missing]).toEqual([["Rent"], ["Trips"], []]);
    const none = await go(() => { throw new Error("no"); });
    expect([none.known.things, none.failed, none.missing]).toEqual([[], [], []]);
  });
  it("asks whose tasks they are only on a board that is shared", async () => {
    const asked: unknown[] = [];
    const go = (workspace: string | null) => askGlance(read("due") as Glance, [ALL[1] as ActionInfo], async (r) => { asked.push((r.input as { assignee?: string }).assignee); return ok({ board: { ...BOARD.board, workspace }, tasks: [] }); }, ctx, NOW);
    await go(null); await go("Studio");
    expect(asked).toEqual([undefined, undefined, "me"]);
  });
});
