// Edge cases for time zones (DST), Bot trigger dedupe/results and Focus deferral.
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_TRIGGER, DEFERRED_NOTE, KEY, nextRuns, wallToInstant } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const LA = "America/Los_Angeles";
const SYD = "Australia/Sydney";
const BOT_ACTIONS = [{ id: BOT_TRIGGER, appId: "dev.mini.agent", sideEffect: "local" }];
const at = (ms: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(ms); };
const fire = (input: Record<string, unknown>, ctx: any): Promise<any> => Promise.resolve(worker["recipes.routine.fire.v1"](input as never, ctx));

afterEach(() => { vi.useRealTimers(); });

describe("time zones: DST edges", () => {
  it("a wall time skipped on spring-forward day fires once, at the first valid instant", () => {
    const runs = nextRuns({ kind: "daily", at: "02:30", timeZone: LA }, 0, Date.UTC(2026, 2, 7, 12), 3);
    expect(runs).toEqual([Date.UTC(2026, 2, 8, 10, 0), Date.UTC(2026, 2, 9, 9, 30), Date.UTC(2026, 2, 10, 9, 30)]);
  });
  it("a wall time repeated on fall-back day fires once", () => {
    const runs = nextRuns({ kind: "daily", at: "01:30", timeZone: LA }, 0, Date.UTC(2026, 10, 1, 7), 3);
    expect(runs).toEqual([Date.UTC(2026, 10, 1, 8, 30), Date.UTC(2026, 10, 2, 9, 30), Date.UTC(2026, 10, 3, 9, 30)]);
  });
  it("09:00 stays 09:00 local across the autumn change too", () => {
    const runs = nextRuns({ kind: "daily", at: "09:00", timeZone: LA }, 0, Date.UTC(2026, 9, 31, 0), 2);
    expect(runs).toEqual([Date.UTC(2026, 9, 31, 16), Date.UTC(2026, 10, 1, 17)]);
  });
  it("weekdays are read in the zone, not in UTC", () => {
    // Friday 22:00 in LA is already Saturday in UTC; Sunday 22:00 in LA is Monday in UTC.
    const runs = nextRuns({ kind: "weekdays", at: "22:00", timeZone: LA }, 0, Date.UTC(2026, 6, 3, 20), 2);
    expect(runs).toEqual([Date.UTC(2026, 6, 4, 5), Date.UTC(2026, 6, 7, 5)]);
  });
  it("a half-hour zone and a southern-hemisphere zone", () => {
    expect(nextRuns({ kind: "daily", at: "09:00", timeZone: "Asia/Kolkata" }, 0, Date.UTC(2026, 0, 5), 2)).toEqual([Date.UTC(2026, 0, 5, 3, 30), Date.UTC(2026, 0, 6, 3, 30)]);
    // Sydney leaves DST on 2026-04-05 and enters it on 2026-10-04.
    expect(nextRuns({ kind: "daily", at: "09:00", timeZone: SYD }, 0, Date.UTC(2026, 3, 3, 12), 2)).toEqual([Date.UTC(2026, 3, 3, 22), Date.UTC(2026, 3, 4, 23)]);
    expect(nextRuns({ kind: "daily", at: "09:00", timeZone: SYD }, 0, Date.UTC(2026, 9, 2, 12), 2)).toEqual([Date.UTC(2026, 9, 2, 23), Date.UTC(2026, 9, 3, 22)]);
    expect(wallToInstant(SYD, 2026, 10, 4, 2, 30)).toBe(Date.UTC(2026, 9, 3, 16, 0));
  });
  it("an unknown zone falls back to the fixed offset", () => {
    const from = Date.UTC(2026, 0, 5);
    expect(nextRuns({ kind: "daily", at: "09:00", timeZone: "Mars/Base" }, 330, from, 3)).toEqual(nextRuns({ kind: "daily", at: "09:00" }, 330, from, 3));
  });
  it("offset-only routines compute what they always did", () => {
    expect(nextRuns({ kind: "daily", at: "09:00" }, 330, Date.UTC(2026, 0, 5), 2)).toEqual([Date.UTC(2026, 0, 5, 3, 30), Date.UTC(2026, 0, 6, 3, 30)]);
    expect(nextRuns({ kind: "daily", at: "09:00" }, -480, Date.UTC(2026, 0, 5), 1)).toEqual([Date.UTC(2026, 0, 5, 17)]);
    expect(nextRuns({ kind: "weekdays", at: "09:00" }, 0, Date.UTC(2026, 0, 2, 12), 1)).toEqual([Date.UTC(2026, 0, 5, 9)]);
    // a fixed offset does not follow DST: the UTC instant is the same in winter and summer
    expect(nextRuns({ kind: "daily", at: "09:00" }, -480, Date.UTC(2026, 6, 1), 1)).toEqual([Date.UTC(2026, 6, 1, 17)]);
  });
});

