import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunGuard } from "../src/core/guard";
import { runTurn } from "../src/core/loop";
import { readRing, runStampKey, stampRun } from "../src/core/run-health-store";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { AgentEvent } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

const health = (key: string) => key.startsWith("runstamp:") || key.startsWith("rh:");

/** A store whose run-health writes all throw: everything else behaves normally. */
class HealthThrowsKv extends MemoryKv {
  override async set(key: string, value: unknown): Promise<void> {
    if (health(key)) throw new Error("disk full");
    return super.set(key, value);
  }
  override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    if (health(key)) throw new Error("disk full");
    return super.compareExchange(key, expected, replacement);
  }
}

/** A store whose run-health writes never resolve: a hung disk. */
class HealthHangsKv extends MemoryKv {
  override async set(key: string, value: unknown): Promise<void> {
    if (health(key)) return new Promise<void>(() => undefined);
    return super.set(key, value);
  }
  override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    if (health(key)) return new Promise<boolean>(() => undefined);
    return super.compareExchange(key, expected, replacement);
  }
}

const settledEvents = (p: FakePlatform) => p.events.filter((e): e is Extract<AgentEvent, { type: "settled" }> => e.type === "settled");
const healthKeys = (p: FakePlatform) => [...(p.store as MemoryKv).data.keys()].filter(health);
const platform = () => new FakePlatform({ script: [[text("ok"), done()]] });

describe("run health: stamping at settle", () => {
  it("stamps a finished chat run at settle", async () => {
    const p = platform();
    const r = await runTurn(p, { text: "x", options: opts() });
    const stamp = await p.store.get<{ status: string }>(runStampKey(r.run.id));
    expect(stamp).toBeDefined();
    expect(stamp?.status).toBe("done");
    expect((await readRing(p.store)).rows).toHaveLength(1);
  });

  it("a chat is stamped under the chats subject", async () => {
    const p = platform();
    const r = await runTurn(p, { text: "x", options: opts() });
    const stamp = await p.store.get<{ subject: string }>(runStampKey(r.run.id));
    expect(stamp?.subject).toBe("chats");
  });

  it("does not stamp a sub-agent run", async () => {
    const p = platform();
    await runTurn(p, { text: "child task", options: opts({ parent: { runId: "parent", stepId: "step", guard: new RunGuard("full") } }) });
    expect((await readRing(p.store)).rows).toHaveLength(0);
    expect(healthKeys(p)).toEqual([]);
  });

  it("does not stamp an ephemeral run", async () => {
    const p = platform();
    await runTurn(p, { text: "x", options: opts({ ephemeral: true }) });
    expect((await readRing(p.store)).rows).toHaveLength(0);
    expect(healthKeys(p)).toEqual([]);
  });

  it("does not stamp a dry run", async () => {
    const p = platform();
    await runTurn(p, { text: "x", options: opts({ dryRun: true }) });
    expect((await readRing(p.store)).rows).toHaveLength(0);
    expect(healthKeys(p)).toEqual([]);
  });

  // `stampRun` catches storage errors itself and returns "failed", so this checks stampRun's contract through runTurn;
  // loop.ts's own catch is covered in run-health-settle-guard.test.ts.
  it("a throwing KV does not change the run outcome, the settled event or the hook", async () => {
    const p = platform();
    p.store = new HealthThrowsKv();
    const hooked: string[] = [];
    const r = await runTurn(p, { text: "x", options: opts({ hooks: { onSettled: ({ run }) => void hooked.push(run.status) } }) });
    expect(r.run.status).toBe("done");
    expect(settledEvents(p)).toEqual([{ type: "settled", conversationId: r.conversation.id, runId: r.run.id, status: "done" }]);
    expect(hooked).toEqual(["done"]);
    expect(healthKeys(p)).toEqual([]);
  });

  it("a store without compareExchange does not change the run outcome", async () => {
    const p = platform();
    const kv = new MemoryKv();
    Object.defineProperty(kv, "compareExchange", { value: undefined });
    p.store = kv;
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("done");
    expect(settledEvents(p)).toHaveLength(1);
  });

  it("an onSettled hook that throws does not prevent the stamp", async () => {
    const p = platform();
    const r = await runTurn(p, { text: "x", options: opts({ hooks: { onSettled: () => { throw new Error("hook broke"); } } }) });
    expect(r.run.status).toBe("done");
    expect(await p.store.get(runStampKey(r.run.id))).toBeDefined();
    expect((await readRing(p.store)).rows).toHaveLength(1);
  });

  it("stamps a run that settled without an onSettled hook", async () => {
    const p = platform();
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(await p.store.get(runStampKey(r.run.id))).toBeDefined();
  });

  it("a model failure settles as an error run and is stamped run_failed", async () => {
    const p = new FakePlatform({ script: [() => { throw new Error("boom"); }] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("error");
    const stamp = await p.store.get<{ signals: unknown }>(runStampKey(r.run.id));
    expect(JSON.stringify(stamp?.signals)).toContain("run_failed");
  });

  it("settling twice does not duplicate", async () => {
    const p = platform();
    const r = await runTurn(p, { text: "x", options: opts() });
    await stampRun(new AgentStore(p.store), p.store, r.run, { now: () => p.now() });
    expect((await readRing(p.store)).rows).toHaveLength(1);
  });
});

describe("run health: the stamp is time-limited", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("a store that never resolves does not hold runTurn past the budget", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const p = platform();
    p.store = new HealthHangsKv();
    const hooked: string[] = [];
    let returned = false;
    const turn = runTurn(p, { text: "x", options: opts({ hooks: { onSettled: ({ run }) => void hooked.push(run.status) } }) }).then((r) => { returned = true; return r; });
    await vi.advanceTimersByTimeAsync(1_900);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    const r = await turn;
    expect(returned).toBe(true);
    expect(r.run.status).toBe("done");
    expect(settledEvents(p)).toHaveLength(1);
    expect(hooked).toEqual(["done"]);
  });

  it("a deadline already past skips the stamp", async () => {
    const p = platform();
    Object.assign(p, { deadlineAt: Date.now() - 1_000 });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.id).toBeTruthy();
    expect(await p.store.get(runStampKey(r.run.id))).toBeUndefined();
    expect((await readRing(p.store)).rows).toHaveLength(0);
    expect(healthKeys(p)).toEqual([]);
  });

  it("a deadline 500 ms ahead bounds the stamp to the time left, not 2000 ms", async () => {
    const p = platform();
    p.store = new HealthHangsKv();
    Object.assign(p, { deadlineAt: Date.now() + 500 });
    const t0 = Date.now();
    await runTurn(p, { text: "x", options: opts() });
    const took = Date.now() - t0;
    expect(took).toBeLessThan(1_500);
  });

  it("a run the person stopped is still stamped", async () => {
    const p = platform();
    const ac = new AbortController();
    p.gate = async () => { ac.abort(); };
    const r = await runTurn(p, { text: "x", signal: ac.signal, options: opts() });
    expect(r.run.status).toBe("stopped");
    const stamp = await p.store.get<{ status: string }>(runStampKey(r.run.id));
    expect(stamp?.status).toBe("stopped");
  });
});

