// "Search tasks", "Show my open tasks" and "Add a task" in Mini's launcher: the manifest's commands and the screen they answer.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherFilter, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { LAUNCHER_TASKS, tasksScreen } from "../src/launcherScreen";
import { dayString } from "../src/core";
import type { BoardData, Task } from "../src/core";
import { ME, columns, fakePortal } from "./fake-portal";

type Screen = { items: LauncherItem[]; filter: LauncherFilter; empty: { title: string } };
const checked = (answer: unknown): Screen => {
  expect(checkLauncherScreen(answer)).toBeNull();
  const s = answer as Screen;
  for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};
const screen = async (ctx: Parameters<(typeof worker)["teamboard.launcher.tasks.v1"]>[1], input?: { query?: string; mine?: boolean; filter?: string }) => checked(await worker["teamboard.launcher.tasks.v1"](input, ctx));
const create = worker["teamboard.task.create.v1"];
const titles = (s: Screen) => s.items.map((i) => i.title);
const words = (i: LauncherItem | undefined) => i?.actions?.map((a) => a.title);

describe("Board in the launcher", () => {
  it("declares a search, the person's own tasks, who has room and a new task", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([
      ["search", "screen", "teamboard.launcher.tasks.v1"], ["mine", "screen", "teamboard.launcher.tasks.v1"], ["request", "screen", "teamboard.launcher.forms.v1"], ["room", "open", undefined], ["add", "run", "teamboard.task.create.v1"]]);
  });

  it("lists open tasks by due date, the done ones last, and finds by word", async () => {
    const p = fakePortal(), ctx = p.ctxFor();
    await create({ title: "Shipped", column: "done", due: "2026-01-01" }, ctx);
    await create({ title: "Later" }, ctx);
    await create({ title: "Fix the ring", notes: "On the login page", due: "2026-02-01", assignee: "me", labels: ["UI"] }, ctx);
    const all = await screen(ctx);
    expect(titles(all)).toEqual(["Fix the ring", "Later", "Shipped"]);
    expect(all.items[0]).toMatchObject({ subtitle: ME.name, tags: [{ tone: "danger" }, { text: "To do" }], detail: { markdown: "On the login page" } });
    expect(words(all.items[0])).toEqual(["Open task", "Copy title", "Mark done", "Move to Doing"]);
    expect(words(all.items[2])).toEqual(["Open task", "Copy title", "Mark not done"]);
    expect(titles(await screen(ctx, { query: "login" }))).toEqual(["Fix the ring"]);
    expect((await screen(ctx, { query: "zebra" })).empty.title).toBe("No tasks match");
  });

  it("shows only the person's open tasks, and Mark done takes one off that list", async () => {
    const p = fakePortal(), ctx = p.ctxFor();
    await create({ title: "Mine", assignee: "me" }, ctx);
    await create({ title: "Theirs", assignee: "priya" }, ctx);
    const mine = await screen(ctx, { mine: true });
    expect(titles(mine)).toEqual(["Mine"]);
    const done = mine.items[0]?.actions?.find((a) => a.title === "Mark done");
    if (done?.do !== "run") throw new Error("Mark done must run an action");
    await worker["teamboard.task.update.v1"](done.input as { id: string }, ctx);
    expect((await screen(ctx, { mine: true })).empty.title).toBe("Nothing assigned to you is open");
  });

  it("looks in one column when the person chose it, also in what is assigned to them", async () => {
    const ctx = fakePortal().ctxFor();
    await create({ title: "Planned", assignee: "me" }, ctx);
    await create({ title: "Under way", column: "doing", assignee: "me" }, ctx);
    await create({ title: "Shipped", column: "done" }, ctx);
    const all = await screen(ctx);
    expect(all.filter).toEqual({ title: "Column", value: "all", options: [{ value: "all", title: "All columns" }, { value: "column:todo", title: "To do" }, { value: "column:doing", title: "Doing" }, { value: "column:review", title: "Review" }, { value: "column:done", title: "Done" }] });
    const doing = await screen(ctx, { filter: "column:doing" });
    expect([titles(doing), doing.filter.value]).toEqual([["Under way"], "column:doing"]);
    expect((await screen(ctx, { filter: "column:review" })).empty.title).toBe("No tasks in this column");
    // A column that is gone, or not a choice at all, is all of them.
    expect((await screen(ctx, { filter: "column:gone" }))).toMatchObject({ filter: { value: "all" }, items: { length: 3 } });
    const mine = await screen(ctx, { mine: true, filter: "column:todo" });
    expect(titles(mine)).toEqual(["Planned"]);
    expect(mine.filter.options.map((o) => o.title)).not.toContain("Done");
  });

  it("offers a guest nothing they may not do", async () => {
    const p = fakePortal();
    await create({ title: "Read only" }, p.ctxFor());
    const guest = fakePortal({ canWrite: false });
    guest.tasks.push(...p.tasks);
    expect(words((await screen(guest.ctxFor())).items[0])).toEqual(["Open task", "Copy title"]);
  });

  it("offers Delete on a board kept on this device only", () => {
    const t: Task = { id: "tsk_1", boardId: "b", workspaceId: "w", projectId: null, title: "Buy tea", notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "me", name: "Me" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
    const data = { board: { id: "b", workspace: null, project: null, columns }, tasks: [t], people: [], can: { write: true, delete: true, columns: true } } as unknown as BoardData;
    const last = checked(tasksScreen(data, { query: "", personal: true })).items[0]?.actions?.at(-1);
    expect(last).toMatchObject({ title: "Delete task", tone: "danger", action: "teamboard.task.delete.v1", after: "refresh" });
    // A full page of long tasks in any script is still one screen.
    data.tasks = Array.from({ length: LAUNCHER_TASKS + 5 }, (_, i) => ({ ...t, id: `tsk_${i}`, title: `題\t${"漢".repeat(400)}`, notes: "字".repeat(5000), labels: Array.from({ length: 20 }, () => "標".repeat(40)) }));
    expect(checked(tasksScreen(data, { query: "", personal: true })).items).toHaveLength(LAUNCHER_TASKS);
  });

  it("takes a due day in words, from today", async () => {
    const ctx = fakePortal().ctxFor(), now = new Date();
    const day = (n: number) => dayString(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
    for (const [due, n] of [["today", 0], ["Tomorrow", 1], ["in a week", 7]] as const) expect((await create({ title: "x", due }, ctx)).task.due).toBe(day(n));
  });
});
