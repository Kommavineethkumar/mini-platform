// The open task's row in Mini's sidebar (src/openTasks.ts): one row per task, marked by the view that shows it.
import { describe, expect, it, vi } from "vitest";
import type { MiniSidebar, SidebarEntry } from "@mini/sdk";
import { markMine, openTasks, publishMine, shownTask, withOwner, type OpenTasksOptions, type ShownTask } from "../src/openTasks";
import type { Board, Task } from "../src/core";

/** The host's rows, shared by the views, and one view's way to be asked. As the host does, `upsert` keeps an owner it is not given. */
function bar(rows: SidebarEntry[] = []) {
  const store = new Map(rows.map((r) => [r.id, r]));
  const view = () => {
    const on = new Map<string, (a: { id: string }) => unknown>();
    const sidebar = {
      async upsert(list: SidebarEntry[]) {
        for (const e of list) {
          const { ownerInstance = store.get(e.id)?.ownerInstance, ...rest } = e;
          store.set(e.id, ownerInstance ? { ...rest, ownerInstance } : rest);
        }
        return store.size;
      },
      async remove(ids: string[]) { for (const id of ids) store.delete(id); return store.size; },
      async list() { return [...store.values()]; },
      on(c: string, fn: (a: { id: string }) => unknown) { on.set(c, fn); return () => { on.delete(c); }; },
    } as unknown as MiniSidebar;
    return { sidebar, ask: async (c: string, id = "") => on.get(c)?.({ id }) };
  };
  return { store, view, ids: () => [...store.keys()].sort() };
}
const opts = (over: Partial<OpenTasksOptions> = {}): OpenTasksOptions => ({
  held: () => false, here: () => true, where: async () => null, open: () => {}, close: () => true, create: () => {}, ...over,
});
const make = (b: ReturnType<typeof bar>, over: Partial<OpenTasksOptions> = {}, instance = "v1") => {
  const v = b.view();
  return { ...v, rows: openTasks({ sidebar: v.sidebar, instance, settleMs: 0 }, opts(over)) };
};
const mine = (id: string, over: Partial<SidebarEntry> = {}): SidebarEntry => ({ id, kind: "task", title: id, ...over });
const show = (id: string, isMine = false): ShownTask => ({ id, title: `Task ${id}`, subtitle: "Mini · Doing", mine: isMine });

describe("the open task's row", () => {
  it("is a row of its own for a task that is not mine, and goes when the sheet closes", async () => {
    const b = bar(), a = make(b);
    a.rows.show(show("t1"));
    await a.rows.settled();
    expect(b.store.get("open:t1")).toMatchObject({ kind: "item", title: "Task t1", subtitle: "Mini · Doing", ownerInstance: "v1", state: { active: true } });
    a.rows.show(null);
    await a.rows.settled();
    expect(b.ids()).toEqual([]);
  });

  it("is my task's own row when it has one, which stays without the mark once closed", async () => {
    const b = bar([mine("t1", { state: { badge: "!" } }), mine("t2")]), a = make(b);
    a.rows.show(show("t1", true));
    await a.rows.settled();
    expect(b.ids()).toEqual(["t1", "t2"]);
    expect(b.store.get("t1")).toMatchObject({ kind: "task", ownerInstance: "v1", state: { active: true, badge: "!" } });
    a.rows.show(null);
    await a.rows.settled();
    expect(b.ids()).toEqual(["t1", "t2"]);
    expect(b.store.get("t1")?.ownerInstance).toBeUndefined();
    expect(b.store.get("t1")?.state).toEqual({ active: false, badge: "!" });
  });

  it("has one row when the open task becomes mine", async () => {
    const b = bar(), a = make(b);
    a.rows.show(show("t1"));
    await a.rows.settled();
    a.rows.show(show("t1", true));
    await publishMine(a.sidebar, "v1", [mine("t1")]);
    await a.rows.settled();
    expect(b.ids()).toEqual(["t1"]);
    expect(b.store.get("t1")).toMatchObject({ ownerInstance: "v1", state: { active: true } });
    a.rows.show(null);
    await a.rows.settled();
  });

  it("publishes my tasks without taking the open rows or another view's mark", async () => {
    const b = bar([mine("open:x", { kind: "item" }), mine("t1", { ownerInstance: "v2", state: { active: true } }), mine("gone")]);
    const { sidebar } = b.view();
    await publishMine(sidebar, "v1", [mine("t1", { title: "New words" }), mine("t3")]);
    expect(b.ids()).toEqual(["open:x", "t1", "t3"]);
    expect(b.store.get("t1")).toMatchObject({ title: "New words", ownerInstance: "v2", state: { active: true } });
    await markMine(sidebar, "v1", null);
    expect(b.store.get("t1")?.ownerInstance).toBe("v2");
  });

  it("takes back what this view said before it was loaded again", async () => {
    expect(withOwner(mine("t1"), mine("t1", { ownerInstance: "v1" }), null, "v1")).toMatchObject({ ownerInstance: "" });
    const b = bar([mine("open:x", { kind: "item", ownerInstance: "v1", state: { active: true } }), mine("t1", { ownerInstance: "v1", state: { active: true } })]);
    await make(b).rows.settled();
    expect(b.ids()).toEqual(["open:x", "t1"]);
    for (const r of b.store.values()) { expect(r.ownerInstance).toBeUndefined(); expect(r.state?.active).toBeFalsy(); }
  });
});

