// "Draft from my tasks" says only what is new, in the person's own days.
import { afterEach, describe, expect, it } from "vitest";
import type { Task, Update } from "../src/core";
import { composeDraft, readiness, selectedByDefault } from "../src/core";
import { dayStart, dayString, plusDays } from "../src/days";
import { readTasks, stateOf, taskFor, type BoardTasks } from "../src/boardTasks";
import { addDraft, boardCandidates, draftSince, readPicks, sinceOf, takeOut } from "../src/sinceLast";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const NOW = new Date(2026, 11, 23, 10).getTime(), MONDAY = new Date(2026, 11, 21, 9).getTime();
const task = (title: string, column = "todo", rest: Record<string, unknown> = {}): Task => ({ id: title, title, column, columnId: column, updatedAt: MONDAY - 1000, ...rest }) as Task;
const board = (...tasks: Task[]): BoardTasks => ({ tasks, columns, doneColumn: "done" });
const body = (done: string, next = "None") => `## Completed\n${done}\n\n## Up next\n${next}\n\n## Blockers\nNone`;
const last = (done = "None"): Update => ({ id: "u", health: "on_track", body: body(done), createdAt: MONDAY });
const from = sinceOf(last(), NOW);
const lines = (text: string) => text.split("\n").filter(Boolean);
const short = (y: number, m: number, d: number) => new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe("what is new", () => {
  it("completed: finished since the last check-in, without what it already reported or what has no date", () => {
    const b = board(task("Old", "done"), task("Shipped the form", "done", { updatedAt: MONDAY + 5 }), task("Renew the domain", "done", { updatedAt: MONDAY + 9 }), task("Undated", "done", { updatedAt: undefined }));
    expect(draftSince(b, [], from, NOW).done).toBe("- Shipped the form\n- Renew the domain");
    expect(draftSince(b, [], sinceOf(last("* shipped the form."), NOW), NOW).done).toBe("- Renew the domain");
  });
  it("without a check-in, goes by the last 7 days and says so", () => {
    const b = board(task("Six days ago", "done", { updatedAt: new Date(2026, 11, 17, 1).getTime() }), task("Months ago", "done", { updatedAt: new Date(2026, 5, 1).getTime() }));
    const d = draftSince(b, [], sinceOf(null, NOW), NOW);
    expect(d.done).toBe("- Six days ago");
    expect(d.summary).toBe("In the last 7 days: 1 finished");
    expect(draftSince(b, [], sinceOf(null, NOW, true), NOW).summary).toBe("Your last check-in could not be read, so this is the last 7 days: 1 finished");
  });
  it("up next: picked for today, then under way, then due within 7 days; the rest are counted, not listed", () => {
    const b = board(task("Someday"), task("Due next week", "todo", { due: "2026-12-30" }), task("Due later", "todo", { due: "2026-12-31" }), task("Late", "todo", { due: "2026-12-20" }), task("In hand", "doing"), task("Picked", "todo"));
    const picks = readPicks({ day: "2026-12-23", tasks: [{ id: "Picked", title: "Picked", done: false }, { id: "elsewhere", title: "Theo's review", done: false }, { id: "x", title: "Ticked off", done: true }] });
    const d = draftSince(b, picks, from, NOW);
    expect(lines(d.next)).toEqual(["- Picked", "- Theo's review", "- In hand", `- Late (was due ${short(2026, 12, 20)})`, "- Due next week"]);
    expect(d.more).toEqual(["- Someday", "- Due later"]);
    expect(d.blockers).toBe("");
    expect(d.suggestedHealth).toBe("at_risk");
  });
  it("writes at most 7 next, however many are under way", () => {
    const d = draftSince(board(...Array.from({ length: 40 }, (_, i) => task(`T${i}`, "doing"))), [], from, NOW);
    expect(lines(d.next)).toHaveLength(7);
    expect(d.more).toHaveLength(33);
    expect(d.summary).toBe(`Since your check-in on ${new Date(MONDAY).toLocaleDateString(undefined, { weekday: "long" })}: 40 under way`);
  });
  it("blockers: only what is truly blocked, naming what it waits on", () => {
    const d = draftSince(board(task("Launch", "doing", { blocked: true, blockedBy: [{ id: "k", title: "Get the keys" }, { id: "z", title: "Gone", done: true }] }), task("Labelled", "todo", { labels: ["Blocked"] }), task("Late", "todo", { due: "2026-12-01" })), [], from, NOW);
    expect(d.blockers).toBe("- Launch (waiting on “Get the keys”)\n- Labelled");
    expect(d.next).toBe(`- Late (was due ${short(2026, 12, 1)})`);
    expect(d.suggestedHealth).toBe("off_track");
    expect(d.summary).toMatch(/: 2 blocked$/);
  });
  it("says plainly when there is nothing", () => expect(draftSince(board(), [], from, NOW).summary).toMatch(/: nothing finished, under way or blocked$/));
  it("a pick list in another shape is no picks", () => { for (const v of [null, 5, {}, { tasks: [] }, { day: "2026-12-23", tasks: "x" }, { day: "d", tasks: [null, 3, { id: "a" }] }]) expect(readPicks(v)).toEqual([]); });
  it("knows columns nobody has begun by their place and name", () => {
    const wide = { columns: [{ id: "a", name: "Backlog" }, { id: "b", name: "To do" }, { id: "c", name: "Doing" }, { id: "d", name: "Done" }], doneColumn: "d" };
    expect(["a", "b", "c", "d"].map(c => stateOf(task("t", c), wide))).toEqual(["todo", "todo", "underway", "done"]);
    expect(stateOf(task("t", "doing", { column: "Doing" }), { columns: [], doneColumn: "done" })).toBe("todo");
  });
});

