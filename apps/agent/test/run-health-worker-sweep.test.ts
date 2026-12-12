// Run health, the worker's host sweep: a run whose stamp cannot be written is not tried again on every sweep, and a look keeps the
// last seconds of the worker's deadline for the host.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDeadLetter } from "../src/core/bot-engine";
import { THRESHOLDS } from "../src/core/run-health";
import { runStampKey } from "../src/core/run-health-records";
import { HEALTH_SWEEP_EVENT } from "../src/core/run-health-sweep";
import { AgentStore } from "../src/core/store";
import type { Conversation, DeadLetterEntry, Run } from "../src/core/types";
import { createWorkerPlatform } from "../src/platform/worker";
import worker from "../src/worker";

const NOW = 5_000_000;
const AGENT = { kind: "app", appId: "dev.mini.agent" };
const settings = { runHealth: true, failureAlerts: true };

type Gate = (op: string, key: string) => unknown;
type Hook = (call: { op: string; args: Record<string, unknown> }) => unknown;

/** A fake worker ctx over an in-memory store; `gate` runs before every storage.kv call, `schedule` before every schedule write. */
function fakeCtx(o: { gate?: Gate; schedule?: Hook; deadlineAt?: number } = {}) {
  const kv = new Map<string, unknown>();
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const scheduled: string[] = [];
  const ctx = {
    actor: AGENT, context: { workspace: "local:ws_1" }, settings, log() {}, ...(o.deadlineAt === undefined ? {} : { deadlineAt: o.deadlineAt }),
    async cap(cap: string, op: string, args: Record<string, unknown> = {}) {
      if (cap === "schedule") {
        if (op === "list") return { schedules: [] };
        scheduled.push(`${op}:${String(args.id)}`);
        await o.schedule?.({ op, args });
        return {};
      }
      if (cap === "model" && op === "complete") throw Object.assign(new Error("model down"), { code: "unavailable" });
      if (cap === "actions.invoke") return op === "list" ? { actions: [] } : {};
      if (cap === "notify") return {};
      if (cap !== "storage.kv") throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      await o.gate?.(op, String(args.key ?? args.prefix ?? ""));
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
  return { ctx, kv, scheduled };
}

const bot: Conversation = { id: "b1", bot: true, title: "Nightly digest", titleSet: true, createdAt: 1, updatedAt: 30, items: [], history: [] } as unknown as Conversation;
const run = (id: string, startedAt: number): Run =>
  ({ id, conversationId: "b1", startedAt, endedAt: startedAt + 100, status: "done", steps: [], origin: "worker" }) as unknown as Run;
const letter = (id: string): DeadLetterEntry =>
  ({ id, conversationId: "b1", botTitle: "Nightly digest", source: "trigger:t1", prompt: "p", error: "boom", failedAt: NOW - 1000, attempts: 1, status: "pending" });

async function seed(f: ReturnType<typeof fakeCtx>, runs: Run[] = []) {
  const p = createWorkerPlatform(f.ctx as never);
  const store = new AgentStore(p.store);
  await store.saveConversation(bot);
  for (const r of runs) await store.saveRun(r);
  return p.store;
}

const sweep = (f: ReturnType<typeof fakeCtx>) =>
  worker["agent.bot.trigger.v1"]({ event: HEALTH_SWEEP_EVENT } as never, f.ctx as never) as unknown as Promise<Record<string, unknown>>;

const pin = (at: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at); };

describe("the worker's host sweep after a stamp that cannot be written", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("leaves the run alone until stampRetryMs have passed, tries it again then, and still stamps the others at once", async () => {
    pin(NOW);
    const key = runStampKey("bad");
    let writes = 0;
    const f = fakeCtx({ gate: (op, k) => { if (k === key && op !== "get") { writes += 1; throw new Error("write failed"); } } });
    await seed(f, [run("bad", NOW - 2000), run("good", NOW - 1000)]);

    expect((await sweep(f)).stamped).toBe(1);
    expect(writes).toBe(1);
    expect(f.kv.has(runStampKey("good"))).toBe(true);

    await sweep(f);
    expect(writes).toBe(1);

    pin(NOW + THRESHOLDS.stampRetryMs - 1);
    await sweep(f);
    expect(writes).toBe(1);

    pin(NOW + THRESHOLDS.stampRetryMs + 1);
    await sweep(f);
    expect(writes).toBe(2);

    await sweep(f);
    expect(writes).toBe(2);
  });
});

describe("a look keeps the last of the worker's deadline", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("THRESHOLDS.lookMarginMs is 5000", () => { expect(THRESHOLDS.lookMarginMs).toBe(5000); });

  /** The sweep takes the dead letter's alert as new only after a first sweep took the baseline. */
  async function newAlert(f: ReturnType<typeof fakeCtx>) {
    const kv = await seed(f);
    await sweep(f);
    await ensureDeadLetter(kv, letter("d1"));
  }

  it("does not start a look inside the last 5 s: the alert is neither sent nor recorded", async () => {
    pin(NOW);
    const f = fakeCtx({ deadlineAt: NOW + 4_000 });
    await newAlert(f);
    f.scheduled.length = 0;
    const before = JSON.stringify([...f.kv.entries()]);
    await sweep(f);
    expect(f.scheduled).toEqual([]);
    expect(JSON.stringify([...f.kv.entries()])).toBe(before);
  });

  it("starts a look with a far deadline", async () => {
    pin(NOW);
    const f = fakeCtx({ deadlineAt: NOW + 60_000 });
    await newAlert(f);
    f.scheduled.length = 0;
    await sweep(f);
    expect(f.scheduled).toContain("run:rh.alert.dead_letter");
  });

  it("gives a look that starts with 5.5 s left only 500 ms", async () => {
    pin(NOW);
    const f = fakeCtx({ deadlineAt: NOW + 5_500, schedule: ({ op }) => (op === "set" ? new Promise((r) => setTimeout(r, 3_000)) : undefined) });
    await newAlert(f);
    const t0 = performance.now();
    await sweep(f);
    expect(performance.now() - t0).toBeLessThan(1_500);
  });
});
