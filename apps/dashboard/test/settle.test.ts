// Closing the day: which tasks stand to be settled, where they go, what the press says and does, what is kept, what Undo touches.
import { describe, expect, it, vi } from "vitest";
import {
  boardOf, carryDays, choiceOf, dueWords, hintWords, morningOf, parseCarried, pressWords, settleItems, settledWords, stepsOf, withDay, addMoved,
  type Board, type CarriedDay, type Choice, type Moved, type Step, type Task,
} from "../src/core/settle";
import { runSettle, runUndo, type SettleBoard } from "../src/core/settleRun";

const at = (y: number, m: number, d: number, h = 17) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 1, 14), TODAY = "2026-01-14"; // a Wednesday
const WEEKEND = [6, 7];
const days = carryDays(NOW, WEEKEND);
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, due: "", column: "todo", done: false, changed: 100, blocked: false, bot: false, ...o });
const board = (tasks: Task[], o: Partial<Board> = {}): Board => ({ tasks, doneName: "Done", doneColumn: "done", review: false, readOnly: false, place: "Launch", held: tasks.length, ...o });
const items = (b: Board, picks: string[] = [], o: { canPick?: boolean; carried?: CarriedDay[] } = {}) => settleItems({ board: b, picks, today: TODAY, canPick: o.canPick ?? true, carried: o.carried ?? [] });
const steps = (b: Board, picks: string[] = [], chosen: Record<string, Choice> = {}, now = days) => stepsOf(items(b, picks), new Map(Object.entries(chosen)), now, TODAY, true);
const labels = (d: ReturnType<typeof carryDays>) => d.map((x) => [x.label, x.day]);

describe("the days a task can go to", () => {
  it("is tomorrow, or next week", () => { expect(labels(days)).toEqual([["Tomorrow", "2026-01-15"], ["Next week", "2026-01-19"]]); });
  it("names Monday on a Friday and on a Saturday, with tomorrow still there, and offers no day twice", () => {
    expect(labels(carryDays(at(2026, 1, 16), WEEKEND))).toEqual([["Monday", "2026-01-19"], ["Tomorrow", "2026-01-17"]]);
    expect(labels(carryDays(at(2026, 1, 17), WEEKEND))).toEqual([["Monday", "2026-01-19"], ["Tomorrow", "2026-01-18"]]);
    expect(labels(carryDays(at(2026, 1, 18), WEEKEND))).toEqual([["Tomorrow", "2026-01-19"]]);
  });
  it("follows the days off where the person is", () => {
    expect(labels(carryDays(at(2026, 1, 15), [5, 6]))).toEqual([["Sunday", "2026-01-18"], ["Tomorrow", "2026-01-16"]]);
  });
  it("goes by the person's own working days where they are known", () => {
    /** 2026-01-11 is a Sunday. The days off are 1 for Monday to 7 for Sunday, over the days Schedule answers for. */
    const working = (from: Date, off: number[]) => new Map(Array.from({ length: 16 }, (_, i) => {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, 12), rest = off.includes(d.getDay() || 7);
      return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, { off: rest, parts: rest ? [] : [{ from: 540, to: 1080 }] }] as const;
    }));
    const from = (d: number, off: number[]) => labels(carryDays(at(2026, 1, d), WEEKEND, working(new Date(2026, 0, d), off)));
    // Sunday to Thursday: Thursday goes to Sunday, which starts the next week.
    expect(from(15, [5, 6])).toEqual([["Sunday", "2026-01-18"], ["Tomorrow", "2026-01-16"]]);
    expect(from(13, [5, 6])).toEqual([["Tomorrow", "2026-01-14"], ["Next week", "2026-01-18"]]);
    // A free Wednesday: Tuesday goes to Thursday, and next week still starts after the weekend.
    expect(from(13, [3, 6, 7])).toEqual([["Thursday", "2026-01-15"], ["Tomorrow", "2026-01-14"], ["Next week", "2026-01-19"]]);
    // Monday off too: one run of three, and Tuesday starts the week.
    expect(from(16, [6, 7, 1])).toEqual([["Tuesday", "2026-01-20"], ["Tomorrow", "2026-01-17"]]);
    expect(from(16, [6, 7, 2])).toEqual([["Monday", "2026-01-19"], ["Tomorrow", "2026-01-17"]]);
    // Thursdays only, seen from a day off, and every day.
    expect(from(14, [1, 2, 3, 5, 6, 7])).toEqual([["Tomorrow", "2026-01-15"]]);
    expect(from(14, [])).toEqual([["Tomorrow", "2026-01-15"], ["Next week", "2026-01-19"]]);
    // Nothing known: the weekend where the person is.
    expect(labels(carryDays(at(2026, 1, 15), [5, 6], new Map()))).toEqual([["Sunday", "2026-01-18"], ["Tomorrow", "2026-01-16"]]);
  });
  it("counts calendar days over a clock change, a leap day and a new year", () => {
    expect(carryDays(at(2026, 3, 27, 23), WEEKEND)[0]?.day).toBe("2026-03-30"); // Europe's clocks change on the 29th
    expect(carryDays(at(2026, 10, 30, 23), WEEKEND)[0]?.day).toBe("2026-11-02"); // America's on the 1st
    expect(carryDays(at(2028, 2, 28), WEEKEND)[0]?.day).toBe("2028-02-29");
    expect(carryDays(at(2026, 12, 31), WEEKEND)[0]?.day).toBe("2027-01-01");
  });
  it("says when a task was due without calling it late", () => {
    expect(["2026-01-14", "2026-01-13", "2026-01-10", "2025-12-03", "2026-01-16"].map((d) => dueWords(d, TODAY))).toEqual(["Due today", "Was due yesterday", "Was due Saturday", "Was due Dec 3, 2025", "Due Friday"]);
  });
});

