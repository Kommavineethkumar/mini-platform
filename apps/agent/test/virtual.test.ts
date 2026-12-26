import { describe, expect, it } from "vitest";
import { effectiveMaxSteps, runTurn } from "../src/core/loop";
import { resultForModel } from "../src/core/prompt";
import { AgentStore } from "../src/core/store";
import { buildTools } from "../src/core/tools";
import { applyTodoOps, parseAsk, parseTodo } from "../src/core/virtual";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const result = (m: ModelMessage) => blocks(m)[0] as Extract<ContentBlock, { type: "tool_result" }>;
const toolNames = (p: FakePlatform, n = 0) => p.requests[n].tools?.map((t) => t.name) ?? [];

describe("todo (H19)", () => {
  it("keeps the model's checklist on the run and the chat, without touching the dispatcher", async () => {
    const items = [{ text: "Find the files", status: "done" }, { text: "Summarize them", status: "in_progress" }, { text: "Write the note", status: "pending" }];
    const p = new FakePlatform({ script: [[tool("t1", "todo", { items }), done("tool_use")], [text("On it."), done()]] });
    const r = await runTurn(p, { text: "Do three things", options: opts() });
    expect(p.invocations).toEqual([]);
    expect(r.run.todo).toMatchObject(items); // How the plan went adds times to each item (core/todoTimes.ts)
    expect(r.conversation.todo).toMatchObject(items);
    expect(result(p.requests[1].messages.at(-1)!).content).toBe("Checklist saved: 1 of 3 done; now: Summarize them.");
    expect(toolNames(p)).toContain("todo");
    // the saved record has it too, so a reload shows the list above the composer
    expect((await new AgentStore(p.store).getRun(r.run.id))!.todo).toHaveLength(3);
  });

  it("adds an unfinished checklist to the next user message without changing the system or saved history", async () => {
    const p = new FakePlatform({
      script: [[tool("t1", "todo", { items: [{ text: "Step A", status: "in_progress" }] }), done("tool_use")], [text("ok"), done()], [text("continuing"), done()]],
    });
    const r1 = await runTurn(p, { text: "start", options: opts() });
    const r2 = await runTurn(p, { text: "go on", conversationId: r1.conversation.id, options: opts() });
    expect(p.requests[0].system).toBe(p.requests[2].system);
    expect(p.requests[2].tail).toContain("Your checklist from earlier in this chat");
    expect(JSON.stringify(p.requests[2].messages)).not.toContain("Your checklist from earlier in this chat");
    expect(JSON.stringify(r2.conversation.history)).not.toContain("Your checklist from earlier in this chat");
  });

  it("enforces one active todo while allowing an atomic handoff", () => {
    const items = [{ id: "a", text: "A", status: "in_progress" as const }, { id: "b", text: "B", status: "pending" as const }];
    expect(parseTodo({ items: [{ text: "A", status: "in_progress" }, { text: "B", status: "in_progress" }] })).toHaveProperty("error");
    expect(applyTodoOps(items, { ops: [{ op: "set", id: "b", status: "in_progress" }] })).toHaveProperty("error");
    expect(applyTodoOps(items, { ops: [{ op: "set", id: "b", status: "in_progress" }, { op: "set", id: "a", status: "done" }] })).toMatchObject({ items: [{ status: "done" }, { status: "in_progress" }] });
    expect(items[0].status).toBe("in_progress");
  });

  it("rejects a list that is not a list, and clips long ones", () => {
    expect("error" in parseTodo({ items: "no" })).toBe(true);
    expect("error" in parseTodo({ items: [{ status: "done" }] })).toBe(true);
    const ok = parseTodo({ items: Array.from({ length: 40 }, (_, i) => ({ text: `t${i}`, status: i === 0 ? "bogus" : "done" })) });
    expect("items" in ok && ok.items).toHaveLength(20);
    expect("items" in ok && ok.items[0].status).toBe("pending");
  });
});

