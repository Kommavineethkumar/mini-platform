// Run health failure alerts, worker side: the host sweep looks at every bot, the person's switches are read fresh, and a look never delays or breaks the sweep.
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimDeadLetterRetry, ensureDeadLetter, settleRetryingDeadLetter } from "../src/core/bot-engine";
import { THRESHOLDS } from "../src/core/run-health";
import { HEALTH_SWEEP_EVENT } from "../src/core/run-health-sweep";
import { AgentStore } from "../src/core/store";
import type { Conversation, DeadLetterEntry } from "../src/core/types";
import { createWorkerPlatform } from "../src/platform/worker";
import worker from "../src/worker";

const NOW = 5_000_000;
const AGENT = { kind: "app", appId: "dev.mini.agent" };

type Call = { cap: string; op: string; args: Record<string, unknown> };
type Notify = (call: Call) => unknown;

/** Runs before every storage.kv call; it may throw (a locked store) or never settle (a hung one). */
type Gate = (op: string, key: string, args: Record<string, unknown>) => unknown;

function fakeCtx(o: { settings?: Record<string, unknown>; notify?: Notify; gate?: Gate } = {}) {
  const kv = new Map<string, unknown>();
  const notified: Call[] = [];
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const ctx = {
    actor: AGENT, context: { workspace: "local:ws_1" }, settings: o.settings ?? {}, log() {},
    async cap(cap: string, op: string, args: Record<string, unknown> = {}) {
      if (cap === "schedule") return op === "list" ? { schedules: [] } : {};
      if (cap === "model" && op === "complete") throw Object.assign(new Error("model down"), { code: "unavailable" });
      if (cap === "actions.invoke") return op === "list" ? { actions: [] } : {};
      if (cap === "notify") {
        const call = { cap, op, args };
        notified.push(call);
        return o.notify ? o.notify(call) : {};
      }
      if (cap !== "storage.kv") throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      await o.gate?.(op, String(args.key ?? args.prefix ?? ""), args);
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
  return { ctx, kv, notified };
}

const bot = (patch: Partial<Conversation> = {}): Conversation =>
  ({ id: "b1", bot: true, title: "Nightly digest", titleSet: true, createdAt: 1, updatedAt: 30, items: [], history: [], ...patch }) as unknown as Conversation;

const letter = (id: string): DeadLetterEntry =>
  ({ id, conversationId: "b1", botTitle: "Nightly digest", source: "trigger:t1", prompt: "p", error: "boom", failedAt: NOW - 1000, attempts: 1, status: "pending" });

const alertsOn = { runHealth: true, failureAlerts: true };

async function seed(f: ReturnType<typeof fakeCtx>, conv: Conversation = bot()) {
  const p = createWorkerPlatform(f.ctx as never);
  await new AgentStore(p.store).saveConversation(conv);
  return p.store;
}

const sweep = (f: ReturnType<typeof fakeCtx>) =>
  worker["agent.bot.trigger.v1"]({ event: HEALTH_SWEEP_EVENT } as never, f.ctx as never) as unknown as Promise<Record<string, unknown>>;

describe("failure alerts from the health sweep", () => {
  afterEach(() => { vi.useRealTimers(); });
  const pin = () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); };

  it("takes what is already open as the baseline, then tells the person once about what is new, through a high-priority island activity", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn });
    const kv = await seed(f);
    await ensureDeadLetter(kv, letter("d0"));
    await sweep(f);
    expect(f.notified).toEqual([]);
    await ensureDeadLetter(kv, letter("d1"));
    await sweep(f);
    expect(f.notified.map((c) => c.op)).toEqual(["activity", "activity"]);
    expect(f.notified.at(0)?.args).toMatchObject({ op: "start", kind: "agent", priority: "high", title: "Nightly digest has a failed run waiting for a retry." });
    expect(f.notified.at(1)?.args).toMatchObject({ op: "end", dismissAfterMs: THRESHOLDS.alertShowMs, final: { title: "Nightly digest has a failed run waiting for a retry." } });
    expect(f.notified.at(0)?.args.id).toBe(f.notified.at(1)?.args.id);
    await sweep(f);
    expect(f.notified).toHaveLength(2);
  });

  it("gives every alert its own activity id", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    await sweep(f);
    await seed(f, bot({ id: "b2", title: "Other" }));
    await sweep(f);
    await ensureDeadLetter(kv, { ...letter("d2"), conversationId: "b2" });
    await sweep(f);
    const ids = f.notified.filter((c) => (c.args as { op: string }).op === "start").map((c) => c.args.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it("with failure alerts off sends nothing and keeps no alert record, while an open circuit is still recorded", async () => {
    pin();
    const f = fakeCtx({ settings: { runHealth: true } });
    const kv = await seed(f, bot({ botHealth: { circuitOpen: true, circuitOpenedAt: NOW - 500, consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3 } as never }));
    await ensureDeadLetter(kv, letter("d1"));
    await sweep(f);
    await sweep(f);
    expect(f.notified).toEqual([]);
    expect([...f.kv.keys()].filter((k) => k.startsWith("rh:alert"))).toEqual([]);
    expect([...f.kv.keys()].some((k) => k.startsWith("rh:"))).toBe(true);
  });

  it("with run health off does nothing at all", async () => {
    pin();
    const f = fakeCtx({ settings: { runHealth: false, failureAlerts: true } });
    const kv = await seed(f);
    await ensureDeadLetter(kv, letter("d1"));
    expect(await sweep(f)).toMatchObject({ reason: "run_health_off" });
    expect(f.notified).toEqual([]);
    expect([...f.kv.keys()].filter((k) => k.startsWith("rh:alert"))).toEqual([]);
  });

  it("a notice the host rejects is lost quietly and the sweep still stamps and answers", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn, notify: () => { throw new Error("host says no"); } });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    await expect(sweep(f)).resolves.toMatchObject({ fired: false });
  });

  it("a hung host call cannot hold the sweep past its time limit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const f = fakeCtx({ settings: alertsOn, notify: () => new Promise(() => {}) });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    let done = false;
    const running = sweep(f).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(THRESHOLDS.alertSweepBudgetMs - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(running).resolves.toMatchObject({ fired: false });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("failure alerts after a run", () => {
  const fire = (f: ReturnType<typeof fakeCtx>, input: Record<string, unknown>) =>
    worker["agent.bot.trigger.v1"]({ conversationId: "b1", ...input } as never, { ...f.ctx, actor: { kind: "user" } } as never) as unknown as Promise<Record<string, unknown>>;
  const triggers = [{ id: "t1", kind: "webhook" as const, label: "Hook", enabled: true, prompt: "go" }];

  it("a run nobody asked for that fails tells the person once, with a closed text that carries no error", async () => {
    const f = fakeCtx({ settings: alertsOn });
    await seed(f, bot({ botTriggers: triggers }));
    await fire(f, { triggerId: "t1", payload: {} });
    const starts = f.notified.filter((c) => c.args.op === "start");
    expect(starts).toHaveLength(1);
    expect(starts.at(0)?.args).toMatchObject({ priority: "high", title: "A run of Nightly digest failed." });
    expect(JSON.stringify(f.notified)).not.toContain("model down");
  });

  it("the same failure with the switch off says nothing", async () => {
    const f = fakeCtx({ settings: { runHealth: true } });
    await seed(f, bot({ botTriggers: triggers }));
    await fire(f, { triggerId: "t1", payload: {} });
    expect(f.notified.filter((c) => c.op === "activity")).toEqual([]);
  });
});

const rhOnly = (fn: (op: string, key: string) => unknown): Gate => (op, key) => (key.startsWith("rh:") ? fn(op, key) : undefined);
const alertKeys = (f: ReturnType<typeof fakeCtx>) => [...f.kv.keys()].filter((k) => k.startsWith("rh:alert"));
const starts = (f: ReturnType<typeof fakeCtx>) => f.notified.filter((c) => c.args.op === "start");
const circuit = { circuitOpen: true, circuitOpenedAt: NOW - 500, consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3 } as never;

describe("failure alerts from the health sweep: what is said, and what is never said", () => {
  afterEach(() => { vi.useRealTimers(); });
  const pin = () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); };

  it("a circuit that opens is told with its own closed text", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn });
    await seed(f);
    await sweep(f);
    await seed(f, bot({ botHealth: circuit }));
    await sweep(f);
    expect(starts(f)).toHaveLength(1);
    expect(starts(f).at(0)?.args).toMatchObject({ priority: "high", title: "Nightly digest stopped itself after repeated failures." });
  });

  it("a retry in progress is not told, but one whose outcome is unknown is", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    await claimDeadLetterRetry(kv, "d1", NOW, () => "try1");
    await sweep(f);
    expect(f.notified).toEqual([]);
    await settleRetryingDeadLetter(kv, "d1", { outcomeUnknown: { at: NOW - 10, error: "lost reply" } }, "try1");
    await sweep(f);
    expect(starts(f)).toHaveLength(1);
    expect(starts(f).at(0)?.args.title).toBe("Nightly digest has a failed run waiting for a retry.");
  });

  it.each([
    ["no settings at all", {}],
    ["failure alerts false", { runHealth: true, failureAlerts: false }],
    ["failure alerts anything but the literal true", { runHealth: true, failureAlerts: "true" }],
  ])("%s sends nothing and keeps no alert record", async (_name, settings) => {
    pin();
    const f = fakeCtx({ settings });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    await seed(f, bot({ botHealth: circuit }));
    await sweep(f);
    expect(f.notified).toEqual([]);
    expect(alertKeys(f)).toEqual([]);
  });

  it("a chat conversation is never looked at, whatever its record says", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn });
    await seed(f);
    const kv = await seed(f, bot({ id: "c1", bot: false, title: "A chat" } as never));
    await sweep(f);
    await seed(f, bot({ id: "c1", bot: false, title: "A chat", botHealth: circuit } as never));
    await ensureDeadLetter(kv, { ...letter("d9"), conversationId: "c1" });
    await sweep(f);
    expect(f.notified).toEqual([]);
    expect(alertKeys(f).some((k) => k.endsWith(":c1"))).toBe(false);
  });

  it("a locked store computes nothing and sends nothing, and the news is still told once it opens", async () => {
    pin();
    let locked = false;
    const f = fakeCtx({ settings: alertsOn, gate: rhOnly(() => { if (locked) throw new Error("locked"); }) });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    locked = true;
    const before = JSON.stringify([...f.kv.entries()]);
    await expect(sweep(f)).resolves.toMatchObject({ fired: false });
    expect(f.notified).toEqual([]);
    expect(JSON.stringify([...f.kv.entries()])).toBe(before);
    locked = false;
    await sweep(f);
    expect(starts(f)).toHaveLength(1);
  });

  it("never uses the island's needs state, and a long bot title cannot make the alert title longer than 80 characters", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn });
    const long = "x".repeat(200);
    const kv = await seed(f, bot({ title: long }));
    await seed(f, bot({ id: "b2", title: long }));
    await sweep(f);
    await ensureDeadLetter(kv, { ...letter("d1"), botTitle: long });
    await seed(f, bot({ title: long, botHealth: circuit }));
    await sweep(f);
    await seed(f, bot({ id: "b2", title: long, botHealth: circuit }));
    await ensureDeadLetter(kv, { ...letter("d2"), conversationId: "b2", botTitle: long });
    await sweep(f);
    expect(starts(f).length).toBeGreaterThan(0);
    expect(f.notified.every((c) => c.cap === "notify" && c.op === "activity")).toBe(true);
    for (const c of f.notified) {
      const t = (c.args.title ?? (c.args.final as { title: string } | undefined)?.title) as string;
      expect(t.length).toBeLessThanOrEqual(80);
    }
  });

  it("a rejected end of the activity still counts the alert as told, once", async () => {
    pin();
    const f = fakeCtx({ settings: alertsOn, notify: (c) => { if (c.args.op === "end") throw new Error("host says no"); return {}; } });
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
    await expect(sweep(f)).resolves.toMatchObject({ fired: false });
    await sweep(f);
    expect(starts(f)).toHaveLength(1);
  });
});

