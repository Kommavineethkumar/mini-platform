import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

describe("checkin worker perf baseline & regression guard", () => {
  it("benchmarks checkin.widget.latest.v1 KV RPC counts with 150 signoffs and 20 weekly checks", async () => {
    const shared = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" };
    const at = "collab/v1/t/j:acct/org1/portal/ws1/p1/signoffs";
    const store = new Map<string, unknown>();
    store.set(`${at}/meta`, { head: 150 });
    for (let i = 0; i < 75; i++) {
      const line = `l:m1:item_${i}`;
      store.set(`${at}/e/${line}`, { value: { kind: "line", on: "m1", title: `Check ${i}`, name: "Asha" }, seq: i * 2 + 1, by: "u1", at: 1000 + i });
      store.set(`${at}/e/s:${line}~u1`, { value: { kind: "said", on: "m1", line, words: `Check ${i}`, name: "Asha", say: "signed" }, seq: i * 2 + 2, by: "u1", at: 2000 + i });
    }
    const checkIds = Array.from({ length: 20 }, (_, i) => `chk_${i}`);
    store.set("checkin:checks", checkIds);
    for (const id of checkIds) {
      store.set(`checkin:check:${id}`, { id, workspace: shared.workspace, project: shared.project, title: `Weekly ${id}`, schedule: { weekday: 1, time: "09:00", timeZone: "UTC" }, paused: false, createdAt: 1 });
      store.set(`checkin:check-runs:${id}`, []);
    }

    const stats = { list: 0, get: 0, getMany: 0, totalKvRpcs: 0 };
    const ctx: WorkerCtx = {
      actor: { kind: "user" },
      context: shared,
      settings: {},
      log() {},
      async invoke() { return {} as never; },
      async cap<T>(name: string, op: string, input: unknown) {
        const a = input as { key?: string; keys?: string[]; prefix?: string; path?: string };
        if (name === "portal.api") {
          return {
            status: 200,
            body: a.path?.endsWith("/updates")
              ? { updates: [] }
              : a.path?.endsWith("/milestones")
                ? { milestones: [{ id: "m1", title: "Beta" }] }
                : { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t", title: "Ship", columnId: "done", milestoneId: "m1" }] },
          } as T;
        }
        stats.totalKvRpcs++;
        if (op === "list") {
          stats.list++;
          const p = a.prefix ?? "";
          return { keys: [...store.keys()].filter((k) => k.startsWith(p)) } as T;
        }
        if (op === "get") {
          stats.get++;
          return { value: store.get(a.key ?? "") } as T;
        }
        if (op === "getMany") {
          stats.getMany++;
          const values: Record<string, unknown> = {};
          for (const k of a.keys ?? []) {
            if (store.has(k)) values[k] = store.get(k);
          }
          return { values } as T;
        }
        return {} as T;
      },
    };

    const t0 = performance.now();
    const out = await worker["checkin.widget.latest.v1"]({}, ctx);
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({ bench: "checkin.widget_150signoffs_20checks", elapsedMs: +elapsedMs.toFixed(2), stats }));
    expect(out.items?.length).toBeGreaterThan(0);
    // 5 room prefix lists (signoffs + waitsHere's 4 rooms) + 2 gets (checks index + looked) + 2 getMany batches = 9 RPCs (vs ~195+ unbatched)
    expect(stats.totalKvRpcs).toBeLessThanOrEqual(10);
  });
});
