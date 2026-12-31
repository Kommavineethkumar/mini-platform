// PAR15 · thinking and prompt caching from the Agent's side: the request carries `thinking` and a cache key,
// reasoning streams into collapsed segments, signed blocks go back unchanged and first, usage keeps cached and
// reasoning counts, and the picker / settings reach the request.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { readSettings } from "../src/core/settings";
import { TurnAssembler, addUsage } from "../src/core/stream";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { FakePlatform, action, done, opts, text, think, thinking, tool } from "./fake";

const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);

describe("TurnAssembler", () => {
  it("collects reasoning text for display and signed blocks for the history, in order", () => {
    const a = new TurnAssembler();
    const shown: string[] = [];
    for (const c of [thinking("Let me "), thinking("think."), think("Let me think.", "SIG1"), { type: "redacted_thinking", data: "ENC" }, text("Answer.")]) {
      const delta = a.push(c as never);
      if (a.lastThinking) shown.push(a.lastThinking);
      expect(typeof delta).toBe("string");
    }
    const t = a.finish();
    expect(shown).toEqual(["Let me ", "think."]);
    expect(t.thinking).toBe("Let me think.");
    expect(t.thinkingBlocks).toEqual([{ type: "thinking", thinking: "Let me think.", signature: "SIG1" }, { type: "redacted_thinking", data: "ENC" }]);
    expect(t.text).toBe("Answer.");
  });

  it("drops a reasoning block that has no signature (it could not be sent back) but still shows its text", () => {
    const a = new TurnAssembler();
    a.push(thinking("hm") as never);
    a.push({ type: "thinking_block", thinking: "hm", signature: "" } as never);
    a.push({ type: "redacted_thinking" } as never);
    expect(a.finish().thinkingBlocks).toEqual([]);
    expect(a.thinking).toBe("hm");
  });

  it("keeps cached, cache-write and reasoning counts from the final usage, and adds them across calls", () => {
    const a = new TurnAssembler();
    a.push({ type: "done", stopReason: "end_turn", usage: { inputTokens: 512, outputTokens: 90, cachedInputTokens: 400, cacheWriteInputTokens: 100, reasoningTokens: 70 } } as never);
    const u = a.finish().usage;
    expect(u).toEqual({ inputTokens: 512, outputTokens: 90, cachedInputTokens: 400, cacheWriteInputTokens: 100, reasoningTokens: 70 });
    expect(addUsage({ inputTokens: 1, outputTokens: 2 }, { inputTokens: 3, outputTokens: 4 })).toEqual({ inputTokens: 4, outputTokens: 6 });
    expect(addUsage(u, { inputTokens: 10, outputTokens: 5, cachedInputTokens: 8 })).toMatchObject({ inputTokens: 522, cachedInputTokens: 408, reasoningTokens: 70 });
  });
});

describe("a run with thinking", () => {
  const notes = action("notes.create.v1", "local");

  it("sends thinking and a cache key (the conversation id), and omits them when thinking is off", async () => {
    const p = new FakePlatform({ script: [[text("a"), done()], [text("b"), done()]] });
    const r = await runTurn(p, { text: "q", options: opts({ thinking: "hard" }) });
    expect(p.requests[0]).toMatchObject({ thinking: "hard", promptCacheKey: r.conversation.id });
    await runTurn(p, { text: "q2", conversationId: r.conversation.id, options: opts({ thinking: "off" }) });
    expect(p.requests[1].thinking).toBeUndefined();
    expect(p.requests[1].promptCacheKey).toBe(r.conversation.id); // caching does not depend on thinking
    expect(r.run.thinking).toBe("hard");
  });

  it("streams reasoning into its own collapsed segment before the answer, and never mixes it into the text", async () => {
    const p = new FakePlatform({ script: [[thinking("Weighing "), thinking("options."), think("Weighing options.", "S"), text("Go with B."), done("end_turn", 100, 40)]] });
    const r = await runTurn(p, { text: "which?", options: opts({ thinking: "on" }) });
    expect(r.run.segments).toEqual([{ type: "thinking", text: "Weighing options." }, { type: "text", text: "Go with B." }]);
    expect(r.text).toBe("Go with B.");
    expect(p.events.filter((e) => e.type === "thinking").map((e) => (e as { delta: string }).delta)).toEqual(["Weighing ", "options."]);
    expect(r.conversation.history[1].content).toEqual([{ type: "thinking", thinking: "Weighing options.", signature: "S" }, { type: "text", text: "Go with B." }]);
  });

  it("puts signed blocks first in the assistant message that made tool calls, so they come back with the results", async () => {
    const p = new FakePlatform({
      actions: [notes],
      script: [
        [thinking("Need a note."), think("Need a note.", "SIG"), { type: "redacted_thinking", data: "ENC" } as never, text("Saving."), tool("t1", "notes__create__v1", { text: "x" }), done("tool_use", 80, 30)],
        (req) => {
          const asst = req.messages[1];
          expect(blocks(asst).map((b) => b.type)).toEqual(["thinking", "redacted_thinking", "text", "tool_use"]);
          expect(blocks(asst)[0]).toEqual({ type: "thinking", thinking: "Need a note.", signature: "SIG" });
          return [text("Saved."), done("end_turn", 120, 10)];
        },
      ],
    });
    const r = await runTurn(p, { text: "note x", options: opts({ thinking: "on" }) });
    expect(r.run.status).toBe("done");
    // each model call's reasoning is its own segment, ahead of the step it led to
    expect(r.run.segments.map((s) => s.type)).toEqual(["thinking", "text", "step", "text"]);
  });

  it("does not store a message that is only reasoning (a stop before any answer)", async () => {
    const ctl = new AbortController();
    const p = new FakePlatform({ script: [[thinking("hmm"), think("hmm", "S"), { type: "text", text: "" }, done()]] });
    p.gate = async () => ctl.abort();
    const r = await runTurn(p, { text: "q", options: opts({ thinking: "on" }), signal: ctl.signal });
    expect(r.run.status).toBe("stopped");
    expect(r.conversation.history.every((m) => m.role === "user")).toBe(true);
  });

  it("adds cached and reasoning tokens to the run's usage", async () => {
    const p = new FakePlatform({
      actions: [notes],
      script: [
        [tool("t1", "notes__create__v1", {}), { type: "done", stopReason: "tool_use", usage: { inputTokens: 500, outputTokens: 40, cachedInputTokens: 0, cacheWriteInputTokens: 480, reasoningTokens: 20 } }],
        [text("ok"), { type: "done", stopReason: "end_turn", usage: { inputTokens: 560, outputTokens: 10, cachedInputTokens: 480, reasoningTokens: 5 } }],
      ],
    });
    const r = await runTurn(p, { text: "go", options: opts({ thinking: "on" }) });
    expect(r.run.tokens).toEqual({ inputTokens: 1060, outputTokens: 50, cachedInputTokens: 480, cacheWriteInputTokens: 480, reasoningTokens: 25 });
    expect(r.run.steps.filter((s) => s.kind === "model").map((s) => s.tokens?.cachedInputTokens)).toEqual([undefined, 480]);
  });

  it("leaves a cache key out when the conversation id is not a plain token", async () => {
    const p = new FakePlatform({ script: [[text("a"), done()]] });
    await runTurn(p, { text: "q", conversationId: "has spaces and a very long name ".repeat(4), options: opts() });
    expect(p.requests[0].promptCacheKey).toBeUndefined();
  });
});