describe("what is still open", () => {
  it("is what was picked for today, then due today, then due before, and nothing of a bot's, done or for a later day", () => {
    const b = board([task("old", { due: "2026-01-02" }), task("late", { due: "2026-01-13" }), task("now", { due: TODAY }), task("p1"), task("p2", { due: "2026-01-16" }), task("next", { due: "2026-01-15" }), task("bot", { due: TODAY, bot: true }), task("done", { due: TODAY, done: true })]);
    expect(items(b, ["p2", "p1", "gone"]).map((i) => [i.id, i.note])).toEqual([["p2", "Picked for today, due Friday"], ["p1", "Picked for today"], ["now", "Due today"], ["late", "Was due yesterday"], ["old", "Was due Jan 2"]]);
  });
  it("offers only what the board takes: no tick for a review or a task that waits, nothing where the person may only look", () => {
    const can = (i: ReturnType<typeof items>) => i.map((x) => [x.canMove, x.canDone]);
    expect(can(items(board([task("a", { due: TODAY }), task("b", { due: TODAY, blocked: true })])))).toEqual([[true, true], [true, false]]);
    expect(can(items(board([task("a", { due: TODAY })], { review: true })))).toEqual([[true, false]]);
    expect(can(items(board([task("a", { due: TODAY })], { readOnly: true })))).toEqual([[false, false]]);
    // An older Board has no way to plan a later day: a task without a date can be done or left.
    expect(can(items(board([task("a"), task("b", { due: TODAY })]), ["a"], { canPick: false }))).toEqual([[false, true], [true, true]]);
  });
  it("leaves out what was settled, even while the board's answer is from before, and brings back what a teammate dated again", () => {
    const moved: Moved = { id: "a", title: "A", kind: "due", was: TODAY, to: "2026-01-15", stamp: 200 }, carried = [{ day: TODAY, moved: [moved], left: ["b"] }];
    expect(items(board([task("a", { due: TODAY, changed: 100 }), task("b", { due: TODAY })]), [], { carried })).toEqual([]);
    expect(items(board([task("a", { due: "2026-01-15", changed: 200 })]), ["a"], { carried })).toEqual([]);
    expect(items(board([task("a", { due: TODAY, changed: 300 })]), [], { carried }).map((i) => i.id)).toEqual(["a"]);
  });
  it("reads the Board's answer strictly", () => {
    for (const bad of [null, 1, {}, { tasks: [] }, { tasks: [], board: { columns: [] } }]) expect(boardOf(bad)).toBeNull();
    const b = boardOf({ board: { workspace: "Acme", project: null, columns: [{ id: "a", name: "To do" }, { id: "z", name: "Shipped" }], readOnly: true }, tasks: [null, { id: "t", title: " A  task ", columnId: "z", due: "soon", assignee: "bot:me/x", updatedAt: "x" }, { id: "u" }] });
    expect(b).toMatchObject({ doneName: "Shipped", doneColumn: "z", readOnly: true, review: false, place: "Acme", tasks: [{ id: "t", title: "A task", due: "", done: true, bot: true, changed: 0 }] });
    // A team finishes its tasks on the board itself: none is ticked here.
    expect(boardOf({ board: { columns: [{ id: "z", name: "Done" }], finishOnBoard: true }, tasks: [] })?.review).toBe(true);
  });
});

