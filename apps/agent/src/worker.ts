// Headless actions: external agents and the CLI delegate to Mini's agent through these.
import type { WorkerCtx } from "@mini/sdk/worker";
import { BOT_LIMITS, isBotScope } from "./core/bot-limits";
import { HeadlessControl } from "./core/control";
import { RunGuard, stricterMode } from "./core/guard";
import { botStateKey, clearBotState, readBotState, runTurn } from "./core/loop";
import { MemoryEngine, forget, recall, remember, type Caller, type MemoryContext, type RecallInput, type RememberInput, type Who } from "./core/memory";
import { MODES, readSettings } from "./core/settings";
import type { Conversation, Mode, Run } from "./core/types";
import { SKILL_NAME, asSkillBody, sourceLabel } from "./core/skills";
import { AgentStore, K } from "./core/store";
import { asModels, parseModelKey, windowFor } from "./platform/common";
import { createWorkerPlatform } from "./platform/worker";
import { needsYouWidget, runsWidget } from "./core/widgets";

interface AskInput {
  prompt: string;
  maxSteps?: number;
  conversationId?: string;
  model?: string;
  /** A stricter mode than the person's setting (never a looser one). */
  mode?: string;
  /** Fail with not_found when the chat is gone, instead of starting a new one (heartbeat routines). */
  mustExist?: boolean;
}

/** A headless run is one action with a 10 minute limit: a pause longer than this ends the run instead of letting the host kill it. */
const HEADLESS_PAUSE_LIMIT_MS = 9 * 60_000;

/** A run of a chat that has not moved for this long is treated as dead (a closed view cannot finish it). */
const STALE_RUN_MS = 30 * 60_000;

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
}

async function findRun(ctx: WorkerCtx, task: unknown): Promise<{ run: Run } | { result: Record<string, unknown> }> {
  const store = new AgentStore(createWorkerPlatform(ctx).store);
  const wanted = typeof task === "string" && task ? task : undefined;
  const run = wanted ? await store.getRun(wanted) : await store.getRun((await store.listRuns()).find((r) => r.status === "running" || r.status === "waiting")?.id ?? "");
  if (!run) {
    if (wanted) throw Object.assign(new Error(`There is no run ${wanted}.`), { code: "not_found" });
    return { result: { cancelled: false, reason: "no_active_run" } };
  }
  if (run.status !== "running" && run.status !== "waiting") return { result: { cancelled: false, runId: run.id, reason: "already_finished", status: run.status } };
  return { run };
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: "invalid_input" });
}

