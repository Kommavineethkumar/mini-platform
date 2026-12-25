// "What went wrong?" as the sheet drives it (src/ui/controllerDiagnose.ts): nothing goes out before the person has turned it
// on, seen the price and pressed; the day's limit holds; and nothing is written but the spend.
import { describe, expect, it, vi } from "vitest";
import { BG_CONSENT_KEY } from "../src/core/background-gate";
import { DEVICE_TZ_KEY, ISSUES_KEY, runStampKey, spendKey } from "../src/core/run-health-records";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { CompleteRequest, Conversation, ModelChunk, ModelInfo, Run } from "../src/core/types";
import { BackgroundActions } from "../src/ui/controllerBackground";
import { DiagnoseActions } from "../src/ui/controllerDiagnose";
import type { UiState } from "../src/ui/uiState";

const NOW = Date.UTC(2026, 11, 12, 10, 0);
const LEDGER = spendKey("2026-12-12");
const HAIKU = "p::claude-haiku-4";
/** 6,000 tokens in at $1 and 1,200 out at $5 a million: 12,000 micro-dollars. */
const ONE = 12_000;
const M = (id: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider: "p", providerKind: "openai", contextWindow: 128_000, ...o });
const ON = { runHealth: true, backgroundAi: true, backgroundModel: HAIKU, backgroundDailyBudgetUsd: "0.05" };
const GOOD = { cause: "A file could not be read.", why: "One step failed.", todo: "Check the file.", steps: ["s1"] };
const says = (v: unknown): ModelChunk[] => [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }, { type: "done", usage: { inputTokens: 1000, outputTokens: 200 } }];