describe("what the press does", () => {
  const b = board([task("a", { due: TODAY }), task("b", { due: "2026-01-12" }), task("p"), task("q", { due: "2026-01-16" })]);
  it("moves a date only when it is today or past, and puts the others in the plan of the day", () => {
    expect(steps(b, ["p", "q", "a"], { b: "week" }).map((s) => [s.id, s.kind, "to" in s ? s.to : "", "pick" in s ? s.pick : ""])).toEqual([["p", "pick", "2026-01-15", ""], ["q", "pick", "2026-01-15", ""], ["a", "due", "2026-01-15", true], ["b", "due", "2026-01-19", false]]);
  });
  it("says on the button what happens, and has no button when everything stays", () => {
    const one = board([task("a", { due: TODAY })]), two = board([task("a", { due: TODAY }), task("b", { due: TODAY }), task("c", { due: TODAY })]);
    expect(pressWords(steps(one), days)).toBe("Move to tomorrow");
    expect(pressWords(steps(one, [], { a: "done" }), days)).toBe("Mark done");
    expect(pressWords(steps(two), days)).toBe("Move 3 to tomorrow");
    expect(pressWords(steps(two, [], { a: "done" }), days)).toBe("Move 2 to tomorrow, mark 1 done");
    expect(pressWords(steps(two, [], { a: "week", b: "leave" }), days)).toBe("Move 2");
    expect(pressWords(steps(two, [], { a: "done", b: "leave", c: "leave" }), days)).toBe("Mark 1 done");
    expect(pressWords(steps(two, [], { a: "leave", b: "leave", c: "leave" }), days)).toBe("");
    expect(pressWords([], days)).toBe("");
    const friday = carryDays(at(2026, 1, 16), WEEKEND);
    expect(pressWords(steps(two, [], {}, friday), friday)).toBe("Move 3 to Monday");
  });
  it("says who else sees it, and what happens to a task without a date", () => {
    expect(hintWords(steps(board([task("a", { due: TODAY })])), days, false)).toBe("");
    expect(hintWords(steps(board([task("a", { due: TODAY })])), days, true)).toBe("Your team sees new due dates.");
    expect(hintWords(steps(board([task("a", { due: TODAY }), task("b", { due: TODAY })]), [], { b: "done" }), days, true)).toBe("Your team sees new due dates and what is done.");
    expect(hintWords(steps(board([task("p")]), ["p"]), days, true)).toBe("1 without a due date goes into your plan for tomorrow, on this device.");
    expect(hintWords(steps(board([task("q", { due: "2026-01-16" }), task("p")]), ["p", "q"]), days, false)).toBe("2 go into your plan for tomorrow, on this device. Their due dates do not change.");
  });
  it("keeps a choice only while it can be made", () => {
    const [i] = items(board([task("a", { due: TODAY, blocked: true })]));
    if (!i) throw new Error("no row");
    expect(choiceOf(i, new Map([["a", "done"]]), days)).toBe("next");
    expect(choiceOf(i, new Map([["a", "week"]]), days)).toBe("week");
    expect(choiceOf({ ...i, canMove: false }, new Map([["a", "week"]]), days)).toBe("leave");
  });
});

/** A board that keeps its tasks and stamps every change, with a plan beside it. */
function fake(tasks: Task[], o: { fail?: Record<string, unknown>; lost?: string[]; live?: () => boolean } = {}) {
  let clock = 1000;
  const map = new Map(tasks.map((t) => [t.id, { ...t }])), plan = new Map<string, Set<string>>(), calls: unknown[] = [];
  const from: SettleBoard = {
    read: vi.fn(async () => board([...map.values()].map((t) => ({ ...t })))),
    async update(input) {
      calls.push(input);
      const t = map.get(input.id), e = o.fail?.[input.id];
      if (e) throw e;
      if (!t) throw Object.assign(new Error("gone"), { code: "not_found" });
      if (input.due !== undefined) t.due = input.due ?? "";
      if (input.column !== undefined) { t.column = input.column; t.done = input.column === "done"; }
      t.changed = ++clock;
      if (o.lost?.includes(input.id)) throw Object.assign(new Error("no answer"), { code: "timeout" });
      return { task: { id: t.id, due: t.due || null, updatedAt: t.changed } };
    },
    async pick(day, { add = [], remove = [] }) {
      calls.push({ day, add, remove });
      const set = plan.get(day) ?? new Set<string>(); plan.set(day, set);
      const did = [...add.filter((x) => !set.has(x)), ...remove.filter((x) => set.has(x))];
      for (const x of add) set.add(x);
      for (const x of remove) set.delete(x);
      return did;
    },
    goOn: o.live ?? (() => true), now: () => NOW,
  };
  return { map, plan, calls, from };
}
async function press(f: ReturnType<typeof fake>, s: Step[]) {
  let day: CarriedDay = { day: TODAY, moved: [], left: [] };
  const end = await runSettle(s, f.from, (m) => { day = addMoved(day, m); }, () => {});
  return { end, day };
}

