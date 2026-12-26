// @vitest-environment happy-dom
// What was done to a found thing from the launcher stays there to be taken back, by the way back the verb came with.
import { afterEach, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";

const calls: InvokeRequest[] = [];
let answer: (r: InvokeRequest) => unknown = () => ({ status: "ok", output: {} });
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, invoke: async (r: InvokeRequest) => { calls.push(r); return answer(r); }, usageRecord: async () => ({}) } };
});
const { sidebarCommand } = vi.hoisted(() => ({ sidebarCommand: vi.fn() }));
vi.mock("../sidebar/commands", async (orig) => ({ ...(await orig<object>()), sidebarCommand }));
import { launcherChanges } from "../../state/launcherUndo";
import { contexts, toasts } from "../../state/store";
import { fileVerbs } from "./fileActions";
import { runGroup } from "./groupRun";
import { hitVerbs, verbById } from "./hitActions";
import { runHit } from "./hitRun";

const files = (id: string, title: string) => ({ id, title, appId: "dev.mini.files", appName: "Files", sideEffect: "local", handler: "worker", input: { type: "object" } }) as unknown as ActionInfo;
const ACTIONS = [files("files.trash.v1", "Move to Trash"), files("files.trash.restore.v1", "Put back"), files("files.rename.v1", "Rename")];
const hit = { kind: "file", id: "file:plans/venue.md", appId: "dev.mini.files", title: "venue.md", ref: "plans/venue.md" } as unknown as CrossHit;
const trash = () => {
  const does = fileVerbs("plans/venue.md", { has: () => true, installed: () => true } as never).find((v) => v.id === "trash")?.does;
  if (does?.do !== "run") throw new Error("no Trash");
  return does;
};
afterEach(() => { calls.length = 0; launcherChanges.value = []; toasts.value = []; });

it("a file moved to Trash can be put back after its notice has gone", async () => {
  answer = (r) => ({ status: "ok", output: r.action === "files.trash.v1" ? { item: { id: "t1" } } : {} });
  await runHit(hit, trash(), ACTIONS, true);
  toasts.value = [];
  expect(launcherChanges.value.map((c) => c.line)).toEqual(["Moved “venue.md” to Trash"]);
  await launcherChanges.value[0]?.back?.();
  expect(calls.map((c) => [c.action, c.input])).toEqual([["files.trash.v1", { path: "plans/venue.md" }], ["files.trash.restore.v1", { id: "t1" }]]);
  expect(toasts.value.map((t) => t.text)).toEqual(["Put “venue.md” back."]);
  expect(launcherChanges.value).toEqual([]);
});

it("says why when it changed since, and keeps the way back", async () => {
  answer = (r) => (r.action === "files.trash.v1" ? { status: "ok", output: { item: { id: "t1" } } } : { status: "denied", error: { code: "conflict", message: "There is another venue.md now." } });
  await runHit(hit, trash(), ACTIONS, true);
  toasts.value = [];
  await launcherChanges.value[0]?.back?.();
  expect(toasts.value.map((t) => t.text)).toEqual(["There is another venue.md now."]);
  expect(launcherChanges.value).toHaveLength(1);
});

const board = (id: string, sideEffect: string) => ({ id, title: "Update a task", appId: "dev.mini.teamboard", appName: "Board", sideEffect, handler: "worker", input: { type: "object" } }) as unknown as ActionInfo;
const BOARD = [board("teamboard.task.update.v1", "external"), board("teamboard.task.get.v1", "none")];
const task = (id: string, title: string) => ({ kind: "task", id: `task:${id}`, appId: "dev.mini.teamboard", title, ref: id, facts: { column: "doing", columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], due: null } }) as unknown as CrossHit;
/** A board that keeps what is written to it. */
function onBoard(...ids: string[]) {
  const at = new Map(ids.map((id) => [id, { id, columnId: "doing", due: null as string | null }]));
  answer = (r) => {
    const { id, column, due } = r.input as { id: string; column?: string; due?: string | null }, t = at.get(id);
    if (!t) return { status: "denied", error: { code: "not_found", message: "That task is no longer on the board." } };
    if (r.action === "teamboard.task.update.v1") { if (column) t.columnId = column; if (due !== undefined) t.due = due; }
    return { status: "ok", output: r.action === "teamboard.task.get.v1" ? { ...t } : { task: { ...t } } };
  };
  return at;
}
const doOne = async (h: CrossHit, verb: string) => {
  const does = verbById(hitVerbs(h, { actions: BOARD, installed: () => true, now: Date.now() }), verb)?.does;
  if (!does) throw new Error(`no ${verb}`);
  await runHit(h, does, BOARD, true);
  toasts.value = [];
};

it("Undo leaves a task alone that somebody moved on since, and says so", async () => {
  const at = onBoard("T-1");
  await doOne(task("T-1", "Print the plan"), "done");
  at.set("T-1", { id: "T-1", columnId: "todo", due: null });
  await launcherChanges.value[0]?.back?.();
  expect(at.get("T-1")?.columnId).toBe("todo");
  expect(toasts.value.map((t) => t.text)).toEqual(["“Print the plan” was changed since, so it stays as it is."]);
});

it("Undo of a due date still works when only the column was changed since", async () => {
  const at = onBoard("T-1");
  await doOne(task("T-1", "Print the plan"), "today");
  at.set("T-1", { id: "T-1", columnId: "done", due: at.get("T-1")?.due ?? null });
  await launcherChanges.value[0]?.back?.();
  expect(at.get("T-1")).toEqual({ id: "T-1", columnId: "done", due: null });
});

it("Undo of several leaves out the one that was changed since", async () => {
  const at = onBoard("T-1", "T-2");
  await runGroup([task("T-1", "Print the plan"), task("T-2", "Share the plan")], "done", { actions: BOARD, asked: true });
  toasts.value = [];
  at.set("T-2", { id: "T-2", columnId: "todo", due: null });
  await launcherChanges.value[0]?.back?.();
  expect([...at.values()].map((t) => t.columnId)).toEqual(["doing", "todo"]);
  expect(toasts.value.map((t) => t.text)).toEqual(["Put 1 task back. “Share the plan” was left out: It was changed since, so it stays as it is."]);
});

it("a tab closed here is brought back in its own workspace only", async () => {
  sidebarCommand.mockResolvedValue({ ok: true, undo: "undoClose" });
  contexts.value = { active: { workspace: "w1" }, local: [], accounts: [] } as never;
  await runHit({ kind: "tab", id: "tab:t1", appId: "dev.mini.browser", title: "Venue", ref: "t1", workspace: "w1" } as unknown as CrossHit, { do: "close" }, [], false);
  const undo = toasts.value.at(-1);
  contexts.value = { active: { workspace: "w2" }, local: [], accounts: [] } as never;
  undo?.onAction?.();
  await new Promise((r) => setTimeout(r, 0));
  expect(sidebarCommand.mock.calls.map((c) => c[1])).toEqual(["close"]);
  expect(toasts.value.at(-1)?.text).toBe("That can no longer be undone from here.");
  contexts.value = null as never;
});