describe("a press while a task is open", () => {
  it("changes the sheet when nothing in it is unsaved, else asks for a second view", async () => {
    let held = false;
    const open = vi.fn(), where = vi.fn(async (id: string) => (id === "far" ? { workspace: "acc/w", project: "p2" } : null)), b = bar(), a = make(b, { open, where, held: () => held, here: (id) => !["far", "gone"].includes(id) });
    // The draft may be in the sheet of one of my tasks: the open rows ask about it too.
    a.rows.show(show("t1", true));
    expect(await a.ask("activate", "open:t2")).toEqual({ opened: true });
    expect(open).toHaveBeenCalledExactlyOnceWith("t2");
    held = true;
    expect(await a.ask("activate", "open:t2")).toEqual({ another: { task: "t2" } });
    expect(a.rows.press("t3", "mine")).toEqual({ another: { task: "t3" } });
    expect(a.rows.press("t1", "mine")).toBeUndefined();
    expect(where).not.toHaveBeenCalled();
    // A task on another project's board goes with that board, so the second view opens there and this one stays.
    expect(await a.ask("activate", "open:far")).toEqual({ another: { task: "far" }, context: { workspace: "acc/w", project: "p2" } });
    expect(where).toHaveBeenLastCalledWith("far", "open");
    expect(await a.rows.press("gone", "mine")).toEqual({ opened: false });
    expect(where).toHaveBeenLastCalledWith("gone", "mine");
    expect(open).toHaveBeenCalledTimes(1);
    a.rows.show(null);
    await a.rows.settled();
  });

  it("keeps the row when closing it is refused", async () => {
    let may = false;
    const b = bar(), a = make(b, { close: () => may });
    a.rows.show(show("t1"));
    await a.rows.settled();
    expect(await a.ask("close", "open:t1")).toEqual({ closed: false });
    await a.rows.settled();
    expect(b.ids()).toEqual(["open:t1"]);
    may = true;
    expect(await a.ask("close", "open:t1")).toEqual({ closed: true });
    await a.rows.settled();
    expect(b.ids()).toEqual([]);
  });

  it("starts a new task here, or in a view of its own beside a draft", async () => {
    let held = false;
    const create = vi.fn(), a = make(bar(), { create, held: () => held });
    a.rows.show(show("t1"));
    expect(await a.ask("create")).toEqual({ ok: true });
    held = true;
    expect(await a.ask("create")).toEqual({ another: { newTask: true } });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

it("says where the open task is, and whether it has a row already", () => {
  const board = { columns: [{ id: "doing", name: "Doing" }, { id: "done", name: "Done" }], workspace: { id: "w", name: "Engineering" }, project: null } as unknown as Board;
  const task = { id: "t1", title: "Fix ring", column: "doing", assignee: "user:u1" } as unknown as Task;
  expect(shownTask(task, board, "u1")).toEqual({ id: "t1", title: "Fix ring", subtitle: "Engineering · Doing", mine: true });
  expect(shownTask({ ...task, column: "done" }, board, "u1").mine).toBe(false);
  expect(shownTask(task, board, "u2").mine).toBe(false);
  expect(shownTask(task, { ...board, personal: true }, "u1").mine).toBe(false);
});