describe("run health: manifest retention", () => {
  it("declares retention for both prefixes", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { retention?: { prefix: string }[] };
    expect(manifest.retention).toEqual([
      { prefix: "runstamp:", class: "transcripts", days: 30 },
      { prefix: "rh:", class: "transcripts", days: 30 },
    ]);
    expect(manifest.retention?.length).toBeLessThanOrEqual(32);
    for (const e of manifest.retention ?? []) {
      expect(e.prefix.length).toBeGreaterThanOrEqual(1);
      expect(e.prefix.length).toBeLessThanOrEqual(100);
    }
  });
});

describe("run health: the setting gates stamping", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stamps when the setting is on, unset or the platform has no setting hook", async () => {
    for (const read of [async () => true, async () => undefined, undefined]) {
      const p = platform();
      if (read) Object.assign(p, { runHealthSetting: read });
      const r = await runTurn(p, { text: "x", options: opts() });
      expect(await p.store.get(runStampKey(r.run.id))).toBeDefined();
    }
  });

  it("records nothing when the setting is off, and the run settles as usual", async () => {
    const p = platform();
    Object.assign(p, { runHealthSetting: async () => false });
    const hooked: string[] = [];
    const r = await runTurn(p, { text: "x", options: opts({ hooks: { onSettled: ({ run }) => void hooked.push(run.status) } }) });
    expect(r.run.status).toBe("done");
    expect(settledEvents(p)).toHaveLength(1);
    expect(hooked).toEqual(["done"]);
    expect(healthKeys(p)).toEqual([]);
  });

  it("a setting that cannot be read stamps nothing and does not disturb the run", async () => {
    const p = platform();
    Object.assign(p, {
      runHealthSetting: async () => {
        throw new Error("settings offline");
      },
    });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("done");
    expect(healthKeys(p)).toEqual([]);
  });

  it("a setting read that never answers does not hold runTurn past the stamp budget", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const p = platform();
    Object.assign(p, { runHealthSetting: () => new Promise(() => undefined) });
    let returned = false;
    const turn = runTurn(p, { text: "x", options: opts() }).then((r) => {
      returned = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(1_900);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect((await turn).run.status).toBe("done");
    expect(healthKeys(p)).toEqual([]);
  });

  it("is read at each settle: turning it back on stamps the next run", async () => {
    const p = platform();
    let on = false;
    Object.assign(p, { runHealthSetting: async () => on });
    await runTurn(p, { text: "x", options: opts() });
    expect(healthKeys(p)).toEqual([]);
    on = true;
    p.script = [[text("ok"), done()]];
    const r = await runTurn(p, { text: "y", options: opts() });
    expect(await p.store.get(runStampKey(r.run.id))).toBeDefined();
  });
});
