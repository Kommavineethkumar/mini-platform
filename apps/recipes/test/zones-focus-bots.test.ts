// Time zones, Focus-aware routines and Bot triggers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_TRIGGER, botResult, cleanBotRef, dedupeKey, describeBotResult, hostSchedule, nextRuns, prevRun, validZone, wallToInstant, zoneOffsetAt, KEY } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const LA = "America/Los_Angeles";

describe("time zones", () => {
  it("knows real zones only", () => {
    expect(validZone("Asia/Kolkata")).toBe(true);
    expect(validZone("Mars/Base")).toBe(false);
    expect(validZone("")).toBe(false);
    expect(validZone(undefined)).toBe(false);
  });
  it("reads the offset at the instant (DST aware)", () => {
    expect(zoneOffsetAt("Asia/Kolkata", Date.UTC(2026, 0, 1))).toBe(330);
    expect(zoneOffsetAt(LA, Date.UTC(2026, 6, 1))).toBe(-420);
    expect(zoneOffsetAt(LA, Date.UTC(2026, 0, 1))).toBe(-480);
  });
  it("wallToInstant: normal, repeated and skipped times", () => {
    expect(wallToInstant(LA, 2026, 7, 1, 9, 0)).toBe(Date.UTC(2026, 6, 1, 16, 0));
    // 2026-11-01 01:30 happens twice in LA: the first (PDT, UTC-7)
    expect(wallToInstant(LA, 2026, 11, 1, 1, 30)).toBe(Date.UTC(2026, 10, 1, 8, 30));
    // 2026-03-08 02:30 never happens: first valid instant after the gap is 03:00 PDT = 10:00Z
    expect(wallToInstant(LA, 2026, 3, 8, 2, 30)).toBe(Date.UTC(2026, 2, 8, 10, 0));
  });
  it("a daily schedule stays at the wall-clock time across DST", () => {
    const f = { kind: "daily" as const, at: "09:00", timeZone: LA };
    const [a] = nextRuns(f, 0, Date.UTC(2026, 2, 7, 12));
    const [b] = nextRuns(f, 0, Date.UTC(2026, 2, 8, 20));
    expect(a).toBe(Date.UTC(2026, 2, 7, 17)); // PST
    expect(b).toBe(Date.UTC(2026, 2, 9, 16)); // PDT
  });
  it("prevRun is the latest slot at or before now", () => {
    const f = { kind: "daily" as const, at: "09:00", timeZone: "Asia/Kolkata" };
    expect(prevRun(f, 0, Date.UTC(2026, 0, 5, 6, 0))).toBe(Date.UTC(2026, 0, 5, 3, 30));
    expect(prevRun(f, 0, Date.UTC(2026, 0, 5, 3, 0))).toBe(Date.UTC(2026, 0, 4, 3, 30));
    expect(prevRun({ kind: "minutes", every: 5 }, 0, 1000)).toBeUndefined();
  });
  it("hostSchedule keeps legacy registration and supplies a recurring fallback for storage", () => {
    const from = Date.UTC(2026, 6, 1, 0, 0);
    const z = hostSchedule({ kind: "daily", at: "09:00", timeZone: LA }, 0, from);
    expect(z).toMatchObject({ args: { cron: "0 9 1 7 *", calendarFallbackCron: "0 9 * * *" }, tzOffsetMinutes: -420, zoned: true });
    expect(z.args.calendarSlots).toHaveLength(16);
    expect((z.args.calendarSlots as number[]).slice(0, 2)).toEqual([Date.UTC(2026, 6, 1, 16), Date.UTC(2026, 6, 2, 16)]);
    expect(hostSchedule({ kind: "weekdays", at: "09:00", timeZone: LA }, 0, from).args.calendarFallbackCron).toBe("0 9 * * 1,2,3,4,5");
    expect(hostSchedule({ kind: "days", days: [4, 0], at: "09:30", timeZone: LA }, 0, from).args.calendarFallbackCron).toBe("30 9 * * 0,4");
    const plain = hostSchedule({ kind: "daily", at: "09:00" }, 330, from);
    expect(plain).toEqual({ args: { daily: "09:00" }, tzOffsetMinutes: 330, zoned: false });
    expect(hostSchedule({ kind: "minutes", every: 5, timeZone: LA }, 0, from).zoned).toBe(false);
    expect(hostSchedule({ kind: "daily", at: "09:00", timeZone: "Mars/Base" }, 60, from).zoned).toBe(false);
  });
  it("a routine created with a timeZone registers a date-exact host entry", async () => {
    const { ctx, sched } = fakeCtx();
    const out: any = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "p", daily: "09:00", timeZone: LA } as never, ctx);
    expect(out.routine.schedule.timeZone).toBe(LA);
    const e = sched.get(out.routine.id);
    expect(e.cron).toMatch(/^0 9 \d+ \d+ \*$/);
    expect([-420, -480]).toContain(e.tzOffsetMinutes);
  });
  it("renews an exhausted calendar without running the routine", async () => {
    const { ctx, sched, invoked } = fakeCtx();
    const { routine } = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "p", daily: "09:00", timeZone: LA }, ctx);
    const reloaded = await worker["recipes.routine.fire.v1"]({ routineId: routine.id, scheduledFor: Date.now(), calendarRefresh: true }, ctx);
    expect(reloaded).toMatchObject({ status: "skipped", summary: "Calendar schedule refreshed." });
    expect(sched.get(routine.id)?.calendarSlots).toHaveLength(16);
    expect(invoked).toEqual([]);
  });
});

