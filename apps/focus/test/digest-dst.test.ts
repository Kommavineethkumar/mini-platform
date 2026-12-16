import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

function fake() {
  const store = new Map<string, unknown>();
  const ctx = {
    context: { workspace: "w" },
    async cap(id: string, op: string, args: Record<string, unknown>) {
      if (id === "storage.kv" && op === "get") return { value: store.get(args.key as string) };
      if (id === "storage.kv" && (op === "set" || op === "setGuarded")) { store.set(args.key as string, args.value); return {}; }
      if (id === "storage.kv" && op === "compareExchange") {
        const cur = store.get(args.key as string);
        const exp = args.expected as { value: unknown };
        const ok = JSON.stringify(cur) === JSON.stringify(exp.value);
        if (ok) store.set(args.key as string, (args.replacement as { value: unknown }).value);
        return { swapped: ok };
      }
      if (id === "notify" || id === "schedule") return {};
      throw new Error("unexpected");
    },
  } as unknown as WorkerCtx;
  // biome-ignore lint/suspicious/noExplicitAny: results are read loosely here; each test asserts the shape it expects
  const w = worker as unknown as Record<string, (i: Record<string, unknown>, c: WorkerCtx) => Promise<any>>;
  return {
    call: (n: string, i: Record<string, unknown> = {}) => {
      const fn = w[n];
      if (!fn) throw new Error(`no worker function named ${n}`);
      return fn(i, ctx);
    },
  };
}

describe("digest across a clock change", () => {
  const tz = process.env.TZ;
  beforeEach(() => { process.env.TZ = "America/New_York"; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });

  it("keeps the 23-hour day the clocks went forward on", async () => {
    const f = fake();
    // Sunday 8 March 2026, 12:00 in New York: the day the clocks went forward.
    vi.setSystemTime(new Date("2026-03-08T16:00:00Z"));
    await f.call("focus.session.start.v1", { minutes: 25 });
    vi.advanceTimersByTime(25 * 60000);
    await f.call("focus.session.status.v1");
    // Monday 9 March, 00:30 in New York: 24 hours back from here is still Saturday.
    vi.setSystemTime(new Date("2026-03-09T04:30:00Z"));
    const d = await f.call("focus.session.digest.v1", { days: 3 });
    expect(d.days.map((x: { date: string }) => x.date)).toEqual(["2026-03-07", "2026-03-08", "2026-03-09"]);
    expect(d.totals).toMatchObject({ completed: 1, focusedMinutes: 25 });
    expect(d.streakDays).toBe(1);
  });
});
