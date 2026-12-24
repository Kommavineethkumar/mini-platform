import { describe, expect, it } from "vitest";
import type { Task, Update } from "../src/core";
import type { BoardTasks } from "../src/boardTasks";
import { aheadWords, becameOf, daysAhead, dayLoad, finishedTasks, forWeek, fresh, heldEvents, heldWords, lookBackFrom, obstacles, ownBlockers, pickOf, readBlocks, readEvents, readKept, recapWords, redraft, reviewDraft, reviewWeek, slippedTasks, standing, timeByTask, toPickFrom, withSolved, type Happening, type Review } from "../src/review";
import { lineKey } from "../src/blockerTasks";

const at = (d: number, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime(); // Dec 21, 2026 is a Monday
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, title: string, column = "todo", rest: Partial<Task> = {}): Task => ({ id, title, column, columnId: column, updatedAt: at(22), labels: [], ...rest });
const board = (...tasks: Task[]): BoardTasks => ({ tasks, columns, doneColumn: "done" });
const event = (title: string, start: number, end: number): Happening => ({ title, start, end, unnamed: !title });
const review = (rest: Partial<Review> = {}): Review => ({ ...fresh("2026-12-21"), ...rest });
const NOW = at(24, 15);

describe("which week", () => {
  it("is this one from Thursday noon, last one before, and is offered until Monday evening", () => {
    expect(reviewWeek(at(24, 11, 59))).toEqual({ week: "2026-12-14", ahead: "2026-12-21", offered: false });
    expect(reviewWeek(at(24, 12))).toEqual({ week: "2026-12-21", ahead: "2026-12-28", offered: true });
    expect(reviewWeek(at(27, 23)).week).toBe("2026-12-21");
    expect(reviewWeek(at(28, 20, 59))).toEqual({ week: "2026-12-21", ahead: "2026-12-28", offered: true });
    expect(reviewWeek(at(28, 21)).offered).toBe(false);
    expect(reviewWeek(at(30)).week).toBe("2026-12-21");
  });
  it("looks back from where the last review ended, so nothing falls between two", () => {
    const last = (week: string, doneAt: number) => ({ ...fresh(week), doneAt });
    expect(lookBackFrom("2026-12-21", null)).toBe(at(21, 0));
    expect(lookBackFrom("2026-12-21", last("2026-12-14", at(18, 16)))).toBe(at(18, 16));
    expect(lookBackFrom("2026-12-21", last("2026-12-14", at(21, 10)))).toBe(at(21, 0)); // finished on Monday: this week from its start
    expect(lookBackFrom("2026-12-21", last("2026-12-07", at(11, 16)))).toBe(at(21, 0));
  });
});

describe("what is kept", () => {
  it("reads anything odd as nothing, and holds at most three things", () => {
    expect(readKept("x")).toEqual({ now: null, last: null, solved: {} });
    const kept = readKept({ now: { week: "2026-12-21", step: "elsewhere", picks: [{ text: " A  b " }, { text: "" }, 4, { text: "c", task: "1", due: "soon" }, { text: "d" }, { text: "e" }], starred: ["1", 2], health: "fine", note: 5 }, solved: { a: 1, b: "x" } });
    expect(kept.now).toEqual({ week: "2026-12-21", step: "done", line: "", note: "", starred: ["1"], picks: [{ text: "A b" }, { text: "c", task: "1" }, { text: "d" }] });
    expect(kept.solved).toEqual({ a: 1 });
  });
  it("a finished review is the last one in a new week; one left half way is not", () => {
    const done = review({ doneAt: 5, picks: [{ text: "A" }] }), kept = { now: done, last: null, solved: { a: 1 } };
    expect(forWeek(kept, "2026-12-21").now).toBe(done);
    expect(forWeek(kept, "2026-12-28")).toEqual({ now: fresh("2026-12-28"), last: done, solved: { a: 1 } });
    expect(forWeek({ now: review(), last: done, solved: {} }, "2026-12-28").last).toBe(done);
  });
  it("the three things stand until their week is over", () => {
    const kept = { now: review({ doneAt: 5, picks: [{ text: "A" }] }), last: null, solved: {} };
    expect(standing(kept, new Date(2027, 0, 3, 23).getTime())?.week).toBe("2026-12-21");
    expect(standing(kept, new Date(2027, 0, 4).getTime())).toBeNull();
    expect(standing({ ...kept, now: review({ picks: [{ text: "A" }] }) }, NOW)).toBeNull();
    expect(withSolved({ a: 1, b: 2 }, "a", null)).toEqual({ b: 2 });
  });
});

