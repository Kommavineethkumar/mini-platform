// @vitest-environment happy-dom
// "Check this change" in Bot Studio (`src/ui/bots/changeCheck.ts`, `ChangeCheckSheet.tsx`): offered on an unsaved edit, asks first
// with a price, runs both sides, shows them, saves nothing, and says when a result is for another edit.
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { appendBotRunLedger } from "../src/core/bot-ledger";
import type { BotTrigger, CompleteRequest, Conversation, ModelInfo } from "../src/core/types";
import { planWords, totals } from "../src/ui/bots/ChangeCheckSheet";
import { studioHarness } from "./studioHarness";

const h = studioHarness();
const deploys: BotTrigger = { id: "trg_dep", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished", filter: { status: "failed" } };
const MODELS: ModelInfo[] = [{ id: "fake", provider: "test", default: true }, { id: "opus", name: "Claude Code", provider: "agent", providerKind: "local_agent" }];

/** A bot with `inputs` past deploys, on the tab, with a model that answers with what the bot was told to be. */
async function setup(o: { inputs?: number; tab?: "builder" | "triggers"; patch?: Partial<Conversation>; gate?: (n: number) => Promise<void> } = {}) {
  const t = await h.setup();
  const calls: CompleteRequest[] = [];
  Object.assign(t.mini, {
    // The host names a provider's kind `kind`.
    model: { models: async () => MODELS.map(({ providerKind, ...m }) => ({ ...m, kind: providerKind })) },
    capStream: async function* (_cap: string, _op: string, req: CompleteRequest) {
      calls.push(req);
      await o.gate?.(calls.length);
      const long = JSON.stringify(req).includes("Be long");
      if (!long) yield { type: "text", text: "Short answer" };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1000, outputTokens: 100 } };
    },
  });
  await h.patchBot(t.c, t.data, t.scout, { botTriggers: [deploys], botModel: "test::fake", ...o.patch });
  for (let n = 1; n <= (o.inputs ?? 1); n++) await appendBotRunLedger(t.c.store.kv, { runId: `r${n}`, conversationId: t.scout, at: n, source: "trigger:trg_dep", triggerId: "trg_dep", status: "done", steps: 1, tokens: { inputTokens: 1000, outputTokens: 100 } }, { status: "failed", n });
  await act(async () => { t.c.set({ models: MODELS }); });
  const tab = o.tab ?? "builder";
  await h.open(t.c, t.scout, tab);
  const edit = (v: string) => h.type(h.field<HTMLTextAreaElement>("Edit bot instructions", h.panel("builder")), v);
  return { ...t, calls, edit, panel: h.panel(tab), snapshot: () => JSON.stringify([...t.data.entries()]) };
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Check this change"]');
const words = () => dialog()?.textContent ?? "";
const press = (name: string) => h.click(h.button(name, dialog() ?? undefined));
const until = async (ok: () => boolean) => { for (let i = 0; i < 60 && !ok(); i++) await h.settle(30); expect(ok()).toBe(true); };
const finished = () => until(() => words().includes("Finished."));
const openCheck = async (panel: HTMLElement) => { await h.click(h.button("Check this change", panel)); await until(() => !words().includes("Looking at")); };
const pressEscape = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await h.settle(); };

