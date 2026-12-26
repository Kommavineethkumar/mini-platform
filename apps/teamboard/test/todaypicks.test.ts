import { describe, expect, it, vi } from "vitest";
import type { BoardData, Task } from "../src/core";
import { DAY_ENDS, MAX_PICKS, addPicks, boardLine, busyOn, clockWords, dropPicks, fitWords, freeMinutes, leftOver, leftOverWords, lengthWords, listToday, movedWords, parseKept, picksOn, placePick, planGroups, planParam, plannedAsk, plannedTimes, quickDays, setLength, settleDay, spansOn, todayKey, todayTasks, whenDue } from "../src/todayPicks";
import type { Kept } from "../src/todayPicks";
import { moveDates, putBack } from "../src/planDates";

const DAY = "2026-12-24"; // a Thursday
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, boardId: "b", workspaceId: "w", projectId: null, title: `Task ${id}`, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const kept = (days: Kept["days"]): Kept => ({ v: 1, days });
const pick = (id: string, minutes = 30) => ({ id, minutes });
const board = (tasks: Task[]): BoardData => ({ board: { id: "b", workspace: null, project: null, columns, fields: [], cardFields: [], template: null, onboarded: true } as BoardData["board"], tasks, people: [], can: { write: true, delete: true, columns: false } });

describe("what is kept", () => {
  it("reads nothing from anything that is not a kept list", () => {
    for (const raw of [undefined, null, 4, "x", [], {}, { v: 2, days: { [DAY]: { picks: [pick("a")] } } }, { v: 1, days: [1] }, { v: 1, days: { [DAY]: null, nope: { picks: [pick("a")] } } }, { v: 1, days: { [DAY]: { picks: "a" } } }])
      expect(parseKept(raw, DAY)).toEqual(kept({}));
  });
  it("keeps the good picks beside bad ones, once each, with a length that is offered", () => {
    const raw = { v: 1, days: { [DAY]: { picks: [pick("a", 45), pick("a", 60), { id: 3 }, null, { id: "", minutes: 30 }, { id: "b", minutes: 7 }, { id: "c" }], settled: "yes" } } };
    expect(parseKept(raw, DAY)).toEqual(kept({ [DAY]: { picks: [pick("a", 45), pick("b"), pick("c")] } }));
    expect(picksOn(parseKept({ v: 1, days: { [DAY]: { picks: Array.from({ length: 90 }, (_, n) => pick(`t${n}`)) } } }, DAY), DAY)).toHaveLength(MAX_PICKS);
  });
  it("drops days older than a week, and any more than a week ahead", () => {
    const days = Object.fromEntries(["2026-12-16", "2026-12-17", "2026-12-23", DAY, "2026-12-25", "2027-01-01", "2027-01-02"].map((d) => [d, { picks: [pick("a")] }]));
    expect(Object.keys(parseKept({ v: 1, days }, DAY).days)).toEqual(["2026-12-17", "2026-12-23", DAY, "2026-12-25", "2027-01-01"]);
  });
  it("has one list for each board", () => {
    expect([todayKey({}), todayKey({ project: "acct/prj_1" })]).toEqual(["teamboard.today.workspace", "teamboard.today.prj_1"]);
  });
  it("adds, takes out, gives a length and puts in order", () => {
    let k = addPicks(kept({}), DAY, [pick("a"), pick("b"), pick("c")]);
    expect(addPicks(k, DAY, [pick("b", 90)])).toBe(k); // already there, and its length is its own
    k = setLength(k, DAY, "b", 90);
    expect(picksOn(placePick(k, DAY, "c", "a"), DAY).map((p) => p.id)).toEqual(["c", "a", "b"]);
    expect(picksOn(placePick(k, DAY, "a", null), DAY).map((p) => p.id)).toEqual(["b", "c", "a"]);
    expect(picksOn(placePick(k, DAY, "a", "gone"), DAY).map((p) => p.id)).toEqual(["b", "c", "a"]);
    expect(placePick(k, DAY, "a", "a")).toBe(k);
    k = dropPicks(k, DAY, ["b"]);
    expect(picksOn(addPicks(k, DAY, [pick("b", 90)], 1), DAY)).toEqual([pick("a"), pick("b", 90), pick("c")]);
  });
  it("offers what was not finished on the last planned day, once", () => {
    const k = kept({ "2026-12-21": { picks: [pick("old")] }, "2026-12-23": { picks: [pick("a"), pick("b", 60), pick("c")] }, [DAY]: { picks: [pick("c")] } });
    expect(leftOver(k, DAY, (id) => id !== "a")).toEqual({ day: "2026-12-23", picks: [pick("b", 60)] });
    expect(leftOver(k, DAY, () => false)).toBeNull();
    // Carried over to a day still to come: that was settled the evening before.
    expect(leftOver({ v: 1, days: { ...k.days, "2026-12-28": { picks: [pick("b"), pick("a")] } } }, DAY, () => true)).toBeNull();
    const settled = settleDay(k, "2026-12-23", true);
    expect(leftOver(settled, DAY, () => true)).toBeNull();
    expect(parseKept(settled, DAY)).toEqual(settled);
    expect(leftOver(settleDay(settled, "2026-12-23", false), DAY, () => true)?.picks).toHaveLength(2);
    expect([leftOverWords("2026-12-23", DAY), leftOverWords("2026-12-18", "2026-12-21")]).toEqual(["Not finished yesterday", "Not finished on Friday"]);
  });
});