describe("what became of the three things", () => {
  const b = board(task("1", "One", "done"), task("2", "Two", "todo", { due: "2026-12-30" }), task("3", "Three", "todo", { due: "2026-12-23" }));
  const last = (picks: Review["picks"], week = "2026-12-14") => ({ ...fresh(week), doneAt: 1, picks });
  it("says done, moved, open or gone", () => {
    expect(["1", "2", "3", "9"].map(t => becameOf({ text: "x", task: t }, "2026-12-14", b))).toEqual(["done", "moved", "open", "gone"]);
    expect(becameOf({ text: "x", done: true }, "2026-12-14", null)).toBe("done");
    expect(becameOf({ text: "x", task: "1" }, "2026-12-14", null)).toBeNull();
  });
  it("in one sentence", () => {
    expect(recapWords(last([{ text: "One", task: "1" }, { text: "y", done: true }, { text: "Two", task: "2" }]), "2026-12-21", b)).toBe("Last week you picked three things: 2 done, 1 moved.");
    expect(recapWords(last([{ text: "One", task: "1" }, { text: "y", done: true }]), "2026-12-21", b)).toBe("Last week you picked two things: both done.");
    expect(recapWords(last([{ text: "One", task: "1" }], "2026-12-07"), "2026-12-21", b)).toBe("In your last review you picked one thing: done.");
    expect(recapWords(last([{ text: "One", task: "1" }]), "2026-12-21", null)).toBe("Last week you picked one thing.");
  });
});

describe("what got done", () => {
  it("tasks finished in that time only", () => {
    const b = board(task("1", "Late in it", "done", { updatedAt: at(23) }), task("2", "Early in it", "done", { updatedAt: at(21) }), task("3", "Before", "done", { updatedAt: at(20) }), task("4", "Open"));
    expect(finishedTasks(b, at(21, 0), NOW).map(t => t.id)).toEqual(["2", "1"]);
  });
  it("focus by task, a block without one by its title, and nothing from outside the week", () => {
    const d = (title: string, day: number, focusedMin: number, linkedTaskId?: string) => ({ id: `${title}${day}`, title, completedAt: new Date(at(day)).toISOString(), focusedMin, ...(linkedTaskId ? { linkedTaskId } : {}) });
    const b = board(task("1", "Write the guide"));
    expect(timeByTask({ digests: [d("Draft", 22, 50, "1"), d("write the guide", 23, 25), d("Email", 23, 30), d("Email", 19, 500), d("Nothing", 22, 0), null] }, b, at(21, 0), NOW))
      .toEqual([{ key: "1", title: "Write the guide", minutes: 75, task: "1" }, { key: "email", title: "Email", minutes: 30 }]);
    expect(timeByTask({}, b, 0, NOW)).toBeNull();
  });
  it("events that are over, not the time set aside for tasks, and none of a team's that are not theirs", () => {
    const e = (title: string, start: string, end: string, more = {}) => ({ title, start: `2026-12-${start}`, end: `2026-12-${end}`, ...more });
    const list = readEvents({ events: [e("Budget check", "22T10:00", "22T11:00"), e("A private event", "23T10:00", "23T12:00", { busy: true }), e("Design review", "24T16:00", "24T17:00"), e("Odd", "24T16:00", "24T15:00")] }, false) ?? [];
    const blocks = readBlocks({ blocks: [{ id: "b", title: "Write", start: at(22, 14), end: at(22, 15), taskId: "1" }, { title: "No times" }] }) ?? [];
    expect(blocks).toEqual([{ title: "Write", start: at(22, 14), end: at(22, 15), day: "2026-12-22", task: "1" }]);
    expect(heldEvents([...list, event("", at(22, 14), at(22, 15))], blocks, at(21, 0), NOW).map(x => x.title)).toEqual(["Budget check", ""]);
    expect(heldWords([event("A", 1, 2), event("a", 3, 4), event("B", 1, 2), event("", 1, 2)])).toBe("A (2 times), B and 1 private event");
    expect(readEvents({ events: [] }, true)).toBeNull();
    expect(readEvents({ events: [], problem: "Locked" }, false)).toBeNull();
  });
});

it("what slipped: past its date, or time set aside and not finished or planned again", () => {
  const b = board(task("1", "Late", "doing", { due: "2026-12-22" }), task("2", "Older", "todo", { due: "2026-12-01" }), task("3", "Today", "todo", { due: "2026-12-24" }), task("4", "Done", "done", { due: "2026-12-22" }), task("5", "Set aside"), task("6", "Set aside again"));
  const block = (id: string, d: number) => ({ title: "x", start: at(d, 9), end: at(d, 10), day: `2026-12-${d}`, task: id });
  const got = slippedTasks(b, [block("5", 22), block("6", 22), block("6", 29), block("3", 22)], NOW);
  expect(got.map(s => s.task.id)).toEqual(["2", "1", "5"]);
  expect(got[0]?.why).toMatch(/^Was due /);
  expect(got[2]?.why).toBe("Planned for Tuesday, not finished");
});

