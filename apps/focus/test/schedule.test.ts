import { describe, it, expect, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

function fake(opts: { schedule?: boolean } = {}) {
  const store = new Map<string, unknown>();
  const sched = new Map<string, Record<string, unknown>>();
  const notes: unknown[] = [];
  const ctx = {
    context: { workspace: "w" },
    async cap(id: string, op: string, args: Record<string, unknown>) {
      if (id === "storage.kv" && op === "get") return { value: store.get(args.key as string) };
      if (id === "storage.kv" && (op === "set" || op === "setGuarded")) { store.set(args.key as string, args.value); return {}; }
      if (id === "storage.kv" && op === "compareExchange") {
        const cur = store.get(args.key as string);
        const exp = args.expected as { present: boolean; value: unknown };
        const ok = JSON.stringify(cur) === JSON.stringify(exp.value);
        if (ok) store.set(args.key as string, (args.replacement as { value: unknown }).value);
        return { swapped: ok };
      }
      if (id === "notify") { notes.push(args); return {}; }
      if (id === "schedule") {
        if (opts.schedule === false) throw new Error("Unknown capability schedule");
        if (op === "set") sched.set(args.id as string, args);
        if (op === "remove") sched.delete(args.id as string);
        return {};
      }
      throw new Error("unexpected");
    },
  } as unknown as WorkerCtx;
  const w = worker as unknown as Record<string, (i: Record<string, unknown>, c: WorkerCtx) => Promise<any>>;
  return { ctx, sched, notes, call: (n: string, i: Record<string, unknown> = {}) => w[n]!(i, ctx) };
}

describe("reliable completion", () => {
  it("schedules on start, completes once on fire, and clears the schedule", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    try {
      const f = fake();
      const { session } = await f.call("focus.session.start.v1", { minutes: 25 });
      expect(f.sched.get("focus.session.end")).toMatchObject({ every: 25, action: "focus.session.alarm.v1" });
      vi.advanceTimersByTime(25 * 60000);
      const r = await f.call("focus.session.alarm.v1", { startedAt: session.startedAt });
      expect(r.completed).toBe(true);
      expect(f.sched.size).toBe(0);
      expect((await f.call("focus.session.alarm.v1", { startedAt: session.startedAt })).completed).toBe(false);
      expect(f.notes.filter((n: any) => n.final?.title === "Focus block complete")).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it("ignores alarms for paused or replaced sessions and cancels on pause", async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 25 });
    await f.call("focus.session.pause.v1");
    expect(f.sched.size).toBe(0);
    expect((await f.call("focus.session.alarm.v1", {})).fired).toBe(false);
    await f.call("focus.session.resume.v1");
    expect(f.sched.size).toBe(1);
    expect((await f.call("focus.session.alarm.v1", { startedAt: "old" })).fired).toBe(false);
  });
  it("ignores an alarm already queued before pausing and resuming the same block", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    try {
      const f = fake();
      await f.call("focus.session.start.v1", { minutes: 25 });
      const initialAlarm = f.sched.get("focus.session.end");
      if (!initialAlarm) throw new Error("No alarm scheduled on start");
      const queued = initialAlarm.input as Record<string, unknown>;
      vi.advanceTimersByTime(5 * 60000);
      await f.call("focus.session.pause.v1");
      vi.advanceTimersByTime(10 * 60000);
      await f.call("focus.session.resume.v1");
      const resumedAlarm = f.sched.get("focus.session.end");
      if (!resumedAlarm) throw new Error("No alarm scheduled on resume");
      const resumedInput = resumedAlarm.input as Record<string, unknown>;
      expect(resumedInput.startedAt).toBe(queued.startedAt);
      expect(resumedInput.endsAt).not.toBe(queued.endsAt);
      vi.advanceTimersByTime(10 * 60000);
      expect(await f.call("focus.session.alarm.v1", queued)).toEqual({ fired: false, completed: false });
      expect(f.sched.get("focus.session.end")).toBe(resumedAlarm);
      vi.advanceTimersByTime(10 * 60000);
      expect((await f.call("focus.session.alarm.v1", resumedInput)).completed).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it("still works without the schedule capability", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    try {
      const f = fake({ schedule: false });
      await f.call("focus.session.start.v1", { minutes: 15 });
      vi.advanceTimersByTime(16 * 60000);
      await expect(f.call("focus.session.pause.v1")).rejects.toThrow();
      expect((await f.call("focus.session.status.v1")).session.status).toBe("completed");
    } finally { vi.useRealTimers(); }
  });
});

describe("digest records", () => {
  const T0 = new Date("2026-01-10T10:00:00Z");
  async function withTime<T>(fn: () => Promise<T>) { vi.useFakeTimers(); vi.setSystemTime(T0); try { return await fn(); } finally { vi.useRealTimers(); } }

  it("alarm and lazy settle together give one record and one notification", () => withTime(async () => {
    const f = fake();
    const { session } = await f.call("focus.session.start.v1", { minutes: 25 });
    vi.advanceTimersByTime(26 * 60000);
    await Promise.all([f.call("focus.session.alarm.v1", { startedAt: session.startedAt }), f.call("focus.session.status.v1"), f.call("focus.session.alarm.v1", {})]);
    await f.call("focus.session.alarm.v1", { startedAt: session.startedAt });
    expect((await f.call("focus.digest.list.v1")).digests).toHaveLength(1);
    expect(f.notes.filter((n: any) => n.final?.title === "Focus block complete")).toHaveLength(1);
  }));
  it("lazy settle alone completes once", () => withTime(async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 15 });
    vi.advanceTimersByTime(16 * 60000);
    await f.call("focus.session.status.v1"); await f.call("focus.session.status.v1");
    expect((await f.call("focus.digest.list.v1")).digests).toHaveLength(1);
    expect(f.notes.filter((n: any) => n.final?.title === "Focus block complete")).toHaveLength(1);
  }));
  it("a summary asked to only read leaves a block that ran out for the next call to end", () => withTime(async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 15 });
    vi.advanceTimersByTime(16 * 60000);
    expect((await f.call("focus.session.digest.v1", { days: 7, asIs: true })).totals.completed).toBe(0);
    expect(f.notes.some((n) => (n as { state?: string }).state === "done")).toBe(false);
    expect((await f.call("focus.session.digest.v1", { days: 7 })).totals.completed).toBe(1);
  }));
  it("removes the schedule entry on pause and cancel", async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 25 });
    await f.call("focus.session.pause.v1"); expect(f.sched.size).toBe(0);
    await f.call("focus.session.resume.v1"); expect(f.sched.size).toBe(1);
    await f.call("focus.session.cancel.v1"); expect(f.sched.size).toBe(0);
  });
  it("focusedMin excludes paused time and early completion records less", () => withTime(async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 50 });
    vi.advanceTimersByTime(10 * 60000);
    await f.call("focus.session.pause.v1");
    vi.advanceTimersByTime(30 * 60000);
    await f.call("focus.session.resume.v1");
    vi.advanceTimersByTime(40 * 60000 + 1000);
    await f.call("focus.session.status.v1");
    let d = (await f.call("focus.digest.list.v1")).digests;
    expect(d[0]).toMatchObject({ plannedMin: 50, focusedMin: 50 });
    vi.advanceTimersByTime(1000);
    await f.call("focus.session.start.v1", { minutes: 30, title: "Early" });
    vi.advanceTimersByTime(12 * 60000);
    await f.call("focus.session.complete.v1");
    d = (await f.call("focus.digest.list.v1")).digests;
    expect(d[0]).toMatchObject({ title: "Early", plannedMin: 30, focusedMin: 12 });
    expect(d[0].summary).toBe('Focused 12 min on "Early"');
  }));
  it("carries category and links; cancel writes nothing", () => withTime(async () => {
    const f = fake();
    await f.call("focus.session.start.v1", { minutes: 25, title: "Maker hour", category: "Deep work", linkedHourId: "h", linkedTaskId: "t", linkedNoteId: "n" });
    await f.call("focus.session.complete.v1");
    const [d] = (await f.call("focus.digest.list.v1")).digests;
    expect(d).toMatchObject({ title: "Maker hour", category: "Deep work", linkedHourId: "h", linkedTaskId: "t", linkedNoteId: "n" });
    expect(d.summary).toContain('"Maker hour" (Deep work)');
    vi.advanceTimersByTime(1000);
    await f.call("focus.session.start.v1", { minutes: 15 });
    await f.call("focus.session.cancel.v1");
    expect((await f.call("focus.digest.list.v1")).digests).toHaveLength(1);
  }));
  it("lists newest first with window, limit and clamping", () => withTime(async () => {
    const f = fake();
    for (let n = 0; n < 4; n++) {
      await f.call("focus.session.start.v1", { minutes: 15, title: `b${n}` });
      await f.call("focus.session.complete.v1");
      vi.advanceTimersByTime(3 * 86400000);
    }
    const all = (await f.call("focus.digest.list.v1", { sinceDays: 90 })).digests;
    expect(all.map((d: any) => d.title)).toEqual(["b3", "b2", "b1", "b0"]);
    expect((await f.call("focus.digest.list.v1")).digests.map((d: any) => d.title)).toEqual(["b3", "b2"]);
    expect((await f.call("focus.digest.list.v1", { sinceDays: 90, limit: 2 })).digests).toHaveLength(2);
    expect((await f.call("focus.digest.list.v1", { sinceDays: 9999, limit: 0 })).digests).toHaveLength(1);
    expect((await f.call("focus.digest.list.v1", { sinceDays: -5 })).digests.length).toBeLessThanOrEqual(2);
  }));
  it("exposes lastDigest on status and widget, and the aggregate digest is built from the records", async () => {
    const f = fake();
    expect((await f.call("focus.session.status.v1")).lastDigest).toBeUndefined();
    await f.call("focus.session.start.v1", { minutes: 25, title: "X" });
    await f.call("focus.session.complete.v1");
    expect((await f.call("focus.session.status.v1")).lastDigest.title).toBe("X");
    expect((await f.call("focus.widget.active.v1")).lastDigest.title).toBe("X");
    const d = await f.call("focus.session.digest.v1", { days: 3 });
    expect(d.totals.completed).toBe(1);
    expect(d.streakDays).toBe(1);
    await expect(f.call("focus.session.digest.v1", { days: 0 })).rejects.toThrow();
  });
  it("survives a throwing schedule capability", () => withTime(async () => {
    const f = fake({ schedule: false });
    await f.call("focus.session.start.v1", { minutes: 15 });
    vi.advanceTimersByTime(16 * 60000);
    await f.call("focus.session.status.v1");
    expect((await f.call("focus.digest.list.v1")).digests).toHaveLength(1);
  }));
});