describe("bot trigger steps", () => {
  const withRecipe = async (reply: unknown, steps: unknown[]) => {
    const calls: any[] = [];
    const f = fakeCtx({ actions: BOT_ACTIONS, invoke: (a, i) => { if (a !== BOT_TRIGGER) return {}; calls.push(i); if (reply instanceof Error) throw reply; return reply; } });
    const saved: any = await worker["recipes.save.v1"]({ recipe: { title: "Bot step", mode: "full", prompt: "p", steps, actions: ["agent.*"] } as never }, f.ctx);
    const id: string = saved?.recipe?.id ?? saved?.id ?? "bot-step";
    return { ...f, calls, run: () => Promise.resolve(worker["recipes.run.v1"]({ id }, f.ctx)) as Promise<any> };
  };

  it("sends botId, the default event, the payload and a per-step key", async () => {
    const { calls, run } = await withRecipe({ triggered: true, runId: "br1" }, [
      { action: BOT_TRIGGER, input: { botId: "b1", botTitle: "Digest", payload: { a: 1 } } },
      { action: BOT_TRIGGER, input: { botId: "b2", event: "custom.event" } },
    ]);
    const out = await run();
    expect(calls.length).toBe(2);
    expect(calls[0]).toMatchObject({ botId: "b1", event: "recipes.step", payload: { a: 1 } });
    expect(calls[0].botTitle).toBeUndefined();
    expect(calls[1]).toMatchObject({ botId: "b2", event: "custom.event" });
    expect(calls[0].dedupeKey).toBe(`run:${out.id}:step:0`);
    expect(calls[1].dedupeKey).toBe(`run:${out.id}:step:1`);
    expect(out.steps[0]).toMatchObject({ status: "ok", note: "Bot “Digest”: triggered (run br1)" });
  });

  it("two manual runs get different keys", async () => {
    const { calls, run } = await withRecipe({ triggered: true }, [{ action: BOT_TRIGGER, input: { botId: "b1" } }]);
    at(Date.UTC(2026, 0, 5, 8));
    await run();
    at(Date.UTC(2026, 0, 5, 8, 1));
    await run();
    expect(calls[0].dedupeKey).not.toBe(calls[1].dedupeKey);
  });

  it("records deduplicated and skipped results as what they are, without retrying", async () => {
    const dup = await withRecipe({ triggered: false, deduplicated: true }, [{ action: BOT_TRIGGER, input: { botId: "b1" } }]);
    const d = await dup.run();
    expect(d.steps[0]).toMatchObject({ status: "ok", output: { triggered: false, deduplicated: true } });
    expect(d.steps[0].note).toMatch(/deduplicated/);

    const skip = await withRecipe({ triggered: false, skippedReason: "paused" }, [{ action: BOT_TRIGGER, input: { botId: "b1" } }]);
    const s = await skip.run();
    expect(s.steps[0]).toMatchObject({ status: "ok", note: "Bot: skipped (paused)", output: { triggered: false, skippedReason: "paused" } });
    expect(s.status).not.toBe("error");
    expect(skip.calls.length).toBe(1);
  });

  it("an Agent without the trigger action is an error on the step, said plainly", async () => {
    const { run, calls } = await withRecipe(Object.assign(new Error("nope"), { code: "not_found" }), [{ action: BOT_TRIGGER, input: { botId: "b1" } }]);
    const out = await run();
    expect(calls.length).toBe(1);
    expect(out.steps[0]).toMatchObject({ status: "error", error: "Mini's agent cannot trigger Bots here." });
  });
});

describe("bot trigger on a routine", () => {
  const SLOT = Date.UTC(2026, 0, 5, 8);
  const setup = async (botTrigger: Record<string, unknown>, recipe?: Record<string, unknown>, inputs?: Record<string, unknown>) => {
    const calls: any[] = [];
    const f = fakeCtx({ actions: BOT_ACTIONS, invoke: (a, i) => { if (a === BOT_TRIGGER) { calls.push(i); return { triggered: true, runId: "br1" }; } return { text: "done" }; } });
    let target: Record<string, unknown> = { conversationId: "c", prompt: "p" };
    if (recipe) {
      const saved: any = await worker["recipes.save.v1"]({ recipe } as never, f.ctx);
      target = { recipeId: saved?.recipe?.id ?? saved?.id, inputs };
    }
    const c: any = await worker["recipes.routine.create.v1"]({ ...target, daily: "08:00", tzOffsetMinutes: 0, botTrigger } as never, f.ctx);
    return { ...f, calls, id: c.routine.id as string };
  };

  it("the same scheduled slot keeps its key; the next slot gets a new one", async () => {
    at(SLOT - 3_600_000);
    const { ctx, calls, id } = await setup({ botId: "bot1" });
    at(SLOT + 5_000);
    await fire({ routineId: id }, ctx).catch(() => {});
    at(SLOT + 20_000);
    await fire({ routineId: id }, ctx).catch(() => {});
    at(SLOT + 86_400_000 + 5_000);
    await fire({ routineId: id }, ctx).catch(() => {});
    expect(calls.map((c) => c.dedupeKey)).toEqual([`routine:${id}:${SLOT}`, `routine:${id}:${SLOT}`, `routine:${id}:${SLOT + 86_400_000}`]);
  });

  it("a manual run is keyed by its own run, not the slot", async () => {
    at(SLOT + 5_000);
    const { ctx, calls, id } = await setup({ botId: "bot1" });
    const rec = await fire({ routineId: id, manual: true }, ctx);
    expect(calls[0].dedupeKey).toBe(`run:${rec.id}`);
    expect(rec.steps[rec.steps.length - 1]).toMatchObject({ action: BOT_TRIGGER, status: "ok" });
  });

  it("fills the payload from the routine's recipe inputs", async () => {
    at(SLOT + 5_000);
    const { ctx, calls, id } = await setup(
      { botId: "bot1", payload: { topic: "{{topic}}", fixed: 1 } },
      { title: "Topic recipe", mode: "full", prompt: "Write about {{topic}}", inputs: [{ name: "topic", label: "Topic" }], steps: [] },
      { topic: "ships" },
    );
    await fire({ routineId: id }, ctx).catch(() => {});
    expect(calls.length).toBe(1);
    expect(calls[0]).toMatchObject({ botId: "bot1", event: "recipes.routine.fired", payload: { topic: "ships", fixed: 1 } });
  });
});

