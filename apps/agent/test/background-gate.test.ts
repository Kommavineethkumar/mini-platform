import { beforeEach, describe, expect, it } from "vitest";
import { abandonBackgroundCall, BG_CONSENT_KEY, confirmedModelOf, finishBackgroundCall, type GateDeps, type Prepared, prepareBackgroundCall } from "../src/core/background-gate";
import { DEVICE_TZ_KEY, spendKey } from "../src/core/run-health-records";
import { readSettings } from "../src/core/settings";
import { MemoryKv } from "../src/core/store";
import type { KvStore, ModelInfo } from "../src/core/types";

const NOW = Date.UTC(2026, 11, 12, 10, 0);
const KEY = spendKey("2026-12-12");
const M = (id: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider: "p", providerKind: "openai", contextWindow: 128_000, ...o });
const models = [M("gpt-5-nano"), M("mystery-7b"), M("llama3", { provider: "ollama", providerKind: "ollama" })];
const ON = { runHealth: true, backgroundAi: true, backgroundModel: "p::gpt-5-nano", backgroundDailyBudgetUsd: "0.25" };

let kv: MemoryKv;
beforeEach(async () => {
  kv = new MemoryKv();
  await kv.set(DEVICE_TZ_KEY, 0);
});

const confirm = (store: KvStore, key: string) => store.set(BG_CONSENT_KEY, { v: 1, model: key });
const depsOf = (raw: Record<string, unknown> = ON, store: KvStore = kv): GateDeps => ({ kv: store, now: () => NOW, settings: readSettings(raw), models });
const spendKeys = () => [...kv.data.keys()].filter((k) => k.startsWith("rh:spend:"));
const ledger = async () => (await kv.get<{ spent: number; reserved: number }>(KEY)) as { spent: number; reserved: number };
const ready = async (raw: Record<string, unknown> = ON) => {
  await confirm(kv, "p::gpt-5-nano");
  return depsOf(raw);
};
const ok = (p: Prepared) => {
  if (!p.ok) throw new Error(`refused: ${p.skipped}`);
  return p;
};

describe("confirmedModelOf", () => {
  it("names the model of a v1 marker and nothing else", () => {
    expect(confirmedModelOf({ v: 1, model: "p::x" })).toBe("p::x");
    for (const bad of [null, undefined, "p::x", 1, { v: 2, model: "p::x" }, { v: 1 }, { v: 1, model: "" }, { v: 1, model: 3 }]) expect(confirmedModelOf(bad)).toBeUndefined();
  });
});

describe("the gate's refusals", () => {
  it("is off by default and when run health is off, writing nothing", async () => {
    expect(await prepareBackgroundCall(depsOf({}), { kind: "judge" })).toEqual({ ok: false, skipped: "switch_off" });
    expect(await prepareBackgroundCall(depsOf({ ...ON, runHealth: false }), { kind: "judge" })).toEqual({ ok: false, skipped: "switch_off" });
    expect(spendKeys()).toEqual([]);
  });
  it("refuses a cap of 0, and a switch with no stored model (auto-pick never spends)", async () => {
    await confirm(kv, "p::gpt-5-nano");
    expect(await prepareBackgroundCall(depsOf({ ...ON, backgroundDailyBudgetUsd: "0" }), { kind: "judge" })).toEqual({ ok: false, skipped: "cap_off" });
    expect(await prepareBackgroundCall(depsOf({ ...ON, backgroundModel: "" }), { kind: "judge" })).toEqual({ ok: false, skipped: "not_chosen" });
    expect(spendKeys()).toEqual([]);
  });
  it("refuses an unpriced stored model without falling back to a cheaper one", async () => {
    await confirm(kv, "p::mystery-7b");
    expect(await prepareBackgroundCall(depsOf({ ...ON, backgroundModel: "p::mystery-7b" }), { kind: "judge" })).toEqual({ ok: false, skipped: "no_model", detail: "explicit_unpriced" });
    expect(spendKeys()).toEqual([]);
  });
  it("refuses a model the person has not confirmed: no marker, another model, a wrong version, a malformed marker, null", async () => {
    const deps = depsOf();
    const refused = { ok: false, skipped: "not_confirmed" };
    expect(await prepareBackgroundCall(deps, { kind: "judge" })).toEqual(refused);
    for (const marker of [{ v: 1, model: "p::gpt-5-mini" }, { v: 2, model: "p::gpt-5-nano" }, "p::gpt-5-nano", { v: 1 }, null]) {
      await kv.set(BG_CONSENT_KEY, marker);
      expect(await prepareBackgroundCall(deps, { kind: "judge" })).toEqual(refused);
    }
    expect(spendKeys()).toEqual([]);
  });
  it("accepts a bare setting when the marker names the resolved key", async () => {
    const p = await prepareBackgroundCall(await ready({ ...ON, backgroundModel: "gpt-5-nano" }), { kind: "judge" });
    expect(ok(p).model.key).toBe("p::gpt-5-nano");
  });
  it("never lets a marker make an unusable model usable", async () => {
    await confirm(kv, "p::mystery-7b");
    const p = await prepareBackgroundCall(depsOf({ ...ON, backgroundModel: "p::mystery-7b" }), { kind: "judge" });
    expect(p).toMatchObject({ ok: false, skipped: "no_model" });
  });
  it("reads an unreadable marker as storage", async () => {
    const bad: KvStore = { get: () => Promise.reject(new Error("x")), set: async () => {} };
    expect(await prepareBackgroundCall(depsOf(ON, bad), { kind: "judge" })).toEqual({ ok: false, skipped: "storage", detail: "unreadable" });
  });
});

