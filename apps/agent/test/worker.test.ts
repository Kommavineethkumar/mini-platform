import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { accessFor } from "../src/core/access";
import { notOwn, action } from "./fake";

/** A ctx shaped like the host's QuickJS runtime: model streams arrive collected as one array. */
function fakeCtx(script: unknown[][], invoke: (args: any) => unknown = () => ({ status: "ok", output: { id: "n_1" }, invocation: "i" })) {
  const kv = new Map<string, unknown>();
  const calls: { cap: string; op: string; args: any }[] = [];
  let n = 0;
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25 },
    log() {},
    async invoke() {
      throw new Error("use actions.invoke cap");
    },
    async cap(cap: string, op: string, args: any = {}) {
      calls.push({ cap, op, args });
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, JSON.parse(JSON.stringify(args.replacement.value))); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "model" && op === "complete") return script[n++];
      if (cap === "actions.invoke" && op === "list") return { actions: [action("notes.create.v1", "local"), action("agent.ask.v1", "local", "agent")] };
      if (cap === "actions.invoke" && op === "invoke") return invoke(args);
      if (cap === "actions.invoke" && op === "endTask") return {};
      if (cap === "notify") return {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, calls, kv };
}

describe("worker", () => {
  it("does not recreate a deleted bot when mustExist is omitted", async () => {
    const { ctx, calls, kv } = fakeCtx([]);
    kv.set("send-outbox:deleted-bot", { deleted: true, id: "tombstone", started: true });
    await expect(worker["agent.ask.v1"]({ prompt: "scheduled", conversationId: "deleted-bot" }, ctx as never)).rejects.toThrow("deletion");
    expect(kv.has("conv:deleted-bot")).toBe(false);
    expect(calls.some((call) => call.cap === "model" && call.op === "complete")).toBe(false);
  });
  it("agent.ask.v1 runs the loop headless and returns the answer and run id", async () => {
    const { ctx, calls } = fakeCtx([
      [{ type: "tool_use", id: "t1", name: "notes__create__v1", input: { text: "milk" } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 50, outputTokens: 8 } }],
      [{ type: "text", text: "Saved note n_1." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 70, outputTokens: 5 } }],
    ]);
    const out = await worker["agent.ask.v1"]({ prompt: "Note: milk" }, ctx as never);
    expect(out).toMatchObject({ text: "Saved note n_1.", status: "done", steps: 1 });
    expect(out.runId).toMatch(/^run_/);
    const inv = calls.find((c) => c.op === "invoke")!;
    expect(inv.args).toMatchObject({ action: "notes.create.v1", input: { text: "milk" }, task: out.runId });
    expect(inv.args.waitMs).toBeGreaterThan(0);
    // tools offered exclude the agent's own actions
    const req = calls.find((c) => c.cap === "model" && c.op === "complete")!.args;
    expect(req.tools.map((t: any) => t.name).filter(notOwn)).toEqual(["notes__create__v1"]);
    expect(calls.some((c) => c.op === "endTask" && c.args.task === out.runId)).toBe(true);

    const runs = await worker["agent.runs.list.v1"]({}, ctx as never);
    expect(runs.runs[0]).toMatchObject({ id: out.runId, status: "done", steps: 1, origin: "worker", tokens: { inputTokens: 120, outputTokens: 13 } });
    const convs = await worker["agent.conversations.list.v1"]({ limit: 5 }, ctx as never);
    expect(convs.conversations[0]).toMatchObject({ id: out.conversationId, title: "Note: milk" });
  });

  it("rejects an empty prompt", async () => {
    const { ctx } = fakeCtx([]);
    await expect(worker["agent.ask.v1"]({ prompt: "  " }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("surfaces model failures as errors with the run id", async () => {
    const { ctx } = fakeCtx([[{ type: "error", message: "No provider configured" }]]);
    await expect(worker["agent.ask.v1"]({ prompt: "hi" }, ctx as never)).rejects.toMatchObject({ code: "upstream_error", message: "No provider configured" });
  });

  it("respects maxSteps", async () => {
    const loop = [{ type: "tool_use", id: "x", name: "notes__create__v1", input: { text: "a" } }, { type: "done", stopReason: "tool_use" }];
    const { ctx, calls } = fakeCtx([loop, loop, loop, loop]);
    const out = await worker["agent.ask.v1"]({ prompt: "spam", maxSteps: 2 }, ctx as never);
    expect(out.status).toBe("stopped");
    expect(calls.filter((c) => c.op === "invoke")).toHaveLength(2);
  });

  it("creates a named Bot with triage and schedule metadata and both result paths", async () => {
    const { ctx, kv } = fakeCtx([]);
    const result = await worker["agent.bot.create.v1"]({
      title: "Morning scout", role: "Researcher", instructions: "Check updates", mode: "ask",
      model: "main-model", triageModel: "fast-model", scheduleHint: "Every weekday morning",
      allowedActions: ["notes.list.v1"],
    }, ctx as never);
    expect(result).toMatchObject({
      conversationId: result.conversationId,
      title: "Morning scout",
      bot: true,
      conversation: { id: result.conversationId, title: "Morning scout", bot: true },
    });
    expect(kv.get(`conv:${result.conversationId}`)).toMatchObject({
      title: "Morning scout", titleSet: true, bot: true, botRole: "Researcher", botInstructions: "Check updates",
      botMode: "ask", botModel: "main-model", botTriageModel: "fast-model",
      botScheduleHint: "Every weekday morning", botAllowedActions: ["notes.list.v1"],
    });
  });

  it("creates a Bot with the limits the Studio edits it with: a 500-character role, 64 Portal-style patterns", async () => {
    const { ctx, kv } = fakeCtx([]);
    const role = "r".repeat(500);
    const patterns = ["*", "mcp:github.search", "notes.*", "teamboard.task.create.v1", ...Array.from({ length: 60 }, (_, i) => `app${i}.*`)];
    const made = await worker["agent.bot.create.v1"]({ title: "Release bot", botRole: role, botAllowedActions: patterns.map((x) => ` ${x} `) }, ctx as never);
    expect(kv.get(`conv:${made.conversationId}`)).toMatchObject({ botRole: role, botAllowedActions: patterns });
    // What the Portal hands over (apps/portal/src/bots.ts agentBotInput) always fits.
    await expect(worker["agent.bot.create.v1"]({ title: "Team bot", botRole: "p".repeat(120), botAllowedActions: Array.from({ length: 50 }, (_, i) => `p${i}:${"x".repeat(90)}`) }, ctx as never)).resolves.toMatchObject({ bot: true });
    for (const bad of [{ role: "r".repeat(501) }, { allowedActions: ["bad action"] }, { allowedActions: ["x".repeat(101)] }, { allowedActions: [...patterns, "one.*"] }, { allowedActions: [""] }]) {
      await expect(worker["agent.bot.create.v1"]({ title: "Bad", ...bad }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  it("reads, updates and clears persistent Bot state", async () => {
    const { ctx, kv } = fakeCtx([]);
    kv.set("conv:bot-state", { id: "bot-state", title: "Scout", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] });
    const set = await worker["agent.bot.state.v1"]({ conversationId: "bot-state", value: '{"lastSeen":"2026-11-11","count":2}' }, ctx as never);
    expect(set).toEqual({ conversationId: "bot-state", state: '{"lastSeen":"2026-11-11","count":2}' });
    expect(await worker["agent.bot.state.v1"]({ conversationId: "bot-state" }, ctx as never)).toEqual(set);
    expect(kv.get("bot-state:bot-state")).toEqual({ lastSeen: "2026-11-11", count: 2 });

    expect(await worker["agent.bot.state.v1"]({ conversationId: "bot-state", clear: true }, ctx as never)).toEqual({ conversationId: "bot-state", state: "{}" });
    expect(kv.has("bot-state:bot-state")).toBe(false);
    expect(kv.has("conv-lock:bot-state")).toBe(false);
  });
});

describe("agent.run.cancel.v1", () => {
  const seed = (kv: Map<string, unknown>, id: string, status: string, origin = "ui") => {
    kv.set(`run:${id}`, { id, status, origin });
    kv.set("runs", [...((kv.get("runs") as unknown[]) ?? []), { id, status, origin, startedAt: 1 }]);
  };

  it("flags the latest running UI run so its view stops it, and reports the run id", async () => {
    const { ctx, kv } = fakeCtx([]);
    seed(kv, "run_old", "done");
    seed(kv, "run_live", "running");
    expect(await worker["agent.run.cancel.v1"]({}, ctx as never)).toEqual({ cancelled: true, runId: "run_live" });
    expect(typeof kv.get("stop:run_live")).toBe("number");
    expect(kv.has("stop:run_old")).toBe(false);
  });

  it("takes an explicit task, and says why when there is nothing to stop", async () => {
    const { ctx, kv } = fakeCtx([]);
    seed(kv, "run_a", "waiting");
    seed(kv, "run_b", "done");
    seed(kv, "run_h", "running", "worker");
    expect(await worker["agent.run.cancel.v1"]({ task: "run_a" }, ctx as never)).toMatchObject({ cancelled: true, runId: "run_a" });
    expect(await worker["agent.run.cancel.v1"]({ task: "run_b" }, ctx as never)).toMatchObject({ cancelled: false, reason: "already_finished" });
    // A headless run has no view to stop it, so it looks for the request at its next step.
    expect(await worker["agent.run.cancel.v1"]({ task: "run_h" }, ctx as never)).toMatchObject({ cancelled: true, runId: "run_h", note: expect.stringMatching(/next step/) });
    expect(typeof kv.get("stop:run_h")).toBe("number");
    await expect(worker["agent.run.cancel.v1"]({ task: "run_zzz" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    const none = fakeCtx([]);
    expect(await worker["agent.run.cancel.v1"]({}, none.ctx as never)).toEqual({ cancelled: false, reason: "no_active_run" });
  });
});

describe("what it can touch", () => {
  it("derives access from mode, side effect and task grants", () => {
    expect(accessFor({ id: "a", sideEffect: "none" }, "ask", []).label).toBe("Allowed");
    expect(accessFor({ id: "a", sideEffect: "local" }, "ask", []).label).toBe("Will ask");
    expect(accessFor({ id: "a", sideEffect: "local" }, "full", []).label).toBe("Allowed");
    expect(accessFor({ id: "a", sideEffect: "external" }, "full", []).label).toBe("Will ask");
    expect(accessFor({ id: "a", sideEffect: "external" }, "full", ["a"]).label).toBe("Allowed");
    expect(accessFor({ id: "a", sideEffect: "local" }, "read", []).label).toBe("Blocked");
  });
});

describe("sub-tasks, modes and questions in the worker", () => {
  const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];
  const withCap = (base: ReturnType<typeof fakeCtx>, extra: (cap: string, op: string, args: any) => unknown | undefined) => {
    const inner = base.ctx.cap;
    base.ctx.cap = (async (cap: string, op: string, args: any = {}) => {
      const r = extra(cap, op, args);
      return r !== undefined ? r : inner(cap, op, args);
    }) as never;
    return base;
  };

  it("agent.delegate.v1 runs a clean sub-task and returns its report, recorded under the calling task", async () => {
    const { ctx, calls, kv } = fakeCtx([say("Report: two notes about Mars.")]);
    (ctx as any).task = "run_parent";
    const out = await worker["agent.delegate.v1"]({ task: "Find Mars notes" }, ctx as never);
    expect(out).toMatchObject({ report: "Report: two notes about Mars.", status: "done", steps: 0 });
    // a clean context: the model saw only the task
    const req = calls.find((c) => c.cap === "model" && c.op === "complete")!.args;
    expect(req.messages[0]).toMatchObject({ role: "user" });
    expect(JSON.stringify(req.messages[0])).toContain("Find Mars notes");
    expect(req.messages.filter((m: any) => m.role === "user")).toHaveLength(1);
    // not offered to itself
    expect(req.tools.map((t: any) => t.name)).not.toContain("delegate");
    const stored = JSON.parse(JSON.stringify(kv.get(`run:${out.runId}`)));
    expect(stored).toMatchObject({ parentRunId: "run_parent", origin: "worker" });
    // sub-runs are not tasks of their own
    expect((await worker["agent.runs.list.v1"]({}, ctx as never)).runs).toEqual([]);
  });

  it("runs bot responsibilities read-only even if the caller requests full", async () => {
    const { ctx, calls, kv } = fakeCtx([say("Checked")]);
    kv.set("conv:bot", { id: "bot", bot: true, botRole: "Researcher", botInstructions: "Be concise", title: "Scout", createdAt: 1, updatedAt: 1, items: [], history: [] });
    const out = await worker["agent.ask.v1"]({ prompt: "check", conversationId: "bot", mustExist: true, mode: "full" }, ctx as never);
    expect(out.status).toBe("done");
    const req = calls.find((c) => c.cap === "model" && c.op === "complete")!.args;
    expect(req.system).toContain("Researcher");
    expect(req.tools.map((t: any) => t.name)).not.toContain("notes__create__v1");
    expect(kv.has("conv-lock:bot")).toBe(false);
  });

  it("uses saved Bot mode and triage model, then permits escalation to its primary model", async () => {
    const { ctx, calls, kv } = fakeCtx([
      [{ type: "tool_use", id: "escalate", name: "escalate_model", input: { reason: "Needs a deeper review" } }, { type: "done", stopReason: "tool_use" }],
      [{ type: "tool_use", id: "create", name: "notes__create__v1", input: { text: "checked" } }, { type: "done", stopReason: "tool_use" }],
      say("Created the note."),
    ]);
    kv.set("conv:bot", {
      id: "bot", bot: true, title: "Scout", botMode: "ask", botModel: "primary-model", botTriageModel: "triage-model",
      botAllowedActions: ["notes.create.v1"], createdAt: 1, updatedAt: 1, items: [], history: [],
    });
    const result = await worker["agent.ask.v1"]({ prompt: "Check and record", conversationId: "bot", mustExist: true }, ctx as never);
    const requests = calls.filter((call) => call.cap === "model" && call.op === "complete").map((call) => call.args);
    expect(result).toMatchObject({ status: "done", text: "Created the note." });
    expect(requests.map((request) => request.model)).toEqual(["triage-model", "primary-model", "primary-model"]);
    expect(calls.find((call) => call.cap === "actions.invoke" && call.op === "invoke")?.args.mode).toBe("ask");
  });

  it("agent.delegate.v1 needs a task", async () => {
    const { ctx } = fakeCtx([]);
    await expect(worker["agent.delegate.v1"]({ task: " " }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("a caller can ask for a stricter mode and never a looser one", async () => {
    const tool = [{ type: "tool_use", id: "t1", name: "notes__create__v1", input: { text: "a" } }, { type: "done", stopReason: "tool_use" }];
    const strict = fakeCtx([tool, say("ok")]);
    (strict.ctx as any).settings = { defaultMode: "full" };
    await worker["agent.ask.v1"]({ prompt: "x", mode: "ask" }, strict.ctx as never);
    expect(strict.calls.find((c) => c.op === "invoke")!.args.mode).toBe("ask");
    // the person's setting is Ask: a caller asking for Full does not get it
    const loose = fakeCtx([tool, say("ok")]);
    (loose.ctx as any).settings = { defaultMode: "ask" };
    await worker["agent.ask.v1"]({ prompt: "x", mode: "full" }, loose.ctx as never);
    expect(loose.calls.find((c) => c.op === "invoke")!.args.mode).toBe("ask");
  });

  it("mustExist fails when the chat was deleted, and a busy chat is not run twice", async () => {
    const { ctx, kv } = fakeCtx([say("hi")]);
    await expect(worker["agent.ask.v1"]({ prompt: "x", conversationId: "conv_gone", mustExist: true }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    kv.set("conv:conv_busy", { id: "conv_busy", title: "t", createdAt: 1, updatedAt: Date.now(), items: [], history: [], lastStatus: "running" });
    await expect(worker["agent.ask.v1"]({ prompt: "x", conversationId: "conv_busy", mustExist: true }, ctx as never)).rejects.toMatchObject({ code: "conflict" });
  });

  it("ask_user works headless through actions.invoke/ask and wait", async () => {
    const base = fakeCtx([
      [{ type: "tool_use", id: "q1", name: "ask_user", input: { question: "Which colour?", choices: ["Red", "Blue"] } }, { type: "done", stopReason: "tool_use" }],
      say("Blue it is."),
    ]);
    const seen: any[] = [];
    withCap(base, (cap, op, args) => {
      if (cap === "actions.invoke" && op === "ask") {
        seen.push(args);
        return { request: "rq_1" };
      }
      if (cap === "actions.invoke" && op === "wait") return { request: { id: args.request, status: "allowed", decision: "answer", answer: { choiceId: "c2" } } };
      return undefined;
    });
    const out = await worker["agent.ask.v1"]({ prompt: "paint it" }, base.ctx as never);
    expect(out.text).toBe("Blue it is.");
    expect(seen[0]).toMatchObject({ task: out.runId, prompt: "Which colour?", choices: [{ id: "c1", label: "Red" }, { id: "c2", label: "Blue" }] });
    const run = base.kv.get(`run:${out.runId}`) as { steps: { virtual?: string; ask?: unknown }[] };
    expect(run.steps.find((step) => step.virtual === "ask")?.ask).toEqual({ prompt: "Which colour?", choices: [{ id: "c1", label: "Red" }, { id: "c2", label: "Blue" }], allowText: false });
    const second = base.calls.filter((c) => c.cap === "model" && c.op === "complete")[1].args;
    expect(JSON.stringify(second.messages)).toContain('The person chose \\"Blue\\".');
  });

  it("when the host has no ask op the run gets a clear error and carries on", async () => {
    const base = fakeCtx([
      [{ type: "tool_use", id: "q1", name: "ask_user", input: { question: "Which colour?" } }, { type: "done", stopReason: "tool_use" }],
      say("Could not ask."),
    ]);
    withCap(base, (cap, op) => {
      if (cap === "actions.invoke" && op === "ask") throw Object.assign(new Error("unknown op"), { code: "not_found" });
      return undefined;
    });
    const out = await worker["agent.ask.v1"]({ prompt: "paint it" }, base.ctx as never);
    expect(out.status).toBe("done");
    const run = JSON.parse(JSON.stringify(base.kv.get(`run:${out.runId}`)));
    expect(run.steps.find((s: any) => s.virtual === "ask").error).toMatch(/cannot ask questions inside a task yet/);
  });
});