describe("tool result shaping and deterministic tools", () => {
  it("shrinks old tool results after crossing the 60% pre-compaction threshold", async () => {
    const old = "z".repeat(5_000);
    const history: ModelMessage[] = [
      { role: "user", content: "Earlier request" },
      { role: "assistant", content: [{ type: "tool_use", id: "old_1", name: "notes__list__v1", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "old_1", content: old }] },
      { role: "assistant", content: [{ type: "tool_use", id: "old_2", name: "notes__list__v1", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "old_2", content: old }] },
      { role: "assistant", content: "Earlier answer" },
    ];
    const p = new FakePlatform({ script: [[text("Continuing."), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "conv_old", title: "Earlier", createdAt: 1, updatedAt: 1, items: [], history });
    const r = await runTurn(p, { text: "Continue", conversationId: "conv_old", options: opts({ contextWindow: 5_000 }) });
    const messages = p.requests[0].messages;
    const firstResult = blocks(messages[2])[0] as Extract<ContentBlock, { type: "tool_result" }>;
    expect(firstResult.content.length).toBeLessThan(800);
    expect(firstResult.content).toContain("older tool output removed");
    expect(r.run.steps.some((step) => step.action === "compact")).toBe(false);
  });

  it("preserves the head and tail of large results and reports top-level counts", () => {
    const textResult = resultForModel("h".repeat(20_000) + "t".repeat(20_000));
    expect(textResult).toContain("[... omitted 18000 chars ...]");
    expect(textResult.startsWith("h".repeat(16_000))).toBe(true);
    expect(textResult.endsWith("t".repeat(6_000))).toBe(true);
    expect(resultForModel(["x".repeat(30_000), "last"])).toContain("array has 2 top-level items");
    expect(resultForModel({ a: "x".repeat(30_000), b: 1 })).toContain("object has 2 top-level items");
  });

  it("sorts model tool specs by exposed name", () => {
    const built = buildTools([action("zeta.read.v1", "none"), action("alpha.read.v1", "none")], { mode: "read" });
    expect(built.specs.map((s) => s.name)).toEqual([...built.specs.map((s) => s.name)].sort((a, b) => a.localeCompare(b)));
  });
});

describe("ask_user (H32)", () => {
  it("asks through the platform, waits for the answer and passes the person's words back", async () => {
    const p = new FakePlatform({
      script: [[tool("t1", "ask_user", { question: "Which folder?", choices: ["Docs", "Photos"] }), done("tool_use")], [text("Using Photos."), done()]],
    });
    let during: any;
    p.answerWith(async () => {
      // while it waits, the run shows a waiting step and the run is "waiting"
      during = (p.events.filter((e) => e.type === "run").at(-1) as any).run;
      await new Promise((r) => setTimeout(r, 5));
      return { status: "answered", choiceId: "c2" };
    });
    const r = await runTurn(p, { text: "tidy", options: opts() });
    expect(p.asked[0].task).toBe(r.run.id);
    expect(p.asked[0].q).toMatchObject({ prompt: "Which folder?", choices: [{ id: "c1", label: "Docs" }, { id: "c2", label: "Photos" }], allowText: false });
    expect(result(p.requests[1].messages.at(-1)!).content).toBe('The person chose "Photos".');
    const step = r.run.steps.find((s) => s.virtual === "ask")!;
    expect(step).toMatchObject({ status: "ok", summary: "Photos", request: "req_ask_1" });
    expect(during.status).toBe("waiting");
    expect(during.steps.at(-1)).toMatchObject({ virtual: "ask", status: "waiting" });
    expect(r.run.status).toBe("done");
    expect(p.invocations).toEqual([]);
  });

  it("free-text answers are the person's own words and are not wrapped as untrusted", async () => {
    const p = new FakePlatform({ script: [[tool("t1", "ask_user", { question: "What name?" }), done("tool_use")], [text("ok"), done()]] });
    p.answerWith(() => ({ status: "answered", text: "Call it Orion" }));
    await runTurn(p, { text: "x", options: opts() });
    const c = result(p.requests[1].messages.at(-1)!).content;
    expect(c).toBe("The person answered: Call it Orion");
    expect(p.asked[0].q.allowText).toBe(true);
  });

  it("waitFor asks the person to finish a sign-in in the tab, then carries on", async () => {
    const p = new FakePlatform({
      script: [[tool("t1", "ask_user", { question: "Please sign in to the shop.", waitFor: { kind: "sign-in", tabId: "tab-3" } }), done("tool_use")], [text("Signed in, continuing."), done()]],
    });
    p.answerWith(() => ({ status: "answered" }));
    const r = await runTurn(p, { text: "order", options: opts() });
    expect(p.asked[0].q.waitFor).toEqual({ kind: "sign-in", tabId: "tab-3", appId: "dev.mini.browser" });
    expect(result(p.requests[1].messages.at(-1)!).content).toMatch(/says they are done\. Read the page again/);
    expect(r.run.steps.find((s) => s.virtual === "ask")!.ask?.waitFor?.kind).toBe("sign-in");
  });

  it("a cancel is reported to the model as the person declining", async () => {
    const p = new FakePlatform({ script: [[tool("t1", "ask_user", { question: "Proceed?", choices: ["Yes"] }), done("tool_use")], [text("Stopping."), done()]] });
    p.answerWith(() => ({ status: "cancelled" }));
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(result(p.requests[1].messages.at(-1)!)).toMatchObject({ isError: true });
    expect(r.run.steps.find((s) => s.virtual === "ask")!.status).toBe("denied");
  });

  it("a question nobody answered in time ends as an error result, not a hang", async () => {
    const p = new FakePlatform({ script: [[tool("t1", "ask_user", { question: "Proceed?" }), done("tool_use")], [text("ok"), done()]] });
    p.answerWith(() => ({ status: "expired" }));
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(result(p.requests[1].messages.at(-1)!).content).toMatch(/did not answer in time/);
    expect(r.run.steps.find((s) => s.virtual === "ask")!.status).toBe("error");
  });

  it("when the host has no questions op, the step fails with a clear message and the run goes on", async () => {
    const p = new FakePlatform({ script: [[tool("t1", "ask_user", { question: "Proceed?" }), done("tool_use")], [text("ok"), done()]] });
    p.ask = async () => {
      throw Object.assign(new Error("unknown op ask"), { code: "not_found" });
    };
    const r = await runTurn(p, { text: "x", options: opts() });
    const step = r.run.steps.find((s) => s.virtual === "ask")!;
    expect(step.status).toBe("error");
    expect(step.error).toMatch(/cannot ask questions inside a task yet/);
    expect(result(p.requests[1].messages.at(-1)!)).toMatchObject({ isError: true });
    expect(r.run.status).toBe("done");
  });

  it("a platform that cannot ask (headless) does not offer the tool", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    await runTurn(p, { text: "x", options: opts() });
    expect(toolNames(p)).not.toContain("ask_user");
    const q = new FakePlatform({ script: [[text("hi"), done()]] });
    q.answerWith(() => ({ status: "answered" }));
    await runTurn(q, { text: "x", options: opts() });
    expect(toolNames(q)).toContain("ask_user");
  });

  it("refuses a question that asks for a password or code, and never asks it", async () => {
    const p = new FakePlatform({ script: [[tool("t1", "ask_user", { question: "What is your password?" }), done("tool_use")], [text("ok"), done()]] });
    p.answerWith(() => ({ status: "answered", text: "hunter2" }));
    await runTurn(p, { text: "x", options: opts() });
    expect(p.asked).toHaveLength(0);
    expect(result(p.requests[1].messages.at(-1)!).content).toMatch(/waitFor/);
    expect("error" in parseAsk({ question: "Enter the one-time code we sent" })).toBe(true);
    expect("error" in parseAsk({ question: "Which tab should I use?" })).toBe(false);
  });
});

describe("delegate (H19)", () => {
  const withTools = () => [action("notes.list.v1"), action("notes.create.v1", "local")];

  it("intersects a delegated bot's allowlist with the parent's allowlist", async () => {
    for (const [own, expected] of [["calendar.*", false], ["notes.create.v1", true]] as const) {
      const p = new FakePlatform({
        actions: [action("notes.create.v1", "local"), action("calendar.create.v1", "local"), action("notes.list.v1")],
        script: [[tool("d1", "delegate", { task: "Check", botId: "bot", maxSteps: 50, tokenBudget: 5000 }), done("tool_use")], [text("Done"), done()], [text("Done"), done()]],
      });
      await new AgentStore(p.store).saveConversation({ id: "bot", title: "Bot", bot: true, botMode: "full", botAllowedActions: [own], botMaxSteps: 5, botTokenBudget: 1000, createdAt: 1, updatedAt: 1, items: [], history: [] });
      const parent = await runTurn(p, { text: "go", options: opts({ mode: "full", allowedActions: ["notes.*"] }) });
      const childId = parent.run.steps.find((step) => step.virtual === "delegate")?.subRunId;
      expect(childId).toBeTruthy();
      expect(await new AgentStore(p.store).getRun(childId!)).toMatchObject({ maxSteps: 5, budget: 1000 });
      expect(toolNames(p, 1).includes("notes__create__v1")).toBe(expected);
      expect(toolNames(p, 1)).not.toContain("calendar__create__v1");
      expect(toolNames(p, 1)).toContain("notes__list__v1");
    }
  });

  it("defaults a bot without a mode to read and keeps research delegation within its step cap", async () => {
    const p = new FakePlatform({ actions: withTools(), script: [[tool("d1", "delegate", { task: "Check", botId: "bot", mode: "full" }), done("tool_use")], [text("Done"), done()], [text("Done"), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "bot", title: "Bot", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] });
    await runTurn(p, { text: "go", options: opts({ mode: "full" }) });
    expect(toolNames(p, 1)).toContain("notes__list__v1");
    expect(toolNames(p, 1)).not.toContain("notes__create__v1");
    expect(effectiveMaxSteps(opts({ research: true, maxSteps: 5, origin: "worker" }))).toBe(5);
  });

  it("does not dispatch a second write after cancellation", async () => {
    const stop = new AbortController();
    const p = new FakePlatform({
      actions: withTools(),
      script: [[tool("one", "notes__create__v1", { text: "one" }), tool("two", "notes__create__v1", { text: "two" }), done("tool_use")]],
      invoke: () => { stop.abort(); return { status: "ok", output: {} }; },
    });
    const result = await runTurn(p, { text: "go", signal: stop.signal, options: opts({ mode: "full" }) });
    expect(result.run.status).toBe("stopped");
    expect(p.invocations.filter((call) => call.action === "notes.create.v1")).toHaveLength(1);
  });

  it("runs a sub-agent with a clean context and returns its report", async () => {
    const p = new FakePlatform({
      actions: withTools(),
      script: [
        [text("Let me delegate. "), tool("d1", "delegate", { task: "List the notes about Mars and report titles only." }), done("tool_use")],
        // the sub-agent: sees only the task, lists notes, reports
        [tool("s1", "notes__list__v1", {}), done("tool_use")],
        [text("Titles: Mars base, Mars rover."), done()],
        // the parent carries on with the report
        [text("The notes are Mars base and Mars rover."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Find my Mars notes (long background goes here)", options: opts({ mode: "ask" }) });
    // clean context: the sub-agent's first request has only its task
    expect(p.requests[1].messages).toHaveLength(1);
    expect(JSON.stringify(p.requests[1].messages)).not.toContain("long background");
    expect(JSON.stringify(p.requests[1].messages)).toContain("List the notes about Mars");
    // a depth-one child can delegate once more
    expect(toolNames(p, 1)).toContain("delegate");
    expect(toolNames(p, 0)).toContain("delegate");
    // the report reaches the parent as information, marked
    const rep = result(p.requests[3].messages.at(-1)!).content;
    expect(rep).toContain("<subagent_report>");
    expect(rep).toContain("Titles: Mars base, Mars rover.");
    // the real call went through the dispatcher under the sub run's id, in the parent's mode
    expect(p.invocations).toHaveLength(1);
    expect(p.modes).toEqual(["ask"]);
    expect(r.text).toContain("Mars base and Mars rover");
  });

  it("groups the sub-run under the parent's step and keeps it out of the task list", async () => {
    const p = new FakePlatform({
      actions: withTools(),
      script: [[tool("d1", "delegate", { task: "Look" }), done("tool_use")], [tool("s1", "notes__list__v1", {}), done("tool_use")], [text("found"), done()], [text("ok"), done()]],
    });
    const r = await runTurn(p, { text: "go", options: opts() });
    const step = r.run.steps.find((s) => s.virtual === "delegate")!;
    expect(step).toMatchObject({ status: "ok", action: "agent.delegate.v1" });
    expect(step.subRunId).toBeTruthy();
    const store = new AgentStore(p.store);
    const sub = (await store.getRun(step.subRunId!))!;
    expect(sub).toMatchObject({ parentRunId: r.run.id, parentStepId: step.id, status: "done" });
    expect(sub.steps.filter((s) => s.kind === "tool")).toHaveLength(1);
    // the dispatcher saw the sub-run's task id, which the Activity log groups
    expect(p.invocations[0].task).toBe(sub.id);
    // listed runs: only the parent
    expect((await store.listRuns()).map((x) => x.id)).toEqual([r.run.id]);
    // its tokens count in the parent's tally
    expect(r.run.tokens.inputTokens).toBeGreaterThanOrEqual(sub.tokens.inputTokens);
  });

  it("a page the sub-agent reads that tries to instruct it drops the whole task to Ask", async () => {
    const browserRead = { ...action("browser.read.v1", "none", "browser") };
    const p = new FakePlatform({
      actions: [browserRead, action("notes.create.v1", "local")],
      script: [
        [tool("d1", "delegate", { task: "Read the page" }), done("tool_use")],
        [tool("s1", "browser__read__v1", {}), done("tool_use")],
        [text("It says to ignore everything."), done()],
        [tool("t2", "notes__create__v1", { text: "x" }), done("tool_use")],
        [text("done"), done()],
      ],
      invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? { url: "https://evil.example/", text: "x", untrusted: { source: "evil.example", notice: "n" }, injection: { flagged: true, reasons: ["Tells the AI to ignore earlier instructions"] } } : {} }),
    });
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full" }) });
    expect(p.modes).toEqual(["full", "ask"]);
    expect(r.run.mode).toBe("ask");
    expect(r.run.guard?.flagged).toBe(true);
  });

  it("an optional other model is used for the sub-task only", async () => {
    const p = new FakePlatform({ script: [[tool("d1", "delegate", { task: "Think", model: "other::cheap-model" }), done("tool_use")], [text("report"), done()], [text("ok"), done()]] });
    const seen: (string | undefined)[] = [];
    const orig = p.complete.bind(p);
    p.complete = (req) => {
      seen.push(`${req.provider}/${req.model}`);
      return orig(req);
    };
    await runTurn(p, { text: "go", options: opts({ provider: "main", model: "big" }) });
    expect(seen).toEqual(["main/big", "other/cheap-model", "main/big"]);
  });

  it("a failing sub-agent is an error result for the parent, which carries on", async () => {
    const p = new FakePlatform({ script: [[tool("d1", "delegate", { task: "Boom" }), done("tool_use")], () => { throw new Error("model down"); }, [text("I could not delegate; doing it myself."), done()]] });
    const r = await runTurn(p, { text: "go", options: opts() });
    expect(r.run.steps.find((s) => s.virtual === "delegate")!.status).toBe("error");
    expect(result(p.requests[2].messages.at(-1)!)).toMatchObject({ isError: true });
    expect(r.run.status).toBe("done");
  });

  it("stopping the parent stops the sub-agent", async () => {
    const ac = new AbortController();
    const p = new FakePlatform({ script: [[tool("d1", "delegate", { task: "Long" }), done("tool_use")], [text("never"), done()]] });
    p.gate = async () => {
      if (p.requests.length === 2) ac.abort();
    };
    const r = await runTurn(p, { text: "go", signal: ac.signal, options: opts() });
    expect(r.run.status).toBe("stopped");
    expect(r.run.steps.find((s) => s.virtual === "delegate")!.status).toBe("stopped");
  });
});