describe("the hold", () => {
  it("reserves the call's upper bound, then settles the actual spend", async () => {
    const p = ok(await prepareBackgroundCall(await ready(), { kind: "judge" }));
    expect(p.usd).toBeCloseTo(0.00031, 8);
    expect(p.model.key).toBe("p::gpt-5-nano");
    expect(await ledger()).toMatchObject({ reserved: 310, spent: 0 });
    expect(await finishBackgroundCall(depsOf(ON), p, 0.0002)).toBe(true);
    expect(await ledger()).toMatchObject({ reserved: 0, spent: 200 });
  });
  it("charges the whole hold when the actual is unknown", async () => {
    const p = ok(await prepareBackgroundCall(await ready(), { kind: "judge" }));
    await finishBackgroundCall(depsOf(ON), p, undefined);
    expect(await ledger()).toMatchObject({ reserved: 0, spent: 310 });
  });
  it("gives the hold back when the call is abandoned", async () => {
    const p = ok(await prepareBackgroundCall(await ready(), { kind: "judge" }));
    expect(await abandonBackgroundCall(depsOf(ON), p)).toBe(true);
    expect(await ledger()).toMatchObject({ reserved: 0, spent: 0 });
  });
  it("refuses a call that does not fit the cap, unless it is a manual over-cap run", async () => {
    const deps = await ready({ ...ON, backgroundDailyBudgetUsd: "0.0003" });
    expect(await prepareBackgroundCall(deps, { kind: "judge" })).toEqual({ ok: false, skipped: "cap_reached", detail: "cap" });
    expect(spendKeys()).toEqual([]);
    expect(ok(await prepareBackgroundCall(deps, { kind: "judge", overCap: true })).usd).toBeGreaterThan(0);
  });
  it("lets an explicit Ollama model go for nothing, with no spend key", async () => {
    await confirm(kv, "ollama::llama3");
    const p = ok(await prepareBackgroundCall(depsOf({ ...ON, backgroundModel: "ollama::llama3" }), { kind: "judge" }));
    expect(p.usd).toBe(0);
    expect(spendKeys()).toEqual([]);
  });
  it("fails closed when the store cannot swap atomically, or the ledger is malformed", async () => {
    const plain: KvStore = { get: async (k) => (k === BG_CONSENT_KEY ? ({ v: 1, model: "p::gpt-5-nano" } as never) : (undefined as never)), set: async () => {} };
    expect(await prepareBackgroundCall(depsOf(ON, plain), { kind: "judge" })).toEqual({ ok: false, skipped: "storage", detail: "unavailable" });
    await kv.set(KEY, "junk");
    expect(await prepareBackgroundCall(await ready(), { kind: "judge" })).toEqual({ ok: false, skipped: "storage", detail: "unreadable" });
    expect(await kv.get(KEY)).toBe("junk");
  });
});