describe("choosing", () => {
  const all = [
    task("late1", { due: "2026-12-22" }), task("late2", { due: "2026-12-01", column: "doing" }), task("now", { due: DAY }), task("doing", { column: "doing" }), task("doing2", { column: "doing", due: "2026-12-30" }),
    task("week", { due: "2026-12-31" }), task("far", { due: "2027-01-01" }), task("free"), task("done", { column: "done", due: "2026-12-01" }), task("bot", { assignee: "bot:u/b" as Task["assignee"] }), task("odd", { column: "elsewhere" }),
  ];
  const input = { tasks: all, columns, doneColumn: "done", meId: "me", personal: true, today: DAY, picked: new Set<string>() };
  const shape = (i: Partial<typeof input> & { moved?: Map<string, string | null> } = {}) => Object.fromEntries(planGroups({ ...input, ...i }).map((g) => [g.id, g.tasks.map((t) => t.id)]));
  it("puts each open task once under the first group it fits, the longest slipped first", () => {
    expect(shape()).toEqual({ slipped: ["late2", "late1"], today: ["now"], doing: ["doing2", "doing"], week: ["week"], rest: ["far", "free"] });
  });
  it("leaves out what is picked, and a group with nothing in it", () => {
    expect(shape({ picked: new Set(["late1", "late2", "now"]) })).toEqual({ doing: ["doing2", "doing"], week: ["week"], rest: ["far", "free"] });
    expect(planGroups({ ...input, tasks: [] })).toEqual([]);
  });
  it("keeps a task whose date was just moved where it was", () => {
    const tasks = all.map((t) => (t.id === "late1" ? { ...t, due: "2026-12-25" } : t));
    expect(shape({ tasks }).slipped).toEqual(["late2"]);
    expect(shape({ tasks, moved: new Map([["late1", "2026-12-22"]]) }).slipped).toEqual(["late2", "late1"]);
  });
  it("on a team board shows only what is assigned to me", () => {
    const tasks = [task("mine", { assignee: "user:me" as Task["assignee"] }), task("hers", { assignee: "user:zoe" as Task["assignee"] }), task("nobody")];
    expect(shape({ tasks, personal: false })).toEqual({ rest: ["mine"] });
    expect(shape({ tasks, personal: false, meId: "" })).toEqual({});
  });
  it("says when in calm words", () => {
    expect(["2026-12-23", "2026-12-21", "2026-12-01", "2025-12-01", DAY, "2026-12-25", "2026-12-28", "2027-01-05"].map((d) => whenDue(d, DAY)))
      .toEqual(["Was due yesterday", "Was due Monday", "Was due Dec 1", "Was due Dec 1, 2025", "Due today", "Due tomorrow", "Due Monday", "Due Jan 5, 2027"]);
    expect([movedWords("2026-12-25", DAY), movedWords("2026-12-28", DAY), movedWords(null, DAY)]).toEqual(["Moved to tomorrow", "Moved to Monday, Dec 28", "Has no date now"]);
  });
  it("offers tomorrow and next Monday, once when they are the same day", () => {
    expect(quickDays(DAY).map((q) => [q.label, q.day, q.sub])).toEqual([["Tomorrow", "2026-12-25", "Fri, Dec 25"], ["Next week", "2026-12-28", "Mon, Dec 28"]]);
    expect(quickDays("2026-12-27").map((q) => q.label)).toEqual(["Tomorrow"]);
  });
});

