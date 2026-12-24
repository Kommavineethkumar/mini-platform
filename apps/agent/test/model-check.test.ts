// "Move to another model" (`src/ui/controllerModelCheck.ts`): the steps, that a check changes nothing, and what Switch changes.
import { describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { Conversation, ModelChunk, Run } from "../src/core/types";
import { ModelCheckActions } from "../src/ui/controllerModelCheck";
import type { UiState } from "../src/ui/uiState";
import { FakePlatform, done, opts, text } from "./fake";

async function setup(o: { script?: ModelChunk[][]; bots?: Partial<Conversation>[]; defaultModel?: string; failBot?: boolean } = {}) {
  const p = new FakePlatform({ script: [[text("First."), done("end_turn", 100, 50)], [text("Second."), done("end_turn", 100, 50)], ...(o.script ?? [])] });
  const store = new AgentStore(p.store);
  const one = await runTurn(p, { text: "One", options: opts({ provider: "p", model: "old" }) });
  const two = await runTurn(p, { conversationId: one.conversation.id, text: "Two", options: opts({ provider: "p", model: "old" }) });
  const settings: Record<string, unknown> = { defaultModel: o.defaultModel ?? "p::old", modelPrices: JSON.stringify({ old: { input: 1, output: 1 }, new: { input: 2, output: 2 } }) };
  let state = {
    conv: two.conversation, runs: { [one.run.id]: one.run, [two.run.id]: two.run } as Record<string, Run>, model: "p::old", effort: "medium",
    models: [{ id: "old", provider: "p" }, { id: "new", provider: "p" }, { id: "cc", provider: "x", providerKind: "local_agent" }],
    convs: (o.bots ?? []).map((b, i) => ({ id: `bot${i}`, title: `Bot ${i}`, bot: true, botModel: "p::old", ...b })),
  } as unknown as UiState;
  const setBotModel = vi.fn(async (_id: string, _m: string) => { if (o.failBot) throw new Error("no"); });
  const setSetupModel = vi.fn(async (_id: string, _m: string) => {});
  const set = (x: Partial<UiState>) => { state = { ...state, ...x }; };
  const a = new ModelCheckActions({
    platform: p, mini: { settings, updateSettings: async (patch) => { Object.assign(settings, patch); } },
    getState: () => state, set, isDisposed: () => false, getRun: (id) => store.getRun(id), getConversation: (id) => store.getConversation(id),
    runOptions: () => opts({ provider: "p", model: "old" }), setModel: (model) => set({ model }), setEffort: (effort) => set({ effort }), setBotModel, setSetupModel,
  });
  return { a, p, store, settings, setBotModel, setSetupModel, set, id: two.conversation.id, get s() { return state; } };
}

const answer = (t: string) => [text(t), done("end_turn", 10, 5)];

describe("moving a chat to another model", () => {
  it("shows the cost, runs both sides in order, and leaves the chat as it was", async () => {
    const t = await setup({ script: [answer("One old"), answer("One new"), answer("Two old"), [done()], [done()], [done()]] });
    await t.a.open();
    expect(t.s.modelCheck).toMatchObject({ phase: "choose", count: 2, now: { model: "p::old", effort: "medium" }, next: { model: "" } });
    t.a.choose({ model: "p::new" });
    // 2 messages of 150 tokens on each: 300 × $1 and 300 × $2 a million.
    expect(t.s.modelCheck?.cost?.usd).toBeCloseTo(0.0009, 6);
    const before = JSON.stringify(await t.store.getConversation(t.id));
    await t.a.check();
    const rows = t.s.modelCheck?.rows ?? [];
    expect(t.s.modelCheck).toMatchObject({ phase: "compared", done: 4, stopped: false });
    expect(rows.map((r) => [r.text, r.now?.text, r.next?.text])).toEqual([["One", "One old", "One new"], ["Two", "Two old", ""]]);
    expect(rows[0]?.verdict).toBe("same");
    expect(rows[1]?.verdict).toBe("worse"); // it finished with no answer
    expect(t.p.requests.slice(2, 6).map((r) => r.model)).toEqual(["old", "new", "old", "new"]);
    // "One" ran as the first message: the chat as it stood then.
    expect(JSON.stringify(t.p.requests[2]?.messages)).not.toContain("First.");
    expect(JSON.stringify(t.p.requests[4]?.messages)).toContain("First.");
    expect(JSON.stringify(await t.store.getConversation(t.id))).toBe(before);
    expect(t.s.model).toBe("p::old");
  });

  it("stops when asked and keeps the answers it has", async () => {
    const t = await setup({ script: [answer("One old"), answer("One new"), answer("x"), answer("x")] });
    await t.a.open();
    t.a.choose({ model: "p::new" });
    let calls = 0;
    t.p.gate = async () => { if (++calls === 3) { t.a.stop(); await new Promise(() => {}); } };
    await t.a.check();
    expect(t.s.modelCheck).toMatchObject({ phase: "compared", stopped: true });
    expect(t.s.modelCheck?.rows[0]?.verdict).toBe("same");
    expect(t.s.modelCheck?.rows[1]?.now).toBeUndefined();
  });

  it("clears an old comparison when another model is chosen", async () => {
    const t = await setup({ script: [answer("a"), answer("b"), answer("c"), answer("d")] });
    await t.a.open();
    t.a.choose({ model: "p::new" });
    await t.a.check();
    t.a.choose({ effort: "max" });
    expect(t.s.modelCheck).toMatchObject({ phase: "choose", rows: [] });
  });

  it("will not try an outside agent, and can still switch to it", async () => {
    const t = await setup();
    await t.a.open();
    t.a.choose({ model: "x::cc" });
    expect(t.s.modelCheck?.outside).toBe(true);
    const calls = t.p.requests.length;
    await t.a.check();
    expect(t.p.requests).toHaveLength(calls);
    await t.a.apply();
    expect(t.s.model).toBe("x::cc");
    expect(t.s.modelCheck).toBeUndefined();
  });

  it("changes only this chat unless other places are ticked", async () => {
    const t = await setup({ bots: [{}, {}, { botModel: "p::new" }] });
    await t.a.open();
    expect(t.s.modelCheck?.uses?.map((u) => u.name)).toEqual(["New chats", "Bot 0", "Bot 1"]);
    t.a.choose({ model: "p::new" });
    t.a.toggle("bot1", true);
    t.a.toggle("default", true);
    t.a.toggle("default", false);
    await t.a.apply();
    expect(t.setBotModel.mock.calls).toEqual([["bot1", "p::new"]]);
    expect(t.settings.defaultModel).toBe("p::old");
    expect(t.s.info).toBe("Switched here and in 1 other place.");
  });

  it("moves a setup on the old model when it is ticked", async () => {
    const t = await setup();
    t.set({ setups: [{ id: "s1", name: "Support", model: "p::old" }, { id: "s2", name: "Other", model: "p::new" }] });
    await t.a.open();
    expect(t.s.modelCheck?.uses?.map((u) => u.name)).toEqual(["New chats", "Support"]);
    t.a.choose({ model: "p::new" });
    t.a.toggle("s1", true);
    await t.a.apply();
    expect(t.setSetupModel.mock.calls).toEqual([["s1", "p::new"]]);
  });

  it("names a place it could not change", async () => {
    const t = await setup({ bots: [{}], failBot: true });
    await t.a.open();
    t.a.choose({ model: "p::new" });
    t.a.toggle("default", true);
    t.a.toggle("bot0", true);
    await t.a.apply();
    expect(t.settings.defaultModel).toBe("p::new");
    expect(t.s.modelCheck).toMatchObject({ error: "This chat has switched. Not changed: Bot 0.", next: { model: "p::new" }, now: { model: "p::old" }, also: ["bot0"] });
    t.setBotModel.mockImplementation(async () => {});
    await t.a.apply();
    expect(t.setBotModel).toHaveBeenCalledTimes(2);
    expect(t.s.modelCheck).toBeUndefined();
  });

  it("does not switch the chat the person has moved to since", async () => {
    const t = await setup();
    await t.a.open();
    t.a.choose({ model: "p::new" });
    t.set({ conv: { id: "elsewhere" } as Conversation });
    await t.a.apply();
    expect(t.s.model).toBe("p::old");
  });
});
