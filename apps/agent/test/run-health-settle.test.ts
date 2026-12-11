import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
    await stampRun(new AgentStore(p.store), p.store, r.run);
    expect((await readRing(p.store)).rows).toHaveLength(1);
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
