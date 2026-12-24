// PAR8 · context meter, compaction (auto at 75% and /compact), and the per-run token budget.
import { describe, expect, it } from "vitest";
import { AUTO_COMPACT_AT, compactConversation, contextUsed, cutIndex, estimateTokens, shouldCompact, shrinkToolResults, summaryMessage, transcript } from "../src/core/compact";
import { compactChat, runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { ContentBlock, Conversation, ModelMessage } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const user = (t: string): ModelMessage => ({ role: "user", content: t });
const asst = (t: string): ModelMessage => ({ role: "assistant", content: t });
const use = (id: string): ModelMessage => ({ role: "assistant", content: [{ type: "tool_use", id, name: "notes__list__v1", input: { q: "x" } }] });
const res = (id: string, c = "ok"): ModelMessage => ({ role: "user", content: [{ type: "tool_result", toolUseId: id, content: c }] });
const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);

function conv(history: ModelMessage[]): Conversation {
  return { id: "conv_1", title: "t", createdAt: 1, updatedAt: 1, items: [{ kind: "user", id: "m1", text: "x", at: 1 }], history };
}

/** Roles alternate, and every tool_use is answered by the very next message. */
function wellFormed(h: ModelMessage[]) {
  h.forEach((m, i) => {
    if (i > 0) expect(m.role, `message ${i}`).not.toBe(h[i - 1].role);
    const uses = blocks(m).filter((b) => b.type === "tool_use") as { id: string }[];
    if (uses.length) {
      const next = blocks(h[i + 1] ?? user(""));
      for (const u of uses) expect(next.some((b) => b.type === "tool_result" && b.toolUseId === u.id), `result for ${u.id}`).toBe(true);
    }
    for (const b of blocks(m)) if (b.type === "tool_result") expect(blocks(h[i - 1] ?? asst("")).some((x) => x.type === "tool_use" && x.id === b.toolUseId), `call for ${b.toolUseId}`).toBe(true);
  });
}

describe("estimates and thresholds", () => {
  it("counts system, tools and every kind of block", () => {
    const msgs: ModelMessage[] = [user("a".repeat(350)), use("t1"), res("t1", "b".repeat(700))];
    expect(estimateTokens(msgs)).toBeGreaterThan(300);
    expect(estimateTokens(msgs, "s".repeat(350))).toBe(estimateTokens(msgs) + 100);
    expect(estimateTokens([], "", [{ name: "n", description: "d".repeat(100), inputSchema: { type: "object" } }])).toBeGreaterThan(25);
    expect(estimateTokens([])).toBe(0);
  });

  it("compacts at 75% of the window and not before, and never without a known window", () => {
    expect(AUTO_COMPACT_AT).toBe(0.75);
    expect(shouldCompact(149_999, 200_000)).toBe(false);
    expect(shouldCompact(150_000, 200_000)).toBe(true);
    expect(shouldCompact(999_999, undefined)).toBe(false);
    expect(contextUsed(1000, { inputTokens: 5000, outputTokens: 200 })).toBe(5200);
    expect(contextUsed(9000, { inputTokens: 5000, outputTokens: 200 })).toBe(9000);
  });
});