describe("the time", () => {
  const events = (...list: [string, string][]) => ({ events: list.map(([start, end]) => ({ start, end, title: "secret" })) });
  it("reads only the times of today, and gives up on an answer that is not whole", () => {
    expect(busyOn(events([`${DAY}T09:00`, `${DAY}T10:30`], ["2026-12-23T22:00", `${DAY}T08:15`], [`${DAY}T00:00`, "2026-12-25T00:00"], [`${DAY}T17:00`, "2026-12-26T09:00"], ["2026-12-25T09:00", "2026-12-25T10:00"]), DAY))
      .toEqual([{ from: 540, to: 630 }, { from: 0, to: 495 }, { from: 1020, to: 1440 }]);
    for (const bad of [null, "x", {}, { events: [], problem: "Mini is locked." }, { events: [], incomplete: true }]) expect(busyOn(bad, DAY)).toBeNull();
    expect(busyOn({ events: [null, { start: 4, end: "x" }] }, DAY)).toEqual([]);
  });
  it("counts what nobody has taken before the working day ends", () => {
    const at = (h: number, m = 0) => h * 60 + m;
    expect(freeMinutes([], at(14, 32))).toBe(205); // 3 hr 28 min, down to a whole 5
    expect(freeMinutes([], at(5))).toBe(600); // not before the working day starts
    expect(freeMinutes([{ from: at(15), to: at(16) }, { from: at(15, 30), to: at(15, 45) }], at(14))).toBe(180);
    expect(freeMinutes([{ from: at(14, 10), to: at(17, 50) }], at(14))).toBe(0); // two gaps of ten minutes are no time to plan with
    expect(freeMinutes([{ from: at(17), to: at(20) }], at(16))).toBe(60);
    expect(freeMinutes([], at(19))).toBe(0);
    // the block for a task in the plan is that task's own time
    expect(freeMinutes([{ from: at(15), to: at(16) }], at(14), [{ from: at(15), to: at(16) }])).toBe(240);
  });
  it("counts the person's own hours, without lunch, up to when their day ends", () => {
    const at = (h: number, m = 0) => h * 60 + m, work = [{ from: at(10), to: at(13) }, { from: at(14), to: at(19) }];
    expect(freeMinutes([], at(9), [], work)).toBe(480);
    expect(freeMinutes([{ from: at(12), to: at(15) }], at(11), [], work)).toBe(300);
    expect(freeMinutes([], at(13, 30), [], work)).toBe(300);
    expect(freeMinutes([], at(9), [], [])).toBe(0);
    expect(fitWords([], { kind: "free", minutes: 60, now: 600, end: at(19) }, "en-US")).toBe("You have 1 hr free before 7 PM.");
    expect(fitWords([], { kind: "free", minutes: 60, now: 600, end: 1440 }, "en-US")).toBe("You have 1 hr free before midnight.");
  });
  it("finds the time a task already has, and what of it is today", () => {
    const events = [{ task: "a", eventId: "2", start: "2026-12-25T09:00", end: "2026-12-25T10:00" }, { task: "a", eventId: "1", start: `${DAY}T14:00`, end: `${DAY}T15:00` }, { task: "b", eventId: "3", start: "2026-12-28T09:00", end: "2026-12-28T09:30" }, null, { task: "c", eventId: "4", start: "x" }];
    const at = plannedTimes({ events }, ["a", "b", "c"], new Date(2026, 11, 24, 10).getTime());
    expect([...at].map(([id, all]) => [id, all.map((s) => s.eventId)])).toEqual([["a", ["1", "2"]], ["b", ["3"]]]);
    expect(spansOn([...at.values()].flat(), DAY)).toEqual([{ from: 840, to: 900 }]);
    expect(plannedTimes(null, ["a"], 0).size).toBe(0);
  });
  it("counts every block of a task as its own time, and one block for two of them once", () => {
    const at = (h: number) => `${DAY}T${h}:00`, ev = (task: string, eventId: string, from: number) => ({ task, eventId, start: at(from), end: at(from + 1) });
    const slots = [...plannedTimes({ events: [ev("a", "1", 14), ev("a", "2", 16), ev("notes:n:x", "3", 17), ev("notes:n:y", "3", 17)] }, ["a", "notes:n:x", "notes:n:y"], new Date(2026, 11, 24, 10).getTime()).values()].flat();
    const mine = spansOn(slots, DAY);
    expect(mine).toEqual([{ from: 840, to: 900 }, { from: 960, to: 1020 }, { from: 1020, to: 1080 }]);
    // A meeting at the time of the shared block stays busy.
    expect(freeMinutes([...mine, { from: 1020, to: 1080 }], 840, mine)).toBe(180);
  });
  it("asks Schedule for tasks by id and for to-dos by note and words", () => {
    const todo = { noteId: "n1", at: "2:Call the bank by Dec 24", title: "Call the bank", due: DAY };
    expect(plannedAsk("x", [{ id: "a", minutes: 30 }, { id: "notes:n1:q", minutes: 30, todo }])).toEqual({ app: "x", tasks: ["a"], todos: [{ id: "notes:n1:q", noteId: "n1", text: "Call the bank" }] });
    expect(plannedAsk("x", [{ id: "a", minutes: 30 }])).toEqual({ app: "x", tasks: ["a"] });
  });
  it("says in one sentence whether it fits", () => {
    const list = todayTasks([pick("a", 60), pick("b", 30), pick("c", 30)], [task("a"), task("b"), task("c")], "done");
    const free = (minutes: number, now = 600) => fitWords(list, { kind: "free", minutes, now }, "en-US");
    expect(fitWords(list, { kind: "none" }, "en-US")).toBe("3 tasks, 2 hr.");
    expect(free(210)).toBe("3 tasks, 2 hr. You have 3 hr 30 min free before 6 PM.");
    expect(free(90)).toBe("3 tasks, 2 hr. You have 1 hr 30 min free before 6 PM, so 30 min of it does not fit.");
    expect(free(0)).toBe("3 tasks, 2 hr. You have no free time left before 6 PM.");
    expect(free(0, DAY_ENDS)).toBe("3 tasks, 2 hr. It is past 6 PM, so no working time is left today.");
    expect(fitWords(list, { kind: "unread" }, "en-US")).toContain("could not be read");
    const free4 = { kind: "free", minutes: 60, now: 600 } as const;
    expect(fitWords(list, free4, "en-US", new Set(["a"]))).toMatch(/^3 tasks, 2 hr\. 1 is planned for another day\. You have 1 hr free before 6 PM\.$/);
    expect(fitWords(list, free4, "en-US", new Set(["a", "b", "c"]))).toBe("3 tasks, 2 hr. All are planned for another day.");
    const some = list.map((x) => ({ ...x, done: x.task.id !== "a" }));
    expect(fitWords(some, { kind: "none" })).toBe("1 task left, 1 hr.");
    expect(fitWords(some.map((x) => ({ ...x, done: true })), { kind: "none" })).toBe("All 3 tasks you picked are done.");
    expect([fitWords([], { kind: "none" }), fitWords([], { kind: "free", minutes: 60, now: 600 }, "en-US")]).toEqual(["", "You have 1 hr free before 6 PM."]);
  });
  it("words lengths and the clock", () => {
    expect([0, 15, 60, 135].map(lengthWords)).toEqual(["0 min", "15 min", "1 hr", "2 hr 15 min"]);
    expect([clockWords(1080, "en-US"), clockWords(870, "en-US"), clockWords(1080, "de-DE")]).toEqual(["6 PM", "2:30 PM", "18:00"]);
  });
});

