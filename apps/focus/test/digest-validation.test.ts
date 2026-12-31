import { describe, it, expect, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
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
    keep: (key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
    call: (n: string, i: Record<string, unknown> = {}) => {
      const handler = w[n];
      if (!handler) throw new Error(`the worker has no ${n} handler`);
      return handler(i, ctx);
    },
  };
}

async function withTime<T>(fn: () => Promise<T>) {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
  try { return await fn(); } finally { vi.useRealTimers(); }
}

async function finishBlock(f: ReturnType<typeof fake>, minutes: number, extra: Record<string, unknown> = {}) {
  await f.call("focus.session.start.v1", { minutes, ...extra });
  vi.advanceTimersByTime(minutes * 60000);
  await f.call("focus.session.status.v1");
}

describe("start validation", () => {
  it.each([9, 181, 25.5, "25", null, NaN])("rejects minutes=%s", async (m) => {
    await expect(fake().call("focus.session.start.v1", { minutes: m })).rejects.toThrow(/between 10 and 180/);
  });
  it.each([10, 180])("accepts the boundary %i", async (m) => {
    const { session } = await fake().call("focus.session.start.v1", { minutes: m });
    expect(session).toMatchObject({ status: "active", durationMin: m });
  });
});

describe("session state transitions", () => {
  it("errors when there is nothing to pause, resume or complete", async () => {
    const f = fake();
    await expect(f.call("focus.session.pause.v1")).rejects.toThrow("No active focus block");
    await expect(f.call("focus.session.resume.v1")).rejects.toThrow("No active focus block");
    await expect(f.call("focus.session.complete.v1")).rejects.toThrow("No active focus block");
  });
  it("refuses to resume a block that is running", async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 25 });
    await expect(f.call("focus.session.resume.v1")).rejects.toThrow("Block is not paused");
  });
  it("refuses to pause twice", async () => {
    await withTime(async () => {
      const f = fake();
      await f.call("focus.session.start.v1", { minutes: 25 });
      await f.call("focus.session.pause.v1");
      await expect(f.call("focus.session.pause.v1")).rejects.toThrow("The focus block is already paused.");
      // Nor does another start: the one that waits is easily forgotten, so it is named for what it is.
      await expect(f.call("focus.session.start.v1", { minutes: 25 })).rejects.toMatchObject({ code: "conflict", message: "A focus block is paused. Resume it or finish it first." });
    });
  });
  it("cancelling twice reports no active block", async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 25 });
    await f.call("focus.session.cancel.v1");
    await expect(f.call("focus.session.cancel.v1")).rejects.toThrow("No active focus block");
  });
});

describe("workspace guard", () => {
  it("rejects a mismatched expectedWorkspace on start and on updates", async () => {
    const f = fake();
    await expect(f.call("focus.session.start.v1", { minutes: 25, expectedWorkspace: "other" })).rejects.toThrow();
    await f.call("focus.session.start.v1", { minutes: 25, expectedWorkspace: "w" });
    await expect(f.call("focus.session.pause.v1", { expectedWorkspace: "other" })).rejects.toThrow();
  });
});

describe("presets", () => {
  it.each([
    [{ presets: "nope" }],
    [{ presets: [{ title: "x", minutes: 9 }] }],
    [{ presets: [{ title: "x", minutes: 181 }] }],
    [{ presets: [{ title: "x", minutes: 20.5 }] }],
    [{ presets: [{ title: 5, minutes: 30 }] }],
    [{ presets: [null] }],
    [{ presets: [{ title: "ok", minutes: 30 }, { title: "bad", minutes: 1 }] }],
  ])("rejects invalid presets %#", async (input) => {
    await expect(fake().call("focus.presets.save.v1", input as Record<string, unknown>)).rejects.toThrow("Invalid presets");
  });
  it("accepts boundaries and an empty list, and a failed save keeps the old list", async () => {
    const f = fake();
    await f.call("focus.presets.save.v1", { presets: [{ title: "a", minutes: 15 }, { title: "b", minutes: 180 }] });
    await expect(f.call("focus.presets.save.v1", { presets: [{ title: "z", minutes: 3 }] })).rejects.toThrow();
    expect((await f.call("focus.presets.list.v1")).presets.map((p: { minutes: number }) => p.minutes)).toEqual([15, 180]);
    await f.call("focus.presets.save.v1", { presets: [] });
    expect((await f.call("focus.presets.list.v1")).presets).toEqual([]);
  });
});