it("what is in the way: a written blocker that names a blocked task is one thing", () => {
  const last: Update = { id: "u", health: "at_risk", createdAt: at(21), body: "## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\n- Book the venue (waiting on “Budget”)\n- Keys for the office\n- Old one" };
  const said = ownBlockers(last, { [lineKey("Old one")]: at(22), [lineKey("Keys for the office")]: at(20) });
  expect(said.map(e => e.text)).toEqual(["Book the venue (waiting on “Budget”)", "Keys for the office"]);
  const b = board(task("1", "Book the venue", "todo", { labels: ["blocked"] }), task("2", "Sign", "todo", { labels: ["Blocked"] }), task("3", "Wait", "todo", { blocked: true, blockedBy: [{ title: "Budget" }] } as Partial<Task>));
  const got = obstacles(said.map(entry => ({ entry, since: at(21), at: at(21) })), b, NOW);
  expect(got.map(o => [o.text, o.why, o.task?.id, !!o.label])).toEqual([["Book the venue", "In the way since Monday", "1", false], ["Keys for the office", "In the way since Monday", undefined, false], ["Sign", "Blocked on the board", "2", true], ["Wait", "Waiting on “Budget”", "3", false]]);
});

describe("the week ahead", () => {
  const events = [event("Offsite", at(28, 9), at(28, 13)), event("", at(28, 12), at(28, 15)), event("Coffee", at(30, 9), at(30, 10)), event("Holiday", at(31, 0), at(31, 0) + 86_400_000)];
  const b = board(task("1", "Slides", "todo", { due: "2026-12-29" }), task("2", "Finished", "done", { due: "2026-12-29" }));
  it("counts each day once, overlaps included once, and leaves free days off out", () => {
    const days = daysAhead("2026-12-28", events, [], b, NOW);
    expect(days.map(d => d.day)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(days.map(d => dayLoad(d, true))).toEqual(["2 events, 6 h", "1 due", "1 event, 1 h", "1 event", "Open"]);
    expect(dayLoad({ day: "", events: [], unnamed: 0, minutes: 0, due: [] }, false)).toBe("Nothing due");
    expect(aheadWords(days, true)).toBe("Monday is full: 2 events, 6 h. Friday is open.");
    expect(daysAhead("2026-12-28", events, [], b, at(30, 8)).map(d => d.day)[0]).toBe("2026-12-30");
  });
  it("says so when nothing is planned, and claims no open day without a Schedule", () => {
    expect(aheadWords(daysAhead("2026-12-28", [], [], null, NOW), true)).toBe("Nothing is planned yet, so the week is yours to shape.");
    expect(aheadWords(daysAhead("2026-12-28", [], [], b, NOW), false)).toBe("");
  });
  it("offers what is due and under way first, and a typed name that is a task is that task", () => {
    const tasks = board(task("1", "Someday"), task("2", "Under way", "doing"), task("3", "Due", "todo", { due: "2026-12-30" }), task("4", "Stuck", "todo", { blocked: true }));
    expect(toPickFrom(tasks, "2026-12-28").map(t => t.id)).toEqual(["3", "2", "1"]);
    expect(pickOf(" due ", tasks.tasks)).toEqual({ text: "Due", task: "3", due: "2026-12-30" });
    expect(pickOf("Ring Theo", tasks.tasks)).toEqual({ text: "Ring Theo" });
    expect(pickOf("  ", tasks.tasks)).toBeNull();
  });
});

describe("say it", () => {
  const finished = [task("1", "One", "done"), task("2", "Two", "done")], days = daysAhead("2026-12-28", [], [], board(task("5", "Slides", "todo", { due: "2026-12-29" }), task("6", "Book", "todo", { due: "2026-12-29" })), NOW);
  it("stars first, the three things first, and what still stands in the way", () => {
    const way = obstacles([{ entry: { text: "Keys", more: [], lines: ["Keys"] }, since: NOW, at: NOW }], null, NOW);
    expect(reviewDraft({ finished, line: "Helped Ana", starred: ["2"], picks: [{ text: "book" }, { text: "Ring Theo" }], days, way, late: 0 }))
      .toEqual({ done: "- Two\n- Helped Ana\n- One", next: "- book\n- Ring Theo\n- Slides", blockers: "- Keys", health: "at_risk" });
    expect(reviewDraft({ finished: [], line: "", starred: [], picks: [], days: [], way: [], late: 0 })).toEqual({ done: "", next: "", blockers: "", health: "on_track" });
  });
  it("a box somebody typed in stays; the others follow the review", () => {
    const old = { done: "- A", next: "- B", blockers: "" };
    expect(redraft({ words: { ...old, next: "mine" }, drafted: old }, { done: "- A\n- C", next: "- D", blockers: "- E" })).toEqual({ done: "- A\n- C", next: "mine", blockers: "- E" });
    expect(redraft({}, old)).toEqual(old);
  });
});