describe("failure alerts after a run: what is said, and what never changes", () => {
  afterEach(() => { vi.useRealTimers(); });
  const user = (f: ReturnType<typeof fakeCtx>) => ({ ...f.ctx, actor: { kind: "user" } }) as never;
  const triggers = [{ id: "t1", kind: "webhook" as const, label: "Hook", enabled: true, prompt: "go" }];
  const fire = (f: ReturnType<typeof fakeCtx>, input: Record<string, unknown> = { triggerId: "t1", payload: {} }) =>
    worker["agent.bot.trigger.v1"]({ conversationId: "b1", ...input } as never, user(f)) as unknown as Promise<Record<string, unknown>>;
  const activities = (f: ReturnType<typeof fakeCtx>) => f.notified.filter((c) => c.op === "activity");
  /** What a run leaves behind, without its ids and times. */
  const VOLATILE = new Set(["runId", "at", "endedAt", "durationMs", "lastRunAt", "countedRunIds", "avgDurationMs", "p95DurationMs", "deadLetterId", "updatedAt", "firedAt", "id", "fireId", "lastFireId", "lastFiredAt", "createdAt", "doneAt", "lastRunId", "payloadRef", "ownerId"]);
  const shape = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATILE.has(k)).map(([k, x]) => [k, shape(x)])) : v;
  const record = async (f: ReturnType<typeof fakeCtx>) => ({
    ledger: shape(await worker["agent.bot.runs.v1"]({ botId: "b1" } as never, user(f))),
    bot: shape(await new AgentStore(createWorkerPlatform(f.ctx as never).store).getConversation("b1")),
  });

  it("a person's own ask that fails is not told", async () => {
    const f = fakeCtx({ settings: alertsOn });
    await seed(f, bot({ botTriggers: triggers }));
    await worker["agent.ask.v1"]({ conversationId: "b1", prompt: "hi" } as never, user(f)).catch(() => undefined);
    expect(activities(f)).toEqual([]);
  });

  it("a chat conversation's failed run is never looked at", async () => {
    const f = fakeCtx({ settings: alertsOn });
    await seed(f, bot({ id: "c1", bot: false, title: "A chat" } as never));
    await worker["agent.ask.v1"]({ conversationId: "c1", prompt: "hi" } as never, user(f)).catch(() => undefined);
    expect(activities(f)).toEqual([]);
    expect(alertKeys(f)).toEqual([]);
  });

  it("a replay of a failed run is not told, though the same failure from its trigger is", async () => {
    const f = fakeCtx({ settings: { runHealth: true } });
    await seed(f, bot({ botTriggers: triggers }));
    await fire(f);
    f.kv.delete("conv-lock:b1"); // a failed run leaves its bot held; a person has checked it
    const failed = ((await worker["agent.bot.runs.v1"]({ botId: "b1" } as never, user(f))) as { entries: { runId: string }[] }).entries.at(0)?.runId;
    f.ctx.settings = alertsOn;
    await worker["agent.bot.replay.v1"]({ botId: "b1", runId: failed } as never, user(f)).catch(() => undefined);
    const ledger = (await worker["agent.bot.runs.v1"]({ botId: "b1" } as never, user(f))) as { entries: { source: string }[] };
    expect(ledger.entries.some((e) => e.source.startsWith("replay:"))).toBe(true);
    expect(activities(f)).toEqual([]);
    f.kv.delete("conv-lock:b1");
    await fire(f);
    expect(starts(f)).toHaveLength(1);
  });

  it("a dry run is not told", async () => {
    const f = fakeCtx({ settings: alertsOn });
    await seed(f, bot({ botTriggers: triggers }));
    await fire(f, { triggerId: "t1", payload: {}, dryRun: true });
    expect(activities(f)).toEqual([]);
    expect(alertKeys(f)).toEqual([]);
  });

  it("a run whose record could not be confirmed saved is not told", async () => {
    const gate: Gate = (op, key, args) => {
      const rep = args.replacement as { value?: { botHealth?: { countedRunIds?: unknown } } } | undefined;
      if (op === "compareExchange" && key === "conv:b1" && rep?.value?.botHealth?.countedRunIds) throw new Error("reply lost");
    };
    const f = fakeCtx({ settings: alertsOn, gate });
    await seed(f, bot({ botTriggers: triggers }));
    const out = await fire(f);
    expect(out.healthWarning).toMatch(/could not be confirmed/);
    expect(activities(f)).toEqual([]);
    expect(alertKeys(f)).toEqual([]);
  });

  it("a failed run's alert is an activity only, never an island state, and its title stays within 80 characters", async () => {
    const off = fakeCtx({ settings: { runHealth: true } });
    await seed(off, bot({ title: "y".repeat(200), botTriggers: triggers }));
    await fire(off);
    const f = fakeCtx({ settings: alertsOn });
    await seed(f, bot({ title: "y".repeat(200), botTriggers: triggers }));
    await fire(f);
    expect(starts(f)).toHaveLength(1);
    // The run's own island notices are the same with or without alerts: the alert added nothing to the island.
    expect(f.notified.filter((c) => c.op === "island")).toEqual(off.notified.filter((c) => c.op === "island"));
    expect(f.notified.filter((c) => c.op !== "island").every((c) => c.op === "activity")).toBe(true);
    for (const c of activities(f)) expect(((c.args.title ?? (c.args.final as { title: string }).title) as string).length).toBeLessThanOrEqual(80);
  });

  it("a notify the host rejects leaves the run's result, ledger and bot record as they are with alerts off", async () => {
    const off = fakeCtx({ settings: { runHealth: true } });
    await seed(off, bot({ botTriggers: triggers }));
    const offOut = await fire(off);
    const throwing = fakeCtx({ settings: alertsOn, notify: () => { throw new Error("host says no"); } });
    await seed(throwing, bot({ botTriggers: triggers }));
    const onOut = await fire(throwing);
    expect(throwing.notified.length).toBeGreaterThan(0);
    expect(shape(onOut)).toEqual(shape(offOut));
    expect(await record(throwing)).toEqual(await record(off));
  });

  it("a hung host call at the end of a run cannot hold the run past the alert time limit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const f = fakeCtx({ settings: alertsOn, notify: () => new Promise(() => {}) });
    await seed(f, bot({ botTriggers: triggers }));
    let done = false;
    const running = fire(f).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(THRESHOLDS.alertBudgetMs - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(running).resolves.toMatchObject({ reason: "error" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a hung compare-and-swap at the end of a run cannot hold the run past the alert time limit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const f = fakeCtx({ settings: alertsOn, gate: (op, key) => (op === "compareExchange" && key.startsWith("rh:alert") ? new Promise(() => {}) : undefined) });
    await seed(f, bot({ botTriggers: triggers }));
    let done = false;
    const running = fire(f).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(THRESHOLDS.alertBudgetMs - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(running).resolves.toMatchObject({ reason: "error" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a locked store at the end of a run computes nothing and sends nothing", async () => {
    const f = fakeCtx({ settings: alertsOn, gate: rhOnly(() => { throw new Error("locked"); }) });
    await seed(f, bot({ botTriggers: triggers }));
    const before = JSON.stringify([...f.kv.entries()].filter(([k]) => k.startsWith("rh:")));
    await expect(fire(f)).resolves.toMatchObject({ reason: "error" });
    expect(activities(f)).toEqual([]);
    expect(JSON.stringify([...f.kv.entries()].filter(([k]) => k.startsWith("rh:")))).toBe(before);
  });
});