describe("Focus deferral", () => {
  const SLOT = Date.UTC(2026, 0, 5, 8);
  const setup = async () => {
    const asks: unknown[] = [];
    const focus = { value: { status: "active", remainingSeconds: 600 } as unknown };
    const f = fakeCtx({ invoke: (a, i) => { if (a === "agent.ask.v1") { asks.push(i); return { text: "done" }; } return focus.value; } });
    at(SLOT - 3_600_000);
    const c: any = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "p", daily: "08:00", tzOffsetMinutes: 0, respectFocus: true } as never, f.ctx);
    at(SLOT + 5_000);
    return { ...f, asks, focus, id: c.routine.id as string };
  };

  it("a held run is recorded with the exact note and runs nothing", async () => {
    const { ctx, asks, id, store } = await setup();
    const rec = await fire({ routineId: id }, ctx);
    expect(rec).toMatchObject({ status: "skipped", note: DEFERRED_NOTE, summary: "Deferred during Focus", steps: [] });
    expect(asks.length).toBe(0);
    const history = store.get(KEY.history + id) as any[];
    expect(history[0].note).toBe("Deferred during Focus");
  });

  it("runs once after the session ends, and the retry is used up", async () => {
    const { ctx, asks, id, focus, store, sched } = await setup();
    const held = await fire({ routineId: id }, ctx);
    expect(held.retryAt).toBeGreaterThan(SLOT + 600_000);
    focus.value = { status: "idle" };
    at(held.retryAt + 1_000);
    const rec = await fire({ routineId: id, deferred: true }, ctx);
    expect(rec.status).not.toBe("skipped");
    expect(asks.length).toBe(1);
    expect(store.get(KEY.deferral + id)).toBeUndefined();
    expect(sched.get(`${id}:retry`)).toBeUndefined();
    const again = await fire({ routineId: id, deferred: true }, ctx);
    expect(again.status).toBe("skipped");
    expect(asks.length).toBe(1);
  });

  it("is held again, still with one retry, if Focus is still on at the retry", async () => {
    const { ctx, asks, id, sched } = await setup();
    const held = await fire({ routineId: id }, ctx);
    at(held.retryAt + 1_000);
    const rec = await fire({ routineId: id, deferred: true }, ctx);
    expect(rec.note).toBe(DEFERRED_NOTE);
    expect(asks.length).toBe(0);
    expect([...sched.keys()].filter((k) => k.endsWith(":retry")).length).toBe(1);
  });

  it("a deferred run never runs once the next regular slot has arrived", async () => {
    const { ctx, asks, id, focus } = await setup();
    await fire({ routineId: id }, ctx);
    focus.value = { status: "idle" };
    at(SLOT + 86_400_000 + 10_000);
    const rec = await fire({ routineId: id, deferred: true }, ctx);
    expect(rec.status).toBe("skipped");
    expect(asks.length).toBe(0);
  });

  it("no retry is registered when the session outlasts the next slot", async () => {
    const { ctx, id, focus, sched, store } = await setup();
    focus.value = { status: "active", remainingSeconds: 2 * 86_400 };
    const rec = await fire({ routineId: id }, ctx);
    expect(rec.note).toBe(DEFERRED_NOTE);
    expect(rec.retryAt).toBeUndefined();
    expect(sched.get(`${id}:retry`)).toBeUndefined();
    expect(store.get(KEY.deferral + id)).toBeUndefined();
  });

  it("Run now runs during Focus", async () => {
    const { ctx, asks, id } = await setup();
    const rec = await fire({ routineId: id, manual: true }, ctx);
    expect(rec.status).not.toBe("skipped");
    expect(rec.via).toBe("manual");
    expect(asks.length).toBe(1);
  });

  it("a paused Focus block still counts as a session", async () => {
    const { ctx, asks, id, focus } = await setup();
    focus.value = { status: "paused" };
    const rec = await fire({ routineId: id }, ctx);
    expect(rec.note).toBe(DEFERRED_NOTE);
    expect(asks.length).toBe(0);
  });
});