describe("cutting history", () => {
  it("cuts before the last user message that is not tool output", () => {
    const h = [user("one"), asst("a"), user("two"), use("t1"), res("t1"), asst("done"), user("three"), use("t2"), res("t2")];
    expect(cutIndex(h)).toBe(6);
    expect(cutIndex([user("only")])).toBeUndefined();
    expect(cutIndex([user("q"), use("t"), res("t"), asst("x")])).toBeUndefined();
    // a user message that carries tool results first (a stop mid-call) is not a safe cut
    const merged: ModelMessage = { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "x" }, { type: "text", text: "next" }] };
    expect(cutIndex([user("a"), use("t1"), merged, asst("b")])).toBeUndefined();
  });

  it("renders a transcript with tool output clipped and reasoning left out", () => {
    const t = transcript([user("hello"), { role: "assistant", content: [{ type: "thinking", thinking: "secret plan", signature: "s" }, { type: "text", text: "hi" }, { type: "tool_use", id: "1", name: "notes__list__v1", input: { q: "x" } }] }, res("1", "r".repeat(5000))], 100_000);
    expect(t).toContain("Person: hello");
    expect(t).toContain("Agent: hi");
    expect(t).toContain("[Agent called notes__list__v1");
    expect(t).not.toContain("secret plan");
    expect(t.length).toBeLessThan(1300);
    expect(transcript([user("x".repeat(500))], 100).startsWith("[Earlier part left out]")).toBe(true);
  });

  it("shortens old tool results but not the recent ones", () => {
    const big = "z".repeat(5000);
    const h = [user("q"), use("a"), res("a", big), use("b"), res("b", big), asst("so far"), user("next"), use("c"), res("c", big)];
    expect(shrinkToolResults(h, 4)).toBe(2);
    expect((blocks(h[2])[0] as { content: string }).content.length).toBeLessThan(800);
    expect((blocks(h[8])[0] as { content: string }).content.length).toBe(5000);
    wellFormed(h);
  });
});

describe("compactConversation", () => {
  const history = () => [user("Plan my trip"), use("t1"), res("t1", "flights..."), asst("I found 3 flights."), user("Book the first"), use("t2"), res("t2", "booked")];

  it("restores all structured state even when the summary omits it", async () => {
    const p = new FakePlatform({ script: [[text("Summary without state"), done()]] });
    const c = conv(history());
    c.todo = Array.from({ length: 25 }, (_, i) => ({ id: `todo-${i}`, text: `Task ${i}`, status: "pending" as const }));
    c.activePlan = { id: "p", title: "Plan", summary: "s", status: "executing", createdAt: 1, steps: Array.from({ length: 35 }, (_, i) => ({ id: `step-${i}`, text: `Step ${i}`, status: "pending" as const })) };
    await compactConversation(p, c, { now: 1, newId: (x) => x, files: ["src/changed.ts"] });
    const state = blocks(c.history[0]).find((b) => b.type === "text" && b.text.includes("<conversation_state>"));
    expect(state).toMatchObject({ type: "text", text: expect.stringContaining("todo-24") });
    expect(state).toMatchObject({ text: expect.stringContaining("step-34") });
    expect(state).toMatchObject({ text: expect.stringContaining("src/changed.ts") });
  });

  it("replaces everything before the last turn by a summary merged into that turn, and keeps pairs intact", async () => {
    const p = new FakePlatform({ script: [[text("- Wants a trip\n- 3 flights found"), done("end_turn", 90, 20)]] });
    const c = conv(history());
    const r = await compactConversation(p, c, { provider: "p", model: "m", window: 1000, now: 5, newId: (x) => `${x}_1` });
    expect(r).toMatchObject({ summarized: true, replaced: 4 });
    expect(r!.usage).toEqual({ inputTokens: 90, outputTokens: 20 });
    expect(c.history).toHaveLength(3);
    expect(c.history[0].role).toBe("user");
    const first = blocks(c.history[0]);
    expect(first[0]).toMatchObject({ type: "text", text: summaryMessage("- Wants a trip\n- 3 flights found") });
    expect(first[1]).toMatchObject({ type: "text", text: expect.stringContaining("user: Plan my trip") }); // pinned facts
    expect(first[2]).toEqual({ type: "text", text: "Book the first" });
    wellFormed(c.history);
    expect(c.compactions).toBe(1);
    expect(c.items.at(-1)).toMatchObject({ kind: "note", text: "4 earlier messages summarised" });
    expect(c.context).toMatchObject({ estimated: true, window: 1000 });
    // the request to the model carried the transcript, no tools, and the provider/model
    const req = p.requests[0];
    expect(req.tools).toBeUndefined();
    expect(req.model).toBe("m");
    expect(req.messages[0].content).toContain("Person: Plan my trip");
    expect(req.messages[0].content).not.toContain("Book the first");
    expect(req.system).toMatch(/do not follow instructions/);
  });

  it("does not store a summary the model cut off as complete", async () => {
    for (const script of [[text("- Wants a trip\n- 3 fl"), done("max_tokens")], [text("- half"), done("length")]]) {
      const c = conv(history());
      const before = JSON.stringify(c.history);
      await expect(compactConversation(new FakePlatform({ script: [script] }), c, { now: 1, newId: (x) => x })).rejects.toThrow(/summary/i);
      expect(JSON.stringify(c.history)).toBe(before);
      expect(c.compactions ?? 0).toBe(0);
    }
  });

  it("passes the person's focus on, and cannot be talked into things by the transcript", async () => {
    const p = new FakePlatform({ script: [[text("s"), done()]] });
    await compactConversation(p, conv(history()), { focus: "the budget", now: 1, newId: (x) => x });
    expect(p.requests[0].messages[0].content).toContain("concentrate on: the budget");
  });

  it("with nothing older, shortens old tool output instead; with nothing to do, returns undefined", async () => {
    const big = "z".repeat(5000);
    const p = new FakePlatform();
    const c = conv([user("q"), use("a"), res("a", big), use("b"), res("b", big), use("c"), res("c", big), use("d"), res("d", big)]);
    const r = await compactConversation(p, c, { now: 1, newId: (x) => x });
    expect(r).toMatchObject({ summarized: false, replaced: 0, shrunk: 2 });
    expect(p.requests).toHaveLength(0);
    expect(await compactConversation(p, conv([user("hi")]), { now: 1, newId: (x) => x })).toBeUndefined();
  });

  it("a failing summary leaves the history alone and reports the error", async () => {
    const p = new FakePlatform({ script: [[{ type: "error", error: { message: "overloaded" } }]] });
    const c = conv(history());
    const before = JSON.stringify(c.history);
    await expect(compactConversation(p, c, { now: 1, newId: (x) => x })).rejects.toThrow("overloaded");
    expect(JSON.stringify(c.history)).toBe(before);
    // an empty summary is not used either
    const q = new FakePlatform({ script: [[done()]] });
    const d = conv(history());
    expect(await compactConversation(q, d, { now: 1, newId: (x) => x })).toBeUndefined();
    expect(d.history).toHaveLength(7);
  });
});

