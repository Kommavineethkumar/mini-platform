import { describe, expect, it } from "vitest";
import { BG_CONSENT_KEY } from "../src/core/background-gate";
import { reserveBackground, settleBackground } from "../src/core/background-spend";
import { DEVICE_TZ_KEY, spendKey } from "../src/core/run-health-records";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, ModelInfo, ProviderGroup, Run } from "../src/core/types";
import { BackgroundActions } from "../src/ui/controllerBackground";
import type { UiState } from "../src/ui/uiState";

const NOW = Date.UTC(2026, 11, 12, 10, 0);
const M = (id: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider: "p", providerKind: "openai", contextWindow: 128_000, ...o });
const models = [M("gpt-5"), M("claude-haiku-4", { provider: "anthropic", providerKind: "anthropic" }), M("gpt-5-nano"), M("gpt-5-mini")];
const NANO = "p::gpt-5-nano";

function harness(settings: Record<string, unknown> = {}, kv: MemoryKv = new MemoryKv(), o: { updateSettings?: (p: Record<string, unknown>) => Promise<unknown> } = {}) {
  const store = new AgentStore(kv);
  const state: Record<string, unknown> = { models, modelProviders: [] as ProviderGroup[] };
  const patches: Record<string, unknown>[] = [];
  const flags = { disposed: false };
  const mini = {
    settings: { ...settings },
    updateSettings: o.updateSettings ?? (async (p: Record<string, unknown>) => { patches.push(p); Object.assign(mini.settings, p); }),
  };
  const bg = new BackgroundActions({
    mini, store, kv,
    getState: () => state as unknown as UiState,
    set: (p) => Object.assign(state, p),
    isDisposed: () => flags.disposed,
    now: () => NOW,
  });
  return { bg, kv, store, state, patches, flags, mini, view: () => (state as { background?: UiState["background"] }).background };
}
const ON = { runHealth: true, backgroundAi: true, backgroundModel: NANO, backgroundDailyBudgetUsd: "0.5" };

describe("load", () => {
  it("reads defaults with the options cheapest first and no choice", async () => {
    const h = harness({});
    await h.bg.load();
    expect(h.view()).toEqual({
      loading: false, on: false, capUsd: 0.25, usedUsd: 0,
      options: expect.any(Array),
    });
    expect(h.view()?.options.map((o) => o.key)).toEqual([NANO, "p::gpt-5-mini", "anthropic::claude-haiku-4"]);
    expect(h.view()).not.toHaveProperty("chosen");
  });

  it("reads on only for a confirmed model, with the cap and the choice shown either way", async () => {
    const kv = new MemoryKv();
    await kv.set(BG_CONSENT_KEY, { v: 1, model: NANO });
    const h = harness(ON, kv);
    await h.bg.load();
    expect(h.view()).toMatchObject({ on: true, capUsd: 0.5, chosen: { key: NANO } });

    for (const marker of [undefined, { v: 1, model: "p::gpt-5-mini" }, { v: 2, model: NANO }]) {
      const k = new MemoryKv();
      if (marker) await k.set(BG_CONSENT_KEY, marker);
      const g = harness(ON, k);
      await g.bg.load();
      expect(g.view()).toMatchObject({ on: false, chosen: { key: NANO } });
    }
    const off = harness({ ...ON, runHealth: false }, kv);
    await off.bg.load();
    expect(off.view()?.on).toBe(false);
  });

  it("says why an unpriced choice cannot be used", async () => {
    const h = harness({ ...ON, backgroundModel: "p::mystery-7b" });
    h.state.models = [...models, M("mystery-7b")];
    await h.bg.load();
    expect(h.view()).not.toHaveProperty("chosen");
    expect(h.view()?.chosenProblem).toBe("explicit_unpriced");
    expect(h.view()?.on).toBe(false);
  });

  it("shows today's spend, and no spend when the ledger is malformed", async () => {
    const kv = new MemoryKv();
    await kv.set(DEVICE_TZ_KEY, 0);
    const h = harness({}, kv);
    const r = await reserveBackground(kv, { usd: 0.1, capUsd: 0.25, now: NOW });
    await settleBackground(kv, r, 0.04);
    await h.bg.load();
    expect(h.view()?.usedUsd).toBeCloseTo(0.04, 6);

    await kv.set(spendKey("2026-12-12"), "garbage");
    await h.bg.load();
    expect(h.view()).not.toHaveProperty("usedUsd");
  });

  it("sets nothing once the view is closed", async () => {
    const h = harness(ON);
    h.flags.disposed = true;
    await h.bg.load();
    expect(h.view()).toBeUndefined();
  });
});