describe("checking an unsaved change", () => {
  it("is offered only while something waits to be saved", async () => {
    const t = await setup();
    expect(h.button("Check this change", t.panel)).toBeUndefined();
    await t.edit("Be long");
    expect(h.button("Check this change", t.panel)).toBeTruthy();
    await t.edit("Be brief");
    expect(h.button("Check this change", t.panel)).toBeUndefined();
  });

  it("asks first with a price, then shows both answers, and saves nothing", async () => {
    const t = await setup({ inputs: 2 });
    await t.edit("Be long");
    const before = t.snapshot();
    await openCheck(t.panel);
    expect(words()).toContain("Runs Scout's 2 latest inputs on the saved bot and on your edited one, for about $0.02 at estimated prices.");
    expect(words()).toContain("Nothing is sent, saved or changed");
    expect(t.calls).toHaveLength(0);
    await press("Check");
    await finished();
    // The edited bot said nothing, which is a problem the rules count; the saved one answered.
    expect(words()).toContain("0 the same, 0 better, 2 worse");
    expect(words()).toContain("Before: 2.2k tokens");
    expect(words()).toContain("Short answer");
    expect(words()).toContain("No answer.");
    expect(words()).toContain("One answer from each, so another try can differ. Changes were only simulated, and anything read is as it is today.");
    expect(t.calls.length).toBeGreaterThanOrEqual(4);
    expect(t.snapshot()).toBe(before);
    expect(t.c.state.conv?.botInstructions).toBe("Be brief");
    expect([...(dialog()?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.includes("Save"))).toBe(false);
  });

  it("gives both sides the chat as it stood before the input, without the real run's answer to it", async () => {
    const t = await setup({ inputs: 0 });
    const prompt = "What broke?";
    await h.patchBot(t.c, t.data, t.scout, {
      items: [{ kind: "user", id: "u0", text: "Hello", at: 1 }, { kind: "run", id: "i0", runId: "r0", at: 1 }, { kind: "user", id: "u1", text: prompt, at: 2 }, { kind: "run", id: "i1", runId: "r1", at: 2 }],
      history: [{ role: "user", content: "Hello" }, { role: "assistant", content: "Good morning" }, { role: "user", content: prompt }, { role: "assistant", content: "The real answer" }],
    });
    t.data.set("run:r1", { id: "r1", conversationId: t.scout, prompt, status: "done", startedAt: 2, endedAt: 3, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 } });
    await appendBotRunLedger(t.c.store.kv, { runId: "r1", conversationId: t.scout, at: 2, source: "ask", status: "done", steps: 1, tokens: { inputTokens: 1000, outputTokens: 100 } });
    await t.edit("Be brief and kind");
    await openCheck(t.panel);
    await press("Check");
    await finished();
    expect(t.calls).toHaveLength(2);
    for (const c of t.calls) {
      expect(JSON.stringify(c.messages)).toContain("Good morning");
      expect(JSON.stringify(c.messages)).not.toContain("The real answer");
    }
    // The keyboard stays with the button that took the pressed one's place.
    expect(document.activeElement?.textContent).toBe("Check again");
  });

  it("says a result is out of date once the edit is another one, and keeps it through closing the sheet", async () => {
    const t = await setup();
    await t.edit("Be long");
    await openCheck(t.panel);
    await press("Check");
    await finished();
    await pressEscape();
    expect(dialog()).toBeNull();
    // One step back: the Studio is still there, with the edit still waiting.
    expect(h.button("Check this change", t.panel)).toBeTruthy();
    await openCheck(t.panel);
    expect(words()).toContain("Finished.");
    expect(words()).not.toContain("Out of date.");
    await press("Close");
    await t.edit("Be long and kind");
    await openCheck(t.panel);
    expect(words()).toContain("Out of date.");
    expect(words()).not.toContain("Finished.");
    expect(words()).toContain("Short answer");
  });

  it("stops when asked, keeps what it has, and starts nothing more", async () => {
    const t = await setup({ inputs: 3, gate: (n) => (n < 3 ? Promise.resolve() : new Promise(() => {})) });
    await t.edit("Be brief and kind");
    await openCheck(t.panel);
    await press("Check");
    await until(() => words().includes("2 of 6 answers"));
    await press("Stop");
    await until(() => words().includes("Stopped before all of them finished."));
    expect(words()).toContain("1 the same");
    await h.settle(60);
    expect(t.calls).toHaveLength(3);
  });

  it("stops a check whose sheet is closed", async () => {
    const t = await setup({ inputs: 3, gate: (n) => (n < 2 ? Promise.resolve() : new Promise(() => {})) });
    await t.edit("Be long");
    await openCheck(t.panel);
    await press("Check");
    await until(() => t.calls.length === 2);
    await press("Close");
    await h.settle(80);
    expect(t.calls).toHaveLength(2);
    await openCheck(t.panel);
    expect(words()).toContain("Stopped before all of them finished.");
  });

  it("refuses a saved bot that is an outside agent before anything starts", async () => {
    const saved = await setup({ patch: { botModel: "agent::opus" } });
    await saved.edit("Be long");
    await openCheck(saved.panel);
    expect(words()).toContain("Claude Code works with its own tools");
    expect(h.button("Check", dialog() ?? undefined)).toBeUndefined();
    expect(saved.calls).toHaveLength(0);
  });

  it("refuses when only the edited bot would be an outside agent", async () => {
    const t = await setup();
    await h.choose(h.field<HTMLSelectElement>("Model", t.panel) as HTMLSelectElement, "agent::opus");
    await openCheck(t.panel);
    expect(words()).toContain("Claude Code works with its own tools");
    expect(t.calls).toHaveLength(0);
  });

  it("says what to do when the bot was never given anything", async () => {
    const t = await setup({ inputs: 0 });
    await t.edit("Be long");
    await openCheck(t.panel);
    expect(words()).toContain("Run a test on the Test tab and save it as a test case");
    expect(h.button("Check", dialog() ?? undefined)).toBeUndefined();
  });

  it("says which inputs a changed trigger no longer takes, and runs none of them", async () => {
    const t = await setup({ tab: "triggers", inputs: 2 });
    await h.click(h.field("Turn off trigger: Deploys", t.panel));
    await openCheck(t.panel);
    expect(words()).toContain("With your change its trigger is off, so the bot would do nothing.");
    expect(words()).toContain("there is nothing to compare");
    expect(h.button("Check", dialog() ?? undefined)).toBeUndefined();
    expect(t.calls).toHaveLength(0);
  });
});

describe("the words", () => {
  it("does not invent a price", () => {
    expect(planWords({ key: "", rows: [], count: 1, from: "cases" }, "Scout")).toContain("Runs Scout's test case on the saved bot and on your edited one. There is no earlier run to tell the price from.");
  });
  it("adds up only the inputs both sides answered", () => {
    expect(totals([{ id: "a", skipped: "x" }])).toEqual([]);
  });
});