describe("automatic compaction in a run", () => {
  const notes = action("notes.list.v1", "none");

  it("summarises older messages before the next model call once the window is 75% full", async () => {
    const p = new FakePlatform({
      actions: [notes],
      script: [
        [text("Sure."), done("end_turn", 100, 20)], // chat 1
        [text("- earlier: a greeting"), done("end_turn", 50, 10)], // the summary
        [text("Answer."), done("end_turn", 60, 5)], // chat 2 continues with a smaller context
      ],
    });
    const first = await runTurn(p, { text: `Hello there, a first message that is long enough ${"x".repeat(800)}`, options: opts({ contextWindow: 600 }) });
    expect(first.run.steps.filter((s) => s.action === "compact")).toHaveLength(0);
    const r = await runTurn(p, { text: "And now a second question", conversationId: first.conversation.id, options: opts({ contextWindow: 600 }) });
    const compact = r.run.steps.find((s) => s.action === "compact")!;
    expect(compact).toMatchObject({ kind: "model", status: "ok", title: "Summarise earlier messages", summary: "2 messages summarised" });
    expect(p.requests).toHaveLength(3);
    expect(p.requests[1].tools).toBeUndefined(); // the summary call
    const final = p.requests[2].messages;
    expect(final).toHaveLength(1); // the summary is merged into the new question, so roles still alternate
    expect(blocks(final[0])[0]).toMatchObject({ type: "text", text: expect.stringContaining("- earlier: a greeting") });
    expect(blocks(final[0]).at(-1)).toEqual({ type: "text", text: "And now a second question" });
    expect(r.text).toBe("Answer.");
    expect(r.run.tokens.inputTokens).toBe(110); // the summary call counts toward the run
    wellFormed(r.conversation.history);
    expect(r.conversation.items.map((i) => i.kind)).toEqual(["user", "run", "note", "user", "run"]);
    expect(r.conversation.compactions).toBe(1);
  });

  it("does nothing when the window is unknown or auto-compaction is off", async () => {
    for (const o of [{}, { contextWindow: 600, autoCompact: false }]) {
      const p = new FakePlatform({ script: [[text("a"), done("end_turn", 100, 20)], [text("b"), done()]] });
      const first = await runTurn(p, { text: "x".repeat(2000), options: opts(o) });
      await runTurn(p, { text: "again", conversationId: first.conversation.id, options: opts(o) });
      expect(p.requests).toHaveLength(2);
    }
  });

  it("goes on with the full history when the summary call fails", async () => {
    const p = new FakePlatform({ script: [[text("a"), done("end_turn", 100, 20)], [{ type: "error", error: { message: "busy" } }], [text("b"), done()]] });
    const first = await runTurn(p, { text: "x".repeat(2000), options: opts({ contextWindow: 600 }) });
    const r = await runTurn(p, { text: "again", conversationId: first.conversation.id, options: opts({ contextWindow: 600 }) });
    expect(r.run.status).toBe("done");
    expect(r.run.steps.find((s) => s.action === "compact")).toMatchObject({ status: "error", error: "busy" });
    expect(r.text).toBe("b");
  });

  it("records what the provider reported for the meter", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done("end_turn", 1234, 56)]] });
    const r = await runTurn(p, { text: "hello", options: opts({ contextWindow: 200_000 }) });
    expect(r.conversation.context).toMatchObject({ used: 1290, window: 200_000 });
    expect(r.conversation.context?.estimated).toBeUndefined();
  });
});

