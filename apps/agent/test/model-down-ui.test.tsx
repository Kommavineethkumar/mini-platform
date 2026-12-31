// @vitest-environment happy-dom
// A model that does not answer, in the thread (src/ui/run/ModelDown.tsx, runFailure.ts): the line while Mini waits, the other
// model it offers, where the chat then goes, and why a backup was not used.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModelInfo, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
import { offersFor, waitWords } from "../src/ui/run/ModelDown";
import { runFailure } from "../src/ui/runFailure";
import { runSaid } from "../src/ui/runSaid";

let host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { render(null, host); host.remove(); document.querySelectorAll(".pop, .popover").forEach((e) => e.remove()); });

const M = (id: string, provider: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider, providerKind: provider, contextWindow: 200_000, ...o });
const MODELS = [M("claude-opus-5-6", "anthropic", { name: "Claude Opus 5.6" }), M("claude-sonnet-5-6", "anthropic", { name: "Claude Sonnet 5.6" }), M("gpt-6", "openai", { name: "GPT-6" }), M("qwen4", "ollama", { local: true })];
const run = (over: Partial<Run>): Run => ({
  id: "r1", conversationId: "c1", title: "Bills", prompt: "Sum up my bills", status: "error", mode: "ask", origin: "ui", research: false, maxSteps: 20, model: "claude-opus-5-6",
  startedAt: 1, endedAt: 2, steps: [], segments: [], grantsUsed: [], sources: [], ...over,
} as unknown as Run);
const failed = (over: Partial<Run> = {}, attempt: object = {}) => run({ error: "Overloaded", attempts: [{ attempt: 1, model: "claude-opus-5-6", provider: "anthropic", startedAt: 1, trouble: "busy", ...attempt }], ...over });
const waiting = (tries = 2) => run({ status: "running", endedAt: undefined, attempts: [{ attempt: 1, model: "claude-opus-5-6", provider: "anthropic", startedAt: 1 }], modelWait: { model: "claude-opus-5-6", trouble: "busy", since: Date.now(), until: Date.now() + 12_000, tries } });
const controller = (r: Run, state: object = {}) => {
  const calls: string[] = [];
  const c = {
    state: { runs: { r1: r }, conv: { id: "c1", title: "Bills", lastRunId: "r1", lastStatus: r.status, items: [], history: [], context: { used: 20_000 } }, sessions: {}, actions: [], models: MODELS, modelProviders: [], ...state },
    mini: { settings: {}, ui: { openView: () => undefined }, on: () => () => undefined }, set: () => undefined,
    retryRun: async () => { calls.push("retry"); return true; }, continueRun: async () => { calls.push("continue"); return true; },
    canGoOnWith: () => true, goOnWith: async (id: string, m: string) => { calls.push(`${id} ${m}`); return true; },
  } as unknown as Controller;
  return { c, calls };
};
const show = async (r: Run, state?: object) => { const { c, calls } = controller(r, state); await act(() => render(<RunBody run={r} c={c} />, host)); return calls; };
const press = (t: string) => act(() => { const b = [...document.querySelectorAll("button, [role=menuitem]")].find((x) => x.textContent?.trim().startsWith(t) || x.getAttribute("aria-label") === t); if (!b) throw new Error(`no ${t}`); (b as HTMLElement).click(); });

describe("the line while it waits", () => {
  const w = { model: "m", since: 0, until: 12_000, tries: 1 };
  it("says what is wrong, and when Mini tries again", () => {
    expect(waitWords({ ...w, trouble: "busy" }, "GPT-6", 0)).toBe("GPT-6 is busy. Trying again in 12 seconds…");
    expect(waitWords({ ...w, trouble: "down" }, "GPT-6", 11_500)).toBe("GPT-6 cannot be reached. Trying again now…");
    expect(waitWords({ ...w, trouble: "limit", until: 180_000 }, "GPT-6", 0)).toBe("GPT-6 has too many requests from your account right now. Trying again in 3 minutes…");
    expect(waitWords({ ...w, trouble: "busy", until: 70_000 }, "GPT-6", 60_000)).toBe("GPT-6 is still busy. Trying again in 10 seconds…");
  });
  it("stands in place of Working, and is read aloud once, not every second", async () => {
    await show(waiting(1));
    expect(host.querySelector(".run-working")?.textContent).toMatch(/^\s*Claude Opus 5\.6 is busy\. Trying again in \d+ seconds…/);
    expect(host.textContent).not.toContain("instead");
    const r = waiting(1), said = runSaid({ runs: { r1: r } } as never, r)!;
    expect(said.text).toBe("The model does not answer yet. The agent keeps trying.");
    expect(said.text).not.toMatch(/\d/);
  });
});

