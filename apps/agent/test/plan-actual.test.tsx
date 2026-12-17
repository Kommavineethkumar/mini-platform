// @vitest-environment happy-dom
// Labs: How the plan went (core/todoTimes.ts, ui/planActualModel.ts, ui/PlanActual.tsx). The times the loop keeps on each
// checklist item, the plan read against them, the marks on the checklist and the switch that turns it on.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { stampTodo } from "../src/core/todoTimes";
import type { Run, TodoItem } from "../src/core/types";
import { PlanTodoList, usePlanActual } from "../src/ui/PlanActual";
import { type PlanActual, planActual, planActualOn } from "../src/ui/planActualModel";
import type { Controller } from "../src/ui/controller";
import { FakePlatform, done, opts, text, tool } from "./fake";

const S = 1000;
const item = (text: string, status: TodoItem["status"], o: Partial<TodoItem> = {}): TodoItem => ({ text, status, ...o });
const run = (o: Partial<Run> = {}): Run => ({ id: "r", conversationId: "c", title: "T", prompt: "p", status: "done", startedAt: 0, endedAt: 100 * S, mode: "full", research: false, maxSteps: 25, steps: [], ...o }) as Run;
/** The reading, or the test fails here. */
const read = (items: TodoItem[], r: Run, now = 0): PlanActual => { const p = planActual(items, r, now); if (!p) throw new Error("no reading"); return p; };

describe("stampTodo", () => {
  it("stamps a run's first list as the plan, and starts the item being worked on", () => {
    const out = stampTodo(undefined, [item("Read", "in_progress"), item("Write", "pending")], 10, true);
    expect(out).toEqual([item("Read", "in_progress", { addedAt: 10, planned: true, startedAt: 10 }), item("Write", "pending", { addedAt: 10, planned: true })]);
  });

  it("carries times by id or by text, marks new items as added along the way, and stamps done once", () => {
    const first = stampTodo(undefined, [item("Read", "in_progress", { id: "a" }), item("Write", "pending")], 10, true);
    const second = stampTodo(first, [item("Read the files", "done", { id: "a" }), item("Write", "in_progress"), item("Check", "pending")], 50, false);
    expect(second[0]).toMatchObject({ addedAt: 10, startedAt: 10, doneAt: 50, planned: true });
    expect(second[1]).toMatchObject({ addedAt: 10, startedAt: 50, planned: true });
    expect(second[2]).toMatchObject({ addedAt: 50 });
    expect(second[2]?.planned).toBeUndefined();
    const third = stampTodo(second, second.map((i) => ({ ...i, status: "done" as const })), 90, false);
    expect(third[0]?.doneAt).toBe(50);
    expect(third[1]?.doneAt).toBe(90);
  });

  it("counts an item marked done without a start from when the list last changed", () => {
    const first = stampTodo(undefined, [item("A", "pending"), item("B", "pending")], 10, true);
    const second = stampTodo(first, [item("A", "done"), item("B", "pending")], 40, false);
    expect(second[0]).toMatchObject({ startedAt: 10, doneAt: 40 });
    const third = stampTodo(second, [item("A", "done"), item("B", "done")], 70, false);
    expect(third[1]).toMatchObject({ startedAt: 40, doneAt: 70 });
  });

  it("ignores times the model sent and changes neither list", () => {
    const prev = [item("A", "pending", { addedAt: 1, planned: true })];
    const next = [item("A", "pending", { addedAt: 999, doneAt: 5 }), item("B", "pending", { planned: true })];
    const out = stampTodo(prev, next, 20, false);
    expect(out[0]).toEqual(item("A", "pending", { addedAt: 1, planned: true }));
    expect(out[1]).toEqual(item("B", "pending", { addedAt: 20 }));
    expect(next[0]?.addedAt).toBe(999);
  });
});