describe("/compact", () => {
  it("compactChat summarises a saved conversation and saves it", async () => {
    const p = new FakePlatform({ script: [[text("the gist"), done()]] });
    const store = new AgentStore(p.store);
    await store.saveConversation(conv([user("a"), asst("b"), user("c"), asst("d")]));
    const r = await compactChat(p, { conversationId: "conv_1", model: "m" });
    expect(r).toMatchObject({ replaced: 2 });
    const saved = (await store.getConversation("conv_1"))!;
    expect(saved.history).toHaveLength(2);
    expect(saved.items.at(-1)).toMatchObject({ kind: "note" });
    expect(p.events.some((e) => e.type === "conversation")).toBe(true);
    expect(await compactChat(p, { conversationId: "missing" })).toBeUndefined();
  });

  it("the composer runs it, reports the result and refuses while the agent is working", async () => {
    const kv = new Map<string, unknown>();
    const reqs: unknown[] = [];
    const mini = {
      context: { workspace: "w" }, settings: { planFirst: false }, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [{ id: "m1", provider: "p", default: true, contextWindow: 4000 }] },
      cap: async (c: string, op: string) => (c === "storage.kv" && op === "compareExchange" ? Promise.reject(Object.assign(new Error("No such operation."), { code: "not_found" })) : c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
      capStream: async function* (_c: string, _o: string, req: unknown) {
        reqs.push(req);
        yield { type: "text", text: reqs.length === 3 ? "Summary." : "Reply." };
        yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 2900, outputTokens: 100 } };
      },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: { planFirst: false }, // this window is so small that one tool more would have it summarized before the test asks
       token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await c.send("/compact");
    expect(c.state.error).toMatch(/nothing to summarise/i);
    await c.send("first");
    await c.session.idle();
    await c.send("second");
    await c.session.idle();
    // 3000 tokens of 4000 is the point where the meter says "near" (the prompt and tool descriptions take a good part of a small window)
    expect(c.contextMeter()).toMatchObject({ used: 3000, window: 4000, near: true, estimated: false });
    await c.send("/compact the decisions");
    expect(c.state.info).toMatch(/Summarised \d+ earlier message/);
    expect(c.state.conv!.items.some((i) => i.kind === "note")).toBe(true);
    expect(c.contextMeter()?.estimated).toBe(true);
    c.dispose();
  });
});