it("the line above the board, and the list for other apps", () => {
  const tasks = [task("a", { column: "done" }), task("b", { column: "doing", due: DAY })];
  expect(boardLine([])).toBeNull();
  expect(boardLine(todayTasks([pick("a"), pick("gone"), pick("b")], tasks, "done"))).toEqual({ text: "Today: 1 of 2 done", next: "Task b" });
  expect(boardLine(todayTasks([pick("a")], tasks, "done"))).toEqual({ text: "Today: 1 of 1 done", next: null });
  expect(listToday(kept({ [DAY]: { picks: [pick("b", 45), pick("gone"), pick("a")] } }), DAY, board(tasks))).toEqual([
    { id: "b", title: "Task b", minutes: 45, column: "Doing", columnId: "doing", due: DAY, done: false },
    { id: "a", title: "Task a", minutes: 30, column: "Done", columnId: "done", due: null, done: true },
  ]);
  expect([planParam({ plan: "today" }), planParam({ plan: true }), planParam(null)]).toEqual([true, false, false]);
});

describe("moving dates", () => {
  /** A board whose tasks a teammate can change behind the view's back. */
  const source = (tasks: Task[]) => {
    let list = tasks, clock = 100;
    const found = vi.fn();
    return {
      found, get: (id: string) => list.find((t) => t.id === id), set: (id: string, o: Partial<Task>) => { list = list.map((t) => (t.id === id ? { ...t, ...o, updatedAt: ++clock } : t)); }, drop: (id: string) => { list = list.filter((t) => t.id !== id); },
      board: { found, read: vi.fn(async (): Promise<BoardData | null> => board(list)), save: vi.fn(async (t: Task, c: { to: string | null }) => { list = list.map((x) => (x.id === t.id ? { ...x, due: c.to, updatedAt: ++clock } : x)); return list.find((x) => x.id === t.id) as Task; }) },
    };
  };
  const late = () => [task("a", { due: "2026-12-20" }), task("b", { due: "2026-12-21" }), task("c", { due: "2026-12-22" })];
  it("moves each, leaves what a teammate moved or removed, and names it", async () => {
    const seen = late(), s = source(seen);
    s.set("b", { due: "2026-12-30" }); s.drop("c");
    const r = await moveDates(seen, "2026-12-25", s.board);
    expect(r.changed.map((c) => [c.id, c.due])).toEqual([["a", "2026-12-20"]]);
    expect([...r.notes]).toEqual([["b", "“Task b” was changed a moment ago, so it was left as it is."], ["c", "“Task c” is no longer on this board."]]);
    expect(s.get("b")?.due).toBe("2026-12-30");
  });
  it("puts back only what nobody changed since", async () => {
    const seen = late(), s = source(seen);
    const r = await moveDates(seen, null, s.board);
    expect(r.changed).toHaveLength(3);
    s.set("b", { title: "Renamed" });
    const back = await putBack(r.changed, null, s.board);
    expect(back.changed.map((c) => c.id)).toEqual(["a", "c"]);
    expect([s.get("a")?.due, s.get("b")?.due, s.get("c")?.due]).toEqual(["2026-12-20", null, "2026-12-22"]);
    expect(back.notes.get("b")).toBe("“Renamed” has changed since, so it was left as it is.");
  });
  it("changes nothing when the board cannot be read", async () => {
    const s = source(late());
    s.board.read.mockResolvedValueOnce(null);
    const r = await moveDates(late(), "2026-12-25", s.board);
    expect([r.changed.length, r.notes.size, s.board.save.mock.calls.length]).toEqual([0, 3, 0]);
  });
  it("looks at the board after an answer is lost, and stops at a failure that holds for all", async () => {
    const seen = late(), s = source(seen);
    s.board.save.mockImplementationOnce(async (t) => { s.set(t.id, { due: "2026-12-25" }); throw Object.assign(new Error("gone"), { code: "network_error" }); });
    s.board.save.mockImplementationOnce(async () => { throw Object.assign(new Error("no"), { code: "forbidden" }); });
    const r = await moveDates(seen, "2026-12-25", s.board);
    expect(r.changed.map((c) => c.id)).toEqual(["a"]);
    expect(s.found).toHaveBeenCalledOnce();
    expect([r.notes.get("b"), r.notes.get("c")]).toEqual(["“Task b”: no", "Not tried, because the one before it could not be saved."]);
  });
});
