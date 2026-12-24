// `teamboard.page.links.v1`: the tasks that name a web page, told to the Browser acting for the person and to nobody else.
import { expect, it } from "vitest";
import { parsePageLinks } from "@mini/sdk/page-links";
import type { Actor, WorkerCtx } from "@mini/sdk/worker";
import { taskParam } from "../src/Board";
import type { FieldDef } from "../src/core";
import { personalApi, personalKey } from "../src/personal";
import worker, { workerStore } from "../src/worker";
import { PRIYA, fakePortal } from "./fake-portal";

const links = worker["teamboard.page.links.v1"], create = worker["teamboard.task.create.v1"];
const BROWSER: Actor = { kind: "app", appId: "dev.mini.browser" };
const FIELDS: FieldDef[] = [
  { id: "spec", name: "Spec", type: "url" }, { id: "why", name: "Why", type: "text" }, { id: "old", name: "Old link", type: "url", hidden: true },
];

it("names the tasks with a page in the title, notes, steps or fields, by one read of the board", async () => {
  const p = fakePortal({ fields: FIELDS });
  await create({ title: "Fix login", column: "doing", assignee: "Priya", notes: "See (https://example.com/login).\n- [ ] Read https://docs.example.com/a?b=1#c" }, p.ctxFor());
  await create({ title: "Check www.example.org/pricing", column: "done", assignee: "Priya" }, p.ctxFor());
  await create({ title: "Write it up", fields: { Spec: "https://spec.example.com/", Why: "asked in https://chat.example.com/1" } }, p.ctxFor());
  await create({ title: "No page here", notes: "Just words" }, p.ctxFor());
  const [login, pricing, write, none] = p.tasks;
  if (!login || !pricing || !write || !none) throw new Error("no tasks");
  none.fields.old = "https://hidden.example.com/";
  p.calls.length = 0;
  const out = await links({}, p.ctxFor(BROWSER));
  expect(out).toEqual({ items: [
    { id: write.id, title: "Write it up", kind: "Task", sub: "To do", updatedAt: write.updatedAt, open: { view: "main", params: { task: write.id } }, pages: ["https://spec.example.com/", "https://chat.example.com/1"] },
    { id: pricing.id, title: "Check www.example.org/pricing", kind: "Task", sub: "Done", updatedAt: pricing.updatedAt, open: { view: "main", params: { task: pricing.id } }, pages: ["https://www.example.org/pricing"] },
    { id: login.id, title: "Fix login", kind: "Task", sub: `Doing · ${PRIYA.name}`, updatedAt: login.updatedAt, open: { view: "main", params: { task: login.id } }, pages: ["https://example.com/login", "https://docs.example.com/a?b=1#c"] },
  ] });
  expect(parsePageLinks(out)).toEqual(out);
  expect(taskParam(out.items[0]?.open.params)).toBe(write.id);
  expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET projects/prj_1/board"]);
});

it("tells nobody but the Browser acting for the person, and reads nothing for them", async () => {
  const p = fakePortal();
  await create({ title: "https://example.com/" }, p.ctxFor());
  p.calls.length = 0;
  const others: WorkerCtx[] = [
    p.ctxFor(), p.ctxFor({ kind: "app", appId: "dev.mini.notes" }), p.ctxFor({ kind: "agent", runId: "run_1", appId: "dev.mini.browser" }),
    { ...p.ctxFor(BROWSER), task: "run_1" } as WorkerCtx,
  ];
  for (const ctx of others) expect(await links({}, ctx)).toEqual({ items: [] });
  expect(p.calls).toEqual([]);
});

it("passes the portal's refusal on when the person may not see the board", async () => {
  const ctx: WorkerCtx = { ...fakePortal().ctxFor(BROWSER), cap: async <T,>() => ({ status: 404, body: { error: { code: "not_found", message: "Project not found." } } }) as T };
  await expect(links({}, ctx)).rejects.toMatchObject({ code: "not_found" });
});

it("reads a personal board on this device, leaves out a deleted task, and makes no board by looking", async () => {
  const kv = new Map<string, unknown>();
  const ctx = { actor: BROWSER, context: { workspace: "local" }, settings: {}, log() {}, invoke: async () => ({}), async cap(_c: string, op: string, a: { key: string; value: unknown }) {
    if (op === "get") return { value: kv.get(a.key) ?? null };
    if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
    throw Object.assign(new Error(op), { code: "unsupported" });
  } } as unknown as WorkerCtx;
  expect(await links({}, ctx)).toEqual({ items: [] });
  expect(kv.has(personalKey("local"))).toBe(false);
  const api = personalApi(workerStore(ctx), { workspace: "local" });
  const task = await api.createTask({ title: "Read it", notes: "https://example.com/post" });
  const out = await links({}, ctx);
  expect(out.items).toMatchObject([{ id: task.id, sub: "To do", open: { view: "main", params: { task: task.id } }, pages: ["https://example.com/post"] }]);
  expect(parsePageLinks(out)).toEqual(out);
  await api.deleteTask(task.id);
  expect(await links({}, ctx)).toEqual({ items: [] });
});
