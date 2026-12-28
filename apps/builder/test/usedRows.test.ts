// How an app is used (ui/useUsedRows.ts): the records the ideas under a change are counted from.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { RECORD_PREFIX } from "../src/core/app/records";
import { trialStore } from "../src/core/keptTrial";
import { readUsed } from "../src/ui/useUsedRows";

const HTML = '<h1>Orders</h1><script type="application/json" data-mini-tables>{"orders":{"one":"order","title":"customer","fields":{"customer":"text!"}}}</script><script>mini.table("orders");</script>';
const rec = (n: number, over: object = {}) => ({ id: `r${n}`, customer: `C${n}`, createdAt: n, updatedAt: n, ...over });
const store = () => { const m = new Map<string, unknown>(); return { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, v); }, delete: async (k: string) => { m.delete(k); } }; };
const kv = (n: number, over: object = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${RECORD_PREFIX}orders:r${i}`, rec(i, over)]));

describe("readUsed", () => {
  // The two parts that load when they are needed: loading them is not what these tests time.
  beforeAll(async () => { await import("../src/core/savedData"); await import("../src/core/savedMini"); }, 60_000);

  it("reads what was put in while trying the app", async () => {
    const rows = { kv: store(), call: vi.fn() };
    trialStore(rows.kv).keep("p1", "empty", kv(3));
    await trialStore(rows.kv).flush();
    const used = await readUsed({ rows }, { project: "p1", id: "a.b", html: HTML });
    expect(used?.get("orders")).toHaveLength(3);
    expect(rows.call).not.toHaveBeenCalled();
  });

  it("goes by the person's Mini when more is kept there, one page of each table", async () => {
    const call = vi.fn(async () => ({ items: Array.from({ length: 5 }, (_, n) => rec(n)) }));
    const rows = { kv: store(), call };
    trialStore(rows.kv).keep("p2", "empty", kv(2));
    await trialStore(rows.kv).flush();
    const used = await readUsed({ rows, installed: async () => [{ id: "a.b" }] }, { project: "p2", id: "a.b", html: HTML });
    expect(used?.get("orders")).toHaveLength(5);
    expect(call).toHaveBeenCalledOnce();
  });

  it("asks nothing of an app that is not in Mini, and says nothing when only examples are there", async () => {
    const call = vi.fn();
    const rows = { kv: store(), call };
    trialStore(rows.kv).keep("p3", "sample", kv(4, { demo: true }));
    await trialStore(rows.kv).flush();
    expect(await readUsed({ rows, installed: async () => [{ id: "other" }] }, { project: "p3", id: "a.b", html: HTML })).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });
});
