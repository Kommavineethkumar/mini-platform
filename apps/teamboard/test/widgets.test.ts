import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { dueSoonWidget, myOpenWidget } from "../src/widgets";
import type { BoardData, Task } from "../src/core";
import { ME, PRIYA, columns, fakePortal } from "./fake-portal";

const NOW = Date.UTC(2026, 10, 7, 12); // 2026-11-07
const task = (id: string, column: string, due: string | null, who = ME, order = 0): Task => ({
  id, boardId: "brd_x", workspaceId: "ws_1", projectId: "prj_1", title: `Task ${id}`, notes: "", column, order, assignee: `user:${who.id}`, assigneeLabel: who.name,
  due, labels: [], fields: {}, createdBy: { id: ME.id, name: ME.name }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});
const board = (tasks: Task[]): BoardData => ({
  board: { id: "brd_x", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, columns, fields: [], cardFields: [], template: null, onboarded: true } as any,
  tasks, people: [ME, PRIYA], can: { write: true, delete: false, columns: false },
});

describe("Board widgets", () => {
  it("declares widgets on its own none actions and what it takes from other apps", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    for (const w of manifest.widgets) expect(se[w.action]).toBe("none");
    expect(manifest.widgets.map((w) => w.id)).toEqual(["due-soon", "my-open"]);
    expect(manifest.intents.map((i) => [i.intent, i.action ?? `view:${i.view}`])).toEqual([["create.task", "teamboard.task.create.v1"], ["share.url", "teamboard.task.create.v1"], ["share.text", "view:main"]]);
  });

  it("Due soon: overdue first, done and far-off tasks left out, tinted by urgency", () => {
    const w = dueSoonWidget(board([
      task("t1", "todo", "2026-11-10"), task("t2", "doing", "2026-11-05", PRIYA), task("t3", "done", "2026-11-06"),
      task("t4", "todo", "2026-12-30"), task("t5", "review", "2026-11-07"), task("t6", "todo", null),
    ]), undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => i.id)).toEqual(["t2", "t5", "t1"]);
    expect(w.items![0]).toMatchObject({ tint: "danger", subtitle: "Doing · Priya Raman", open: { app: "dev.mini.teamboard", view: "main", params: { task: "t2" } } });
    expect(w.items![1]!.tint).toBe("warn");
    expect(w.footer!.text).toBe("1 overdue · 3 due");
    expect(dueSoonWidget(board([task("t4", "todo", "2026-12-30")]), { days: 3 }, NOW)).toMatchObject({ kind: "empty" });
    expect(dueSoonWidget(board([task("t4", "todo", "2026-12-30")]), { days: 60, limit: 1 }, NOW).items).toHaveLength(1);
  });

  it("My open tasks: not done, due first", () => {
    const w = myOpenWidget(board([task("a", "todo", null, ME, 1), task("b", "doing", "2026-11-20"), task("c", "done", "2026-11-01")]), undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => i.id)).toEqual(["b", "a"]);
    expect(myOpenWidget(board([]), undefined, NOW)).toMatchObject({ kind: "empty" });
    expect(checkWidgetData(myOpenWidget(board([]), undefined, NOW))).toBeNull();
  });

  it("My open tasks: the glance counts what is open and overdue, with no title, and there is none when nothing is open", () => {
    const tasks = [task("a", "todo", null), task("b", "doing", "2026-11-06"), task("c", "done", "2026-11-01"), task("d", "todo", "2026-11-07")];
    expect(myOpenWidget(board(tasks), { limit: 1 }, NOW).glance).toEqual({ text: "3 open, 1 overdue", icon: "kanban" });
    expect(myOpenWidget(board([task("a", "todo", null)]), undefined, NOW).glance?.text).toBe("1 open");
    expect(myOpenWidget(board([]), undefined, NOW).glance).toBeUndefined();
    const mine = manifest.widgets.find((w) => w.id === "my-open");
    expect(mine).toMatchObject({ placements: ["menubar", "dashboard"], preview: { glance: { text: "3 open, 1 overdue" } } });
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
    expect(p.calls.map((c) => c.path)).toEqual(["projects/prj_1/board", "projects/prj_1/board?assignee=me"]);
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
    expect(dueSoonWidget(board([task("t1", "todo", "2026-11-08")]), { days: 1 }, NOW).footer?.text).toBe("1 due in 1 day");
    expect(dueSoonWidget(board([]), { days: 2 }, NOW).empty?.text).toBe("Nothing due in the next 2 days.");
  });
});
