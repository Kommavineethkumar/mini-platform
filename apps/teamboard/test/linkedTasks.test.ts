// `teamboard.linked.items.v1` (src/linkedTasks.ts): what a task is called, for links between items of different apps.
import { expect, it } from "vitest";
import { parseLinkedAnswer } from "@mini/sdk/linked";
import type { Actor, WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { taskOfKey } from "../src/Board";
import { dayString } from "../src/core";
import { personalApi, personalKey } from "../src/personal";
import worker, { workerStore } from "../src/worker";
import { fakePortal } from "./fake-portal";

const MINI: Actor = { kind: "app", appId: "dev.mini.platform" };
const create = worker["teamboard.task.create.v1"];
const ask = async (input: { keys?: string[]; query?: string; limit?: number }, ctx: WorkerCtx) => {
  const out = await worker["teamboard.linked.items.v1"](input, ctx);
  expect(parseLinkedAnswer(JSON.parse(JSON.stringify(out)))).toEqual(out.items);
  return out.items;
};

it("names the person's own tasks by their keys and by a word, not a deleted one, and makes no board by looking", async () => {
  const kv = new Map<string, unknown>();
  const ctx = { actor: MINI, context: { workspace: "local:ws_1" }, settings: {}, log() {}, invoke: async () => ({}), async cap(_c: string, op: string, a: { key: string; value: unknown }) {
    if (op === "get") return { value: kv.get(a.key) ?? null };
    if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
    throw Object.assign(new Error(op), { code: "unsupported" });
  } } as unknown as WorkerCtx;
  expect(await ask({ query: "rent" }, ctx)).toEqual([]);
  expect(kv.has(personalKey("local:ws_1"))).toBe(false);
  const api = personalApi(workerStore(ctx), { workspace: "local:ws_1" });
  const rent = await api.createTask({ title: "Pay the rent", notes: "Account 12345", due: dayString(new Date()) }), old = await api.createTask({ title: "Rent a van", column: "done" }), gone = await api.createTask({ title: "Rent a boat" });
  await api.deleteTask(gone.id);
  const RENT = { key: `mine:${rent.id}`, title: "Pay the rent", kind: "Task", detail: "To do · Due today", state: { label: "To do", tone: "progress" }, facts: [{ label: "Due", value: "Due today" }] }, VAN = { key: `mine:${old.id}`, title: "Rent a van", kind: "Task", detail: "Done", state: { label: "Done", tone: "ok" } };
  expect(await ask({ query: "rent" }, ctx)).toEqual([RENT, VAN]);
  expect(await ask({ keys: [`mine:${gone.id}`, `mine:${rent.id}`, "mine:tsk_none"] }, ctx)).toEqual([RENT]);
  // What is in the notes finds nothing, and a team's key names nothing of the person's own.
  expect(await ask({ query: "12345" }, ctx)).toEqual([]);
  expect(await ask({ keys: [`task:${rent.id}`, rent.id] }, ctx)).toEqual([]);
});

it("names the team's tasks on the board in front, to the person and their assistants, by one read of it", async () => {
  const p = fakePortal();
  const { task } = await create({ title: "Ship it", column: "doing", assignee: "Priya", notes: "Secret plan" }, p.ctxFor());
  const SHIP = { key: `task:${task.id}`, title: "Ship it", kind: "Task", detail: "Doing", state: { label: "Doing", tone: "progress" } };
  expect(taskOfKey(SHIP.key)).toBe(task.id);
  p.calls.length = 0;
  expect(await ask({ keys: [SHIP.key, "task:tsk_gone"] }, p.ctxFor(MINI))).toEqual([SHIP]);
  expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET projects/prj_1/board"]);
  expect(await ask({ query: "ship" }, p.ctxFor({ kind: "agent", runId: "run_1", appId: "dev.mini.agent" }))).toEqual([SHIP]);
  // A key of the person's own is not looked up among the team's.
  p.calls.length = 0;
  expect(await ask({ keys: [`mine:${task.id}`] }, p.ctxFor(MINI))).toEqual([]);
  expect(p.calls).toEqual([]);
});

it("asks only the board of the place it is asked in, and names nothing once the person may not see it", async () => {
  const at = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "acct_1/prj_2" }, paths: string[] = [];
  const answers = (status: number, code: string): WorkerCtx => ({ ...fakePortal().ctxFor(MINI, at), cap: async <T,>(_c: string, _op: string, a: unknown) => { paths.push((a as { path: string }).path); return { status, body: { error: { code, message: "No." } } } as T; } });
  expect(await ask({ keys: ["task:tsk_1"] }, answers(404, "not_found"))).toEqual([]);
  expect(await ask({ query: "ship" }, answers(403, "forbidden"))).toEqual([]);
  expect(paths).toEqual(["projects/prj_2/board", "projects/prj_2/board"]);
  // A portal that does not answer is not a task that is gone.
  await expect(ask({ keys: ["task:tsk_1"] }, answers(503, "upstream_error"))).rejects.toMatchObject({ code: "upstream_error" });
});

it("refuses another app before it reads anything", async () => {
  const p = fakePortal();
  await expect(ask({ query: "ship" }, p.ctxFor({ kind: "app", appId: "dev.mini.notes" }))).rejects.toMatchObject({ code: "forbidden" });
  expect(p.calls).toEqual([]);
  expect(manifest.provides).toContainEqual({ id: "linked.items", version: "1.0.0" });
  expect(manifest.actions.find((a) => a.id === "teamboard.linked.items.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
});
