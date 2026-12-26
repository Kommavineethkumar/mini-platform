import { assert, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { BOT_PICTURE_ACTION, BOT_PICTURE_MAX_BYTES } from "@mini/types";
import worker from "../src/worker";
import { accessFor } from "../src/core/access";
import { readTeamBots, teamBotInput } from "../src/core/team-bot-offer";
import { notOwn, action } from "./fake";
import { AgentStore, K, convSummary } from "../src/core/store";
import { createWorkerPlatform } from "../src/platform/worker";
import { ChildJobs } from "../src/core/child-jobs";
import type { Conversation, DeadLetterEntry, Run, ContentBlock } from "../src/core/types";

/** A ctx shaped like the host's QuickJS runtime: model streams arrive collected as one array. */
function fakeCtx(script: unknown[][], invoke: (args: unknown) => unknown = () => ({ status: "ok", output: { id: "n_1" }, invocation: "i" })) {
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
      if (cap === "host.process") return op === "start" ? { taskId: "bg-test" } : {};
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

  it("lists a bot's chat for another app without what the bot last wrote", async () => {
    const { ctx } = fakeCtx([]);
    const store = new AgentStore(createWorkerPlatform(ctx as never).store);
    await store.saveConversation({ id: "conv_b", title: "Brief", createdAt: 1, updatedAt: 1, items: [], history: [{ role: "assistant", content: "The **landlord** wants an answer." }], scopes: null, bot: true } as never);
    expect((await store.listConversations())[0]).toMatchObject({ id: "conv_b", bot: true, botSaid: "The landlord wants an answer." });
    const { conversations } = await worker["agent.conversations.list.v1"]({}, ctx as never);
    expect(conversations[0]).toMatchObject({ id: "conv_b", title: "Brief" });
    expect(JSON.stringify(conversations)).not.toContain("landlord");
  });

  it("rejects an empty prompt", async () => {
    const { ctx } = fakeCtx([]);
    await expect(worker["agent.ask.v1"]({ prompt: "  " }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("surfaces model failures as errors with the run id", async () => {
    const { ctx } = fakeCtx([[{ type: "error", message: "No provider configured" }], [{ type: "error", message: "No provider configured" }], [{ type: "error", message: "No provider configured" }]]);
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

  it("adds a team's published bot with no more than its published actions, asking first, and nothing that starts it", async () => {
    const { ctx, kv } = fakeCtx([]);
    const [bot] = readTeamBots({ bots: [{ id: "b", name: "Digest", role: "Mail digest", instructions: "List new mail.", defaultMode: "full", scheduleHint: "Every day at 09:00", allowedActions: ["notes.create.v1"], triggers: [{ kind: "schedule" }] }] }, "Acme");
    assert(bot);
    const made = await worker["agent.bot.create.v1"](teamBotInput(bot), ctx as never);
    const saved = kv.get(`conv:${made.conversationId}`) as Record<string, unknown>;
    expect(saved).toMatchObject({ botMode: "ask", botAllowedActions: ["notes.create.v1"], botScheduleHint: "Every day at 09:00" });
    expect(saved.botTriggers).toBeUndefined();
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
    base.ctx.cap = (async (cap: string, op: string, args: unknown = {}) => {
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
    // a depth-one worker child can delegate once more
    expect(req.tools.map((t: any) => t.name)).toContain("delegate");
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
    const seen: unknown[] = [];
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

  it("the worker platform declares an approval without a result not run, and keeps a result the host sends", async () => {
    const result = { status: "ok", invocation: "inv_9", output: {} };
    const answers: unknown[] = [{ request: { id: "r", status: "allowed", decision: "allow_once" } }, { request: { id: "r", status: "allowed" }, result }, { request: { id: "r", status: "expired" } }];
    const p = createWorkerPlatform({ cap: async (cap: string, op: string) => (cap === "actions.invoke" && op === "wait" ? answers.shift() : undefined), context: {} } as never);
    expect(await p.waitRequest("r")).toMatchObject({ status: "allowed", execution: "not_run" });
    const kept = await p.waitRequest("r");
    expect(kept).toMatchObject({ status: "allowed", result });
    expect(kept.execution).toBeUndefined();
    expect((await p.waitRequest("r")).execution).toBeUndefined();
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

describe("a bot's mode caps every caller", () => {
  const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];
  const bot = (botMode?: Conversation["botMode"]): Conversation => ({
    id: "bot", bot: true, title: "Scout", ...(botMode ? { botMode } : {}), botAllowedActions: ["notes.create.v1"], createdAt: 1, updatedAt: 1, items: [], history: [],
  });
  const runMode = (kv: Map<string, unknown>, runId: string) => (kv.get(`run:${runId}`) as { mode: string }).mode;

  it("a read bot asked for full by a caller (a recipe, Teamboard, another app) still runs read", async () => {
    const { ctx, calls, kv } = fakeCtx([say("Checked")]);
    kv.set("conv:bot", bot("read"));
    const out = await worker["agent.ask.v1"]({ prompt: "check", conversationId: "bot", mustExist: true, mode: "full" }, ctx as never);
    expect(runMode(kv, out.runId)).toBe("read");
    const req = calls.find((c) => c.cap === "model" && c.op === "complete")!.args;
    expect(req.tools.map((t: any) => t.name)).not.toContain("notes__create__v1");
  });

  it("an ask bot asked for full runs ask; a full bot asked for read runs read; no mode of its own means read", async () => {
    for (const [own, asked, want] of [["ask", "full", "ask"], ["ask", undefined, "ask"], ["full", "read", "read"], [undefined, "full", "read"]] as const) {
      const { ctx, kv } = fakeCtx([say("ok")]);
      kv.set("conv:bot", bot(own));
      const out = await worker["agent.ask.v1"]({ prompt: "x", conversationId: "bot", mustExist: true, ...(asked ? { mode: asked } : {}) }, ctx as never);
      expect([own, asked, runMode(kv, out.runId)]).toEqual([own, asked, want]);
    }
  });

  it("the person's setting still caps a full bot", async () => {
    const { ctx, kv } = fakeCtx([say("ok")]);
    (ctx as any).settings = { defaultMode: "ask" };
    kv.set("conv:bot", bot("full"));
    const out = await worker["agent.ask.v1"]({ prompt: "x", conversationId: "bot", mustExist: true, mode: "full" }, ctx as never);
    expect(runMode(kv, out.runId)).toBe("ask");
  });

  it("caps delegated steps and token budgets at the bot's limits", async () => {
    for (const requested of [0, 5000, 500]) {
      const { ctx, kv } = fakeCtx([say("Report")]);
      kv.set("conv:bot", { ...bot("full"), botMaxSteps: 5, botTokenBudget: 1000 });
      const out = await worker["agent.delegate.v1"]({ task: "Check", botId: "bot", maxSteps: 50, tokenBudget: requested }, ctx as never);
      expect(kv.get(`run:${out.runId}`)).toMatchObject({ maxSteps: 5, budget: requested === 500 ? 500 : 1000 });
    }
  });

  it.each([{ archived: true }, { projectWorkspace: "local:ws_2" }, { projectId: "other" }])(
    "skips unavailable bots in both direct and parallel delegation (%j)", async unavailable => {
      const { ctx, calls, kv } = fakeCtx([say("Local report")]);
      kv.set("conv:bot", { ...bot("read"), ...unavailable });
      const blocked = { task: "Review a private draft", botId: "bot" };
      await expect(worker["agent.delegate.v1"](blocked, ctx as never)).rejects.toMatchObject({ code: "not_found" });
      expect(calls.some(c => c.cap === "model")).toBe(false);
      const result = await worker["agent.delegate.parallel.v1"]({
        mode: "read", tasks: [blocked, { task: "Read the local notes" }],
      }, ctx as never);
      expect(result.ok).toBe(1);
      expect(result.results[0]).toMatchObject({ status: "error", runId: "" });
      expect(result.results[1]).toMatchObject({ report: "Local report" });
      expect(calls.filter(c => c.cap === "model" && c.op === "complete")).toHaveLength(1);
    },
  );

  it("agent.delegate.v1 as a read bot asked for full runs read", async () => {
    const { ctx, kv } = fakeCtx([say("Report")]);
    kv.set("conv:bot", bot("read"));
    const out = await worker["agent.delegate.v1"]({ task: "Look around", botId: "bot", mode: "full" }, ctx as never);
    expect(runMode(kv, out.runId)).toBe("read");
  });

  it("tells every run that no window started which day it is where the person is", async () => {
    // Half past one at night in India: still the day before in UTC.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-03-11T20:00:00Z") });
    try {
      const runs: [string, (ctx: never) => Promise<unknown>][] = [
        ["asked", (ctx) => worker["agent.ask.v1"]({ prompt: "What is on today?" }, ctx)], ["delegated", (ctx) => worker["agent.delegate.v1"]({ task: "Look at today" }, ctx)],
        ["fired", (ctx) => worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1" }, ctx)], ["tried", (ctx) => worker["agent.bot.test.v1"]({ botId: "bot", text: "What is on today?" } as never, ctx)],
      ];
      for (const [name, run] of runs) {
        const { ctx, calls, kv } = fakeCtx([say("Done"), say("Done")]);
        const cap = ctx.cap.bind(ctx);
        ctx.cap = async (name: string, op: string, args?: any) => (name === "model" && op === "models" ? { providers: [], models: [] } : cap(name, op, args));
        kv.set("device-tz", 330);
        kv.set("conv:bot", { ...bot("ask"), botTriggers: [{ id: "t1", kind: "webhook", label: "Hook", enabled: true }] });
        await run(ctx as never);
        expect(calls.find((c) => c.cap === "model" && c.op === "complete")?.args.system, name).toContain("Today is 2026-03-12 (UTC+05:30).");
      }
    } finally { vi.useRealTimers(); }
  });

  it("a trigger firing runs in the bot's own mode", async () => {
    const { ctx, kv } = fakeCtx([say("Fired")]);
    kv.set("conv:bot", { ...bot("ask"), botTriggers: [{ id: "t1", kind: "webhook", label: "Hook", enabled: true }] });
    const out = await worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1" }, ctx as never);
    expect(out.fired).toBe(true);
    expect(runMode(kv, out.runId!)).toBe("ask");
  });

  it("counts a clean triggered run in health under its own claim before any new run can take the claim", async () => {
    const { ctx, kv, calls } = fakeCtx([
      [{ type: "tool_use", id: "t1", name: "notes__create__v1", input: { text: "once" } }, { type: "done", stopReason: "tool_use" }],
      say("Saved once"),
    ]);
    kv.set("conv:bot", { ...bot("full"), botTriggers: [{ id: "t1", kind: "webhook", label: "Hook", enabled: true }] });
    const cap = ctx.cap.bind(ctx);
    const competingLock = { id: "other", at: Date.now() };
    let atRelease: { runDone: boolean; health?: unknown; trigger?: unknown } | undefined;
    ctx.cap = async (capability, op, args = {}) => {
      const result = await cap(capability, op, args);
      // The moment the run's claim is released, another trigger takes it: by then the run must already be counted.
      if (capability === "storage.kv" && op === "compareExchange" && args.key === "conv-lock:bot" && args.expected.present && !args.replacement.present && args.expected.value.id.startsWith("run_") && result && typeof result === "object" && "swapped" in result && result.swapped) {
        const stored = kv.get("conv:bot") as { botHealth?: unknown; botTriggers?: unknown[] };
        atRelease = {
          runDone: [...kv.entries()].some(([key, value]) => key.startsWith("run:") && (value as { status?: string }).status === "done"),
          health: stored.botHealth,
          trigger: stored.botTriggers?.[0],
        };
        kv.set("conv-lock:bot", competingLock);
      }
      return result;
    };

    const input = { conversationId: "bot", triggerId: "t1", idempotencyKey: "once" };
    const out = await worker["agent.bot.trigger.v1"](input, ctx as never);
    expect(atRelease).toMatchObject({ runDone: true, health: { totalRuns: 1, successRuns: 1, consecutiveFailures: 0 }, trigger: { fireCount: 1, lastStatus: "done" } });
    expect(out).toMatchObject({ fired: true, status: "done", text: "Saved once" });
    expect(out).not.toHaveProperty("healthWarning");
    expect(out.runId).toMatch(/^run_/);
    expect(out.deadLetterId).toBeUndefined();
    expect(kv.get(`run:${out.runId}`)).toMatchObject({ status: "done" });
    expect(kv.get("conv-lock:bot")).toEqual(competingLock);
    expect(kv.get("conv:bot")).toMatchObject({ botHealth: { totalRuns: 1, successRuns: 1, countedRunIds: [out.runId] } });
    expect((await worker["agent.bot.trigger.v1"](input, ctx as never))).toMatchObject({ fired: false, reason: "duplicate", runId: out.runId });
    expect(calls.filter((call) => call.cap === "actions.invoke" && call.op === "invoke")).toHaveLength(1);
  });

  it("does not write trigger metadata over a concurrent locked save", async () => {
    const { ctx, kv } = fakeCtx([]);
    const original = { ...bot("ask"), botTriggers: [{ id: "t1", kind: "webhook", label: "Hook", enabled: true }] };
    kv.set("conv:bot", original);
    const store = new AgentStore(createWorkerPlatform(ctx as never).store);

    await store.withBotLock("bot", async () => {
      const snapshot = await store.getConversation("bot");
      expect(snapshot).toBeDefined();
      const result = await worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1" }, ctx as never);
      expect(result.fired).toBe(false);
      expect(kv.get("conv:bot")).toEqual(original);
      await store.kv.set("conv:bot", { ...snapshot, title: "Edited while locked" });
    }, true);

    expect(kv.get("conv:bot")).toMatchObject({ title: "Edited while locked", botTriggers: original.botTriggers });
  });
});

/** The shell palette's filter (ui/shell/src/state/crossSearch.ts): every query word somewhere in the given fields. */
const paletteMatches = (q: string, ...fields: unknown[]) => {
  const hay = fields.map((f) => (typeof f === "string" ? f.toLowerCase() : "")).join(" ");
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

function seedChats(kv: Map<string, unknown>, chats: Conversation[]) {
  for (const c of chats) kv.set(`conv:${c.id}`, c);
  kv.set("conversations", chats.map(convSummary));
}

const chat = (id: string, title: string, updatedAt: number, messages: string[], extra: Partial<Conversation> = {}): Conversation => ({
  id, title, createdAt: 1, updatedAt,
  items: messages.map((text, i) => ({ kind: "user" as const, id: `${id}_u${i}`, text, at: updatedAt })),
  history: [...messages.map((text) => ({ role: "user" as const, content: text })), { role: "assistant" as const, content: [{ type: "text" as const, text: `Answer about ${title}.` }] }],
  ...extra,
});

describe("agent.conversations.search.v1", () => {
  const filler = "lorem ipsum dolor sit amet ".repeat(20);
  const chats = [
    chat("c_trip", "Trip planning", 300, [`${filler} What is the cheapest train from Oslo to Bergen in winter? ${filler}`]),
    chat("c_weather", "Bergen weather", 100, ["Will it rain?"]),
    chat("c_scattered", "Notes", 200, [`The Fjord cruise starts at noon. ${filler}`, `${filler} Bring a raincoat for the glacier walk.`]),
    chat("c_bot", "Scout", 250, ["Watch Bergen ferry times"], { bot: true, botRole: "Researcher" }),
  ];

  it("finds a chat by its messages when the title does not match, with a preview the palette keeps", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, chats);
    const out = await worker["agent.conversations.search.v1"]({ q: "oslo WINTER" }, ctx as never);
    expect(out.conversations.map((c) => c.id)).toEqual(["c_trip"]);
    const hit = out.conversations[0];
    expect(hit).toMatchObject({ id: "c_trip", title: "Trip planning", bot: false, updatedAt: 300 });
    expect(hit.preview.toLowerCase()).toContain("oslo");
    expect(hit.preview.toLowerCase()).toContain("winter");
    expect(hit.preview.length).toBeLessThanOrEqual(170);
    expect(paletteMatches("oslo WINTER", hit.title, hit.summary, hit.preview)).toBe(true);
    expect(out.results).toEqual(out.conversations);
  });

  it("covers words far apart in different messages, and takes `query` as well as `q`", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, chats);
    const out = await worker["agent.conversations.search.v1"]({ query: "fjord glacier notes" }, ctx as never);
    expect(out.conversations.map((c) => c.id)).toEqual(["c_scattered"]);
    const hit = out.conversations[0];
    expect(paletteMatches("fjord glacier notes", hit.title, hit.summary, hit.preview)).toBe(true);
    expect(hit.preview).toMatch(/Fjord/);
    expect(hit.preview).toMatch(/glacier/);
  });

  it("puts title hits first, then the rest newest first; includeBots and limit narrow it", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, chats);
    const all = await worker["agent.conversations.search.v1"]({ q: "bergen" }, ctx as never);
    expect(all.conversations.map((c) => c.id)).toEqual(["c_weather", "c_trip", "c_bot"]);
    expect(all.conversations.find((c) => c.id === "c_bot")).toMatchObject({ bot: true, summary: "Bot · Researcher" });
    for (const c of all.conversations) expect(paletteMatches("bergen", c.title, c.summary, c.preview)).toBe(true);
    expect((await worker["agent.conversations.search.v1"]({ q: "bergen", includeBots: false }, ctx as never)).conversations.map((c) => c.id)).toEqual(["c_weather", "c_trip"]);
    expect((await worker["agent.conversations.search.v1"]({ q: "bergen", limit: 1 }, ctx as never)).results.map((c) => c.id)).toEqual(["c_weather"]);
  });

  it("returns nothing for an empty query or no match, and refuses a bad query", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, chats);
    expect(await worker["agent.conversations.search.v1"]({}, ctx as never)).toEqual({ conversations: [], results: [] });
    expect(await worker["agent.conversations.search.v1"]({ q: "   " }, ctx as never)).toEqual({ conversations: [], results: [] });
    expect((await worker["agent.conversations.search.v1"]({ q: "zanzibar" }, ctx as never)).conversations).toEqual([]);
    await expect(worker["agent.conversations.search.v1"]({ q: 5 as never }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["agent.conversations.search.v1"]({ q: "x".repeat(501) }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("a bot's identity through the worker's actions", () => {
  const identity = { tagline: "Reads your pull requests", about: "Careful and blunt.", greeting: "Paste a diff.", starters: ["Review my last commit"], look: { seed: "s1", hue: 210, glyph: "R" } };

  it("agent.bot.create.v1 saves a tagline, an about, first words, starters and a look", async () => {
    const { ctx, kv } = fakeCtx([]);
    const made = await worker["agent.bot.create.v1"]({ title: "Reviewer", role: "Code reviewer", identity }, ctx as never);
    expect(kv.get(`conv:${made.conversationId}`)).toMatchObject({ bot: true, botIdentity: identity });
    const plain = await worker["agent.bot.create.v1"]({ title: "Plain" }, ctx as never);
    expect("botIdentity" in (kv.get(`conv:${plain.conversationId}`) as object)).toBe(false);
    const empty = await worker["agent.bot.create.v1"]({ title: "Empty", identity: { tagline: "  ", starters: [] } }, ctx as never);
    expect("botIdentity" in (kv.get(`conv:${empty.conversationId}`) as object)).toBe(false);
  });

  it("agent.bot.create.v1 never says a picture is stored: an action cannot store one", async () => {
    const { ctx, kv } = fakeCtx([]);
    const made = await worker["agent.bot.create.v1"]({ title: "Pictured", identity: { tagline: "Has a face", look: { hue: 12, picture: true } } }, ctx as never);
    expect((kv.get(`conv:${made.conversationId}`) as Conversation).botIdentity).toEqual({ tagline: "Has a face", look: { hue: 12 } });
  });

  it("agent.bot.create.v1 refuses an identity over its limits or of the wrong shape, and makes no bot", async () => {
    const { ctx, kv } = fakeCtx([]);
    for (const bad of [{ tagline: "x".repeat(81) }, { starters: ["a", "b", "c", "d", "e"] }, { look: { hue: 360 } }, "a tagline", ["a"]]) {
      await expect(worker["agent.bot.create.v1"]({ title: "Bad", identity: bad } as never, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect([...kv.keys()].filter((k) => k.startsWith("conv:"))).toEqual([]);
  });

  it("agent.bots.list.v1 gives each bot's tagline and finds a bot by it", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, [
      chat("b_rev", "Reviewer", 300, [], { bot: true, botRole: "Code reviewer", botIdentity: identity }),
      chat("b_plain", "Helper", 200, [], { bot: true, botRole: "Helps" }),
    ]);
    const { bots } = await worker["agent.bots.list.v1"]({}, ctx as never);
    expect(bots.map((b) => [b.id, b.tagline])).toEqual([["b_rev", "Reads your pull requests"], ["b_plain", undefined]]);
    expect("tagline" in (bots[1] ?? {})).toBe(false);
    expect((await worker["agent.bots.list.v1"]({ q: "pull requests" }, ctx as never)).bots.map((b) => b.id)).toEqual(["b_rev"]);
    // the first words and the starters are not searched: they say what to ask, not what the bot is
    expect((await worker["agent.bots.list.v1"]({ q: "diff" }, ctx as never)).bots).toEqual([]);
  });

  it("agent.bots.list.v1 gives each bot a look to draw: its own, or one from its id, and never the picture", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, [
      chat("b_rev", "Reviewer", 300, [], { bot: true, botIdentity: identity }),
      chat("b_plain", "Helper", 200, [], { bot: true }),
      chat("b_pic", "Painter", 100, [], { bot: true, botIdentity: { tagline: "Has a face", look: { hue: 40, picture: true } } }),
    ]);
    kv.set("bot-picture:b_pic", "data:image/png;base64,SECRETBYTES");
    const { bots } = await worker["agent.bots.list.v1"]({}, ctx as never);
    expect(bots.map((b) => [b.id, b.look])).toEqual([
      ["b_rev", { seed: "s1", hue: 210, glyph: "R", icon: "reviewer" }],
      ["b_plain", { seed: "b_plain" }],
      ["b_pic", { seed: "b_pic", hue: 40, picture: true }],
    ]);
    expect(JSON.stringify(bots)).not.toContain("SECRETBYTES");
    expect(JSON.stringify(bots)).not.toContain("data:image");
  });
});

describe("agent.bot.picture.v1", () => {
  const PNG = `data:image/png;base64,${Buffer.alloc(300, 5).toString("base64")}`;
  const painter = () => chat("b_pic", "Painter", 100, [], { bot: true, botIdentity: { look: { hue: 40, picture: true } } });

  it("gives the picture of a bot that has one, for another app to draw", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, [painter()]);
    kv.set(K.botPicture("b_pic"), PNG);
    expect(await worker["agent.bot.picture.v1"]({ botId: "b_pic" }, ctx as never)).toEqual({ picture: PNG });
    expect(await worker["agent.bot.picture.v1"]({ conversationId: "b_pic" }, ctx as never)).toEqual({ picture: PNG });
  });

  it("answers with no picture for a bot that has none, without reading what is under its picture key", async () => {
    const { ctx, kv, calls } = fakeCtx([]);
    seedChats(kv, [chat("b_plain", "Helper", 200, [], { bot: true }), chat("b_glyph", "Mark", 100, [], { bot: true, botIdentity: { look: { glyph: "M" } } })]);
    // Left behind by a picture that was since removed from the look: not shown.
    kv.set(K.botPicture("b_glyph"), PNG);
    expect(await worker["agent.bot.picture.v1"]({ botId: "b_plain" }, ctx as never)).toEqual({});
    expect(await worker["agent.bot.picture.v1"]({ botId: "b_glyph" }, ctx as never)).toEqual({});
    expect(calls.some((c) => c.cap === "storage.kv" && c.args?.key === K.botPicture("b_glyph"))).toBe(false);
  });

  it("answers with no picture when what is stored is not a picture, or is heavier than one may be", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, [painter()]);
    for (const stored of [
      undefined, 7, { src: PNG }, "https://example.com/face.png", "data:image/svg+xml;base64,PHN2Zy8+",
      `data:image/png;base64,${Buffer.alloc(64 * 1024 + 1, 5).toString("base64")}`,
    ]) {
      if (stored === undefined) kv.delete(K.botPicture("b_pic")); else kv.set(K.botPicture("b_pic"), stored);
      expect(await worker["agent.bot.picture.v1"]({ botId: "b_pic" }, ctx as never), String(stored).slice(0, 30)).toEqual({});
    }
  });

  it("refuses a chat that is not a bot, a bot that does not exist, and a missing id", async () => {
    const { ctx, kv } = fakeCtx([]);
    seedChats(kv, [chat("c_1", "Just a chat", 100, ["hello"])]);
    kv.set(K.botPicture("c_1"), PNG);
    await expect(worker["agent.bot.picture.v1"]({ botId: "c_1" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["agent.bot.picture.v1"]({ botId: "nope" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["agent.bot.picture.v1"]({}, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["agent.bot.picture.v1"]({ botId: 4 } as never, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("is declared in the manifest as a read with no side effect, and answers what the manifest says", async () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { required?: string[]; properties: Record<string, unknown> }; output: { properties: Record<string, { maxLength?: number }> } }[] };
    const declared = manifest.actions.find((a) => a.id === BOT_PICTURE_ACTION);
    expect(declared).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(Object.keys(declared?.input.properties ?? {}).sort()).toEqual(["botId", "conversationId"]);
    expect(Object.keys(declared?.output.properties ?? {})).toEqual(["picture"]);
    // Room for the heaviest picture as base64 with its prefix, and nothing much larger.
    const longest = `data:image/jpeg;base64,${Buffer.alloc(BOT_PICTURE_MAX_BYTES, 5).toString("base64")}`.length;
    const room = declared?.output.properties.picture?.maxLength ?? 0;
    expect(room).toBeGreaterThanOrEqual(longest);
    expect(room).toBeLessThan(longest + 64);
  });
});

describe("agent.bots.list.v1", () => {
  const dead = (id: string, conversationId: string, status: DeadLetterEntry["status"]): DeadLetterEntry => ({ id, conversationId, source: "webhook", prompt: "p", error: "e", failedAt: 1, attempts: 1, status });
  const seed = (kv: Map<string, unknown>) => {
    seedChats(kv, [
      chat("b_triage", "Inbox triage", 300, [], {
        bot: true, botRole: "Sorts incoming mail", botMode: "ask", lastStatus: "error",
        botHealth: { consecutiveFailures: 3, circuitOpen: true, totalRuns: 5, successRuns: 2, failedRuns: 3 },
        botTriggers: [{ id: "t1", kind: "webhook", label: "Mail", enabled: true }, { id: "t2", kind: "schedule", label: "Hourly", enabled: false }],
      }),
      chat("b_brief", "Morning briefing", 200, [], { bot: true, botRole: "Researcher", lastStatus: "done", botTriggers: [{ id: "t3", kind: "schedule", label: "7am", enabled: true }] }),
      chat("b_flaky", "Release watcher", 250, [], { bot: true, botMode: "full", botHealth: { consecutiveFailures: 1, totalRuns: 2, successRuns: 1, failedRuns: 1 }, botTriggers: [{ id: "t4", kind: "event", label: "Off", enabled: false }] }),
      chat("b_old", "Old helper", 400, [], { bot: true, archived: true }),
      chat("c_plain", "Not a bot", 500, ["triage this"]),
    ]);
    kv.set("bot-dlq", [dead("d1", "b_triage", "pending"), dead("d2", "b_triage", "retrying"), dead("d3", "b_triage", "resolved"), dead("d4", "b_brief", "discarded")]);
  };

  it("lists bots with mode, circuit, failures, open dead letters and triggers, newest first", async () => {
    const { ctx, kv } = fakeCtx([]);
    seed(kv);
    const { bots } = await worker["agent.bots.list.v1"]({}, ctx as never);
    expect(bots.map((b) => b.id)).toEqual(["b_triage", "b_flaky", "b_brief"]);
    expect(bots[0]).toEqual({
      id: "b_triage", title: "Inbox triage", role: "Sorts incoming mail", mode: "ask", enabled: true, paused: true,
      circuitState: "open", consecutiveFailures: 3, deadLetterCount: 2, triggerCount: 1, lastStatus: "error", updatedAt: 300, look: { seed: "b_triage", icon: "triage" },
    });
    expect(bots[1]).toMatchObject({ id: "b_flaky", mode: "full", circuitState: "half_open", consecutiveFailures: 1, paused: true, triggerCount: 0, deadLetterCount: 0 });
    expect(bots[2]).toMatchObject({ id: "b_brief", role: "Researcher", mode: "read", circuitState: "closed", paused: false, enabled: true, triggerCount: 1, deadLetterCount: 0, lastStatus: "done" });
  });

  it("filters by q or query on the name or role, and includes archived bots on request", async () => {
    const { ctx, kv } = fakeCtx([]);
    seed(kv);
    expect((await worker["agent.bots.list.v1"]({ q: "TRIAGE" }, ctx as never)).bots.map((b) => b.id)).toEqual(["b_triage"]);
    expect((await worker["agent.bots.list.v1"]({ query: "researcher" }, ctx as never)).bots.map((b) => b.id)).toEqual(["b_brief"]);
    expect((await worker["agent.bots.list.v1"]({ q: "incoming mail" }, ctx as never)).bots.map((b) => b.id)).toEqual(["b_triage"]);
    const withArchived = await worker["agent.bots.list.v1"]({ includeDisabled: true }, ctx as never);
    expect(withArchived.bots.map((b) => b.id)).toEqual(["b_old", "b_triage", "b_flaky", "b_brief"]);
    expect(withArchived.bots[0]).toMatchObject({ enabled: false });
    expect((await worker["agent.bots.list.v1"]({ limit: 1 }, ctx as never)).bots).toHaveLength(1);
  });

  it("is empty with no bots", async () => {
    const { ctx } = fakeCtx([]);
    expect(await worker["agent.bots.list.v1"]({}, ctx as never)).toEqual({ bots: [] });
  });
});

describe("agent.bot.trigger.v1 cross-app alias contract", () => {
  it("accepts botId, event, object payload and dedupeKey on a triggerless bot, clamps mode, and deduplicates repeats", async () => {
    const { ctx, kv } = fakeCtx([
      [{ type: "text", text: "Handled task tsk_1." }, { type: "done", stopReason: "end_turn" }],
    ]);
    seedChats(kv, [chat("b_assign", "Board helper", 100, [], { bot: true, botMode: "read" })]);

    const first = await worker["agent.bot.trigger.v1"](
      {
        botId: "b_assign",
        event: "teamboard.task.assigned",
        payload: { taskId: "tsk_1", title: "Ship Wave 2" },
        dedupeKey: "task:tsk_1:b_assign",
      },
      ctx as never,
    );
    expect(first).toMatchObject({
      fired: true,
      triggered: true,
      conversationId: "b_assign",
      status: "done",
    });
    expect(first.runId).toMatch(/^run_/);
    const savedRun = kv.get(`run:${first.runId}`) as { mode?: string } | undefined;
    expect(savedRun?.mode).toBe("read");

    const second = await worker["agent.bot.trigger.v1"](
      {
        botId: "b_assign",
        event: "teamboard.task.assigned",
        payload: { taskId: "tsk_1", title: "Ship Wave 2" },
        dedupeKey: "task:tsk_1:b_assign",
      },
      ctx as never,
    );
    expect(second).toMatchObject({
      fired: false,
      triggered: false,
      duplicate: true,
      deduplicated: true,
      reason: "duplicate",
      skippedReason: "duplicate",
      conversationId: "b_assign",
    });
  });
});

it("passes project scope through hook and background process calls", async () => {
  const { ctx, calls } = fakeCtx([]);
  const platform = createWorkerPlatform(ctx as never);
  const scope = { workspace: "acct/team", project: "project-1" };
  await platform.runHookCommand!({ command: "sh", stdin: "", timeoutMs: 10 }, scope);
  await platform.bgStart!({ command: "sh", args: ["-c", "echo hi"] }, scope);
  expect(calls.filter(c => c.cap === "host.process").map(c => ({ op: c.op, context: c.args.context }))).toEqual([
    { op: "run", context: scope }, { op: "start", context: scope },
  ]);
});

it("runs async children in a worker parent and delivers the result before returning", async () => {
  const { ctx, kv, calls } = fakeCtx([
    [{ type: "tool_use", id: "delegate", name: "delegate", input: { task: "child", mode: "async" } }, { type: "done", stopReason: "tool_use" }],
    [{ type: "text", text: "child report" }, { type: "done", stopReason: "end_turn" }],
    [{ type: "text", text: "waiting" }, { type: "done", stopReason: "end_turn" }],
    [{ type: "text", text: "all finished" }, { type: "done", stopReason: "end_turn" }],
    [{ type: "text", text: "all finished" }, { type: "done", stopReason: "end_turn" }],
  ]);
  const out = await worker["agent.ask.v1"]({ prompt: "delegate this" }, ctx as never);
  const run = kv.get(`run:${out.runId}`) as Run;
  expect(out.status).toBe("done");
  expect(run.childJobs).toHaveLength(1);
  expect(run.childJobs![0]).toMatchObject({ state: "done", delivered: true });
  expect(calls.filter(c => c.cap === "model" && c.op === "complete").some(c => JSON.stringify(c.args.messages).includes("[async-child:"))).toBe(true);
});

it("accepts bounded async action delegation", async () => {
  const { ctx } = fakeCtx([[{ type: "text", text: "child report" }, { type: "done", stopReason: "end_turn" }]]);
  await expect(worker["agent.delegate.v1"]({ task: "child", mode: "async" }, ctx as never)).resolves.toMatchObject({ status: "done", report: "child report" });
});

it.each([{ clean: true, head: "base", removes: true }, { clean: false, head: "base", removes: false }, { clean: true, head: "commit", removes: false }])("delegates into a worker worktree and retains changes: %j", async ({ clean, head, removes }) => {
  const { ctx, calls } = fakeCtx([[{ type: "text", text: "child report" }, { type: "done", stopReason: "end_turn" }]]);
  const cap = ctx.cap;
  ctx.cap = async (capability, op, args) => {
    if (capability !== "host.git") return cap(capability, op, args);
    calls.push({ cap: capability, op, args });
    if (op === "worktreeAdd") return { path: "/repo/.worktrees/child", branch: args.branch, repo: "/repo", head: "base" };
    if (op === "status") return { clean, head };
    if (op === "worktreeRemove") return { removed: true };
    throw new Error(op);
  };
  const out = await worker["agent.delegate.v1"]({ task: "child", isolation: "worktree", base: "main" }, ctx as never);
  expect(out.status).toBe("done");
  expect(calls.find(c => c.op === "worktreeAdd")?.args).toMatchObject({ base: "main" });
  expect(calls.find(c => c.op === "status")?.args).toEqual({ repo: "/repo/.worktrees/child" });
  expect(calls.some(c => c.op === "worktreeRemove")).toBe(removes);
  expect(out.report.includes("Worktree retained")).toBe(!removes);
});

it("cancels unbound worker jobs before the host deadline and recovers expired jobs on a later invocation", async () => {
  vi.useFakeTimers();
  try {
    const { ctx, kv } = fakeCtx([]);
    const platform = createWorkerPlatform({ ...ctx, deadlineAt: Date.now() + 6_000 } as never);
    const run = { id: "parent", childJobs: [] } as unknown as Run;
    const jobs = new ChildJobs(platform, run, "timeout-root", 0, () => platform.store.set("run:parent", run));
    let aborted = false;
    jobs.start(async (_bind, lifetime) => {
      lifetime.signal.addEventListener("abort", () => { aborted = true; });
      return new Promise<ContentBlock>(() => {});
    });
    const mailboxWait = jobs.wait(undefined, 60_000);
    const settle = jobs.settle(false, undefined, async () => Date.now() < platform.deadlineAt! - 5_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await settle;
    await mailboxWait;
    expect(aborted).toBe(true);
    expect(kv.get("run:parent")).toMatchObject({ childJobs: [{ state: "stopped" }] });
    const expired = { ...run, childJobs: [{ ...run.childJobs![0], state: "running", ownerDeadlineAt: Date.now() - 1 }] };
    kv.set("run:parent", expired);
    const next = new AgentStore(createWorkerPlatform(ctx as never).store);
    expect((await next.getRun("parent"))?.childJobs![0].state).toBe("stopped");
  } finally { vi.useRealTimers(); }
});

it("aborts stalled worker model calls at the action deadline with time to save", async () => {
  vi.useFakeTimers();
  try {
    const { ctx, kv } = fakeCtx([]);
    const cap = ctx.cap;
    ctx.cap = async (capability, op, args) => capability === "model" && op === "complete" ? new Promise(() => {}) : cap(capability, op, args);
    const result = worker["agent.ask.v1"]({ prompt: "wait" }, { ...ctx, deadlineAt: Date.now() + 6_000 } as never);
    await vi.advanceTimersByTimeAsync(1_000);
    const out = await result;
    expect(out.status).toBe("stopped");
    expect(kv.get(`run:${out.runId}`)).toMatchObject({ status: "stopped" });
  } finally { vi.useRealTimers(); }
});

it("settles a stalled async child when the worker parent reaches its deadline", async () => {
  vi.useFakeTimers();
  try {
    const { ctx, kv } = fakeCtx([
      [{ type: "tool_use", id: "d", name: "delegate", input: { task: "stalled child", mode: "async" } }, { type: "done", stopReason: "tool_use" }],
      [{ type: "text", text: "parent finished" }, { type: "done", stopReason: "end_turn" }],
    ]);
    const cap = ctx.cap;
    let complete = 0;
    ctx.cap = async (capability, op, args) => {
      if (capability === "model" && op === "complete" && ++complete === 2) return new Promise(() => {});
      return cap(capability, op, args);
    };
    const result = worker["agent.ask.v1"]({ prompt: "delegate this" }, { ...ctx, deadlineAt: Date.now() + 6_000 } as never);
    await vi.advanceTimersByTimeAsync(2_000);
    const out = await result;
    expect(out.status).toBe("stopped");
    expect(kv.get(`run:${out.runId}`)).toMatchObject({ childJobs: [{ state: "stopped" }] });
  } finally { vi.useRealTimers(); }
});

it("bounds a stalled worker action call before the host cutoff", async () => {
  vi.useFakeTimers();
  try {
    const { ctx } = fakeCtx([
      [{ type: "tool_use", id: "note", name: "notes__create__v1", input: { text: "a" } }, { type: "done", stopReason: "tool_use" }],
    ], () => new Promise(() => {}));
    const result = worker["agent.ask.v1"]({ prompt: "save" }, { ...ctx, deadlineAt: Date.now() + 6_000 } as never);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await result).status).toBe("stopped");
  } finally { vi.useRealTimers(); }
});

it("preserves live worker jobs and atomically stops jobs whose owner heartbeat expired", async () => {
  const { ctx, kv } = fakeCtx([]);
  const store = new AgentStore(createWorkerPlatform(ctx as never).store);
  const run = { id: "parent", status: "running", resume: { heartbeatAt: Date.now() }, childJobs: [{ id: "child", state: "running", ownerDeadlineAt: Date.now() + 600_000 }] };
  kv.set("run:parent", run);
  expect((await store.getRun("parent"))?.childJobs![0].state).toBe("running");
  run.resume.heartbeatAt -= 30_001;
  expect((await store.getRun("parent"))?.childJobs![0].state).toBe("stopped");
  expect(kv.get("run:parent")).toMatchObject({ childJobs: [{ state: "stopped" }] });
});