describe("the other model it offers", () => {
  it("offers one from the same service first, with the cost, and the others one press away with where the chat goes", async () => {
    const calls = await show(waiting());
    expect(host.querySelector(".run-other-model")?.textContent).toContain("Use Claude Sonnet 5.6 instead");
    expect(host.querySelector(".run-other-model")?.textContent).toMatch(/It is from the same AI service\. Reading the chat again costs about \$0\.\d+\./);
    await press("Other models");
    expect(document.body.textContent).toContain("Your chat is then sent to OpenAI.");
    expect(document.body.textContent).toContain("It runs on your own computer or network.");
    await press("GPT-6");
    expect(calls).toEqual(["r1 openai::gpt-6"]);
  });
  it("offers it after a failure too, and nothing in a bot's chat, another chat, a helper's run or one that is not here", async () => {
    const at = (r: Run, state?: object) => offersFor(r, controller(r, state).c).map((m) => m.id);
    expect(at(failed())).toEqual(["claude-sonnet-5-6", "qwen4", "gpt-6"]);
    expect(at(failed(), { fallbackModel: "openai::gpt-6" })[0]).toBe("gpt-6");
    expect(at(failed({}, { trouble: "spent" }))).not.toContain("claude-sonnet-5-6");
    expect(at(failed(), { conv: { id: "c1", bot: { name: "B" } } })).toEqual([]);
    expect(at(failed(), { conv: { id: "c2" } })).toEqual([]);
    expect(at(failed({ parentRunId: "r0" }))).toEqual([]);
    expect(at(run({ error: "the model went away" }))).toEqual([]);
    // The words say to choose another model, so one stands there to press.
    expect(at(run({ error: "claude-opus-5-6 does not support tools" }))[0]).toBe("claude-sonnet-5-6");
    const r = waiting(), { c } = controller(r);
    c.canGoOnWith = () => false;
    expect(offersFor(r, c)).toEqual([]);
  });
  it("lets a run that had done work go on from there, instead of asking all of it again", async () => {
    const calls = await show(failed({ steps: [{ id: "s", kind: "tool", status: "ok", title: "Read", startedAt: 1, endedAt: 2 }] as unknown as Run["steps"] }));
    await press("Continue");
    expect(calls).toEqual(["continue"]);
  });
});

describe("why it failed", () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime();
  it("says when the service takes requests again, with the day when it is not today", () => {
    expect(runFailure(failed({}, { trouble: "limit", until: now + 40 * 60_000 }), now)?.text).toMatch(/^You have reached this model's limit for now\. It takes requests again at 3:40/);
    expect(runFailure(failed({}, { trouble: "limit", until: now + 20 * 3_600_000 }), now)?.text).toMatch(/again on Friday, Dec 25 at 11:00/);
    expect(runFailure(failed({}, { trouble: "limit", until: now - 1 }), now)?.text).not.toContain("takes requests again");
  });
  it("says why the backup did not take over, and that a model is gone", () => {
    expect(runFailure(failed({}, { notUsed: { model: "GPT-6", why: "private" } }), now)?.text).toMatch(/Your backup model was not used: GPT-6 .+\.$/);
    expect(runFailure(failed({ error: "model not found" }, { trouble: "gone" }), now)).toMatchObject({ help: "model", text: expect.stringContaining("not available to your account") });
  });
});

describe("a press on another model", () => {
  const on = (r: Run, running: boolean) => {
    const calls: string[] = [];
    const own = { running, useModel: (m: { provider?: string; model: string }) => calls.push(`use ${m.provider}/${m.model}`) };
    const c = { state: { runs: { r1: r }, models: MODELS }, set: (s: { error?: string }) => calls.push(s.error ?? "set"), setModel: (m: string) => calls.push(`chat ${m}`), sessionByRun: () => own, loadRun: async () => r,
      continueRun: async () => { calls.push("continue"); return true; }, retryRun: async () => { calls.push("retry"); return true; } };
    return { calls, go: (m: string) => Controller.prototype.goOnWith.call(c as unknown as Controller, "r1", m) };
  };
  it("moves the run at work, goes on with one that had done something, and asks again one that had not", async () => {
    const live = on(waiting(), true), had = on(failed({ steps: [{ kind: "tool", status: "ok" }] as unknown as Run["steps"] }), false), none = on(failed(), false);
    for (const x of [live, had, none]) expect(await x.go("openai::gpt-6")).toBe(true);
    expect([live.calls, had.calls, none.calls]).toEqual([["chat openai::gpt-6", "use openai/gpt-6"], ["chat openai::gpt-6", "continue"], ["chat openai::gpt-6", "retry"]]);
  });
  it("does nothing with a model that is gone from the list", async () => {
    const x = on(failed(), false);
    expect(await x.go("openai::gpt-5")).toBe(false);
    expect(x.calls).toEqual(["That model is not set up any more. Choose another one."]);
  });
});
