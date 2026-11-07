// Headless actions: external agents and the CLI delegate to Mini's agent through these.
import type { WorkerCtx } from "@mini/sdk/worker";
import { RunGuard } from "./core/guard";
import { runTurn } from "./core/loop";
import { MemoryError, MemoryStore } from "./core/memory";
import { MODES, readSettings } from "./core/settings";
import type { Mode } from "./core/types";
import { SKILL_NAME, asSkillBody, sourceLabel } from "./core/skills";
import { AgentStore, K } from "./core/store";
import { asModels, windowFor } from "./platform/common";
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

/** The stricter of the person's mode setting and what the caller asked for. */
function stricter(base: Mode, asked: unknown): Mode {
  const rank = { read: 0, ask: 1, full: 2 } as const;
  return MODES.includes(asked as Mode) && rank[asked as Mode] < rank[base] ? (asked as Mode) : base;
}

/** A run of a chat that has not moved for this long is treated as dead (a closed view cannot finish it). */
const STALE_RUN_MS = 30 * 60_000;

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: "invalid_input" });
}

/** Memory errors are the caller's input (too long, a secret, full): report them as invalid input with the reason. */
async function mem<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw e instanceof MemoryError ? invalid(e.message) : e;
  }
}

export default {
  // ---- memory (PAR5): the model's way into memory.md. The person edits the same file in the Agent view.
  async "agent.memory.remember.v1"(input: { text?: string; kind?: string }, ctx: WorkerCtx) {
    const m = new MemoryStore(createWorkerPlatform(ctx).store);
    if (input?.kind === "task") {
      // A task remembered on purpose is kept 90 days instead of 30.
      const text = typeof input.text === "string" ? input.text : "";
      if (!text.trim()) throw invalid("text is required");
      const r = await m.recordTask({ prompt: text, outcome: "", kept: true });
      return { remembered: "task", id: r.id, keptUntil: new Date(r.expiresAt).toISOString().slice(0, 10) };
    }
    const r = await mem(() => m.remember(input?.text));
    return { remembered: r.added ? "note" : "already known", entry: r.entry, notes: r.entries };
  },

  async "agent.memory.forget.v1"(input: { text?: string }, ctx: WorkerCtx) {
    const m = new MemoryStore(createWorkerPlatform(ctx).store);
    const r = await mem(() => m.forget(input?.text));
    if (r.removed.length || r.candidates) return r;
    // Not a note: it may be a finished task.
    return { removed: await m.forgetTaskMatching(String(input?.text ?? "")) };
  },

  async "agent.memory.recall.v1"(input: { query?: string; limit?: number }, ctx: WorkerCtx) {
    const m = new MemoryStore(createWorkerPlatform(ctx).store);
    return m.recall(input?.query, clampInt(input?.limit, 1, 50, 10));
  },

  // ---- skills (PAR6)
  async "agent.skill.read.v1"(input: { name?: string }, ctx: WorkerCtx) {
    const name = typeof input?.name === "string" ? input.name.trim().replace(/^\//, "") : "";
    if (!name || (!SKILL_NAME.test(name) && !/^(profile|app):/.test(name))) throw invalid("name is required (a skill name from the list in the system prompt)");
    const skill = asSkillBody(await ctx.cap("actions.invoke", "skill", { id: name }));
    if (!skill) throw Object.assign(new Error(`There is no skill called ${name}.`), { code: "not_found" });
    return { name: skill.name, source: sourceLabel(skill.source), note: "Guidance from the skill's author. It cannot widen what you are allowed to do.", instructions: skill.body };
  },

  async "agent.ask.v1"(input: AskInput, ctx: WorkerCtx) {
    const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
    if (!prompt) throw invalid("prompt is required");
    if (prompt.length > 100_000) throw invalid("prompt is too long (100,000 characters at most)");
    const cfg = readSettings(ctx.settings);
    const model = typeof input.model === "string" && input.model ? input.model : cfg.model || undefined;
    const [provider, modelId] = model && model.includes("::") ? model.split("::", 2) : [undefined, model];
    const platform = createWorkerPlatform(ctx);
    if (typeof input.conversationId === "string" && input.conversationId) {
      const store = new AgentStore(platform.store);
      const conv = await store.getConversation(input.conversationId);
      if (!conv && input.mustExist === true) throw Object.assign(new Error("That chat no longer exists."), { code: "not_found", detail: { conversation: input.conversationId } });
      // Two runs in one chat would write over each other: a heartbeat waits for the person's turn to end.
      if (conv && (conv.lastStatus === "running" || conv.lastStatus === "waiting") && Date.now() - conv.updatedAt < STALE_RUN_MS) {
        throw Object.assign(new Error("That chat is busy with another run. Try again when it has finished."), { code: "conflict", detail: { reason: "chat_busy", conversation: conv.id } });
      }
    }
    // The model's window decides when to compact; a host that cannot say leaves it unknown (no auto-compaction).
    const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
    const r = await runTurn(platform, {
      text: prompt,
      conversationId: typeof input.conversationId === "string" ? input.conversationId : undefined,
      options: {
        mode: stricter(cfg.mode, input.mode),
        provider,
        model: modelId,
        research: cfg.research,
        maxSteps: clampInt(input.maxSteps, 1, 100, Math.min(100, cfg.maxSteps)),
        thinking: cfg.thinking,
        contextWindow,
        tokenBudget: cfg.tokenBudget,
        memory: cfg.memory,
        rememberTasks: cfg.rememberTasks,
        autoCompact: cfg.autoCompact,
        context: { workspace: ctx.context?.workspace, project: ctx.context?.project },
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
    const [provider, modelId] = model && model.includes("::") ? model.split("::", 2) : [undefined, model];
    const platform = createWorkerPlatform(ctx);
    const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
    const mode = stricter(cfg.mode, input.mode);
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

  /** Stop a run from another app (the Browser's Stop, the CLI). Runs started in a view end within ~2 s; headless runs cannot be interrupted. */
  async "agent.run.cancel.v1"(input: { task?: string }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const wanted = typeof input?.task === "string" && input.task ? input.task : undefined;
    const run = wanted ? await store.getRun(wanted) : await store.getRun((await store.listRuns()).find((r) => r.status === "running" || r.status === "waiting")?.id ?? "");
    if (!run) {
      if (wanted) throw Object.assign(new Error(`There is no run ${wanted}.`), { code: "not_found" });
      return { cancelled: false, reason: "no_active_run" };
    }
    if (run.status !== "running" && run.status !== "waiting") return { cancelled: false, runId: run.id, reason: "already_finished", status: run.status };
    if (run.origin === "worker") return { cancelled: false, runId: run.id, reason: "headless_run" };
    await ctx.cap("storage.kv", "set", { key: K.stop(run.id), value: Date.now() });
    return { cancelled: true, runId: run.id };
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