describe("making the changes, and taking them back", () => {
  const tasks = () => [task("a", { due: TODAY }), task("b", { due: "2026-01-12" }), task("p"), task("d", { due: TODAY })];
  it("changes each task once, moves its place in the plan with it, and Undo puts back exactly that", async () => {
    const f = fake(tasks()), was = structuredClone([...f.map.values()].map(({ changed: _, ...t }) => t));
    const { end, day } = await press(f, steps(board(tasks()), ["p", "a"], { d: "done", b: "week" }));
    expect(end).toMatchObject({ notes: [], stopped: false });
    expect(f.calls).toEqual([{ id: "a", due: "2026-01-15" }, { id: "d", column: "done" }, { id: "b", due: "2026-01-19" }, { day: "2026-01-15", add: ["p", "a"], remove: [] }]);
    expect(day.moved.map((m) => [m.id, m.kind, m.planned ?? false])).toEqual([["d", "done", false], ["b", "due", false], ["p", "pick", true], ["a", "due", true]]);
    expect(settledWords(day, days)).toBe("2 moved to tomorrow. 1 moved to next week. 1 marked done.");
    const back = await runUndo(day.moved, f.from, () => {});
    expect(back.notes).toEqual([]);
    expect(new Set(back.back)).toEqual(new Set(["a", "b", "p", "d"]));
    expect([...f.map.values()].map(({ changed: _, ...t }) => t)).toEqual(was);
    expect([...(f.plan.get("2026-01-15") ?? [])]).toEqual([]);
  });
  it("leaves a task that was finished, dated or handed on meanwhile as it is, and names it", async () => {
    const s = steps(board(tasks())), f = fake([task("a", { due: "2026-01-20", title: "Call Dana" }), task("d", { due: TODAY, done: true, column: "done" })]);
    const { end, day } = await press(f, s);
    expect(day.moved).toEqual([]);
    expect(f.calls).toEqual([]);
    expect(end.notes).toEqual(["“Call Dana” has a new due date by now, so it was left as it is.", "“Task d” is done by now, so it was left as it is.", "“Task b” is no longer one of your tasks here."]);
  });
  it("Undo skips what changed since, says so, and puts back the rest", async () => {
    const f = fake(tasks()), { day } = await press(f, steps(board(tasks())));
    f.map.set("b", { ...task("b", { due: "2026-01-15" }), changed: 5000 }); // a teammate wrote on it
    const back = await runUndo(day.moved, f.from, () => {});
    expect(back).toMatchObject({ back: ["a", "d"], kept: ["b"], notes: ["“Task b” has changed since, so it was left as it is."] });
    expect([f.map.get("a")?.due, f.map.get("b")?.due]).toEqual([TODAY, "2026-01-15"]);
  });
  it("goes on past one task the board turns down, and what was saved stays saved", async () => {
    const f = fake(tasks(), { fail: { a: Object.assign(new Error("Priority is required."), { code: "worker_error" }) } });
    const { end, day } = await press(f, steps(board(tasks())));
    expect(day.moved.map((m) => m.id)).toEqual(["d", "b"]);
    expect(end).toMatchObject({ stopped: false, notes: ["“Task a”: Priority is required."] });
  });
  it("stops at a no, a rule or a board that is gone, after which the others are not tried", async () => {
    for (const [code, words] of [["request_denied", "You did not allow it, so the rest was left as it is."], ["denied_by_rule", "A rule in Mini does not let the Dashboard change your board."], ["request_expired", "The question was not answered in time, so the rest was left as it is."]] as const) {
      const f = fake(tasks(), { fail: { d: Object.assign(new Error("teamboard.task.update.v1"), { code }) } });
      const { end, day } = await press(f, steps(board(tasks())));
      expect([day.moved.map((m) => m.id), end.stopped, end.notes]).toEqual([["a"], true, [words]]);
      expect(f.calls).toHaveLength(2);
    }
  });
  it("counts a change whose answer was lost when the board has it, and Undo takes it back", async () => {
    const f = fake(tasks(), { lost: ["a"] }), { end, day } = await press(f, steps(board(tasks()), [], { d: "leave", b: "leave" }));
    expect(end.notes).toEqual([]);
    expect(day.moved).toMatchObject([{ id: "a", stamp: 1001 }]);
    expect((await runUndo(day.moved, { ...f.from, update: async (i) => { const t = f.map.get(i.id); if (t) t.due = i.due ?? ""; } }, () => {})).back).toEqual(["a"]);
  });
  it("changes nothing when the board cannot be read, or once it is another board", async () => {
    const f = fake(tasks()), dead = { ...f.from, read: async () => { throw new Error("offline"); } };
    expect((await runSettle(steps(board(tasks())), dead, () => { throw new Error("made"); }, () => {})).notes).toEqual(["The board could not be read just now, so nothing was changed. Try again."]);
    let n = 0;
    const g = fake(tasks(), { live: () => n++ < 1 }), { end, day } = await press(g, steps(board(tasks())));
    expect([day.moved.length, end.notes]).toEqual([1, ["The rest was left as it is."]]);
  });
  it("keeps a moved date when only the plan could not take it", async () => {
    const f = fake(tasks()), { end, day } = await press({ ...f, from: { ...f.from, pick: async () => { throw Object.assign(new Error("Plan today is off."), { code: "conflict" }); } } }, steps(board([task("a", { due: TODAY }), task("p")]), ["a", "p"]));
    expect(day.moved.map((m) => [m.id, m.planned])).toEqual([["a", undefined]]);
    expect(end.notes).toEqual(["“Task p” could not be put in your plan. Plan today is off."]);
  });
});

