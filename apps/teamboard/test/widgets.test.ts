import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { dueSoonWidget, myOpenWidget } from "../src/widgets";
import type { TaskWidget } from "../src/widgets";
import type { BoardData, Task } from "../src/core";
import { ME, PRIYA, columns, fakePortal, fields } from "./fake-portal";

const NOW = Date.UTC(2026, 10, 7, 12); // 2026-11-07
const task = (id: string, column: string, due: string | null, who = ME, order = 0): Task => ({
  id, boardId: "brd_x", workspaceId: "ws_1", projectId: "prj_1", title: `Task ${id}`, notes: "", column, order, assignee: `user:${who.id}`, assigneeLabel: who.name,
  due, labels: [], fields: {}, createdBy: { id: ME.id, name: ME.name }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});
const board = (tasks: Task[]): BoardData => ({
  board: { id: "brd_x", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, columns, fields: [], cardFields: [], template: null, onboarded: true } as never,
  tasks, people: [ME, PRIYA], can: { write: true, delete: false, columns: false },
});

describe("Board widgets", () => {
  it("declares widgets on its own none actions and what it takes from other apps", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    for (const w of manifest.widgets) expect(se[w.action]).toBe("none");
    expect(manifest.widgets.map((w) => w.id)).toEqual(["due-soon", "my-open", "today"]);
    expect(manifest.intents.map((i) => [i.intent, i.action ?? `view:${i.view}`])).toEqual([["show.task", "view:main"], ["create.task", "teamboard.task.create.v1"], ["share.url", "view:main"], ["task.link", "view:main"], ["share.text", "view:main"]]);
  });

  it("Due soon: overdue first, done and far-off tasks left out, tinted by urgency", () => {
    const w = dueSoonWidget(board([
      task("t1", "todo", "2026-11-10"), task("t2", "doing", "2026-11-05", PRIYA), task("t3", "done", "2026-11-06"),
      task("t4", "todo", "2026-12-30"), task("t5", "review", "2026-11-07"), task("t6", "todo", null),
    ]), undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => i.id)).toEqual(["t2", "t5", "t1"]);
    expect(w.items![0]).toMatchObject({ tint: "danger", subtitle: "Overdue 2 days · Priya Raman", open: { app: "dev.mini.teamboard", view: "main", params: { task: "t2" } } });
    expect(w.items![1].tint).toBe("warn");
    expect(w).toMatchObject({ value: 3, subtitle: "due, 1 overdue", glance: { text: "3 due, 1 overdue", icon: "flag" } });
    expect(w.footer).toBeUndefined();
    expect(dueSoonWidget(board([task("t4", "todo", "2026-12-30")]), { days: 3 }, NOW)).toMatchObject({ kind: "empty" });
    // two years of leftovers do not push today off the card
    const backlog = board([task("old", "todo", "2024-11-01"), task("older", "todo", "2024-10-01"), task("slipped", "todo", "2026-11-04"), task("now", "todo", "2026-11-07"), task("next", "todo", "2026-11-09")]);
    expect(dueSoonWidget(backlog, undefined, NOW)).toMatchObject({ subtitle: "due, 3 overdue", items: ["slipped", "now", "next", "old", "older"].map((id) => ({ id })) });
    const cut = dueSoonWidget(board([task("t4", "todo", "2026-12-30"), task("t6", "todo", "2026-12-31")]), { days: 60, limit: 1 }, NOW);
    expect(cut.items).toHaveLength(1);
    expect(cut).toMatchObject({ value: 2 }); // the card itself says "+1 more"
  });

  it("My open tasks: not done, due first", () => {
    const w = myOpenWidget(board([task("a", "todo", null, ME, 1), task("b", "doing", "2026-11-20"), task("c", "done", "2026-11-01"), task("d", "todo", "2027-11-20")]), undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    // Without a country chosen it goes by the computer's language, which is American English here.
    expect(w.items!.map((i) => [i.id, i.subtitle])).toEqual([["b", "Due Nov 20 · Doing"], ["d", "Due Nov 20, 2027"], ["a", undefined]]);
    expect(myOpenWidget(board([]), undefined, NOW)).toMatchObject({ kind: "empty" });
    expect(checkWidgetData(myOpenWidget(board([]), undefined, NOW))).toBeNull();
  });

  it("one label: only its tasks are counted and listed, the title says it, and a new task gets it", () => {
    const labelled = { ...task("a", "todo", "2026-11-05"), labels: ["Home"] };
    const w = myOpenWidget(board([labelled, task("b", "todo", null)]), { label: "home" }, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ value: 1, chosen: { text: "home" }, glance: { text: "1 open, 1 overdue" }, add: { input: { assignee: "me", labels: ["home"] } } });
    // Two choices read as one line; with nothing chosen nothing is said, and no task carries a board of its own.
    expect(dueSoonWidget(board([labelled]), { label: "home", project: "prj_1" }, NOW).chosen).toEqual({ text: "Mini 1.4, home" });
    const plain = dueSoonWidget(board([labelled]), undefined, NOW);
    expect(plain.chosen).toBeUndefined();
    expect(plain.items?.[0]?.action?.input ?? {}).not.toHaveProperty("project");
  });

  it("My open tasks: the glance counts what is open and overdue, with no title, and there is none when nothing is open", () => {
    const tasks = [task("a", "todo", null), task("b", "doing", "2026-11-06"), task("c", "done", "2026-11-01"), task("d", "todo", "2026-11-07")];
    expect(myOpenWidget(board(tasks), { limit: 1 }, NOW).glance).toEqual({ text: "3 open, 1 overdue", icon: "kanban" });
    expect(myOpenWidget(board([task("a", "todo", null)]), undefined, NOW).glance?.text).toBe("1 open");
    expect(myOpenWidget(board([]), undefined, NOW).glance).toBeUndefined();
    const mine = manifest.widgets.find((w) => w.id === "my-open");
    expect(mine).toMatchObject({ placements: ["sidebar", "menubar", "dashboard"], preview: { glance: { text: "3 open, 1 overdue" } } });
    expect(checkWidgetData(mine?.preview)).toBeNull();
  });

  it("the worker actions read the context's board through portal.api (mine with assignee=me)", async () => {
    const p = fakePortal();
    await worker["teamboard.task.create.v1"]({ title: "Ship it", due: "2026-11-08", assignee: "me" }, p.ctxFor());
    p.calls.length = 0;
    const due = await worker["teamboard.widget.due.v1"]({ days: 60 }, p.ctxFor());
    expect(checkWidgetData(due)).toBeNull();
    const mine = await worker["teamboard.widget.mine.v1"](undefined, p.ctxFor());
    expect(checkWidgetData(mine)).toBeNull();
    expect(mine.items!.map((i) => i.title)).toEqual(["Ship it"]);
    expect(p.calls.map((c) => c.path)).toEqual(["projects/prj_1/board", "me", "projects/prj_1/board?assignee=me"]);
  });

  const must = <T>(v: T | undefined): T => { if (v === undefined) throw new Error("It is missing."); return v; };
  const box = (w: TaskWidget, id: string) => w.items?.find((i) => i.id === id)?.action;

  it("a tick finishes a task, and its Undo puts it back in the column it was in, through the board's own action", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor({ kind: "user" });
    const { task: made } = await worker["teamboard.task.create.v1"]({ title: "Ship it", column: "doing", assignee: "me" }, ctx);
    const action = box(await worker["teamboard.widget.mine.v1"](undefined, ctx), made.id);
    expect(action).toEqual({
      id: "teamboard.task.update.v1", label: "Mark done", icon: "check", input: { id: made.id, column: "done", base: { column: "doing" } }, done: "Marked done",
      undo: { id: "teamboard.task.update.v1", input: { id: made.id, column: "doing", base: { column: "done" } } },
    });
    await worker["teamboard.task.update.v1"](must(action).input, ctx);
    const after = await worker["teamboard.widget.mine.v1"](undefined, ctx);
    expect(after).toMatchObject({ kind: "empty", empty: { text: "Nothing assigned to you is open." } });
    expect(checkWidgetData(after)).toBeNull();
    await worker["teamboard.task.update.v1"](must(action).undo.input, ctx);
    expect((await worker["teamboard.widget.mine.v1"](undefined, ctx)).items).toMatchObject([{ id: made.id, subtitle: "Doing" }]);
  });

  it("a press on an old card, or an Undo, that a teammate was ahead of moves nothing and says why in plain words", async () => {
    const p = fakePortal(), ctx = p.ctxFor({ kind: "user" });
    const { task: made } = await worker["teamboard.task.create.v1"]({ title: "Ship it", column: "doing", assignee: "me" }, ctx);
    const row = (await worker["teamboard.widget.mine.v1"](undefined, ctx)).items?.[0], action = must(row?.action), later = must(row?.more?.[0]);
    await worker["teamboard.task.update.v1"](action.input, ctx);
    // A second press of the same tick asks for what is so already.
    await worker["teamboard.task.update.v1"](action.input, ctx);
    Object.assign(must(p.tasks.find((t) => t.id === made.id)), { column: "review", due: "2027-02-01" });
    for (const input of [action.undo.input, action.input]) await expect(worker["teamboard.task.update.v1"](input, ctx)).rejects.toMatchObject({ code: "conflict", message: "A teammate moved this task in the meantime, so it stays where they put it." });
    await expect(worker["teamboard.task.update.v1"](later.input, ctx)).rejects.toMatchObject({ code: "conflict", message: "A teammate changed the date in the meantime, so theirs stays." });
    expect(p.tasks.find((t) => t.id === made.id)).toMatchObject({ column: "review", due: "2027-02-01" });
  });

  const more = (w: TaskWidget, id: string) => w.items?.find((i) => i.id === id)?.more?.map((a) => [a.label, a.input, a.undo.input]);

  it("a late task moves to tomorrow or next week from its row, and one nobody has begun is started, each with its way back", () => {
    // 2026-11-07 is a Saturday: tomorrow is the 8th, next week's Monday the 9th.
    const w = myOpenWidget(board([task("late", "todo", "2026-11-05"), task("begun", "doing", "2026-11-07"), task("next", "todo", "2026-11-08"), task("far", "todo", "2026-11-20"), task("free", "todo", null)]), undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    const start = (id: string) => ["Start", { id, column: "doing", base: { column: "todo" } }, { id, column: "todo", base: { column: "doing" } }];
    expect(more(w, "late")).toEqual([
      ["Move to tomorrow", { id: "late", due: "2026-11-08", base: { due: "2026-11-05" } }, { id: "late", due: "2026-11-05", base: { due: "2026-11-08" } }],
      ["Move to next week", { id: "late", due: "2026-11-09", base: { due: "2026-11-05" } }, { id: "late", due: "2026-11-05", base: { due: "2026-11-09" } }], start("late"),
    ]);
    expect(w.items?.find((i) => i.id === "late")?.more?.map((a) => a.hint)).toEqual(["Sun 8 Nov", "Mon 9 Nov", undefined]);
    expect(more(w, "begun")?.map((a) => a[0])).toEqual(["Move to tomorrow", "Move to next week"]);
    expect(more(w, "next")?.map((a) => a[0])).toEqual(["Move to next week", "Start"]);
    expect(more(w, "far")).toEqual([start("far")]);
    expect(more(w, "free")?.map((a) => a[0])).toEqual(["Due tomorrow", "Due next week", "Start"]);
    expect(more(w, "free")?.[0]?.[2]).toEqual({ id: "free", due: null, base: { due: "2026-11-08" } });
    // On a Sunday next week starts tomorrow, so it is said once.
    expect(more(myOpenWidget(board([task("late", "doing", "2026-11-05")]), undefined, NOW + 86_400_000), "late")?.map((a) => a[0])).toEqual(["Move to tomorrow"]);
  });

  it("counts the days ahead by the calendar, also over the night the clocks go back", () => {
    const tz = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      // Half past midnight on Saturday 31 October 2026: the next night has 25 hours.
      const now = new Date(2026, 9, 31, 0, 30).getTime();
      expect(dueSoonWidget(board([task("a", "todo", "2026-11-07")]), { days: 7 }, now, ME.id).value).toBe(1);
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });

  it("offers a row only what this person may do with it", () => {
    const tasks = [task("hers", "todo", "2026-11-07", PRIYA), { ...task("held", "todo", "2026-11-07"), blocked: true }];
    const b = board(tasks), w = dueSoonWidget(b, undefined, NOW, ME.id);
    expect(more(w, "hers")).toBeUndefined();
    expect(more(w, "held")?.map((a) => a[0])).toEqual(["Move to tomorrow", "Move to next week"]);
    expect(more(dueSoonWidget({ ...b, can: { ...b.can, write: false } }, undefined, NOW, ME.id), "held")).toBeUndefined();
    expect(more(dueSoonWidget({ ...b, board: { ...b.board, reviewWorkflow: { revision: 1 } as never } }, undefined, NOW, ME.id), "held")?.map((a) => a[0])).toEqual(["Move to tomorrow", "Move to next week"]);
  });

  it("moves a date through the board's own action, and Undo gives a task without one back its blank", async () => {
    const ctx = fakePortal().ctxFor({ kind: "user" });
    const { task: made } = await worker["teamboard.task.create.v1"]({ title: "Ship it", assignee: "me" }, ctx);
    const read = async () => (await worker["teamboard.widget.mine.v1"](undefined, ctx)).items?.find((i) => i.id === made.id);
    const was = await read(), move = must(was?.more?.[0]);
    await worker["teamboard.task.update.v1"](move.input, ctx);
    expect((await read())?.subtitle).toMatch(/^Due tomorrow/);
    await worker["teamboard.task.update.v1"](move.undo.input, ctx);
    expect(await read()).toEqual(was);
  });

  it("Due soon: only this person's tasks and nobody's can be ticked, not a colleague's", async () => {
    const free = { ...task("free", "todo", "2026-11-08"), assignee: null, assigneeLabel: null };
    const w = dueSoonWidget(board([task("mine", "todo", "2026-11-08"), task("hers", "todo", "2026-11-08", PRIYA), free]), undefined, NOW, ME.id);
    expect(["mine", "hers", "free"].map((id) => !!box(w, id))).toEqual([true, false, true]);
    // Not known who is asking: only what nobody has.
    expect(["mine", "hers", "free"].map((id) => !!box(dueSoonWidget(board([task("mine", "todo", "2026-11-08"), free]), undefined, NOW), id))).toEqual([false, false, true]);
  });

  it("no tick box where the board would not take it: a review, unfinished work it waits for, a guest", () => {
    const one = (o: Partial<Task> = {}) => board([{ ...task("a", "todo", null), ...o }]);
    expect(box(myOpenWidget(one(), undefined, NOW), "a")).toBeDefined();
    expect(box(myOpenWidget(one({ blockedBy: [{ id: "b", title: "B" }] }), undefined, NOW), "a")).toBeUndefined();
    const review = one();
    review.board.reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: PRIYA.id, revision: "1" };
    expect(box(myOpenWidget(review, undefined, NOW), "a")).toBeUndefined();
    const guest = { ...one(), can: { write: false, delete: false, columns: false } };
    expect(box(myOpenWidget(guest, undefined, NOW), "a")).toBeUndefined();
    expect(myOpenWidget(guest, undefined, NOW).add).toBeUndefined();
  });

  it("a line adds a task: mine in My open tasks, due today in Due soon, also when there is nothing yet, and not on a board that asks for more than a title", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor({ kind: "user" });
    const mine = await worker["teamboard.widget.mine.v1"](undefined, ctx);
    expect(mine).toMatchObject({ kind: "empty", add: { id: "teamboard.task.create.v1", field: "title", day: "due", input: { assignee: "me" }, done: "Task added" } });
    await worker["teamboard.task.create.v1"]({ ...mine.add?.input, title: "Call the venue" }, ctx);
    expect((await worker["teamboard.widget.mine.v1"](undefined, ctx)).items?.map((i) => i.title)).toEqual(["Call the venue"]);
    const due = await worker["teamboard.widget.due.v1"](undefined, ctx);
    await worker["teamboard.task.create.v1"]({ ...due.add?.input, title: "Send the invoice" }, ctx);
    expect((await worker["teamboard.widget.due.v1"](undefined, ctx)).items).toMatchObject([{ title: "Send the invoice", subtitle: "Due today" }]);
    const strict = board([]);
    strict.board.fields = fields;
    expect(myOpenWidget(strict, undefined, NOW).add).toBeUndefined();
  });

  it("the previews can be drawn, show what can be done, and name only this app's own actions", () => {
    const own = new Set(manifest.actions.map((a) => a.id));
    for (const w of manifest.widgets) {
      expect(checkWidgetData(w.preview)).toBeNull();
      expect(w.placements).toContain(w.id === "today" ? "dashboard" : "sidebar");
      // Today's tasks (Labs: Plan today) is read here and changed on the board, where the plan is made.
      if (w.id === "today") continue;
      const preview = w.preview as { add: { id: string }; items: { action: { id: string; undo: { id: string } } }[] };
      expect(own.has(preview.add.id)).toBe(true);
      for (const i of preview.items) expect(own.has(i.action.id) && own.has(i.action.undo.id)).toBe(true);
    }
  });

  it("outside an organisation the widgets say so instead of failing", async () => {
    const p = fakePortal();
    const local = p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" });
    for (const id of ["teamboard.widget.due.v1", "teamboard.widget.mine.v1"] as const) {
      const w = await worker[id](undefined, local);
      expect(checkWidgetData(w)).toBeNull();
      expect(w.kind).toBe("empty");
    }
  });

  it("Due soon: one day is said as a day, not \"1 days\"", () => {
    expect(dueSoonWidget(board([]), { days: 1 }, NOW).empty?.text).toBe("Nothing due in the next day.");
    expect(dueSoonWidget(board([]), { days: 2 }, NOW).empty?.text).toBe("Nothing due in the next 2 days.");
  });
});