describe("settings", () => {
  it("reads the thinking default, budget and switches with safe fallbacks", () => {
    expect(readSettings({})).toMatchObject({ thinking: "off", tokenBudget: 1_000_000, memory: true, rememberTasks: true, autoCompact: true, mode: "ask", maxSteps: 25 });
    expect(readSettings({ defaultThinking: "hard", tokenBudget: 250000, memory: false, rememberTasks: false, autoCompact: false, defaultMode: "full", maxSteps: "40" })).toMatchObject({ thinking: "hard", tokenBudget: 250000, memory: false, rememberTasks: false, autoCompact: false, mode: "full", maxSteps: 40 });
    expect(readSettings({ defaultThinking: "extreme", tokenBudget: "lots", maxSteps: -3 })).toMatchObject({ thinking: "off", tokenBudget: 1_000_000, maxSteps: 25 });
    expect(readSettings({ tokenBudget: 0 }).tokenBudget).toBe(0);
    expect(readSettings({ tokenBudget: -5 }).tokenBudget).toBe(0);
    expect(readSettings(undefined).mode).toBe("ask");
  });
});

describe("the composer", () => {
  it("starts from the saved default, the picker changes it, and the request follows", async () => {
    const reqs: any[] = [];
    const data = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: { defaultThinking: "on", tokenBudget: 5000 }, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "m1", provider: "p", default: true, contextWindow: 100_000 }] },
      cap: async (c: string, op: string) => (c === "storage.kv" && op === "compareExchange" ? Promise.reject(Object.assign(new Error("No such operation."), { code: "not_found" })) : c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
      capStream: async function* (_c: string, _o: string, req: unknown) {
        reqs.push(structuredClone(req));
        yield { type: "thinking", text: "hm" };
        yield { type: "text", text: "ok" };
        yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } };
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: mini.settings, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    expect(c.state.thinking).toBe("on");
    await c.send("one");
    await c.session.idle();
    expect(reqs[0].thinking).toBe("on");
    c.setThinking("off");
    await c.send("two");
    await c.session.idle();
    expect(reqs[1].thinking).toBeUndefined();
    // the live run in the UI shows reasoning streamed as a segment too
    const run = Object.values(c.state.runs)[0];
    expect(run.segments.some((s) => s.type === "thinking")).toBe(true);
    c.dispose();
  });

  it("asks the person when a run hits its token budget, and carries on when they continue", async () => {
    let calls = 0;
    const mini = {
      context: { workspace: "w" }, settings: { tokenBudget: 100 }, on: () => () => {},
      kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async (c: string, op: string) => (c === "storage.kv" && op === "compareExchange" ? Promise.reject(Object.assign(new Error("No such operation."), { code: "not_found" })) : c === "actions.invoke" && op === "list" ? { actions: [{ id: "notes.list.v1", appId: "dev.mini.notes", title: "List", sideEffect: "none", input: { type: "object" } }] } : {}),
      capStream: async function* () {
        calls++;
        if (calls === 1) {
          yield { type: "tool_use", id: "t1", name: "notes__list__v1", input: {} };
          yield { type: "done", stopReason: "tool_use", usage: { inputTokens: 90, outputTokens: 30 } };
        } else {
          yield { type: "text", text: "Finished." };
          yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 5 } };
        }
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: { items: [] } }),
    };
    const c = new Controller(mini as never, { settings: mini.settings, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await c.send("go");
    for (let i = 0; i < 50 && !c.state.budgetAsks?.length; i++) await new Promise((r) => setTimeout(r, 5));
    const shown = c.state.budgetAsks?.[0];
    expect(shown).toMatchObject({ used: 120, limit: 100 });
    expect(c.budgetStep()).toBe(100);
    if (!shown) throw new Error("No budget question");
    c.answerBudget("continue", shown);
    await c.session.idle();
    expect(c.state.budgetAsks).toEqual([]);
    expect(Object.values(c.state.runs)[0]).toMatchObject({ status: "done" });
    c.dispose();
  });
});