describe("what is kept, and the next morning", () => {
  const m = (id: string, to: string, o: Partial<Moved> = {}): Moved => ({ id, title: `Task ${id}`, kind: "due", was: TODAY, to, stamp: 5, ...o });
  const kept: CarriedDay[] = [{ day: TODAY, moved: [m("a", "2026-01-15"), m("b", "2026-01-15"), m("w", "2026-01-19"), m("d", "", { kind: "done", from: "todo" })], left: ["x"] }];
  it("reads storage strictly and drops days gone by", () => {
    expect(parseCarried({ days: kept }, "2026-01-15")).toEqual(kept);
    expect(parseCarried({ days: kept }, "2026-01-30")).toEqual([]);
    for (const bad of [null, "x", { days: 4 }, { days: [null, { day: "x" }, { day: TODAY, moved: [{ id: "a", kind: "due", to: "soon" }, 4, { id: "b", kind: "done" }], left: [7] }] }]) expect(parseCarried(bad, TODAY)).toEqual([]);
    expect(withDay(kept, TODAY, (d) => ({ ...d, moved: [], left: [] }))).toEqual([]);
  });
  it("says in one line what came along, on its own day only, and what went to next week on that day", () => {
    const on = (day: number, c = kept) => morningOf(c, null, at(2026, 1, day, 8));
    expect(on(14)).toBeNull();
    expect(on(15)).toMatchObject({ text: "2 tasks carried from yesterday", ids: ["a", "b"], open: { params: { plan: "today" } } });
    expect(on(16)?.text).toBe("2 tasks carried from Wednesday"); // the Dashboard was not open on the 15th
    expect(on(16, [{ ...kept[0] as CarriedDay, shown: "2026-01-15" }])).toBeNull();
    expect(on(15, [{ ...kept[0] as CarriedDay, closed: true }])).toBeNull();
  });
  it("counts only what is still open for the day, opens the one task there is, and is empty when all is done", () => {
    const see = (...t: Task[]) => morningOf(kept, board(t), at(2026, 1, 15, 8));
    expect(see(task("a", { due: "2026-01-15" }), task("b", { due: "2026-01-15", done: true }))).toMatchObject({ text: "1 task carried from yesterday", open: { params: { task: "a" } } });
    expect(see(task("a", { due: "2026-01-15" }), task("b", { due: "2026-02-15" }))?.ids).toEqual(["a"]);
    expect(see()).toMatchObject({ ids: [], days: [TODAY] });
  });
});
