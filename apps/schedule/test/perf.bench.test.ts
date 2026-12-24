import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

function makeScheduleCtx(eventsPerRoom: number) {
  const store = new Map<string, unknown>();
  const now = Date.now();
  const teamPrefix = "collab/v1/t/w:acct/org1/ws1/schedule";
  const privPrefix = "collab/v1/p/schedule-private";
  const repliesPrefix = "collab/v1/t/w:acct/org1/ws1/schedule-replies";
  const busyPrefix = "collab/v1/t/w:acct/org1/ws1/schedule-busy";

  store.set(`${teamPrefix}/meta`, { head: eventsPerRoom });
  store.set(`${privPrefix}/meta`, { head: eventsPerRoom });
  store.set(`${repliesPrefix}/meta`, { head: 20 });
  store.set(`${busyPrefix}/meta`, { head: 20 });

  for (let i = 0; i < eventsPerRoom; i++) {
    const start = now + (i + 1) * 3_600_000;
    const ev = {
      title: `Meeting ${i}`,
      kind: "meeting",
      start,
      end: start + 1_800_000,
      host: { id: "u1", name: "Alice" },
      attendees: [{ id: "u2", name: "Bob" }],
    };
    store.set(`${teamPrefix}/e/ev_${i}`, { value: ev, seq: i + 1 });
    store.set(`${privPrefix}/e/pev_${i}`, { value: { ...ev, title: `Focus ${i}`, kind: "focus" }, seq: i + 1 });
  }
  for (let i = 0; i < 20; i++) {
    store.set(`${repliesPrefix}/e/ev_${i}~u2`, { value: { answer: "yes" }, by: "u2", seq: i + 1 });
    store.set(`${busyPrefix}/e/dev1~u${i + 2}`, { value: { blocks: [[now + 1000, now + 5000]] }, by: `u${i + 2}`, at: now });
  }

  const stats = { list: 0, get: 0, getMany: 0, getPrefix: 0, totalRpcs: 0 };
  const ctx: WorkerCtx = {
    actor: { kind: "user" },
    context: { account: "acct", org: "org1", workspace: "ws1" },
    settings: {},
    log() {},
    async invoke() {
      return {} as never;
    },
    async cap<T>(_cap: string, op: string, input: unknown) {
      stats.totalRpcs++;
      const args = input as { prefix?: string; key?: string; keys?: string[]; limit?: number };
      if (op === "list") {
        stats.list++;
        const p = args.prefix ?? "";
        return { keys: [...store.keys()].filter((k) => k.startsWith(p)).sort() } as T;
      }
      if (op === "get") {
        stats.get++;
        return { value: store.get(args.key ?? "") } as T;
      }
      if (op === "getMany") {
        stats.getMany++;
        const values: Record<string, unknown> = {};
        for (const k of args.keys ?? []) {
          if (store.has(k)) values[k] = store.get(k);
        }
        return { values } as T;
      }
      if (op === "getPrefix") {
        stats.getPrefix++;
        const p = args.prefix ?? "";
        const lim = args.limit ?? 500;
        const entries = [...store.entries()]
          .filter(([k]) => k.startsWith(p))
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .slice(0, lim)
          .map(([key, value]) => ({ key, value }));
        return { entries } as T;
      }
      return {} as T;
    },
  };
  return { ctx, stats };
}

describe("schedule worker perf baseline & regression guard", () => {
  it("benchmarks schedule.widget.next.v1 and schedule.events.list.v1 RPC counts across 2x150 events", async () => {
    const { ctx, stats } = makeScheduleCtx(150);
    const t0 = performance.now();
    const widget = await worker["schedule.widget.next.v1"]({}, ctx);
    const widgetMs = performance.now() - t0;
    const widgetStats = { ...stats };

    stats.list = stats.get = stats.getMany = stats.getPrefix = stats.totalRpcs = 0;
    const t1 = performance.now();
    const listed = await worker["schedule.events.list.v1"]({}, ctx);
    const listMs = performance.now() - t1;
    const listStats = { ...stats };

    console.log(
      JSON.stringify({
        bench: "schedule.worker_2x150events",
        widgetMs: +widgetMs.toFixed(2),
        widgetStats,
        listMs: +listMs.toFixed(2),
        listStats,
      }),
    );
    expect(widget.kind).toBe("timeline");
    expect(listed.events.length).toBeGreaterThan(0);
    expect(widgetStats.totalRpcs).toBeLessThanOrEqual(4);
    expect(listStats.totalRpcs).toBeLessThanOrEqual(8);
  });
});