describe("bot triggers: core", () => {
  it("cleanBotRef", () => {
    expect(cleanBotRef(null, "e")).toBe("pick a Bot to trigger.");
    expect(cleanBotRef({ botId: " " }, "e")).toBe("pick a Bot to trigger.");
    expect(cleanBotRef({ botId: "b".repeat(201) }, "e")).toBe("the Bot id is too long.");
    expect(cleanBotRef({ botId: "b", event: "x".repeat(121) }, "e")).toBe("the event name is longer than 120 characters.");
    expect(cleanBotRef({ botId: "b", payload: "no" }, "e")).toBe("the payload must be an object.");
    expect(cleanBotRef({ botId: " b ", botTitle: " T ", payload: { a: 1 } }, "e")).toEqual({ botId: "b", event: "e", botTitle: "T", payload: { a: 1 } });
    expect(cleanBotRef({ botId: "b", event: "ev", payload: {} }, "e")).toEqual({ botId: "b", event: "ev" });
  });
  it("botResult and describeBotResult", () => {
    expect(botResult(null)).toEqual({ triggered: false });
    const t = botResult({ triggered: true, runId: "r1" });
    expect(describeBotResult("Digest", t)).toBe("Bot “Digest”: triggered (run r1)");
    expect(describeBotResult(undefined, botResult({ deduplicated: true }))).toBe("Bot: already triggered for this run (deduplicated)");
    expect(describeBotResult("D", botResult({ skippedReason: "paused" }))).toBe("Bot “D”: skipped (paused)");
    expect(describeBotResult("D", botResult({}))).toBe("Bot “D”: skipped");
  });
  it("dedupeKey: stable per slot, different for the next", () => {
    expect(dedupeKey({ routineId: "rt", slot: 100, runId: "r" })).toBe("routine:rt:100");
    expect(dedupeKey({ routineId: "rt", slot: 100, runId: "r2", step: 1 })).toBe("routine:rt:100:step:1");
    expect(dedupeKey({ routineId: "rt", slot: 200, runId: "r" })).not.toBe(dedupeKey({ routineId: "rt", slot: 100, runId: "r" }));
    expect(dedupeKey({ runId: "r" })).toBe("run:r");
    expect(dedupeKey({ runId: "r", step: 0 })).toBe("run:r:step:0");
  });
});