describe("planActual", () => {
  it("is null for a list saved before times were kept", () => {
    expect(planActual([item("A", "done")], run(), 0)).toBeNull();
    expect(planActual([], run(), 0)).toBeNull();
  });

  it("says how many steps were planned and added, and calls out the one that clearly took longest", () => {
    const items = [
      item("Read", "done", { addedAt: 0, planned: true, startedAt: 0, doneAt: 10 * S }),
      item("Draft", "done", { addedAt: 0, planned: true, startedAt: 10 * S, doneAt: 80 * S }),
      item("Check", "done", { addedAt: 30 * S, startedAt: 80 * S, doneAt: 90 * S }),
    ];
    const p = read(items, run());
    expect(p.rows.map((r) => r.took)).toEqual([10 * S, 70 * S, 10 * S]);
    expect(p.rows.map((r) => r.added)).toEqual([false, false, true]);
    expect(p.rows.map((r) => r.longest)).toEqual([false, true, false]);
    expect(p.words).toBe('The plan had 2 steps, and 1 more was added along the way. "Draft" took longest: 1m 10s.');
  });

  it("calls none out when the time is shared evenly or there are too few items", () => {
    const even = [0, 1, 2].map((k) => item(`S${k}`, "done", { addedAt: 0, planned: true, startedAt: k * 10 * S, doneAt: (k + 1) * 10 * S }));
    expect(read(even, run()).rows.some((r) => r.longest)).toBe(false);
    expect(read(even, run()).words).toBe("The plan had 3 steps.");
    const two = even.slice(0, 2);
    expect(read(two, run()).rows.some((r) => r.longest)).toBe(false);
  });

  it("keeps a live item's time growing, and counts nothing from before the run began", () => {
    const items = [item("Old", "done", { addedAt: 0, planned: true, startedAt: 0, doneAt: 5 * S }), item("Now", "in_progress", { addedAt: 0, planned: true, startedAt: 2 * S })];
    const p = read(items, run({ status: "running", startedAt: 3 * S, endedAt: undefined }), 20 * S);
    expect(p.rows[0]?.took).toBe(2 * S);
    expect(p.rows[1]).toMatchObject({ took: 17 * S, going: true });
  });

  it("follows the switch only when it is true", () => {
    expect(planActualOn({ labsPlanActual: true })).toBe(true);
    expect(planActualOn({ labsPlanActual: "true" })).toBe(false);
    expect(planActualOn(undefined)).toBe(false);
  });
});

describe("the checklist with the plan's times", () => {
  let host: HTMLElement | undefined;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });
  const mount = (vnode: Parameters<typeof render>[0]) => { host = document.createElement("div"); document.body.append(host); const el = host; act(() => render(vnode, el)); return el; };

  it("shows each item's time, marks the added one and says how the plan went", () => {
    const todo = [
      item("Read", "done", { addedAt: 0, planned: true, startedAt: 0, doneAt: 10 * S }),
      item("Draft", "done", { addedAt: 0, planned: true, startedAt: 10 * S, doneAt: 80 * S }),
      item("Check", "done", { addedAt: 30 * S, startedAt: 80 * S, doneAt: 90 * S }),
    ];
    const el = mount(<PlanTodoList run={run({ todo })} now={100 * S} />);
    const marks = [...el.querySelectorAll("li .todo-took")];
    expect(marks.map((m) => m.querySelector(".num")?.textContent)).toEqual(["10s", "1m 10s", "10s"]);
    expect(marks[1]?.hasAttribute("data-longest")).toBe(true);
    expect(marks[2]?.textContent).toBe("added10s along the way");
    expect(el.querySelector(".todo-plan")?.textContent).toContain("1 more was added along the way");
  });

  it("shows the plain checklist for a list without times", () => {
    const el = mount(<PlanTodoList run={run({ todo: [item("Read", "done")] })} now={0} />);
    expect(el.querySelector(".todo li")).not.toBeNull();
    expect(el.querySelector(".todo-took")).toBeNull();
    expect(el.querySelector(".todo-plan")).toBeNull();
  });

  it("follows the Labs switch live", () => {
    const fns: ((v: unknown) => void)[] = [];
    const c = { mini: { settings: {}, on: (_: string, fn: (v: unknown) => void) => { fns.push(fn); return () => {}; } } } as unknown as Controller;
    const seen: boolean[] = [];
    function Probe() { seen.push(usePlanActual(c)); return null; }
    mount(<Probe />);
    expect(seen.at(-1)).toBe(false);
    act(() => { for (const f of fns) f({ labsPlanActual: true }); });
    expect(seen.at(-1)).toBe(true);
  });
});

describe("the loop keeps the times", () => {
  it("stamps the first checklist as the plan and a later item as added", async () => {
    const p = new FakePlatform({
      script: [
        [tool("t1", "todo", { items: [{ text: "Read", status: "in_progress" }, { text: "Write", status: "pending" }] }), done("tool_use")],
        [tool("t2", "todo", { items: [{ text: "Read", status: "done" }, { text: "Write", status: "in_progress" }, { text: "Check", status: "pending" }] }), done("tool_use")],
        [text("ok"), done()],
      ],
    });
    const r = await runTurn(p, { text: "Do it", options: opts() });
    const todo = r.run.todo ?? [];
    expect(todo.map((i) => [i.text, i.planned === true, typeof i.addedAt])).toEqual([["Read", true, "number"], ["Write", true, "number"], ["Check", false, "number"]]);
    expect(todo[0]?.doneAt).toBeGreaterThanOrEqual(todo[0]?.startedAt ?? Number.POSITIVE_INFINITY);
    expect(r.conversation.todo).toEqual(todo);
  });
});
