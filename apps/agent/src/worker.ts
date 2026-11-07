// Headless actions: external agents and the CLI delegate to Mini's agent through these.
import type { WorkerCtx } from "@mini/sdk/worker";
import { runTurn } from "./core/loop";
import { AgentStore, K } from "./core/store";
import type { Mode } from "./core/types";
import { createWorkerPlatform } from "./platform/worker";
import { needsYouWidget, runsWidget } from "./core/widgets";

interface AskInput {
  prompt: string;
  maxSteps?: number;
  conversationId?: string;
  model?: string;
}

const MODES: Mode[] = ["ask", "full", "read"];

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: "invalid_input" });
}

export default {
  async "agent.ask.v1"(input: AskInput, ctx: WorkerCtx) {
    const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
    if (!prompt) throw invalid("prompt is required");
    if (prompt.length > 100_000) throw invalid("prompt is too long (100,000 characters at most)");
    const s = ctx.settings ?? {};
    const mode = MODES.includes(s.defaultMode as Mode) ? (s.defaultMode as Mode) : "ask";
    const model = typeof input.model === "string" && input.model ? input.model : typeof s.defaultModel === "string" && s.defaultModel ? s.defaultModel : undefined;
    const [provider, modelId] = model && model.includes("::") ? model.split("::", 2) : [undefined, model];
    const platform = createWorkerPlatform(ctx);
    const r = await runTurn(platform, {
      text: prompt,
      conversationId: typeof input.conversationId === "string" ? input.conversationId : undefined,
      options: {
        mode,
        provider,
        model: modelId,
        research: s.research === true,
        maxSteps: clampInt(input.maxSteps, 1, 100, clampInt(s.maxSteps, 1, 100, 25)),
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