describe("setOn and choose", () => {
  it("refuses on with nothing chosen: no marker, no save", async () => {
    const h = harness({});
    expect(await h.bg.setOn(true)).toBe("needs_model");
    expect(h.patches).toEqual([]);
    expect(await h.kv.get(BG_CONSENT_KEY)).toBeUndefined();
  });

  it("writes the marker first, then saves exactly the switch", async () => {
    const h = harness({ runHealth: true, backgroundModel: NANO });
    expect(await h.bg.setOn(true)).toBe("on");
    expect(await h.kv.get(BG_CONSENT_KEY)).toEqual({ v: 1, model: NANO });
    expect(h.patches).toEqual([{ backgroundAi: true }]);
    expect(h.view()?.on).toBe(true);
  });

  it("fails when the marker cannot be written, saving nothing", async () => {
    class NoWrite extends MemoryKv { override async set(k: string, v: unknown): Promise<void> { if (k === BG_CONSENT_KEY) throw new Error("no"); return super.set(k, v); } }
    const h = harness({ runHealth: true, backgroundModel: NANO }, new NoWrite());
    expect(await h.bg.setOn(true)).toBe("failed");
    expect(h.view()?.failed).toBe("save");
    expect(h.patches).toEqual([]);
  });

  it("turns off without touching the marker", async () => {
    const kv = new MemoryKv();
    await kv.set(BG_CONSENT_KEY, { v: 1, model: NANO });
    const h = harness(ON, kv);
    expect(await h.bg.setOn(false)).toBe("off");
    expect(h.patches).toEqual([{ backgroundAi: false }]);
    expect(await kv.get(BG_CONSENT_KEY)).toEqual({ v: 1, model: NANO });
  });

  it("choose saves only the model, never the switch", async () => {
    const h = harness({});
    expect(await h.bg.choose(NANO)).toBe(true);
    expect(h.patches).toEqual([{ backgroundModel: NANO }]);
  });

  it("reports a failed save, and the next load clears it", async () => {
    const h = harness(ON, new MemoryKv(), { updateSettings: async () => { throw new Error("no"); } });
    expect(await h.bg.setOn(false)).toBe("failed");
    expect(h.view()?.failed).toBe("save");
    await h.bg.load();
    expect(h.view()).not.toHaveProperty("failed");
  });
});

describe("previewDigest", () => {
  let n = 0;
  async function finished(h: ReturnType<typeof harness>, o: Partial<Run>, at: number): Promise<void> {
    const id = `r${++n}`;
    const conv = { id: `c${n}`, title: "T", createdAt: at, updatedAt: at, items: [], history: [] } as unknown as Conversation;
    await h.store.saveConversation(conv);
    await h.store.saveRun({
      id, conversationId: conv.id, title: "T", prompt: "Summarise my notes.", status: "done", startedAt: at, endedAt: at + 10, mode: "ask", research: false,
      maxSteps: 25, segments: [{ type: "text", text: "Here is the summary." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
      steps: [{ id: "s1", kind: "tool", action: "files.read.v1", status: "ok", title: "Read", summary: "S", input: { path: "/secret/plan.md" }, output: { text: "OUT" } }],
      ...o,
    } as unknown as Run);
  }

  it("has none with no runs", async () => {
    const h = harness({});
    await h.bg.previewDigest();
    expect(h.view()?.preview).toEqual({ state: "none", reason: "no_run" });
  });

  it("shows the digest of a finished run without its tool arguments", async () => {
    const h = harness({});
    await finished(h, {}, 1000);
    await h.bg.previewDigest();
    const p = h.view()?.preview;
    expect(p?.state).toBe("ready");
    if (p?.state !== "ready") return;
    expect(p.text).not.toContain("/secret/plan.md");
    expect(p.text).toContain("Summarise my notes.");
    expect(p.approxTokens).toBeGreaterThan(0);
  });

  it("skips a private run and a Room run for an older run that may be shared", async () => {
    const h = harness({});
    await finished(h, {}, 1000);
    await finished(h, { context: { private: true } }, 3000);
    await finished(h, { context: { workspace: "w", room: "rm_a", roomName: "A" } }, 2000);
    await h.bg.previewDigest();
    expect(h.view()?.preview).toMatchObject({ state: "ready" });
  });

  it("says not shareable when every one of the newest is private or in a Room", async () => {
    const h = harness({});
    for (let i = 0; i < 10; i++) await finished(h, i % 2 ? { context: { private: true } } : { context: { workspace: "w", room: "rm_a", roomName: "A" } }, 5000 + i);
    await finished(h, {}, 1000); // older than the ten newest
    await h.bg.previewDigest();
    expect(h.view()?.preview).toEqual({ state: "none", reason: "not_shareable" });
  });

  it("ignores dry runs when counting the newest", async () => {
    const h = harness({});
    for (let i = 0; i < 10; i++) await finished(h, { dryRun: true }, 5000 + i);
    await finished(h, {}, 1000);
    await h.bg.previewDigest();
    expect(h.view()?.preview).toMatchObject({ state: "ready" });
  });

  it("fails softly when the store throws, and keeps a preview through a later load", async () => {
    const h = harness({});
    await finished(h, {}, 1000);
    await h.bg.previewDigest();
    await h.bg.load();
    expect(h.view()?.preview).toMatchObject({ state: "ready" });

    const broken = harness({});
    broken.store.listRuns = async () => { throw new Error("locked"); };
    await broken.bg.previewDigest();
    expect(broken.view()?.preview).toEqual({ state: "failed" });
  });

  it("sets nothing once the view is closed", async () => {
    const h = harness({});
    await finished(h, {}, 1000);
    h.flags.disposed = true;
    await h.bg.previewDigest();
    expect(h.view()).toBeUndefined();
  });
});