describe("the days are the person's own", () => {
  it.each([["Asia/Calcutta", "2026-12-23T19:30:00Z", "2026-12-24"], ["America/Los_Angeles", "2026-12-24T02:00:00Z", "2026-12-23"]])("in %s", (tz, iso, today) => {
    process.env.TZ = tz;
    const now = Date.parse(iso), yesterday = plusDays(today, -1);
    expect(dayString(now)).toBe(today);
    expect(dayString(dayStart(today))).toBe(today);
    const d = draftSince(board(task("Due today", "todo", { due: today }), task("Due yesterday", "todo", { due: yesterday }), task("In 7 days", "todo", { due: plusDays(today, 7) }), task("In 8 days", "todo", { due: plusDays(today, 8) })), [], sinceOf(null, now), now);
    expect(lines(d.next)).toEqual([`- Due yesterday (was due ${new Date(dayStart(yesterday)).toLocaleDateString(undefined, { day: "numeric", month: "short" })})`, "- Due today", "- In 7 days"]);
    expect(d.more).toEqual(["- In 8 days"]);
    expect(sinceOf(null, now).at).toBe(dayStart(plusDays(today, -7)));
    expect(readiness([task("a", "todo", { due: today })], [], "done", dayString(now)).overdue).toBe(0);
  });
  it("steps over months, years and clock changes", () => {
    process.env.TZ = "America/Los_Angeles";
    expect([plusDays("2026-12-31", 1), plusDays("2026-11-01", 1), plusDays("2026-03-08", 1), plusDays("2028-02-28", 1)]).toEqual(["2027-01-01", "2026-11-02", "2026-03-09", "2028-02-29"]);
  });
});

describe("picking what to include", () => {
  const all = boardCandidates(board(task("Shipped", "done", { updatedAt: NOW }), task("Old", "done"), task("Late", "todo", { due: "2026-12-20" }), task("Someday"), task("Stuck", "doing", { blocked: true })), [], from, NOW);
  it("starts with what a draft would write picked, and keeps the other open tasks to add", () => {
    expect(all.map(c => [c.title, c.bucket, selectedByDefault(c)])).toEqual([["Shipped", "done", true], ["Late", "today", true], ["Stuck", "blockers", true], ["Someday", "today", false]]);
  });
  it("writes the same lines, and drops a passed date once it is moved to Completed", () => {
    expect(composeDraft(all.filter(selectedByDefault))).toMatchObject({ done: "- Shipped", next: `- Late (was due ${short(2026, 12, 20)})`, blockers: "- Stuck", suggestedHealth: "off_track" });
    expect(composeDraft(all.filter(c => c.title === "Late").map(c => ({ ...c, bucket: "done" }))).done).toBe("- Late");
  });
});

describe("putting a draft into the form", () => {
  const add = { done: "- A", next: "- B (was due Dec 20)\n- C", blockers: "" };
  it("never changes or repeats what was typed, in whichever box it stands", () => {
    const { form } = addDraft({ done: "Mine\nb", next: "", blockers: "c." }, add);
    expect(form).toEqual({ done: "Mine\nb\n- A", next: "", blockers: "c." });
    expect(addDraft(form, add)).toEqual({ form, added: [] });
  });
  it("moves its own untouched line when the task has moved on, and leaves one the person changed", () => {
    const first = addDraft({ done: "", next: "", blockers: "" }, add);
    expect(addDraft(first.form, { done: "- B", next: "", blockers: "" }, first.added).form).toEqual({ done: "- A\n- B", next: "- C", blockers: "" });
    const changed = { ...first.form, next: "- B (was due Dec 20) \n- C" };
    expect(addDraft(changed, { done: "- B", next: "", blockers: "" }, first.added).form).toEqual(changed);
  });
  it("takes out only what it added", () => expect(takeOut({ done: "", next: "- C\nTyped\n- C", blockers: "" }, [{ box: "next", line: "- C" }]).next).toBe("- C\nTyped"));
});

describe("which task a line means", () => {
  const tasks = readTasks([{ id: "1", title: "Send the Q3 numbers to Priya" }, { id: "2", title: "Launch announcement" }, { id: "3", title: "1. Book the venue" }, { id: "4", title: "Budget" }, { id: "5", title: "Review budget draft one" }, { id: "6", title: "Review budget draft two" }, null, { id: 7 }]) ?? [];
  it.each([["- send the q3 numbers to Priya.", "1"], ["* [ ] Launch announcement (was due Dec 20)", "2"], ["- Write launch announcement", "2"], ["- 1. Book the venue", "3"], ["Book the venue", "3"],
    ["- Finish the budget", undefined], ["- Review budget draft", undefined], ["- Announce the launch party to every customer", undefined], ["- Relaunch announcement", undefined]])("%s", (line, id) => expect(taskFor(line, tasks)?.id).toBe(id));
  it("of two with one name, the one changed last; never one the line cannot mean when another fits", () => {
    const two = [task("Weekly report", "done", { id: "old", updatedAt: 9 }), task("Weekly report", "todo", { id: "new", updatedAt: 5 })];
    expect(taskFor("weekly report", two)?.id).toBe("old");
    expect(taskFor("weekly report", two, t => t.id === "old")?.id).toBe("new");
  });
});