describe("aggregate digest", () => {
  it.each([0, 91, 1.5, "7", null])("rejects days=%s", async (d) => {
    await expect(fake().call("focus.session.digest.v1", { days: d })).rejects.toThrow("Days must be between 1 and 90");
  });
  it("a block started with a long or messy name or category is kept on one line, as a new name for it is", async () => {
    const r = await withTime(async () => {
      const f = fake();
      const { session } = await f.call("focus.session.start.v1", { title: ` Write\n\n the   report ${"x".repeat(5000)}`, minutes: 25, category: "  " });
      expect(session.title).toHaveLength(200);
      expect(session.title).toMatch(/^Write the report x+$/);
      await f.call("focus.session.complete.v1");
      vi.setSystemTime(new Date("2026-03-10T10:01:00Z"));
      await f.call("focus.session.start.v1", { title: "  ", minutes: 25, category: " Deep\nwork " });
      await f.call("focus.session.complete.v1");
      return f.call("focus.digest.list.v1");
    });
    expect(r.digests.map((d: { summary: string; category?: string }) => [d.summary.slice(0, 40), d.category])).toEqual([['Focused 0 min on "Focus block" (Deep wor', "Deep work"], ['Focused 0 min on "Write the report xxxxx', undefined]]);
  });
  it("defaults to a 7-day range with an empty summary", async () => {
    const r = await withTime(() => fake().call("focus.session.digest.v1"));
    expect(r.rangeDays).toBe(7);
    expect(r.days).toHaveLength(7);
    expect(r.totals).toEqual({ completed: 0, focusedMinutes: 0, averageMinutes: 0 });
    expect(r.streakDays).toBe(0);
    expect(r.categories).toEqual([]);
  });
  it("totals, averages, groups categories by minutes and counts the streak", async () => {
    const r = await withTime(async () => {
      const f = fake();
      await finishBlock(f, 30, { category: "Writing" });
      await finishBlock(f, 60, { category: "Coding" });
      await finishBlock(f, 15);
      return f.call("focus.session.digest.v1", { days: 3 });
    });
    expect(r.totals.completed).toBe(3);
    expect(r.totals.focusedMinutes).toBe(105);
    expect(r.totals.averageMinutes).toBe(35);
    expect(r.categories.map((c: { category: string; minutes: number; count: number }) => [c.category, c.minutes, c.count])).toEqual([
      ["Coding", 60, 1], ["Writing", 30, 1], ["Uncategorised", 15, 1],
    ]);
    expect(r.days.at(-1).completed).toBe(3);
    expect(r.streakDays).toBe(1);
    expect(r.recent).toHaveLength(3);
  });
  it("a day with no block today does not break the streak, but a gap does", async () => {
    const r = await withTime(async () => {
      const f = fake();
      await finishBlock(f, 25);                          // day D
      vi.setSystemTime(new Date("2026-03-11T10:00:00Z")); // D+1
      await finishBlock(f, 25);
      vi.setSystemTime(new Date("2026-03-12T10:00:00Z")); // D+2: nothing yet today
      return f.call("focus.session.digest.v1", { days: 7 });
    });
    expect(r.streakDays).toBe(2);
    const gap = await withTime(async () => {
      const f = fake();
      await finishBlock(f, 25);
      vi.setSystemTime(new Date("2026-03-13T10:00:00Z")); // D+3, D+1 and D+2 empty
      await finishBlock(f, 25);
      return f.call("focus.session.digest.v1", { days: 7 });
    });
    expect(gap.streakDays).toBe(1);
  });
  it("a streak is as long as it is, however few days are asked for", async () => {
    const [week, day] = await withTime(async () => {
      const f = fake(), blocks = Array.from({ length: 75 }, (_, i) => new Date(Date.UTC(2026, 2, 10 - i, 9)).toISOString());
      await f.keep("focus.digests", blocks.map((at) => ({ id: at, title: "Write", startedAt: at, completedAt: at, plannedMin: 25, focusedMin: 25, summary: "" })));
      return [await f.call("focus.session.digest.v1", { days: 7 }), await f.call("focus.session.digest.v1", { days: 60 })];
    });
    expect(week.streakDays).toBe(75);
    expect(week.totals.completed).toBe(7);
    expect(day.streakDays).toBe(75);
  });
  it("a streak goes on past the 200 blocks Focus keeps, and a day without one still ends it", async () => {
    await withTime(async () => {
      const f = fake(), streak = async () => (await f.call("focus.session.digest.v1", { days: 7 })).streakDays;
      const work = async (days: number, from: Date) => {
        for (let i = 0; i < days; i++) for (let n = 0; n < 8; n++) {
          vi.setSystemTime(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, 9 + n));
          await finishBlock(f, 25);
        }
      };
      await work(60, new Date(2026, 10, 20)); // to 18 January, over New Year
      expect(await streak()).toBe(60);
      vi.setSystemTime(new Date(2027, 0, 19, 8));
      expect(await streak()).toBe(60);
      await work(40, new Date(2027, 0, 20)); // the 19th had none
      expect(await streak()).toBe(40);
    });
  });
  it("counts the day the clocks went forward when the summary is read just after midnight", async () => {
    const prior = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const r = await withTime(async () => {
        const f = fake();
        vi.setSystemTime(new Date("2026-03-08T19:00:00Z")); // Sunday afternoon, a 23-hour day
        await finishBlock(f, 25);
        vi.setSystemTime(new Date("2026-03-09T04:30:00Z")); // Monday 00:30
        return f.call("focus.session.digest.v1", { days: 3 });
      });
      expect(r.days.map((d: { date: string }) => d.date)).toEqual(["2026-03-07", "2026-03-08", "2026-03-09"]);
      expect(r.totals.completed).toBe(1);
      expect(r.streakDays).toBe(1);
    } finally {
      if (prior === undefined) delete process.env.TZ;
      else process.env.TZ = prior;
    }
  });
  it("ignores records older than the requested window", async () => {
    const r = await withTime(async () => {
      const f = fake();
      await finishBlock(f, 25);
      vi.setSystemTime(new Date("2026-03-20T10:00:00Z"));
      return f.call("focus.session.digest.v1", { days: 3 });
    });
    expect(r.totals.completed).toBe(0);
    expect(r.recent).toEqual([]);
  });
});