const botInvoke = (log: unknown[], reply: unknown = { triggered: true, runId: "br1" }) => (a: string, i: unknown) => {
  if (a === BOT_TRIGGER) { log.push(i); if (reply instanceof Error) throw reply; return reply; }
  return {};
};

describe("bot triggers: routines", () => {
  it("fires the routine's Bot after a run with the routine key", async () => {
    const calls: any[] = [];
    const { ctx } = fakeCtx({ actions: [{ id: BOT_TRIGGER, appId: "dev.mini.agent", sideEffect: "local" }], invoke: botInvoke(calls) });
    const c: any = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "p", every: 30, botTrigger: { botId: "bot1", botTitle: "B" } } as never, ctx);
    const rec: unknown = await Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: c.routine.id }, ctx)).catch((e: unknown) => e);
    expect(calls.length).toBe(1);
    expect(calls[0].botId).toBe("bot1");
    expect(calls[0].event).toBe("recipes.routine.fired");
    expect(calls[0].dedupeKey).toMatch(new RegExp(`^routine:${c.routine.id}:\\d+$`));
    expect(rec).toBeDefined();
  });
  it("rejects a bad botTrigger on create", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "p", every: 30, botTrigger: {} } as never, ctx)).rejects.toThrow(/botTrigger: pick a Bot/);
  });
});

describe("Focus-aware routines", () => {
  const setup = async (focus: (a: string) => unknown, extra: Record<string, unknown> = {}) => {
    const asks: unknown[] = [];
    const f = fakeCtx({ invoke: (a, i) => { if (a === "agent.ask.v1") { asks.push(i); return { text: "done" }; } return focus(a); } });
    const c: any = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "p", daily: "08:00", respectFocus: true, ...extra } as never, f.ctx);
    return { ...f, asks, id: c.routine.id as string };
  };
  afterEach(() => { vi.useRealTimers(); });
  it("holds a run during a Focus session and registers one retry", async () => {
    // noon UTC: the 10-minute session ends well before the next 08:00 slot. Run on the real clock in the 11 minutes before
    // 08:00 UTC, the session outlasts the slot, so (rightly) no retry is registered and the slot takes over.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 23, 12, 0, 0));
    const { ctx, asks, id, sched, store } = await setup(() => ({ status: "active", remainingSeconds: 600 }));
    const rec: any = await worker["recipes.routine.fire.v1"]({ routineId: id }, ctx);
    expect(rec.status).toBe("skipped");
    expect(asks.length).toBe(0);
    expect(sched.get(`${id}:retry`)).toBeDefined();
    expect(store.get(KEY.deferral + id)).toBeDefined();
    // a second held firing keeps only one retry
    await worker["recipes.routine.fire.v1"]({ routineId: id }, ctx);
    expect([...sched.keys()].filter((k) => k.endsWith(":retry")).length).toBe(1);
  });
  it("runs when Focus is idle, missing or erroring", async () => {
    for (const focus of [() => ({ status: "idle" }), () => { throw Object.assign(new Error("x"), { code: "not_found" }); }, () => ({ nonsense: true })]) {
      const { ctx, asks, id } = await setup(focus);
      await worker["recipes.routine.fire.v1"]({ routineId: id }, ctx);
      expect(asks.length).toBe(1);
    }
  });
  it("ignores Focus when respectFocus is off", async () => {
    const { ctx, asks, id } = await setup(() => ({ status: "active", remainingSeconds: 600 }), { respectFocus: false });
    await worker["recipes.routine.fire.v1"]({ routineId: id }, ctx);
    expect(asks.length).toBe(1);
  });
  it("a deferred retry with no pending deferral is dropped", async () => {
    const { ctx, asks, id } = await setup(() => ({ status: "idle" }));
    const rec: any = await worker["recipes.routine.fire.v1"]({ routineId: id, deferred: true }, ctx);
    expect(rec.status).toBe("skipped");
    expect(asks.length).toBe(0);
  });
});