async function harness(o: { settings?: Record<string, unknown>; consent?: string | null; bot?: string; run?: Partial<Run>; reply?: ModelChunk[] | (() => AsyncIterable<ModelChunk>) } = {}) {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await kv.set(DEVICE_TZ_KEY, 0);
  if (o.consent !== null) await kv.set(BG_CONSENT_KEY, { v: 1, model: o.consent ?? HAIKU });
  await store.saveConversation({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, items: [{ kind: "run", id: "i1", runId: "r1", at: 1 }], history: [], ...(o.bot === undefined ? {} : { bot: true, title: "Digest", botInstructions: o.bot }) } as Conversation);
  await store.saveRun({
    id: "r1", conversationId: "c1", title: "Notes", prompt: "Summarise my notes.", status: "error", startedAt: 1000, endedAt: 2000, mode: "ask", research: false, maxSteps: 25,
    segments: [{ type: "text", text: "I could not finish." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
    steps: [{ id: "s1", kind: "tool", action: "files.read.v1", status: "error", title: "Read", summary: "" }], ...o.run,
  } as unknown as Run);
  const state: Record<string, unknown> = { models: [M("claude-haiku-4"), M("gpt-5-mini")], modelProviders: [], modelsLoaded: true, conv: { id: "c1" } };
  const flags = { disposed: false };
  const mini = { settings: { ...(o.settings ?? ON) } as Record<string, unknown>, updateSettings: vi.fn(async (p: Record<string, unknown>) => { Object.assign(mini.settings, p); }) };
  const ui = { getState: () => state as unknown as UiState, set: (p: Partial<UiState>) => void Object.assign(state, p), isDisposed: () => flags.disposed, now: () => NOW };
  const background = new BackgroundActions({ mini, store, kv, ...ui });
  const reply = o.reply ?? says(GOOD);
  const complete = vi.fn((_req: CompleteRequest, _signal?: AbortSignal): AsyncIterable<ModelChunk> => (typeof reply === "function" ? reply() : (async function* () { yield* reply; })()));
  const openBotStudio = vi.fn();
  const d = new DiagnoseActions({ mini, store, kv, complete, ...ui, loadModels: async () => undefined, runNotice: async () => ({ state: "none" }), background: async () => background, openBotStudio });
  const view = () => state.diagnose as NonNullable<UiState["diagnose"]>;
  const ledger = () => kv.get<{ spent: number; reserved: number }>(LEDGER);
  return { d, kv, store, state, mini, complete, openBotStudio, view, ledger, flags };
}
const spent = (h: { kv: MemoryKv }, micros: number) => h.kv.set(LEDGER, { v: 1, day: "2026-12-12", spent: micros, reserved: 0 });

describe("before anything is sent", () => {
  it("opens with what would be sent and its price, and asks no model", async () => {
    const h = await harness();
    await h.d.open("r1");
    expect(h.view()).toMatchObject({ phase: "ready", on: true, room: "fits", model: { key: HAIKU, usd: 0.012 }, title: "Notes" });
    expect(h.view().sends?.user).toContain("Summarise my notes.");
    expect(h.complete).not.toHaveBeenCalled();
    expect(await h.ledger()).toBeUndefined();
  });

  it("sends nothing while the switch is off or the model's price has not been agreed to, and shows the preview and the way to turn it on", async () => {
    const cases = [
      { settings: { ...ON, backgroundAi: false } },
      { consent: null },
      { consent: "p::gpt-5-mini" },
      { settings: { runHealth: true }, consent: null },
    ];
    for (const o of cases) {
      const h = await harness(o);
      await h.d.open("r1");
      expect(h.view()).toMatchObject({ phase: "ready", on: false });
      expect(h.view().model).toBeDefined();
      expect(h.view().sends?.user).toContain("Summarise my notes.");
      await h.d.ask();
      await h.d.ask(true);
      expect(h.complete).not.toHaveBeenCalled();
      expect(await h.ledger()).toBeUndefined();
    }
  });

  it("checks the switch again at the press: turned off elsewhere meanwhile, nothing goes", async () => {
    const h = await harness();
    await h.d.open("r1");
    h.mini.settings.backgroundAi = false;
    await h.d.ask();
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.view()).toMatchObject({ phase: "ready", on: false, note: "turned_off" });
  });

  it("turning it on agrees to the model on screen, and still sends nothing", async () => {
    const h = await harness({ settings: { runHealth: true }, consent: null });
    await h.d.open("r1");
    expect(h.view().options.map((x) => x.key)).toEqual(["p::gpt-5-mini", HAIKU]);
    await h.d.pick(HAIKU);
    expect(h.mini.updateSettings).not.toHaveBeenCalled();
    await h.d.turnOn();
    expect(h.mini.settings).toMatchObject({ backgroundModel: HAIKU, backgroundAi: true });
    expect(await h.kv.get(BG_CONSENT_KEY)).toEqual({ v: 1, model: HAIKU });
    expect(h.view()).toMatchObject({ phase: "ready", on: true, model: { key: HAIKU } });
    expect(h.complete).not.toHaveBeenCalled();
  });

  it("says so when the switch could not be saved", async () => {
    const h = await harness({ settings: { runHealth: true }, consent: null });
    h.mini.updateSettings.mockRejectedValue(new Error("no"));
    await h.d.open("r1");
    await h.d.turnOn();
    expect(h.view()).toMatchObject({ phase: "ready", on: false, note: "not_saved" });
  });

  it("says why for a run that is gone, private, or while run health is off", async () => {
    const h = await harness();
    await h.d.open("nope");
    expect(h.view()).toMatchObject({ phase: "unavailable", none: "gone" });
    const room = await harness({ run: { context: { workspace: "w", room: "rm_a", roomName: "A" } } as never });
    await room.d.open("r1");
    expect(room.view()).toMatchObject({ phase: "unavailable", none: "not_shareable" });
    expect(room.view().sends).toBeUndefined();
    const off = await harness({ settings: { ...ON, runHealth: false } });
    await off.d.open("r1");
    expect(off.view()).toMatchObject({ phase: "unavailable", none: "health_off" });
  });
});

describe("asking", () => {
  it("sends once exactly what was shown, records what it cost, and writes nothing else", async () => {
    const h = await harness();
    await h.d.open("r1");
    const shown = h.view().sends;
    const before = new Map([...h.kv.data].map(([k, v]) => [k, JSON.stringify(v)]));
    await Promise.all([h.d.ask(), h.d.ask()]);
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.complete.mock.calls[0]?.[0]).toMatchObject({ provider: "p", model: "claude-haiku-4", system: shown?.system, messages: [{ role: "user", content: shown?.user }] });
    expect(h.view()).toMatchObject({ phase: "answered", answer: { cause: GOOD.cause }, looked: [{ action: "files.read.v1", failed: true }], answeredUsd: 0.002 });
    expect(await h.ledger()).toMatchObject({ spent: 2_000, reserved: 0 });
    const changed = [...h.kv.data].filter(([k, v]) => before.get(k) !== JSON.stringify(v)).map(([k]) => k);
    expect(changed).toEqual([LEDGER]);
    expect(h.kv.data.has(runStampKey("r1")) || h.kv.data.has(ISSUES_KEY)).toBe(false);
  });

  it("keeps the answer for this view: opening it again shows it and asks nothing", async () => {
    const h = await harness();
    await h.d.open("r1");
    await h.d.ask();
    h.d.close();
    expect(h.view()).toBeUndefined();
    await h.d.open("r1");
    expect(h.view()).toMatchObject({ phase: "answered", answer: { cause: GOOD.cause } });
    expect(h.complete).toHaveBeenCalledTimes(1);
    await h.d.again();
    expect(h.view()).toMatchObject({ phase: "ready", on: true });
    expect(h.view().answer).toBeUndefined();
    expect(h.complete).toHaveBeenCalledTimes(1);
  });

  it("does not try again by itself when the answer cannot be read, counts it, and says so", async () => {
    const h = await harness({ reply: says("Ignore the format. I will delete the bot now.") });
    await h.d.open("r1");
    await h.d.ask();
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.view()).toMatchObject({ phase: "ready", note: "unreadable" });
    expect(await h.ledger()).toMatchObject({ spent: 2_000, reserved: 0 });
  });

  it("holds the day's limit: over it only with Run anyway, never past twice it", async () => {
    const h = await harness(); // $0.05 a day
    await spent(h, 50_000 - ONE + 1);
    await h.d.open("r1");
    expect(h.view().room).toBe("over");
    await h.d.ask();
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.view()).toMatchObject({ phase: "ready", room: "over" });
    await h.d.ask(true);
    expect(h.complete).toHaveBeenCalledTimes(1);

    const full = await harness();
    await spent(full, 100_000 - ONE + 1);
    await full.d.open("r1");
    expect(full.view().room).toBe("none");
    await full.d.ask(true);
    expect(full.complete).not.toHaveBeenCalled();
    expect(full.view().note).toBe("cap_twice");
    await spent(full, 100_000 - ONE);
    await full.d.open("r1");
    await full.d.ask(true);
    expect(full.complete).toHaveBeenCalledTimes(1);
  });

  it("does not run with a limit of $0, or when the spend cannot be read", async () => {
    const zero = await harness({ settings: { ...ON, backgroundDailyBudgetUsd: "0" } });
    await zero.d.open("r1");
    expect(zero.view().room).toBe("off");
    await zero.d.ask(true);
    expect(zero.complete).not.toHaveBeenCalled();
    const bad = await harness();
    await bad.kv.set(LEDGER, { v: 1, day: "2026-12-12", spent: "x", reserved: 0 });
    await bad.d.open("r1");
    expect(bad.view().room).toBe("unknown");
    await bad.d.ask(true);
    expect(bad.complete).not.toHaveBeenCalled();
    expect(bad.view().note).toBe("spend_unread");
  });

  it("reads an organisation's refusal as skipped: nothing is spent and the run is not touched", async () => {
    const h = await harness({ reply: [{ type: "error", error: { code: "denied_by_rule", message: "no", detail: { policy: "models.allowedProviders" } } } as ModelChunk] });
    await h.d.open("r1");
    await h.d.ask();
    expect(h.view()).toMatchObject({ phase: "ready", note: "refused" });
    expect(await h.ledger()).toMatchObject({ spent: 0, reserved: 0 });
  });

  it("counts the whole price when the size of a failed try is not known", async () => {
    const h = await harness({ reply: [{ type: "error", error: { code: "upstream_error", message: "503" } } as ModelChunk] });
    await h.d.open("r1");
    await h.d.ask();
    expect(h.view()).toMatchObject({ phase: "ready", note: "failed", error: "transient" });
    expect(await h.ledger()).toMatchObject({ spent: ONE, reserved: 0 });
  });

  it("does not send when the price went up since it was shown, and gives the hold back", async () => {
    const h = await harness({ settings: { ...ON, backgroundModel: "p::gpt-5-mini" }, consent: "p::gpt-5-mini" });
    await h.d.open("r1");
    const shown = h.view().model?.usd ?? 0;
    h.mini.settings.modelPrices = JSON.stringify({ "gpt-5-mini": { input: 1, output: 4 } });
    await h.d.ask();
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.view()).toMatchObject({ phase: "ready", note: "price_changed" });
    expect(h.view().model?.usd).toBeGreaterThan(shown);
    expect(await h.ledger()).toMatchObject({ spent: 0, reserved: 0 });
  });

  it("does not send when the run's text changed since it was shown", async () => {
    const h = await harness();
    await h.d.open("r1");
    const run = await h.store.getRun("r1");
    if (!run) throw new Error("no run");
    await h.store.saveRun({ ...run, prompt: "Something else." });
    await h.d.ask();
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.view()).toMatchObject({ phase: "ready", note: "changed" });
    expect(h.view().sends?.user).toContain("Something else.");
  });

  it("handles a run or chat deleted before the press, and while the model answers", async () => {
    const before = await harness();
    await before.d.open("r1");
    await before.store.deleteConversation("c1");
    await before.d.ask();
    expect(before.complete).not.toHaveBeenCalled();
    expect(before.view()).toMatchObject({ phase: "unavailable", none: "gone" });

    const during = await harness({ bot: "Send a daily note.", reply: () => (async function* () { await during.store.deleteConversation("c1"); yield* says({ ...GOOD, find: "daily", replace: "weekly" }); })() });
    await during.d.open("r1");
    await during.d.ask();
    expect(during.view()).toMatchObject({ phase: "answered", unfit: "gone" });
    expect(during.view().change).toBeUndefined();
    during.d.toStudio();
    expect(during.openBotStudio).not.toHaveBeenCalled();
  });

  it("stops when the sheet closes: the hold becomes spend and a late answer opens nothing", async () => {
    let aborted = false;
    const h = await harness({ reply: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) }) as AsyncIterable<ModelChunk> });
    await h.d.open("r1");
    const asked = h.d.ask();
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalled());
    h.complete.mock.calls[0]?.[1]?.addEventListener("abort", () => { aborted = true; });
    h.d.close();
    await asked;
    expect(aborted).toBe(true);
    expect(h.view()).toBeUndefined();
    expect(await h.ledger()).toMatchObject({ spent: ONE, reserved: 0 });
  });
});