describe("widget", () => {
  it("shows idle, then minutes left for an active block", async () => {
    await withTime(async () => {
      const f = fake();
      const idle = await f.call("focus.widget.active.v1");
      expect(checkWidgetData(idle)).toBeNull();
      expect(idle).toMatchObject({ kind: "empty", private: true, markdown: "Focus · Idle", empty: { text: "No focus block is running." } });
      await f.call("focus.session.start.v1", { minutes: 25 });
      vi.advanceTimersByTime(60000);
      const w = await f.call("focus.widget.active.v1");
      expect(w.markdown).toBe("Focus · 24m left");
      expect(w.private).toBe(true);
    });
  });

  it("says how long is left in its glance, and that it is paused, without the block's title", async () => {
    await withTime(async () => {
      const f = fake();
      await f.call("focus.session.start.v1", { minutes: 180, title: "Secret plan" });
      vi.advanceTimersByTime(60000);
      const running = await f.call("focus.widget.active.v1");
      expect(running.glance).toEqual({ text: "179 min left", icon: "clock" });
      await f.call("focus.session.pause.v1");
      const paused = await f.call("focus.widget.active.v1");
      expect(paused.glance.text).toBe("Paused, 179 min left");
      expect(paused.glance.text.length).toBeLessThanOrEqual(24);
      expect(checkWidgetData(paused)).toBeNull();
      expect(JSON.stringify([running, paused])).not.toContain("Secret");
      await f.call("focus.session.cancel.v1");
      expect((await f.call("focus.widget.active.v1")).kind).toBe("empty");
    });
  });

  it("can be placed in the menu bar, with a preview that says so", () => {
    const [w] = manifest.widgets;
    expect(w).toMatchObject({ id: "active", privacy: "private", placements: ["sidebar", "menubar", "dashboard"], preview: { glance: { text: "50 min today" }, days: { text: "4 h 40 min in 7 days, usually about 3 h 30 min" } } });
    expect(checkWidgetData(w?.preview)).toBeNull();
  });
});