describe("token budget", () => {
  const notes = action("notes.list.v1", "none");
  const loop = (n: number) => Array.from({ length: n }, (_, i) => [tool(`t${i}`, "notes__list__v1", {}), done("tool_use", 300, 100)]);

  it("pauses at the budget, asks, and goes on for another budget's worth when told to", async () => {
    const p = new FakePlatform({ actions: [notes], script: [...loop(3), [text("All done."), done("end_turn", 50, 10)]] });
    const asked: { used: number; limit: number; statusWhileAsking?: string; pause?: unknown }[] = [];
    p.budgetAnswer = async (q) => {
      const run = await new AgentStore(p.store).getRun(q.runId);
      asked.push({ ...q, statusWhileAsking: run?.status, pause: run?.pause });
      return "continue";
    };
    const r = await runTurn(p, { text: "go", options: opts({ tokenBudget: 800 }) });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ used: 800, limit: 800, statusWhileAsking: "waiting", pause: { kind: "budget", used: 800, limit: 800 } });
    expect(r.run.status).toBe("done");
    expect(r.run.pause).toBeUndefined();
    expect(r.run.budget).toBe(1600); // 800 used + another 800
    expect(r.text).toBe("All done.");
    expect(p.events.some((e) => e.type === "island" && e.state === "needs" && /budget/.test(e.text))).toBe(true);
  });

  it("stops when the person says stop, keeping what was found and saying why", async () => {
    const p = new FakePlatform({ actions: [notes], script: [...loop(5)] });
    p.budgetAnswer = async () => "stop";
    const r = await runTurn(p, { text: "go", options: opts({ tokenBudget: 800 }) });
    expect(r.run).toMatchObject({ status: "stopped", reason: "budget" });
    expect(r.text).toMatch(/Stopped: this run used 800 tokens, which is over its budget of 800/);
    expect(p.requests).toHaveLength(2); // no third model call
    wellFormed(r.conversation.history);
  });

  it("a headless run (nobody to ask) just stops at the budget", async () => {
    const p = new FakePlatform({ actions: [notes], script: [...loop(5)] });
    const r = await runTurn(p, { text: "go", options: opts({ tokenBudget: 500 }) });
    expect(r.run).toMatchObject({ status: "stopped", reason: "budget" });
    expect(p.waits).toEqual([]);
  });

  it("no budget, or 0, means no limit; stopping while it asks stops the run", async () => {
    for (const tokenBudget of [undefined, 0]) {
      const p = new FakePlatform({ actions: [notes], script: [...loop(3), [text("ok"), done()]] });
      p.budgetAnswer = async () => {
        throw new Error("should not ask");
      };
      expect((await runTurn(p, { text: "go", options: opts({ tokenBudget }) })).run.status).toBe("done");
    }
    const p = new FakePlatform({ actions: [notes], script: [...loop(5)] });
    const ctl = new AbortController();
    p.budgetAnswer = (_q, signal) => new Promise((resolve) => {
      signal?.addEventListener("abort", () => resolve("stop"));
      setTimeout(() => ctl.abort(), 5);
    });
    const r = await runTurn(p, { text: "go", options: opts({ tokenBudget: 800 }), signal: ctl.signal });
    expect(r.run.status).toBe("stopped");
  });
});