/** Who is calling a memory action, from the run record and the actor: provenance and the guard's flag come from the host's record, not from the model. */
async function caller(ctx: WorkerCtx): Promise<{ engine: MemoryEngine; c: Caller }> {
  const platform = createWorkerPlatform(ctx);
  const cfg = readSettings(ctx.settings);
  const store = new AgentStore(platform.store);
  const kind = ctx.actor?.kind;
  const runId = kind === "agent" && typeof ctx.task === "string" && ctx.task ? ctx.task : undefined;
  const run = runId ? await store.getRun(runId).catch(() => undefined) : undefined;
  const conv = run ? await store.getConversation(run.conversationId).catch(() => undefined) : undefined;
  const web = run ? [...new Set(run.sources.map((s) => hostOf(s.url)).filter(Boolean))].slice(0, 3) : undefined;
  const who: Who = {
    author: kind === "external" ? "external" : kind === "user" ? "person" : "agent",
    runId,
    chatId: run?.conversationId,
    flagged: !!run?.guard?.flagged,
    ...(web?.length ? { web } : {}),
  };
  if (conv?.memoryOff) throw invalid("Memory is off for this chat.");
  const mctx: MemoryContext = { workspace: ctx.context?.workspace, org: ctx.context?.org, project: conv?.projectId ?? ctx.context?.project, chatId: run?.conversationId, projectName: conv?.project };
  return { engine: new MemoryEngine({ kv: platform.store, person: platform.personStore, config: cfg.memoryConfig }), c: { who, ctx: mctx } };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export default {
  // ---- memory (PAR5, MEM2): typed items with provenance. The person edits them in the Agent view's Memory sheet.
  async "agent.memory.remember.v1"(input: RememberInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return remember(engine, input, c);
  },

  async "agent.memory.forget.v1"(input: { text?: string; id?: string }, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return forget(engine, input, c);
  },

  async "agent.memory.recall.v1"(input: RecallInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return recall(engine, input, c);
  },

  // ---- skills (PAR6)
  async "agent.skill.read.v1"(input: { name?: string }, ctx: WorkerCtx) {
    const name = typeof input?.name === "string" ? input.name.trim().replace(/^\//, "") : "";
    if (!name || (!SKILL_NAME.test(name) && !/^(profile|app):/.test(name))) throw invalid("name is required (a skill name from the list in the system prompt)");
    const skill = asSkillBody(await ctx.cap("actions.invoke", "skill", { id: name }));
    if (!skill) throw Object.assign(new Error(`There is no skill called ${name}.`), { code: "not_found" });
    return { name: skill.name, source: sourceLabel(skill.source), note: "Guidance from the skill's author. It cannot widen what you are allowed to do.", instructions: skill.body };
  },

  async "agent.bot.create.v1"(input: {
    title?: string; role?: string; instructions?: string; mode?: Mode; model?: string; allowedActions?: string[]; triageModel?: string; scheduleHint?: string;
    botRole?: string; botInstructions?: string; botMode?: Mode; botModel?: string; botAllowedActions?: string[];
  }, ctx: WorkerCtx) {
    const title = typeof input?.title === "string" ? input.title.trim().slice(0, 120) : "";
    if (!title) throw invalid("title is required");
    const mode = input.mode ?? input.botMode;
    const role = input.role ?? input.botRole;
    const instructions = input.instructions ?? input.botInstructions;
    const model = input.model ?? input.botModel;
    const allowedActions = input.allowedActions ?? input.botAllowedActions;
    if (mode !== undefined && !MODES.includes(mode)) throw invalid("mode must be read, ask, or full");
    // The Studio edits a bot with the same limits, so nothing given here is cut or dropped later.
    if (role !== undefined && (typeof role !== "string" || role.trim().length > BOT_LIMITS.role)) throw invalid(`role must be at most ${BOT_LIMITS.role} characters`);
    if (allowedActions !== undefined && (!Array.isArray(allowedActions) || allowedActions.length > BOT_LIMITS.scopes || allowedActions.some((x) => !isBotScope(typeof x === "string" ? x.trim() : x)))) {
      throw invalid(`allowedActions must contain at most ${BOT_LIMITS.scopes} action patterns (letters, digits and . _ - : *, at most ${BOT_LIMITS.scope} characters each)`);
    }
    if (input.triageModel !== undefined && (typeof input.triageModel !== "string" || input.triageModel.length > 200)) throw invalid("triageModel must be at most 200 characters");
    if (input.scheduleHint !== undefined && (typeof input.scheduleHint !== "string" || input.scheduleHint.length > 2000)) throw invalid("scheduleHint must be at most 2000 characters");
    const platform = createWorkerPlatform(ctx);
    const now = Date.now();
    const conversation: Conversation = {
      id: `bot_${globalThis.crypto.randomUUID()}`,
      title,
      createdAt: now,
      updatedAt: now,
      items: [],
      history: [],
      bot: true,
      titleSet: true,
      ...(typeof role === "string" && role.trim() ? { botRole: role.trim() } : {}),
      ...(typeof instructions === "string" && instructions.trim() ? { botInstructions: instructions.trim().slice(0, BOT_LIMITS.instructions) } : {}),
      ...(mode ? { botMode: mode } : {}),
      ...(typeof model === "string" && model.trim() ? { botModel: model.trim().slice(0, 200) } : {}),
      ...(typeof input.triageModel === "string" && input.triageModel.trim() ? { botTriageModel: input.triageModel.trim() } : {}),
      ...(typeof input.scheduleHint === "string" && input.scheduleHint.trim() ? { botScheduleHint: input.scheduleHint.trim() } : {}),
      ...(allowedActions?.length ? { botAllowedActions: [...new Set(allowedActions.map((x) => x.trim()))] } : {}),
    };
    await new AgentStore(platform.store).saveConversation(conversation);
    return { conversationId: conversation.id, title, bot: true, conversation: { id: conversation.id, title, bot: true } };
  },

  async "agent.bot.state.v1"(input: { conversationId?: string; clear?: boolean; value?: string }, ctx: WorkerCtx) {
    const conversationId = typeof input?.conversationId === "string" ? input.conversationId.trim() : "";
    if (!conversationId) throw invalid("conversationId is required");
    const platform = createWorkerPlatform(ctx);
    const store = new AgentStore(platform.store);
    if (!(await store.getConversation(conversationId))?.bot) throw Object.assign(new Error("That bot does not exist."), { code: "not_found" });
    if (input.clear) {
      await store.withBotLock(conversationId, () => clearBotState(platform.store, conversationId), true);
    } else if (input.value !== undefined) {
      let value: unknown;
      try { value = JSON.parse(input.value); } catch { throw invalid("value must be a JSON object"); }
      if (!value || typeof value !== "object" || Array.isArray(value) || new TextEncoder().encode(input.value).byteLength > 4096) throw invalid("value must be a JSON object no larger than 4 KB");
      await store.withBotLock(conversationId, () => platform.store.set(botStateKey(conversationId), value), true);
    }
    return { conversationId, state: await readBotState(platform.store, conversationId) ?? "{}" };
  },

  async "agent.ask.v1"(input: AskInput, ctx: WorkerCtx) {
    const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
    if (!prompt) throw invalid("prompt is required");
    if (prompt.length > 100_000) throw invalid("prompt is too long (100,000 characters at most)");
    const cfg = readSettings(ctx.settings);
    const platform = createWorkerPlatform(ctx);
    let botConversation: Conversation | undefined;
    if (typeof input.conversationId === "string" && input.conversationId) {
      const store = new AgentStore(platform.store);
      const conv = await store.getConversation(input.conversationId);
      if (conv?.bot) botConversation = conv;
      if (!conv && input.mustExist === true) throw Object.assign(new Error("That chat no longer exists."), { code: "not_found", detail: { conversation: input.conversationId } });
      // Two runs in one chat would write over each other: a heartbeat waits for the person's turn to end.
      if (conv && !conv.bot && (conv.lastStatus === "running" || conv.lastStatus === "waiting") && Date.now() - conv.updatedAt < STALE_RUN_MS) {
        throw Object.assign(new Error("That chat is busy with another run. Try again when it has finished."), { code: "conflict", detail: { reason: "chat_busy", conversation: conv.id } });
      }
    }
    const bot = !!botConversation;
    const model = typeof input.model === "string" && input.model
      ? input.model
      : botConversation?.botTriageModel ?? botConversation?.botModel ?? cfg.model ?? undefined;
    const { provider, model: modelId } = parseModelKey(model);
    // The model's window decides when to compact; a host that cannot say leaves it unknown (no auto-compaction).
    const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
    // A headless run can be paused, resumed and stopped from outside: it looks for the request at each step (see HeadlessControl).
    const ac = new AbortController();
    let watched = "";
    const control = new HeadlessControl(
      async () => {
        if (!watched) return {};
        const [stop, ctl] = await Promise.all([platform.store.get(K.stop(watched)), platform.store.get<{ cmd?: string; at?: number }>(K.ctl(watched))]);
        return { stop, ctl };
      },
      () => ac.abort(),
      { deadline: Date.now() + HEADLESS_PAUSE_LIMIT_MS },
    );
    const r = await runTurn(platform, {
      text: prompt,
      conversationId: typeof input.conversationId === "string" ? input.conversationId : undefined,
      mustExist: input.mustExist === true,
      signal: ac.signal,
      onRun: (run) => {
        watched = run.id;
      },
      options: {
        control,
        memoryConfig: cfg.memoryConfig,
        context: { workspace: ctx.context?.workspace, project: ctx.context?.project, org: ctx.context?.org },
        mode: bot
          ? botConversation?.botMode ? stricterMode(cfg.mode, input.mode ?? botConversation.botMode) : "read"
          : stricterMode(cfg.mode, input.mode),
        provider,
        model: modelId,
        primaryModel: bot ? botConversation?.botModel ?? cfg.model ?? undefined : undefined,
        research: cfg.research,
        maxSteps: clampInt(input.maxSteps, 1, 100, Math.min(100, cfg.maxSteps)),
        thinking: cfg.thinking,
        contextWindow,
        tokenBudget: cfg.tokenBudget,
        memory: cfg.memory,
        rememberTasks: cfg.rememberTasks,
        autoCompact: cfg.autoCompact,
        origin: "worker",
      },
    });
    if (r.run.status === "error") {
      throw Object.assign(new Error(r.run.error ?? "The agent run failed."), { code: "upstream_error", detail: { runId: r.run.id } });
    }
    return {
      text: r.text,
      runId: r.run.id,
      conversationId: r.conversation.id,
      status: r.run.status,
      steps: r.run.steps.filter((x) => x.kind === "tool").length,
      ...(control.timedOut ? { note: "The run was paused longer than a headless run can wait, so it was stopped." } : {}),
    };
  },

  /**
   * A sub-task for a sub-agent with a clean context (H19). The agent's own loop offers the same thing as its `delegate` tool,
   * with the sub-agent's steps shown under the parent run; this action is for other callers (the CLI, other apps, routines).
   * Every tool call the sub-agent makes goes through the dispatcher under the stricter of the person's mode and `mode`.
   */
  async "agent.delegate.v1"(input: { task?: string; model?: string; maxSteps?: number; mode?: string }, ctx: WorkerCtx) {
    const task = typeof input?.task === "string" ? input.task.trim() : "";
    if (!task) throw invalid("task is required");
    if (task.length > 100_000) throw invalid("task is too long (100,000 characters at most)");
    const cfg = readSettings(ctx.settings);
    const model = typeof input.model === "string" && input.model ? input.model : cfg.model || undefined;
    const { provider, model: modelId } = parseModelKey(model);
    const platform = createWorkerPlatform(ctx);
    const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
    const mode = stricterMode(cfg.mode, input.mode);
    const parentRun = typeof ctx.task === "string" && ctx.task ? ctx.task : "";
    const r = await runTurn(platform, {
      text: task,
      options: {
        mode,
        provider,
        model: modelId,
        research: false,
        maxSteps: clampInt(input.maxSteps, 1, 50, 25),
        thinking: cfg.thinking,
        contextWindow,
        tokenBudget: cfg.tokenBudget,
        memory: false,
        rememberTasks: false,
        autoCompact: cfg.autoCompact,
        context: { workspace: ctx.context?.workspace, project: ctx.context?.project },
        origin: "worker",
        parent: { runId: parentRun, stepId: "", guard: new RunGuard(mode) },
      },
    });
    if (r.run.status === "error") {
      throw Object.assign(new Error(r.run.error ?? "The sub-agent failed."), { code: "upstream_error", detail: { runId: r.run.id } });
    }
    return { report: r.text, runId: r.run.id, status: r.run.status, steps: r.run.steps.filter((x) => x.kind === "tool").length };
  },

  /** Stop a run from another app (the Browser's Stop, the CLI). A run in a view ends within ~2 s; a headless run ends at its next step. */
  async "agent.run.cancel.v1"(input: { task?: string }, ctx: WorkerCtx) {
    const found = await findRun(ctx, input?.task);
    if ("result" in found) return found.result;
    const run = found.run;
    await ctx.cap("storage.kv", "set", { key: K.stop(run.id), value: Date.now() });
    return { cancelled: true, runId: run.id, ...(run.origin === "worker" ? { note: "This run has no view, so it ends at its next step." } : {}) };
  },

  /**
   * Pause (or resume) a run from another app (the Browser's Pause, the CLI, a headless caller). The run holds at its next
   * step: `paused: true` is only reported once it has, until then it is `pausing`. A headless run can wait paused for a few
   * minutes at most (its action has a time limit); after that it stops.
   */
  async "agent.run.pause.v1"(input: { task?: string; resume?: boolean }, ctx: WorkerCtx) {
    const found = await findRun(ctx, input?.task);
    if ("result" in found) return { paused: false, ...found.result, requested: false };
    const run = found.run;
    const resume = input?.resume === true;
    await ctx.cap("storage.kv", "set", { key: K.ctl(run.id), value: { cmd: resume ? "resume" : "pause", at: Date.now() } });
    return resume
      ? { requested: true, paused: false, runId: run.id }
      : { requested: true, paused: run.paused === true, pausing: run.paused !== true, runId: run.id, headless: run.origin === "worker", ...(run.origin === "worker" ? { note: "A headless run can stay paused for a few minutes at most, then it stops." } : {}) };
  },

  /** One run: its status and the plain text of its answer (CR V1: Voice speaks it). */
  async "agent.run.get.v1"(input: { task?: string }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const id = typeof input?.task === "string" ? input.task : "";
    const run = id ? await store.getRun(id) : undefined;
    if (!run) throw Object.assign(new Error(`There is no run ${id || "(none given)"}.`), { code: "not_found" });
    const text = run.segments.filter((s): s is { type: "text"; text: string } => s.type === "text").map((s) => s.text).join("\n\n").trim();
    return {
      runId: run.id,
      conversationId: run.conversationId,
      status: run.status,
      ...(run.paused ? { paused: true } : {}),
      ...(run.status !== "running" && run.status !== "waiting" && text ? { text: text.length > 8000 ? `${text.slice(0, 8000)}…` : text } : {}),
      ...(run.error ? { error: run.error } : {}),
      steps: run.steps.filter((x) => x.kind === "tool").length,
    };
  },

  async "agent.runs.list.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return { runs: (await store.listRuns()).slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },

  async "agent.widget.runs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return runsWidget(await store.listRuns(), input);
  },

  async "agent.widget.needs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const waiting = (await store.listRuns()).filter((r) => r.status === "waiting").slice(0, 20);
    const runs = (await Promise.all(waiting.map((r) => store.getRun(r.id)))).filter((r): r is NonNullable<typeof r> => !!r);
    return needsYouWidget(runs, input);
  },

  async "agent.conversations.list.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return { conversations: (await store.listConversations()).slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },
};
