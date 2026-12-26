// "You add a bill", as Bills tells Recipes about it: the person's own bills, by name and day, and never what they cost.
import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const BILLS = { kind: "app", appId: "dev.mini.bills" }, RECIPES = { kind: "app", appId: "dev.mini.recipes" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
async function add(o: { by?: object; task?: string; recipes?: boolean; refuse?: boolean } = {}) {
  const host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }), restore = host.clock.install(), sent: unknown[] = [];
  const real = host.ctx;
  const ctx = {
    ...real, actor: o.by ?? BILLS, ...(o.task ? { task: o.task } : {}),
    cap: (capability: string, op: string, args: unknown) => (capability === "actions.invoke" && op === "list" ? Promise.resolve({ actions: o.recipes === false ? [] : [{ id: "recipes.trigger.event.v1" }] }) : real.cap(capability as never, op as never, args as never)),
    invoke: async (action: string, input: unknown) => { sent.push([action, input]); if (o.refuse) throw new Error("no"); return {}; },
  } as unknown as WorkerCtx;
  try {
    const { bill } = await worker["bills.add.v1"]({ name: "Netflix", amount: 499, howOften: "1 month", next: "2026-12-27" }, ctx);
    return { bill, sent };
  } finally { restore(); }
}

it("tells of a bill the person adds, with its name and next day and not its amount", async () => {
  const { bill, sent } = await add();
  expect(sent).toEqual([["recipes.trigger.event.v1", { event: "bills.bill.added", payload: { billId: bill.id, title: "Netflix", date: "2026-12-27" } }]]);
  expect(JSON.stringify(sent)).not.toContain("499");
  expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: expect.arrayContaining(["recipes.trigger.event.v1"]) });
});

it("tells nothing of one that a recipe, an agent or a task adds, so no job starts itself", async () => {
  for (const o of [{ by: RECIPES }, { by: AGENT }, { task: "run_1" }, { recipes: false }]) expect((await add(o)).sent, JSON.stringify(o)).toEqual([]);
});

it("keeps the bill whatever Recipes answers", async () => {
  expect((await add({ refuse: true })).bill).toMatchObject({ name: "Netflix" });
});
