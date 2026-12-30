// What was changed on a team board without a connection, sent by Mini while no board is open (sendAway.ts).
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { sendAway, takeAway, waitingKey } from "../src/sendAway";
import type { KvStore } from "../src/personal";
import type { BoardApi } from "../src/portal";
import { offlineBoard } from "../src/offlineBoard";
import worker, { capClient, workerStore } from "../src/worker";
import { ME, fakePortal } from "./fake-portal";
import { boardApi } from "../src/portal";
import type { WorkerCtx } from "@mini/sdk/worker";

const CTX = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "acct_1/prj_1" };
const KEY = waitingKey("acct_1", "prj_1");
const SEND = "teamboard.waiting.send.v1";

/** A worker's context whose storage is kept from call to call, with a Portal that can be cut off. */
function device() {
  const p = fakePortal(), held = new Map<string, unknown>(), told: string[] = [], state = { up: true };
  const base = p.ctxFor({ kind: "user" }, CTX);
  const ctx = { ...base, cap: async (cap: string, op: string, args: { key?: string; value?: unknown; expected?: unknown; replacement?: unknown }) => {
    if (cap === "storage.kv") {
      const key = args.key ?? "";
      if (op === "get") return { value: structuredClone(held.get(key)) };
      if (op === "set") { held.set(key, structuredClone(args.value)); return {}; }
      if (op === "delete") { held.delete(key); return {}; }
      throw Object.assign(new Error("no such op"), { code: "unsupported" });
    }
    if (cap === "actions.invoke") return { actions: [{ id: "recipes.trigger.event.v1" }] };
    if (!state.up) throw Object.assign(new Error("The portal could not be reached."), { code: "upstream_error" });
    return base.cap(cap, op, args);
  }, invoke: async (action: string, input: unknown) => { told.push(JSON.stringify([action, input])); return {}; } } as unknown as WorkerCtx;
  const api = (): BoardApi => boardApi(capClient(ctx), CTX);
  const store = workerStore(ctx) as KvStore, me = async () => ({ id: ME.id, name: ME.name });
  return { p, ctx, state, store, held, told, open: () => offlineBoard(api(), { store, key: KEY, me }) };
}

/** Adds a task, moves another and comments on it offline, then closes the board. */
async function changed(d: ReturnType<typeof device>) {
  const b = d.open();
  await b.api.createTask({ title: "Print the menu" });
  await b.read(); b.remember({ id: ME.id, name: ME.name });
  d.state.up = false;
  await b.read().catch(() => {});
  const id = d.p.tasks[0]?.id ?? "", made = await b.api.createTask({ title: "Call the printer" });
  await b.api.moveTask(id, "doing");
  await b.api.addComment(id, "It is on its way");
  b.close();
  return { id, made: made.id };
}

describe("sending with no board open", () => {
  it("sends what waits once, tells Recipes, and keeps what only a board does for the next one that opens", async () => {
    const d = device(), { id, made } = await changed(d);
    d.state.up = true;
    expect(await worker[SEND]({}, d.ctx)).toEqual({ room: "tasks", sent: 3, refused: 0, left: 0 });
    expect(d.p.tasks.map((t) => [t.title, t.column])).toEqual([["Print the menu", "doing"], ["Call the printer", "todo"]]);
    expect(d.p.comments.map((c) => c.body)).toEqual(["It is on its way"]);
    expect(d.told.some((t) => t.includes("teamboard.task.moved"))).toBe(true);
    expect(await worker[SEND]({}, d.ctx)).toEqual({ room: "tasks", sent: 0, refused: 0, left: 0 });
    expect(d.p.tasks).toHaveLength(2);
    const away = await takeAway(d.store, KEY);
    expect(away?.sentAs).toEqual({ [made]: d.p.tasks[1]?.id });
    expect(away?.heard).toMatchObject([{ task: { id }, was: { column: "todo" }, sent: { column: "doing" } }, { task: { id }, comment: { body: "It is on its way" } }]);
    expect(away?.steps).toMatchObject([{ was: null }, { task: { id }, was: { column: "todo" } }]);
    expect(await takeAway(d.store, KEY)).toBeNull(); // nobody is told twice
  });

  it("leaves everything where it is while the Portal is not reached, and does not ask it when nothing waits", async () => {
    const d = device();
    expect(await worker[SEND]({}, d.ctx)).toMatchObject({ sent: 0, left: 0 });
    expect(d.p.calls).toEqual([]);
    await changed(d);
    expect(await worker[SEND]({}, d.ctx)).toEqual({ room: "tasks", sent: 0, refused: 0, left: 3 });
    d.state.up = true;
    expect(await worker[SEND]({}, d.ctx)).toMatchObject({ sent: 3, left: 0 });
  });

  it("shows a teammate's newer change beside the person's own, and sends the rest", async () => {
    const d = device(), b = d.open();
    await b.api.createTask({ title: "Print the menu" });
    await b.read(); b.remember({ id: ME.id, name: ME.name });
    d.state.up = false;
    await b.read().catch(() => {});
    const t = d.p.tasks[0]!;
    await b.api.updateTask(t.id, { title: "Print both menus", due: "2027-01-04" });
    b.close();
    t.title = "Print the lunch menu";
    d.state.up = true;
    expect(await worker[SEND]({}, d.ctx)).toMatchObject({ refused: 1, left: 0 });
    expect(t).toMatchObject({ title: "Print the lunch menu", due: "2027-01-04" });
    const next = d.open(); await next.read();
    expect(next.now().refused).toMatchObject([{ task: t.id, field: "title", mine: "Print both menus", theirs: "Print the lunch menu" }]);
  });

  it("counts what was not taken, which the board shows", async () => {
    const d = device(), { id } = await changed(d);
    d.p.tasks.splice(0, 1);
    d.state.up = true;
    const done = await sendAway({ api: boardApi(capClient(d.ctx), CTX), store: d.store, key: KEY, me: async () => ME });
    expect(done).toMatchObject({ sent: 1, refused: 2, left: 0 });
    const b = d.open(); await b.read();
    expect(b.now().refused.map((r) => r.task ?? r.patch?.column)).toEqual(["doing", id]);
  });

  it("is Mini's own: an app or an agent is refused", async () => {
    const d = device();
    await expect(worker[SEND]({}, { ...d.ctx, actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } } as WorkerCtx)).rejects.toMatchObject({ code: "forbidden" });
    expect(manifest.actions.find((a) => a.id === SEND)?.sideEffect).toBe("external");
  });
});
