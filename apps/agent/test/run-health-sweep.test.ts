// Run health's host schedule: the Agent's own `health.sweep` entry stamps what no window stamped, and goes away with the switch.
import { afterEach, describe, expect, it, vi } from "vitest";
import { THRESHOLDS } from "../src/core/run-health";
import { HEALTH_SWEEP_EVENT, HEALTH_SWEEP_SCHEDULE_ID, healthSweepSchedule, syncHealthSweep } from "../src/core/run-health-sweep";
import { FLOOR_KEY, ISSUES_KEY, RING_KEY, runStampKey } from "../src/core/run-health-store";
import { AgentStore } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { createWorkerPlatform } from "../src/platform/worker";
import worker from "../src/worker";

const NOW = 5_000_000;
const AGENT = { kind: "app", appId: "dev.mini.agent" };

type Call = { op: string; args: Record<string, unknown> };

/** A schedule cap that records what it was asked and lists the entries it holds (shaped the way the host lists them). */
function fakeCap(held: Array<Record<string, unknown>> = []) {
  const calls: Call[] = [];
  const cap = async (op: "list" | "set" | "remove", args: Record<string, unknown>) => {
    calls.push({ op, args });
    return op === "list" ? { schedules: held } : {};
  };
  return { cap, calls };
}

const listed = (over: Record<string, unknown> = {}) => ({
  id: HEALTH_SWEEP_SCHEDULE_ID, enabled: true, action: "agent.bot.trigger.v1", input: { event: HEALTH_SWEEP_EVENT },
  spec: { kind: "every", minutes: THRESHOLDS.sweepEveryMinutes }, ...over,
});

describe("syncHealthSweep", () => {
  it("sets the entry once when it is wanted and absent", async () => {
    const f = fakeCap();
    expect(await syncHealthSweep(f.cap, true)).toBe("set");
    expect(f.calls.filter((c) => c.op === "set")).toEqual([{ op: "set", args: healthSweepSchedule() }]);
    expect(healthSweepSchedule()).toMatchObject({
      id: "health.sweep", action: "agent.bot.trigger.v1", input: { event: "health.sweep" }, every: THRESHOLDS.sweepEveryMinutes, enabled: true,
    });
  });

  it("keeps an entry that is already as wanted, and writes it again when the period differs", async () => {
    const kept = fakeCap([listed()]);
    expect(await syncHealthSweep(kept.cap, true)).toBe("kept");
    expect(kept.calls.some((c) => c.op === "set")).toBe(false);
    const other = fakeCap([listed({ spec: { kind: "every", minutes: THRESHOLDS.sweepEveryMinutes + 1 } })]);
    expect(await syncHealthSweep(other.cap, true)).toBe("set");
    expect(other.calls.filter((c) => c.op === "set")).toHaveLength(1);
  });

  it("removes the entry when it is not wanted, and does nothing when there is none", async () => {
    const had = fakeCap([listed()]);
    expect(await syncHealthSweep(had.cap, false)).toBe("removed");
    expect(had.calls.filter((c) => c.op === "remove")).toEqual([{ op: "remove", args: { id: HEALTH_SWEEP_SCHEDULE_ID } }]);
    const none = fakeCap();
    expect(await syncHealthSweep(none.cap, false)).toBe("kept");
    expect(none.calls.map((c) => c.op)).toEqual(["list"]);
  });
});

function fakeCtx(o: { actor?: Record<string, unknown>; settings?: Record<string, unknown>; held?: Array<Record<string, unknown>> } = {}) {
  const kv = new Map<string, unknown>();
  const schedule: Call[] = [];
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const ctx = {
    actor: o.actor ?? AGENT, context: { workspace: "local:ws_1" }, settings: o.settings ?? {}, log() {},
    async cap(cap: string, op: string, args: Record<string, unknown> = {}) {
      if (cap === "schedule") {
        schedule.push({ op, args });
        return op === "list" ? { schedules: o.held ?? [] } : {};
      }
      if (cap !== "storage.kv") throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      if (op === "get") return { value: copy(kv.get(args.key as string)) };
      if (op === "set") return void kv.set(args.key as string, copy(args.value));
      if (op === "delete") return void kv.delete(args.key as string);
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith((args.prefix as string) ?? "")) };
      if (op === "compareExchange") {
        const exp = args.expected as { present: boolean; value?: unknown }, rep = args.replacement as { present: boolean; value?: unknown };
        if (JSON.stringify(kv.get(args.key as string)) !== JSON.stringify(exp.present ? exp.value : undefined)) return { swapped: false };
        if (rep.present) kv.set(args.key as string, copy(rep.value)); else kv.delete(args.key as string);
        return { swapped: true };
      }
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, kv, schedule };
}

const bot = (): Conversation =>
  ({ id: "b1", bot: true, title: "t", titleSet: true, createdAt: 1, updatedAt: 30, items: [], history: [] }) as unknown as Conversation;

const run = (id: string, startedAt: number): Run =>
  ({ id, conversationId: "b1", startedAt, endedAt: startedAt + 1000, status: "done", steps: [], origin: "worker", segments: [{ type: "text", text: "ok" }] }) as unknown as Run;

async function seed(f: ReturnType<typeof fakeCtx>, n: number) {
  const store = new AgentStore(createWorkerPlatform(f.ctx as never).store);
  await store.saveConversation(bot());
  for (let i = 0; i < n; i++) await store.saveRun(run(`r${i}`, NOW - 10_000 - i * 10));
}

const fire = (f: ReturnType<typeof fakeCtx>, input: Record<string, unknown> = { event: HEALTH_SWEEP_EVENT }) =>
  worker["agent.bot.trigger.v1"](input as never, f.ctx as never) as unknown as Promise<Record<string, unknown>>;

