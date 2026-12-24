// Listing reads each collection with one storage.kv `getPrefix` (and routine histories with one `getMany`) instead of
// `list` + one `get` per key. The output is the same as the list + get path a host without those ops takes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEY } from "../src/core";
import worker from "../src/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
  { id: "web.search.v1", appId: "dev.mini.web", sideEffect: "external" },
];
const RECIPES = 10, ROUTINES = 5;

/** 10 saved recipes and 5 routines, each with 12 history records (the listing keeps 10). */
async function seeded(opts: FakeOpts) {
  const c = fakeCtx(opts);
  for (let i = 0; i < RECIPES; i++) {
    vi.setSystemTime(1_000_000 + i * 1000);
    await worker["recipes.save.v1"]({ recipe: { title: `Recipe ${i}`, mode: "ask", actions: ["notes.create.v1"], steps: [{ label: "save", action: "notes.create.v1", input: { text: "y" } }] } as never }, c.ctx);
  }
  for (let i = 0; i < ROUTINES; i++) {
    vi.setSystemTime(2_000_000 + i * 1000);
    const { routine } = await worker["recipes.routine.create.v1"]({ conversationId: `conv_${i}`, prompt: `Check ${i}`, every: "1h" }, c.ctx);
    c.store.set(KEY.history + routine.id, Array.from({ length: 12 }, (_, n) => ({ at: 3_000_000 - n, status: "ok", summary: `run ${n}` })));
  }
  vi.setSystemTime(5_000_000);
  return c;
}

/** The same action on the same data, with bulk reads (`a`) and on a host without them (`b`). */
async function both<T>(action: (ctx: WorkerCtx) => T) {
  const opts: FakeOpts = { actions: ACTIONS, invoke: () => ({}) };
  const c = await seeded(opts);
  const a = await count(c, () => action(c.ctx));
  opts.noBulkKv = true;
  const b = await count(c, () => action(c.ctx));
  console.info(`kv calls: bulk ${a.kv} (all ${a.all}), list+get ${b.kv} (all ${b.all}) [${a.ops.join(",")}]`);
  return { a, b };
}

/** storage.kv calls (and all capability calls) one action makes. */
async function count<T>(c: ReturnType<typeof fakeCtx>, run: () => T) {
  const from = c.caps.length;
  const out = await run();
  const calls = c.caps.slice(from);
  return { out, kv: calls.filter((x) => x.capability === "storage.kv").length, all: calls.length, ops: calls.map((x) => x.op) };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("recipes worker: bulk KV reads", () => {
  it("recipes.list.v1 reads the recipes in one getPrefix, with the same result as list + get", async () => {
    const { a, b } = await both((ctx) => worker["recipes.list.v1"](undefined as never, ctx));
    expect(a.out).toEqual(b.out);
    expect(b.kv).toBe(3 + RECIPES); // hidden + failed getPrefix + list + one get per recipe
    expect(a.kv).toBe(2); // hidden + getPrefix
    expect(a.ops).toEqual(["get", "getPrefix"]);
  });

  it("recipes.routines.list.v1 reads routines in one getPrefix and their histories in one getMany", async () => {
    const { a, b } = await both((ctx) => worker["recipes.routines.list.v1"](undefined as never, ctx));
    expect(a.out).toEqual(b.out);
    expect(a.out.routines.every((r) => r.history.length === 10)).toBe(true);
    expect(a.kv).toBe(4); // and the marks of runs that were cut off (cutOff.ts)
    expect(b.kv).toBe(7 + 2 * ROUTINES); // failed getPrefix + list + get each, failed getMany + history get each and the runs that wait
  });

  it("recipes.widget.next.v1 costs 5 capability calls instead of 24 with 10 recipes and 5 routines", async () => {
    const { a, b } = await both((ctx) => worker["recipes.widget.next.v1"](undefined as never, ctx));
    expect(a.out).toEqual(b.out);
    expect(a.kv).toBe(4);
    expect(a.all).toBe(5); // + the host's schedule list
  });

  it("recipes.trigger.event.v1 lists routines in one getPrefix", async () => {
    const { a, b } = await both((ctx) => worker["recipes.trigger.event.v1"]({ event: "note.created" } as never, { ...ctx, actor: { kind: "user" } } as typeof ctx));
    expect(a.out).toEqual(b.out);
    expect(a.kv).toBe(1);
    expect(b.kv).toBe(2 + ROUTINES);
  });

  it("falls back to list + get when getPrefix may have been cut at its 2000-row cap", async () => {
    const c = fakeCtx();
    for (let i = 0; i < 2001; i++) c.store.set(`${KEY.recipe}r${String(i).padStart(4, "0")}`, { id: `r${i}`, title: `R${i}`, updatedAt: i });
    const { out, ops } = await count(c, () => worker["recipes.list.v1"](undefined as never, c.ctx));
    expect(out.recipes.filter((r) => !r.builtin)).toHaveLength(2001);
    expect(ops.slice(0, 3)).toEqual(["get", "getPrefix", "list"]);
  });
});
