import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSession, runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import { SseParser, TurnAssembler } from "../src/core/stream";
import { buildTools, sanitizeToolName, unsanitizeToolName } from "../src/core/tools";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { notOwn, FakePlatform, action, done, opts, text, tool } from "./fake";

const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);

describe("runTurn", () => {
  it.each(["unchanged", "large output ".repeat(3000)])("corrects repeated successful reads once, then stops visibly (%#)", async (content) => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: () => ({ status: "ok", output: { content }, invocation: "i" }),
      script: Array.from({ length: 8 }, (_, i) => [tool(`read-${i}`, "files__read__v1", { path: "a" }), done("tool_use")]),
    });
    const r = await runTurn(p, { text: "Read a", options: opts({ maxSteps: 20 }) });
    expect(r.run).toMatchObject({ status: "stopped", reason: "no_progress" });
    expect(r.text).toContain("kept repeating successful tool calls");
    expect(p.invocations).toHaveLength(6);
    // Six calls, and one reply without tools to say where things stand.
    expect(p.requests).toHaveLength(7);
    expect(p.requests[6].tail).toContain("no tool will run any more");
    expect(p.requests[2].tail ?? "").not.toContain("You are repeating successful tool calls");
    for (const req of p.requests.slice(3, 6)) {
      expect((req.tail ?? "").split("You are repeating successful tool calls")).toHaveLength(2);
      expect(req.tail).toContain("change approach or give a final answer");
    }
  });

  it.each(["unchanged", "changed", "unrelated", "another file"])("carries a delegated stall back only for the same result (%s)", async (scenario) => {
    const read = (id: string, label: string) => [tool(id, "files__read__v1", { text: label }), done("tool_use")];
    const p = new FakePlatform({
      actions: [action("files.read.v1")],
      invoke: (_action, _input, n) => ({ status: "ok", output: scenario === "changed" && n > 6 ? "ready" : scenario === "unrelated" && n <= 2 ? "queued" : "pending" }),
      script: [
        read("a", "status"), read("b", "status"),
        [tool("child", "delegate", { task: "Monitor the status", mode: "read" }), done("tool_use")],
        ...Array.from({ length: 4 }, (_, i) => read(`poll-${i}`, scenario === "another file" ? "other" : "status")),
        [text("Still pending."), done()],
        read("again", "status"),
        [text("Ready."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Check until ready", options: opts({ maxSteps: 8 }) });
    expect(p.invocations).toHaveLength(7);
    const warning = "You are repeating successful tool calls";
    expect(p.requests[8].tail?.includes(warning) ?? false).toBe(scenario === "unchanged" || scenario === "changed");
    expect(r.run.reason).toBe(scenario === "unchanged" ? "no_progress" : "end_turn");
    if (scenario !== "unchanged") expect(p.requests[9].tail ?? "").not.toContain(warning);
  });

  it("stops a model that goes on asking for the same tools", async () => {
    const actions = Array.from({ length: 90 }, (_, i) => action(`app${i}.thing.do.v1`, { appId: `dev.x.app${i}` }));
    const p = new FakePlatform({ actions, script: Array.from({ length: 30 }, (_, i) => [tool(`same-${i}`, "find_tools", { query: "a tool that is not there" }), done("tool_use")]) });
    const r = await runTurn(p, { text: "Do it", options: opts({ maxSteps: 60 }) });
    expect(JSON.stringify(p.requests[1]?.messages)).not.toContain('"isError":true');
    expect(r.run).toMatchObject({ status: "stopped", reason: "no_progress" });
    expect(p.requests.length).toBeLessThan(10);
  });

  it("answers with text only", async () => {
    const p = new FakePlatform({ script: [[text("Hello"), text(" there."), done("end_turn", 12, 3)]] });
    const r = await runTurn(p, { text: "Say hi", options: opts() });
    expect(r.text).toBe("Hello there.");
    expect(r.run.status).toBe("done");
    expect(r.run.reason).toBe("end_turn");
    expect(r.run.tokens).toEqual({ inputTokens: 12, outputTokens: 3 });
    expect(r.conversation.title).toBe("Say hi");
    expect(r.conversation.history).toHaveLength(2);
    // streamed as deltas
    expect(p.events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta)).toEqual(["Hello", " there."]);
    // persisted for reloads
    const store = new AgentStore(p.store);
    expect((await store.getRun(r.run.id))?.status).toBe("done");
    expect((await store.listConversations())[0].id).toBe(r.conversation.id);
    expect((await store.listRuns())[0].id).toBe(r.run.id);
    // island ends in done
    const isl = p.events.filter((e) => e.type === "island");
    expect(isl[isl.length - 1]).toMatchObject({ state: "done" });
  });

  it("calls a tool, feeds the result back, and answers", async () => {
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("agent.ask.v1", "local", "agent")],
      script: [
        [text("Creating it."), tool("tu1", "notes__create__v1", { text: "buy milk" }), done("tool_use")],
        (req) => {
          const last = req.messages[req.messages.length - 1];
          const res = blocks(last)[0] as Extract<ContentBlock, { type: "tool_result" }>;
          expect(res.toolUseId).toBe("tu1");
          expect(JSON.parse(res.content as string)).toEqual({ id: "n_1" });
          return [text("Done: note n_1."), done()];
        },
      ],
      invoke: () => ({ status: "ok", output: { id: "n_1" }, invocation: "inv_1" }),
    });
    const r = await runTurn(p, { text: "Note: buy milk", options: opts() });
    expect(p.invocations).toEqual([{ action: "notes.create.v1", input: { text: "buy milk" }, task: r.run.id }]);
    // the agent's own actions are never offered
    expect(p.requests[0].tools!.map((t) => t.name).filter(notOwn)).toEqual(["notes__create__v1"]);
    const tools = r.run.steps.filter((s) => s.kind === "tool");
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ action: "notes.create.v1", status: "ok", summary: "id n_1" });
    expect(r.run.segments.map((s) => s.type)).toEqual(["text", "step", "text"]);
    expect(r.text).toBe("Creating it.\n\nDone: note n_1.");
    expect(r.run.status).toBe("done");
  });

  it("waits on a pending request, then continues when allowed", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [[tool("tu1", "mail__send__v1", { text: "hi" }), done("tool_use")], [text("Sent."), done()]],
      invoke: (_a, _i, n) => (n === 1 ? { status: "pending", request: "req_1", expiresAt: 9e12, invocation: "inv_1" } : { status: "ok", output: "unused", invocation: "x" }),
    });
    let waited = 0;
    p.waitImpl = () => (++waited === 1 ? { status: "pending" } : { status: "allowed", decision: "allow_task", result: { status: "ok", output: { sent: true }, invocation: "inv_1" } });
    const r = await runTurn(p, { text: "Send it", options: opts({ mode: "ask" }) });
    expect(p.waits).toEqual(["req_1", "req_1"]);
    expect(p.invocations).toHaveLength(1); // result came with the decision; no re-invoke
    expect(r.run.status).toBe("done");
    expect(r.run.grantsUsed).toEqual(["mail.send.v1"]);
    const st = r.run.steps.find((s) => s.kind === "tool")!;
    expect(st).toMatchObject({ status: "ok", request: "req_1" });
    // The wait did not say who decided, so the step names nobody.
    expect(st.resolvedBy).toBeUndefined();
    // a waiting snapshot was emitted with the island in "needs"
    expect(p.events.some((e) => e.type === "run" && e.run.status === "waiting")).toBe(true);
    expect(p.events.some((e) => e.type === "island" && e.state === "needs")).toBe(true);
  });

  it("re-invokes after an allow when the host does not return the result", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [[tool("tu1", "mail__send__v1", {}), done("tool_use")], [text("ok"), done()]],
      invoke: (_a, _i, n) => (n === 1 ? { status: "pending", request: "req_1", expiresAt: 9e12, invocation: "inv_1" } : { status: "ok", output: { sent: true }, invocation: "inv_2" }),
    });
    const r = await runTurn(p, { text: "Send", options: opts() });
    expect(p.invocations).toHaveLength(2);
    expect(r.run.steps.find((s) => s.kind === "tool")!.status).toBe("ok");
  });

  it("feeds a denial back to the model as an error and continues", async () => {
    const p = new FakePlatform({
      actions: [action("files.remove.v1", "destructive")],
      script: [
        [tool("tu1", "files__remove__v1", { text: "/x" }), done("tool_use")],
        (req) => {
          const res = blocks(req.messages[req.messages.length - 1])[0] as Extract<ContentBlock, { type: "tool_result" }>;
          expect(res.isError).toBe(true);
          expect(res.content).toMatch(/denied_by_rule/);
          return [text("I could not delete it."), done()];
        },
      ],
      invoke: () => ({ status: "denied", error: { code: "denied_by_rule", message: "Agents may not delete files." }, invocation: "inv" }),
    });
    const r = await runTurn(p, { text: "Delete /x", options: opts() });
    expect(r.run.status).toBe("done");
    expect(r.run.steps.find((s) => s.kind === "tool")).toMatchObject({ status: "denied", error: "Agents may not delete files." });
    expect(r.text).toBe("I could not delete it.");
  });

  it("treats a denied request as a denial", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [[tool("tu1", "mail__send__v1", {}), done("tool_use")], [text("ok"), done()]],
      invoke: () => ({ status: "pending", request: "req_9", expiresAt: 9e12, invocation: "inv" }),
    });
    p.waitImpl = () => ({ status: "denied" });
    const r = await runTurn(p, { text: "Send", options: opts() });
    const res = blocks(p.requests[1].messages[p.requests[1].messages.length - 1])[0] as Extract<ContentBlock, { type: "tool_result" }>;
    expect(res).toMatchObject({ isError: true });
    expect(res.content).toMatch(/request_denied/);
    // The person's no stops the model retrying alone, but a later ask for the same thing is a new ask.
    expect(res.content).toMatch(/Do not retry mail\.send\.v1 on your own/);
    expect(res.content).toMatch(/If the person later asks for it again, call it again and they will be asked again/);
    expect(r.run.grantsUsed).toEqual([]);
  });

  it("records who settled a request the run waited on, as the host's record names them", async () => {
    for (const [decidedBy, status] of [["person", "allowed"], ["admin", "allowed"], ["admin", "denied"]] as const) {
      const p = new FakePlatform({
        actions: [action("mail.send.v1", "external")],
        script: [[tool("tu1", "mail__send__v1", {}), done("tool_use")], [text("ok"), done()]],
        invoke: (_a, _i, n) => (n === 1 ? { status: "pending", request: "req_1", expiresAt: 9e12, invocation: "inv_1" } : { status: "ok", output: "unused", invocation: "x" }),
      });
      p.waitImpl = () => (status === "allowed" ? { status, decidedBy, result: { status: "ok", output: { sent: true }, invocation: "inv_1" } } : { status, decidedBy });
      const r = await runTurn(p, { text: "Send it", options: opts({ mode: "ask" }) });
      expect(r.run.steps.find((s) => s.kind === "tool")).toMatchObject({ request: "req_1", status: status === "allowed" ? "ok" : "denied", resolvedBy: decidedBy });
    }
  });

  it("names nobody for a request that expired", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external")],
      script: [[tool("tu1", "mail__send__v1", {}), done("tool_use")], [text("ok"), done()]],
      invoke: () => ({ status: "pending", request: "req_1", expiresAt: 9e12, invocation: "inv" }),
    });
    p.waitImpl = () => ({ status: "expired", decidedBy: "person" });
    const r = await runTurn(p, { text: "Send", options: opts() });
    expect(r.run.steps.find((s) => s.kind === "tool")?.resolvedBy).toBeUndefined();
  });

  it("read mode offers only side-effect-free tools", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1", "none"), action("notes.create.v1", "local"), action("mail.send.v1", "external"), action("files.remove.v1", "destructive")],
      script: [[text("ok"), done()]],
    });
    await runTurn(p, { text: "What notes do I have?", options: opts({ mode: "read" }) });
    expect(p.requests[0].tools!.map((t) => t.name).filter(notOwn)).toEqual(["notes__list__v1"]);
    expect(p.requests[0].system).toMatch(/Read mode/);
  });

  it("stops after max steps", async () => {
    const loop = () => [tool(`tu${Math.random()}`, "notes__list__v1", {}), done("tool_use")];
    const p = new FakePlatform({ actions: [action("notes.list.v1")], script: Array.from({ length: 10 }, () => loop) });
    const r = await runTurn(p, { text: "loop forever", options: opts({ maxSteps: 3 }) });
    expect(p.invocations).toHaveLength(3);
    expect(r.run.status).toBe("stopped");
    expect(r.run.reason).toBe("max_steps");
    // Three with a call each, and one for the last word, whose own call no longer runs.
    expect(p.requests).toHaveLength(4);
    // history still valid: every tool_use has a result
    const last = r.conversation.history[r.conversation.history.length - 1];
    expect(last.role).toBe("user");
  });

  it("refuses extra tool calls in one turn beyond the limit", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1")],
      script: [[tool("a", "notes__list__v1", {}), tool("b", "notes__list__v1", {}), tool("c", "notes__list__v1", {}), done("tool_use")]],
    });
    const r = await runTurn(p, { text: "x", options: opts({ maxSteps: 2 }) });
    expect(p.invocations).toHaveLength(2);
    expect(r.run.reason).toBe("max_steps");
    const res = blocks(r.conversation.history[2]) as Extract<ContentBlock, { type: "tool_result" }>[];
    expect(res.map((b) => b.toolUseId)).toEqual(["a", "b", "c"]);
    expect(res[2].isError).toBe(true);
  });

  it("research mode raises the step limit and adds a hint", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const r = await runTurn(p, { text: "x", options: opts({ research: true, maxSteps: 10 }) });
    expect(r.run.maxSteps).toBe(50);
    expect(p.requests[0].system).toMatch(/Research mode is on/);
  });

  it("reports unknown tools to the model", async () => {
    const p = new FakePlatform({
      script: [[tool("t", "nope__x__v1", {}), done("tool_use")], (req) => {
        const res = blocks(req.messages[req.messages.length - 1])[0] as Extract<ContentBlock, { type: "tool_result" }>;
        expect(res.content).toMatch(/Unknown tool/);
        return [text("sorry"), done()];
      }],
    });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("done");
  });

  it.each(["files_read_v1", "Files__Read__V1", "files.read.v1", "files__read"])("runs the one offered tool a near-miss name stands for (%s)", async (name) => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: () => ({ status: "ok", output: { content: "hello" }, invocation: "i" }),
      script: [[tool("t", name, { path: "a" }), done("tool_use")], (req) => {
        const res = blocks(req.messages[req.messages.length - 1])[0] as Extract<ContentBlock, { type: "tool_result" }>;
        expect(res.isError).not.toBe(true);
        expect(res.content).toContain("hello");
        return [text("read it"), done()];
      }],
    });
    const r = await runTurn(p, { text: "Read a", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.invocations.map((i) => i.action)).toEqual(["files.read.v1"]);
  });

  it("names the closest offered tools when a made-up name fits more than one", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none"), action("files.read.v2", "none")],
      script: [[tool("t", "files_read", { path: "a" }), done("tool_use")], (req) => {
        const res = blocks(req.messages[req.messages.length - 1])[0] as Extract<ContentBlock, { type: "tool_result" }>;
        expect(res.isError).toBe(true);
        expect(res.content).toMatch(/Unknown tool/);
        expect(res.content).toContain("files__read__v1");
        expect(res.content).toContain("files__read__v2");
        return [text("sorry"), done()];
      }],
    });
    const r = await runTurn(p, { text: "Read a", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.invocations).toHaveLength(0);
  });

  it("does not run a call whose arguments the provider could not read, and lets the model send them again", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: () => ({ status: "ok", output: { content: "hello" }, invocation: "i" }),
      script: [
        [tool("t1", "files__read__v1", { _unparsed: '{"path":"a' }), done("tool_use")],
        (req) => {
          const res = blocks(req.messages[req.messages.length - 1])[0] as Extract<ContentBlock, { type: "tool_result" }>;
          expect(res.isError).toBe(true);
          expect(res.content).toMatch(/not valid JSON/);
          return [tool("t2", "files__read__v1", { path: "a" }), done("tool_use")];
        },
        [text("read it"), done()],
      ],
    });
    const r = await runTurn(p, { text: "Read a", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.invocations.map((i) => i.input)).toEqual([{ path: "a" }]);
    expect(r.run.steps.filter((s) => s.kind === "tool").map((s) => s.status)).toEqual(["error", "ok"]);
  });

  it("marks model errors on the run", async () => {
    const p = new FakePlatform({ script: [[text("par"), { type: "error", error: { code: "invalid_request", message: "Bad request" } }]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("error");
    expect(r.run.error).toBe("Bad request");
  });

  it("recovers a stream that failed after only text arrived, without repeating the partial words", async () => {
    const p = new FakePlatform({ script: [
      [text("par"), { type: "error", error: { code: "overloaded", message: "529 overloaded" } }],
      [text("Full answer."), done("end_turn")],
    ] });
    const r = await runTurn(p, { text: "x", options: opts({ fallbackModel: "backup-model" }) });
    expect(r.run.status).toBe("done");
    expect(p.requests.map((q) => q.model)).toEqual(["test-model", "test-model"]);
    expect(r.conversation.history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(blocks(r.conversation.history[1])).toEqual([{ type: "text", text: "Full answer." }]);
    expect(r.run.segments.some((s) => s.type === "notice")).toBe(true);
  });

  it("asks again when a reply breaks off inside a tool call, and never runs the call it did not finish", async () => {
    const p = new FakePlatform({ actions: [action("notes.create.v1", "local")], script: [
      [text("par"), tool("t", "notes__create__v1", { text: "half" }), { type: "error", error: { code: "overloaded", message: "529 overloaded" } }],
      [tool("t2", "notes__create__v1", { text: "whole" }), done("tool_use")],
      [text("Done"), done("end_turn")],
    ] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.invocations.map((i) => i.input)).toEqual([{ text: "whole" }]);
  });

  it("does not ask again once an outside agent has reported work of its own", async () => {
    const p = new FakePlatform({ script: [
      [{ type: "agent_tool", id: "a", title: "Edit a file", status: "completed" }, { type: "error", error: { code: "overloaded", message: "529 overloaded" } }],
      [text("again"), done("end_turn")],
    ] });
    const r = await runTurn(p, { text: "x", options: opts({ fallbackModel: "backup-model" }) });
    expect(r.run.status).toBe("error");
    expect(p.requests).toHaveLength(1);
  });

  it("keeps the partial reply in history, marked interrupted, when the stream finally fails", async () => {
    const p = new FakePlatform({ script: [[text("par"), { type: "error", error: { code: "invalid_request", message: "Bad request" } }]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("error");
    const last = r.conversation.history[r.conversation.history.length - 1];
    expect(last?.role).toBe("assistant");
    const [first] = last ? (blocks(last) as { type: "text"; text: string }[]) : [];
    expect(first?.text).toMatch(/^par\n\n\[This reply was interrupted: Bad request\]$/);
  });

  it("treats a stream that ends without its done marker as a failure, not a finished run", async () => {
    const p = new FakePlatform({ script: [[text("cut")], [text("cut")], [text("cut")]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("error");
    expect(r.run.error).toMatch(/ended early/);
  });

  it("collects sources from page reads", async () => {
    const p = new FakePlatform({
      actions: [action("browser.read.v1")],
      script: [[tool("t", "browser__read__v1", {}), done("tool_use")], [text("Per the page…"), done()]],
      invoke: () => ({ status: "ok", output: { url: "https://example.com/a", title: "Example A", text: "..." }, invocation: "i" }),
    });
    const r = await runTurn(p, { text: "Summarize this page", options: opts() });
    expect(r.run.sources).toEqual([{ url: "https://example.com/a", title: "Example A", how: "read" }]);
  });

  it("continues a conversation with prior history", async () => {
    const p = new FakePlatform({ script: [[text("A"), done()], [text("B"), done()]] });
    const r1 = await runTurn(p, { text: "first", options: opts() });
    const r2 = await runTurn(p, { text: "second", conversationId: r1.conversation.id, options: opts() });
    expect(r2.conversation.history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(r2.conversation.items.filter((i) => i.kind === "run")).toHaveLength(2);
    expect(r2.conversation.title).toBe("first");
  });
});

describe("tool names", () => {
  it("sanitizes and maps back", () => {
    const ids = ["notes.create.v1", "browser.read.v1", "weird app/x.y z.v2", `${"a".repeat(80)}.v1`];
    const map = buildTools(ids.map((id) => action(id)), { mode: "full", excludeApps: [] });
    for (const id of ids) {
      const name = map.nameOf.get(id)!;
      expect(name).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(map.byName.get(name)!.id).toBe(id);
    }
    expect(sanitizeToolName("notes.create.v1")).toBe("notes__create__v1");
    expect(unsanitizeToolName("notes__create__v1")).toBe("notes.create.v1");
  });

  it("keeps names unique on collisions", () => {
    const map = buildTools([action("a.b.v1"), action("a__b.v1")], { mode: "full", excludeApps: [] });
    expect(new Set(map.specs.map((s) => s.name)).size).toBe(2);
    expect(map.byName.size).toBe(2);
  });

  it("passes JSON schemas through", () => {
    const a = action("notes.create.v1");
    const map = buildTools([a], { mode: "full", excludeApps: [] });
    expect(map.specs[0].inputSchema).toEqual(a.input);
    const none = buildTools([{ ...a, input: undefined }], { mode: "full", excludeApps: [] });
    expect(none.specs[0].inputSchema).toEqual({ type: "object", properties: {} });
  });
});

describe("follow-up queue", () => {
  it("sends messages queued while running in order, after the current turn", async () => {
    let release!: () => void;
    let gateOpen = false;
    const opened = new Promise<void>((r) => (release = r));
    const p = new FakePlatform({ script: [[text("1"), done()], [text("2"), done()], [text("3"), done()]] });
    p.gate = async () => {
      if (!gateOpen) await opened;
    };
    const states: boolean[] = [];
    const s = new AgentSession(p, () => opts(), undefined, (st) => states.push(st.running));
    s.send("first");
    await new Promise((r) => setTimeout(r, 0));
    expect(s.snapshot.running).toBe(true);
    s.send("second");
    const q3 = s.send("third");
    expect(s.snapshot.queue.map((q) => q.text)).toEqual(["second", "third"]);
    s.remove(q3.id);
    s.send("third again");
    gateOpen = true;
    release();
    await s.idle();
    const conv = await new AgentStore(p.store).getConversation(s.snapshot.conversationId!);
    expect(conv!.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["first", "second", "third again"]);
    expect(conv!.history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant"]);
    expect(s.snapshot.running).toBe(false);
  });

  it("stop ends the run and holds the queue", async () => {
    let release!: () => void;
    const opened = new Promise<void>((r) => (release = r));
    const p = new FakePlatform({ script: [[text("1"), done()], [text("2"), done()]] });
    let first = true;
    p.gate = async () => {
      if (first) {
        first = false;
        await opened;
      }
    };
    const s = new AgentSession(p, () => opts());
    s.send("first");
    await new Promise((r) => setTimeout(r, 0));
    s.send("queued");
    s.stop();
    release();
    await s.idle();
    expect(s.snapshot.queue.map((q) => q.text)).toEqual(["queued"]);
    const runs = await new AgentStore(p.store).listRuns();
    expect(runs[0].status).toBe("stopped");
    s.resume();
    await s.idle();
    expect(s.snapshot.queue).toHaveLength(0);
    expect((await new AgentStore(p.store).listRuns()).map((r) => r.status).sort()).toEqual(["done", "stopped"]);
  });
});

describe("stream assembly", () => {
  it("parses SSE events across chunk boundaries", () => {
    const sse = new SseParser();
    const a = sse.push('data: {"type":"text","te');
    const b = sse.push('xt":"Hi"}\n\n: keepalive\n\nevent: done\ndata: {"stopReason":"end_turn"}\n\ndata: [DO');
    const c = sse.push("NE]\n\n");
    expect(a).toEqual([]);
    expect(b).toEqual([{ type: "text", text: "Hi" }, { type: "done", stopReason: "end_turn" }]);
    expect(c).toEqual([{ type: "done" }]);
  });

  it("assembles tool_use input from JSON fragments", () => {
    const asm = new TurnAssembler();
    const chunks = [
      { type: "text", text: "Let me " },
      { type: "text", text: "check." },
      { type: "tool_use", id: "tu_1", index: 1, name: "notes__create__v1", input: {} },
      { type: "tool_use_delta", index: 1, partialJson: '{"text": "bu' },
      { type: "tool_use_delta", index: 1, partialJson: 'y milk"}' },
      { type: "tool_use", id: "tu_2", index: 2, name: "notes__list__v1", input: { limit: 3 } },
      { type: "done", stop_reason: "tool_use", usage: { input_tokens: 100, output_tokens: 20 } },
    ];
    let streamed = "";
    for (const c of chunks) streamed += asm.push(c);
    const t = asm.finish();
    expect(streamed).toBe("Let me check.");
    expect(t.toolUses).toEqual([
      { id: "tu_1", name: "notes__create__v1", input: { text: "buy milk" } },
      { id: "tu_2", name: "notes__list__v1", input: { limit: 3 } },
    ]);
    expect(t.stopReason).toBe("tool_use");
    expect(t.usage).toEqual({ inputTokens: 100, outputTokens: 20 });
  });

  it("accepts fragments keyed by id and the inputJson spelling", () => {
    const asm = new TurnAssembler();
    asm.push({ type: "tool_use", id: "a", name: "x__y__v1" });
    asm.push({ type: "tool_use", id: "a", inputJson: '{"q":' });
    asm.push({ type: "tool_use", id: "a", inputJson: '"z"}' });
    expect(asm.finish().toolUses).toEqual([{ id: "a", name: "x__y__v1", input: { q: "z" } }]);
  });

  it("throws on error chunks", () => {
    const asm = new TurnAssembler();
    expect(() => asm.push({ type: "error", error: { code: "upstream_error", message: "boom" } })).toThrow("boom");
  });
});

describe("interrupted tool calls", () => {
  it("does not assert that an unrecorded side effect failed to run", async () => {
    const { repairHistory } = await import("../src/core/loop");
    const history: any[] = [{ role: "assistant", content: [{ type: "tool_use", id: "x", name: "write", input: {} }] }];
    repairHistory(history);
    expect(history[1].content[0].content).toMatch(/Outcome unknown/);
    expect(history[1].content[0].content).toMatch(/Do not repeat/);
  });
});

describe("runs that cannot hang", () => {
  afterEach(() => vi.useRealTimers());

  it("falls back from a model stream that goes silent instead of waiting for Stop", async () => {
    vi.useFakeTimers();
    const p = new FakePlatform({ script: [[text("never read")], [text("never read")], [text("never read")], [text("Recovered."), done("end_turn")]] });
    for (const i of [0, 1, 2]) p.script[i] = () => new Promise<never>(() => undefined);
    const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 1000, modelIdleMs: 1000, fallbackModel: "backup-model" }) });
    await vi.advanceTimersByTimeAsync(60_000);
    const r = await turn;
    expect(r.run.status).toBe("done");
    expect(r.text).toBe("Recovered.");
    expect(p.requests.map((q) => q.model)).toEqual(["test-model", "test-model", "test-model", "backup-model"]);
    expect(r.run.attempts?.[0]).toMatchObject({ errorClass: "transient" });
  });

  it("does not treat a user Stop during a silent stream as a stall", async () => {
    const p = new FakePlatform();
    p.complete = async function* (_req: unknown, signal?: AbortSignal) {
      await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
    } as unknown as FakePlatform["complete"];
    const ac = new AbortController();
    const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 60_000 }), signal: ac.signal });
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    const r = await turn;
    expect(r.run.status).toBe("stopped");
    expect(r.run.attempts).toBeUndefined();
  });

  it("lets an agent that has reported work stay silent past the idle limit", async () => {
    vi.useFakeTimers();
    const p = new FakePlatform();
    p.complete = async function* () {
      yield { type: "agent_tool", id: "t1", title: "Run tests", status: "running" };
      await new Promise((r) => setTimeout(r, 5_000));
      yield { type: "text", text: "All green." };
      yield { type: "done", stopReason: "end_turn" };
    } as unknown as FakePlatform["complete"];
    const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 60_000, modelIdleMs: 1_000 }) });
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await turn;
    expect(r.run.status).toBe("done");
    expect(r.text).toBe("All green.");
  });

  it("ends the run on Stop even when the model stream ignores the abort", async () => {
    const p = new FakePlatform();
    p.complete = (() => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) })) as unknown as FakePlatform["complete"];
    const ac = new AbortController();
    const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 600_000 }), signal: ac.signal });
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    const r = await turn;
    expect(r.run.status).toBe("stopped");
  });

  // A stream that parks on `next()`, ignores the abort signal, and whose `return()` never settles (a generator parked at an await).
  const parkedStream = () => {
    const open: { resolve: (r: IteratorResult<unknown>) => void }[] = [];
    const returned: number[] = [];
    const iterators: unknown[] = [];
    const stream = () => ({
      [Symbol.asyncIterator]: () => {
        const it = {
          next: () => new Promise<IteratorResult<unknown>>((resolve) => open.push({ resolve })),
          return: () => { returned.push(1); return new Promise<IteratorResult<unknown>>(() => undefined); },
        };
        iterators.push(it);
        return it;
      },
    });
    return { stream, open, returned, iterators };
  };

  it("closes a stream that ignores Stop, without waiting on its return(), and drops its late chunks", async () => {
    const parked = parkedStream();
    const p = new FakePlatform();
    p.complete = parked.stream as unknown as FakePlatform["complete"];
    const ac = new AbortController();
    const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 600_000 }), signal: ac.signal });
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    const r = await Promise.race([turn, new Promise<"hung">((res) => setTimeout(() => res("hung"), 1000))]);
    expect(r).not.toBe("hung");
    expect((r as Awaited<typeof turn>).run.status).toBe("stopped");
    expect(parked.returned).toHaveLength(1);
    parked.open[0]?.resolve({ done: false, value: { type: "text", text: "LATE CHUNK" } });
    await new Promise((res) => setTimeout(res, 20));
    expect(JSON.stringify((r as Awaited<typeof turn>).run)).not.toContain("LATE CHUNK");
    expect((r as Awaited<typeof turn>).text).not.toContain("LATE CHUNK");
  });

  it("closes a stream the stall watchdog gave up on and drops its late chunks", async () => {
    vi.useFakeTimers();
    const parked = parkedStream();
    const p = new FakePlatform();
    p.complete = parked.stream as unknown as FakePlatform["complete"];
    const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 1000, modelIdleMs: 1000 }) });
    await vi.advanceTimersByTimeAsync(60_000);
    const r = await turn;
    expect(r.run.status).toBe("error");
    expect(parked.iterators.length).toBeGreaterThan(0);
    expect(parked.returned).toHaveLength(parked.iterators.length);
    for (const o of parked.open) o.resolve({ done: false, value: { type: "text", text: "LATE CHUNK" } });
    await vi.advanceTimersByTimeAsync(100);
    expect(JSON.stringify(r.run)).not.toContain("LATE CHUNK");
    expect(r.text).not.toContain("LATE CHUNK");
  });

  it("does not leak a rejection when closing an abandoned stream fails", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const p = new FakePlatform();
      p.complete = (() => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined), return: () => Promise.reject(new Error("close failed")) }) })) as unknown as FakePlatform["complete"];
      const ac = new AbortController();
      const turn = runTurn(p, { text: "hi", options: opts({ modelFirstChunkMs: 600_000 }), signal: ac.signal });
      await new Promise((r) => setTimeout(r, 20));
      ac.abort();
      expect((await turn).run.status).toBe("stopped");
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally { process.off("unhandledRejection", onUnhandled); }
  });

  it("ends the run on Stop while a tool call never answers", async () => {
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local")],
      invoke: () => new Promise<never>(() => undefined),
      script: [[tool("tu1", "notes__create__v1", { text: "x" }), done("tool_use")]],
    });
    const ac = new AbortController();
    const turn = runTurn(p, { text: "go", options: opts(), signal: ac.signal });
    await vi.waitFor(() => expect(p.invocations).toHaveLength(1));
    ac.abort();
    const r = await turn;
    expect(r.run.status).toBe("stopped");
    expect(r.run.steps.find((st) => st.action === "notes.create.v1")).toMatchObject({ status: "stopped" });
  });
});
