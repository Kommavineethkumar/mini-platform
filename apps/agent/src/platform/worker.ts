// The platform for the agent loop running headless in the host's worker runtime (QuickJS).
// Model streams arrive as one array of chunks (the runtime collects them); invocations wait on the host side.
import type { WorkerCtx } from "@mini/sdk/worker";
import { asSkillBody, asSkills } from "../core/skills";
import type { AgentPlatform, CompleteRequest, InvokeResponse, Mode, ModelChunk, WaitResult } from "../core/types";
import { answerOf, askAndWait, asActions } from "./common";

/** Host-side wait for a person's decision per invoke (the runtime caps the whole call at the action timeout). */
const INVOKE_WAIT_MS = 120_000;

export function createWorkerPlatform(ctx: WorkerCtx): AgentPlatform {
  let waitOpMissing = false;
  return {
    async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
      const out = await ctx.cap<unknown>("model", "complete", req);
      const chunks = Array.isArray(out) ? out : out && typeof out === "object" && Array.isArray((out as { chunks?: unknown }).chunks) ? (out as { chunks: unknown[] }).chunks : [out];
      for (const c of chunks) yield c as ModelChunk;
    },
    async listSkills() {
      try {
        return asSkills(await ctx.cap("actions.invoke", "skills", {}));
      } catch {
        return [];
      }
    },
    async readSkill(id) {
      return asSkillBody(await ctx.cap("actions.invoke", "skill", { id }));
    },
    // No askBudget: nobody is there to answer, so a headless run that reaches its budget stops.
    async listTools() {
      return asActions(await ctx.cap("actions.invoke", "list", {}));
    },
    async invoke(action, input, task, mode?: Mode): Promise<InvokeResponse> {
      // waitMs: the host holds the call until someone decides, then runs it, so headless runs need no polling.
      return ctx.cap<InvokeResponse>("actions.invoke", "invoke", { action, input, task, waitMs: INVOKE_WAIT_MS, ...(mode ? { mode } : {}) });
    },
    ask(task, q, onRequest, signal) {
      return askAndWait((args) => ctx.cap("actions.invoke", "ask", args), (id, s) => this.waitRequest(id, s), task, q, onRequest, signal);
    },
    async waitRequest(id): Promise<WaitResult> {
      if (!waitOpMissing) {
        try {
          const r = await ctx.cap<Record<string, unknown>>("actions.invoke", "wait", { request: id, timeoutMs: INVOKE_WAIT_MS });
          const req = (r?.request && typeof r.request === "object" ? r.request : r) as Record<string, unknown>;
          return { status: String(req?.status ?? "pending") as WaitResult["status"], decision: typeof req?.decision === "string" ? req.decision : undefined, answer: answerOf(req) };
        } catch (e) {
          if ((e as { code?: string })?.code !== "not_found") throw e;
          waitOpMissing = true;
        }
      }
      // No wait op on this host (docs/CHANGE_REQUESTS.md): the invoke above already waited its share.
      return { status: "expired", note: "No decision arrived while the agent was running headless." };
    },
    store: {
      async compareExchange(key, expected, replacement) {
        const wrap = (v: unknown) => v === undefined ? { present: false } : { present: true, value: v };
        const r = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: ctx.context?.workspace });
        if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
        return r.swapped;
      },
      async get(key) {
        const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key });
        return (r?.value ?? undefined) as never;
      },
      async set(key, value) {
        await ctx.cap("storage.kv", "set", { key, value });
      },
      async delete(key) {
        await ctx.cap("storage.kv", "delete", { key });
      },
    },
    personStore: {
      async get(key) {
        const r = await ctx.cap<{ value?: unknown }>("storage.person", "get", { key });
        return (r?.value ?? undefined) as never;
      },
      async set(key, value, o) {
        await ctx.cap("storage.person", "set", { key, value, ...(o?.aboutMe ? { aboutMe: true } : {}) });
      },
      async delete(key) {
        await ctx.cap("storage.person", "delete", { key });
      },
    },
    emit(ev) {
      if (ev.type !== "island") return;
      const progress = ev.progress && ev.progress.total ? ev.progress.done / ev.progress.total : undefined;
      ctx.cap("notify", "island", { state: ev.state, text: ev.text, ...(progress !== undefined ? { progress } : {}) }).catch(() => {});
    },
    async endTask(task) {
      await ctx.cap("actions.invoke", "endTask", { task });
    },
  };
}