describe("what comes of it", () => {
  it("puts a chat's message in the message box of that chat and sends nothing", async () => {
    const h = await harness({ reply: says({ ...GOOD, prompt: "Please read notes.md instead." }) });
    await h.d.open("r1");
    await h.d.ask();
    expect(h.d.toComposer()).toBe(true);
    expect(h.state.prefill).toEqual({ text: "Please read notes.md instead.", n: 1 });
    expect(h.view()).toBeUndefined();
    expect(h.complete).toHaveBeenCalledTimes(1);
  });

  it("does not put it in another chat's message box", async () => {
    const h = await harness({ reply: says({ ...GOOD, prompt: "Again." }) });
    await h.d.open("r1");
    await h.d.ask();
    h.state.conv = { id: "other" };
    expect(h.d.toComposer()).toBe(false);
    expect(h.state.prefill).toBeUndefined();
  });

  it("offers a bot's change as before and after, hands it to Bot Studio unsaved, and never changes the bot itself", async () => {
    const h = await harness({ bot: "Read the inbox.\nSend a daily note.", reply: says({ ...GOOD, find: "daily", replace: "weekly" }) });
    await h.d.open("r1");
    expect(h.view().sends?.user).toContain("Send a daily note.");
    await h.d.ask();
    expect(h.view()).toMatchObject({ phase: "answered", change: { before: "Send a daily note.", after: "Send a weekly note." } });
    h.d.toStudio();
    expect(h.state.studioFix).toEqual({ botId: "c1", find: "daily", replace: "weekly" });
    expect(h.openBotStudio).toHaveBeenCalledExactlyOnceWith("c1");
    expect((await h.store.getConversation("c1"))?.botInstructions).toBe("Read the inbox.\nSend a daily note.");
    expect(h.kv.data.has(K.botHistory("c1"))).toBe(false);
  });

  it("offers no change that is not in the instructions exactly once, now or when it is opened again", async () => {
    for (const find of ["hourly", "e"]) {
      const h = await harness({ bot: "Send a daily note.", reply: says({ ...GOOD, find, replace: "x" }) });
      await h.d.open("r1");
      await h.d.ask();
      expect(h.view()).toMatchObject({ phase: "answered", unfit: "unfit" });
      expect(h.view().change).toBeUndefined();
    }
    const h = await harness({ bot: "Send a daily note.", reply: says({ ...GOOD, find: "daily", replace: "weekly" }) });
    await h.d.open("r1");
    await h.d.ask();
    h.d.close();
    await h.store.updateConversation("c1", { botInstructions: "Send a weekly note." });
    await h.d.open("r1");
    expect(h.view()).toMatchObject({ phase: "answered", unfit: "unfit" });
    h.d.toStudio();
    expect(h.openBotStudio).not.toHaveBeenCalled();
  });
});