const stampKeys = (f: ReturnType<typeof fakeCtx>) => [...f.kv.keys()].filter((k) => k.startsWith("runstamp:"));

describe("the health.sweep firing", () => {
  // The worker stamps on the wall clock: pin it beside the fixtures' times so the age limit keeps their rows.
  afterEach(() => { vi.useRealTimers(); });
  const pin = () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); };

  it("stamps an unstamped finished run, then has nothing left to do", async () => {
    pin();
    const f = fakeCtx();
    await seed(f, 1);
    expect(await fire(f)).toMatchObject({ fired: false, stamped: 1 });
    expect(f.kv.has(runStampKey("r0"))).toBe(true);
    expect(await fire(f)).toMatchObject({ fired: false, stamped: 0 });
  });

  it("stamps at most one batch per firing and says there is more", async () => {
    pin();
    const f = fakeCtx();
    await seed(f, THRESHOLDS.sweepBatch + 3);
    expect(await fire(f)).toMatchObject({ stamped: THRESHOLDS.sweepBatch, more: true });
    expect(stampKeys(f)).toHaveLength(THRESHOLDS.sweepBatch);
    const next = await fire(f);
    expect(next).toMatchObject({ stamped: 3 });
    expect(next.more).toBeUndefined();
  });

  it("is the Agent's own firing: a person or another app is refused and nothing is stamped", async () => {
    pin();
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.acme.other" }]) {
      const f = fakeCtx({ actor });
      await seed(f, 1);
      await expect(fire(f)).rejects.toMatchObject({ code: "forbidden" });
      expect(stampKeys(f)).toHaveLength(0);
    }
  });

  it("with the switch off writes no stamp, ring row or Issue, removes its own entry and says why", async () => {
    pin();
    const f = fakeCtx({ settings: { runHealth: false }, held: [listed()] });
    await seed(f, 2);
    expect(await fire(f)).toMatchObject({ fired: false, reason: "run_health_off" });
    expect(stampKeys(f)).toHaveLength(0);
    expect(f.kv.has(RING_KEY)).toBe(false);
    expect(f.kv.has(ISSUES_KEY)).toBe(false);
    expect(f.schedule.filter((c) => c.op === "remove")).toEqual([{ op: "remove", args: { id: HEALTH_SWEEP_SCHEDULE_ID } }]);
  });

  it("with the switch off raises the floor to the clock, so the off period is never stamped after the switch is turned on", async () => {
    pin();
    const f = fakeCtx({ settings: { runHealth: false } });
    await seed(f, 2);
    await fire(f);
    expect(f.kv.get(FLOOR_KEY)).toBe(NOW);
    (f.ctx.settings as Record<string, unknown>).runHealth = true;
    expect(await fire(f)).toMatchObject({ stamped: 0 });
    expect(stampKeys(f)).toHaveLength(0);
    const store = new AgentStore(createWorkerPlatform(f.ctx as never).store);
    await store.saveRun(run("later", NOW + 10));
    expect(await fire(f)).toMatchObject({ stamped: 1 });
    expect(stampKeys(f)).toEqual([runStampKey("later")]);
  });

  it("is a firing at a bot, not the sweep, when the event names a bot", async () => {
    pin();
    const f = fakeCtx();
    await seed(f, 1);
    const out = await fire(f, { event: HEALTH_SWEEP_EVENT, botId: "b1" }).catch((e: unknown) => e);
    expect(stampKeys(f)).toHaveLength(0);
    expect(out).not.toMatchObject({ stamped: expect.anything() });
  });

  it("answers a non-text event with the structured invalid error, not a TypeError", async () => {
    pin();
    const f = fakeCtx();
    for (const event of [5, {}]) {
      const out = await fire(f, { event, botId: "b1" }).catch((e: unknown) => e);
      expect(out).toBeInstanceOf(Error);
      expect(out).not.toBeInstanceOf(TypeError);
      expect(String((out as Error).message)).toMatch(/event must be text/);
    }
  });
});

describe("the schedules op and the switch", () => {
  const work = (f: ReturnType<typeof fakeCtx>) =>
    worker["agent.bot.work.v1"]({ op: "schedules" } as never, f.ctx as never) as Promise<Record<string, unknown>>;

  it("registers the entry while the switch is on and not while it is off", async () => {
    const on = fakeCtx({ actor: { kind: "user" } });
    expect(await work(on)).toMatchObject({ healthSweep: "set" });
    expect(on.schedule.find((c) => c.op === "set" && c.args.id === HEALTH_SWEEP_SCHEDULE_ID)).toBeDefined();
    const off = fakeCtx({ actor: { kind: "user" }, settings: { runHealth: false } });
    expect(await work(off)).toMatchObject({ healthSweep: "kept" });
    expect(off.schedule.some((c) => c.op === "set" && c.args.id === HEALTH_SWEEP_SCHEDULE_ID)).toBe(false);
  });

  it("raises the floor when it removes the entry for an off switch, and writes none while the switch is on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const off = fakeCtx({ actor: { kind: "user" }, settings: { runHealth: false }, held: [listed()] });
      await work(off);
      expect(off.kv.get(FLOOR_KEY)).toBe(NOW);
      expect(off.schedule.filter((c) => c.op === "remove")).toEqual([{ op: "remove", args: { id: HEALTH_SWEEP_SCHEDULE_ID } }]);
      const on = fakeCtx({ actor: { kind: "user" } });
      await work(on);
      expect(on.kv.has(FLOOR_KEY)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
