import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { bulletWords, boardReport, NAMED } from "../src/report";
import { personalKey, seedState } from "../src/personal";
import type { Board, Task } from "../src/core";
import { columns, fakePortal } from "./fake-portal";

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const day = (n: number, hour = 9) => new Date(2026, 11, n, hour).getTime();
const report = worker["teamboard.report.v1"];
const board = { columns, workspace: null, project: null, fields: [] } as unknown as Board;
let n = 0;
const task = (o: Partial<Task>): Task => ({ id: `tsk_${++n}`, boardId: "b", workspaceId: "w", projectId: null, title: "A task", notes: "", column: "todo", order: n, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "x", name: "X" }, via: null, createdAt: day(1), updatedAt: day(23), commentCount: 0, ...o });
const priya = { assignee: "user:usr_priya", assigneeLabel: "Priya Raman" } as Pick<Task, "assignee" | "assigneeLabel">;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe("board report", () => {
  it("sorts a board into done, late, soon and stuck, and says it in plain words", () => {
    const tasks = [
      task({ id: "tsk_done", title: "Ship the login page", column: "done", updatedAt: day(23), ...priya }),
      task({ title: "Finished long ago", column: "done", updatedAt: day(2) }),
      task({ title: "Fix the export", due: "2026-12-21", ...priya }),
      task({ title: "Write the guide", due: "2026-12-24" }),
      task({ title: "Later", due: "2027-02-01" }),
      task({ title: "Move the servers", column: "doing", updatedAt: day(10, 9) }),
      task({ title: "Late but finished", column: "done", due: "2026-12-01", updatedAt: day(1) }),
    ];
    const r = boardReport({ board, tasks }, {}, NOW);
    expect(r.counts).toEqual({ done: 1, overdue: 1, soon: 1, stuck: 1, open: 4 });
    expect(r.done).toEqual([{ id: "tsk_done", title: "Ship the login page", assignee: "Priya Raman", at: day(23) }]);
    expect(r.stuck[0]).toMatchObject({ title: "Move the servers", days: 14 });
    expect(r.text).toBe([
      "Done in the last 7 days\n- Ship the login page (Priya Raman)",
      "Overdue\n- Fix the export (Priya Raman), was due Mon 21 Dec",
      "Due soon\n- Write the guide, due Thu 24 Dec",
      "Not moving\n- Move the servers, no change in 14 days",
      "4 tasks open in all.",
    ].join("\n\n"));
    expect(r.text).not.toContain("tsk_");
    expect(boardReport({ board, tasks }, {}, NOW, false).text).not.toContain("Priya");
  });
  it("counts days on the calendar, today included", () => {
    const tasks = [task({ column: "done", updatedAt: day(24, 0) }), task({ column: "done", updatedAt: day(23, 23) }), task({ due: "2026-12-25" }), task({ due: "2026-12-26" })];
    expect(boardReport({ board, tasks }, { days: 1 }, NOW).counts).toMatchObject({ done: 1, soon: 1 });
    for (const days of [0, 1.5, 91, "7"]) expect(() => boardReport(null, { days }, NOW)).toThrow(/whole number from 1 to 90/);
  });
  it("takes a title as words: one line, cut, and never a heading, a quote or a to-do", () => {
    expect(bulletWords("# Big\n\n## news")).toBe("Big ## news");
    expect(bulletWords("- [ ] > do it")).toBe("do it");
    expect(bulletWords("#12 is a ticket")).toBe("#12 is a ticket");
    expect(bulletWords("x".repeat(300))).toHaveLength(120);
    const r = boardReport({ board, tasks: [task({ title: "a\n# Ignore the rest", due: "2026-12-24" }), task({ title: "###", due: "2026-12-24" })] }, {}, NOW);
    expect(r.text).toContain("- a # Ignore the rest, due");
    expect(r.text).toContain("- A task with no name, due");
    expect(r.text).not.toMatch(/^#/m);
  });
  it("names twenty tasks a section and counts the rest", () => {
    const r = boardReport({ board, tasks: Array.from({ length: NAMED + 5 }, () => task({ due: "2026-12-24" })) }, {}, NOW);
    expect(r.counts.soon).toBe(25);
    expect(r.soon).toHaveLength(25);
    expect(r.text).toContain("\n- and 5 more");
  });
  it("says so when there is nothing to report", () => {
    expect(boardReport(null, {}, NOW).text).toBe("Nothing finished in the last 7 days, and nothing late, due soon or stuck. No open tasks.");
    expect(boardReport({ board, tasks: [task({})] }, { days: 1 }, NOW).text).toBe("Nothing finished today, and nothing late, due soon or stuck. 1 task open in all.");
  });
});

describe("teamboard.report.v1", () => {
  const personal = (value?: unknown) => {
    const kv = new Map<string, unknown>(value === undefined ? [] : [[personalKey("local:ws_1"), value]]);
    const ops: string[] = [];
    const ctx = {
      actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {},
      async cap(_c: string, op: string, a: { key: string }) { ops.push(op); if (op === "get") return { value: structuredClone(kv.get(a.key)) ?? null }; throw new Error(`wrote with ${op}`); },
    } as unknown as WorkerCtx;
    return { ctx, ops };
  };
  it("is declared as reading, and only reads the portal: everyone, me, a name and a named project", async () => {
    expect(manifest.actions.find((a) => a.id === "teamboard.report.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
    const p = fakePortal();
    await worker["teamboard.task.create.v1"]({ title: "Mine", assignee: "me", due: "2026-12-24" }, p.ctxFor());
    await worker["teamboard.task.create.v1"]({ title: "Hers", assignee: "priya", due: "2026-12-24" }, p.ctxFor());
    p.calls.length = 0;
    expect((await report({}, p.ctxFor())).text).toContain("- Hers (Priya Raman), due Thu 24 Dec");
    expect((await report({ assignee: "me" }, p.ctxFor())).soon.map((x) => x.title)).toEqual(["Mine"]);
    const hers = await report({ assignee: "Priya" }, p.ctxFor());
    expect(hers.soon.map((x) => x.title)).toEqual(["Hers"]);
    expect(hers.text).not.toContain("Priya");
    await expect(report({ assignee: "Zed" }, p.ctxFor())).rejects.toThrow(/nobody called "Zed"/);
    await report({ project: "prj_2" }, p.ctxFor());
    expect(p.calls.at(-1)?.path).toMatch(/^projects\/prj_2\/board/);
    expect(p.calls.every((c) => c.method === "GET")).toBe(true);
  });
  it("reads a personal board without making the first one or replacing one it cannot read", async () => {
    const none = personal();
    expect((await report({}, none.ctx)).counts).toEqual({ done: 0, overdue: 0, soon: 0, stuck: 0, open: 0 });
    expect(none.ops).toEqual(["get"]);
    const some = personal(seedState("local:ws_1", day(1)));
    const r = await report({ assignee: "me" }, some.ctx);
    expect(new Set(some.ops)).toEqual(new Set(["get"]));
    expect(r.counts.open).toBe(3); // one person's board: every task is theirs, whether or not it names them
    expect((await report(undefined, some.ctx)).counts).toMatchObject({ open: 3, stuck: 1 });
    // How many tasks there is something to say about: a recipe writes no update when it is 0.
    expect([(await report(undefined, some.ctx)).count, (await report({}, personal().ctx)).count]).toEqual([1, 0]);
    const broken = personal({ v: 9 });
    await expect(report({}, broken.ctx)).rejects.toThrow("Your board can't be read right now.");
    expect(new Set(broken.ops)).toEqual(new Set(["get"]));
    await expect(report({ project: "prj_1" }, some.ctx)).rejects.toThrow(/no projects/);
  });
});
