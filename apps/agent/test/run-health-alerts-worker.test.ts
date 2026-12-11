// Run health failure alerts, worker side: the host sweep looks at every bot, the person's switches are read fresh, and a look never delays or breaks the sweep.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDeadLetter } from "../src/core/bot-engine";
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

function fakeCtx(o: { settings?: Record<string, unknown>; notify?: Notify } = {}) {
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
