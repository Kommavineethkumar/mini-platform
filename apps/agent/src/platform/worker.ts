// The platform for the agent loop running headless in the host's worker runtime (QuickJS).
// Model streams arrive as one array of chunks (the runtime collects them); invocations wait on the host side.
import type { WorkerCtx } from "@mini/sdk/worker";
import { asSkillBody, asSkills } from "../core/skills";
import type { AgentPlatform, CompleteRequest, InvokeResponse, Mode, ModelChunk, Run, WaitResult, RunContext } from "../core/types";
import { answerOf, askAndWait, asActions, asWaitStatus, islandText } from "./common";

/** Host-side wait for a person's decision per invoke (the runtime caps the whole call at the action timeout). */
const INVOKE_WAIT_MS = 120_000;


/** Hook commands run through the app's own process capability, which has no per-run context: refuse rather than run a
 *  project's script in another workspace's folder. */
function sameContext(own: string | undefined, scope?: RunContext): boolean {
  return !scope?.project && (!scope?.workspace || scope.workspace === own);
}

export function createWorkerPlatform(ctx: WorkerCtx): AgentPlatform {
  const runs = new Map<string, Run>();
  return {
    hookSettings: async () => ctx.settings?.hooks,
    fileAgentSettings: async () => ctx.settings?.agents,
    fileCommandSettings: async () => ctx.settings?.commands,
    runHookCommand: async (input, scope) => {
      if (!sameContext(ctx.context?.workspace, scope)) throw new Error("Hook commands cannot run for a chat scoped to another workspace or project yet.");
      return ctx.cap("host.process", "run", input);
    },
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
      try {
        const r = await ctx.cap<Record<string, unknown>>("actions.invoke", "wait", { request: id, timeoutMs: INVOKE_WAIT_MS });
        const req = (r?.request && typeof r.request === "object" ? r.request : r) as Record<string, unknown>;
        const status = asWaitStatus(req?.status);
        const raw = (r?.result ?? req?.result) as InvokeResponse | undefined;
        const result = raw && typeof raw === "object" && "status" in raw ? raw : undefined;
        // The invoke that raised this request held the call for `waitMs` and, on Mini's host, ended with that `pending`
        // answer: an approval decided later is only recorded on the request (used up by the next matching invoke), never
        // run by that ended invocation. So `allowed` without a result means the action has not run (`WaitResult.execution`).
        return { status, decision: typeof req?.decision === "string" ? req.decision : undefined, answer: answerOf(req), result, ...(status === "allowed" && !result ? { execution: "not_run" as const } : {}) };
      } catch (e) {
        if ((e as { code?: string })?.code !== "not_found") throw e;
        // `not_found` does not say whether this host has no wait op (docs/CHANGE_REQUESTS.md) or no such request: either
        // way nothing proves the request was denied or expired, and someone may still approve it. It stays pending, so
        // the run never treats its action as withdrawn and its bot stays held for a person to check the request.
        return { status: "pending", note: "Mini could not learn this request's state from the host; it may still be approved." };
      }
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
      if (ev.type === "run") {
        runs.delete(ev.run.id);
        runs.set(ev.run.id, ev.run);
        while (runs.size > 16) runs.delete(runs.keys().next().value!);
      }
      if (ev.type !== "island") return;
      ctx.cap("notify", "island", { state: ev.state, text: islandText(ev.text, runs.values()) }).catch(() => {});
    },
    async endTask(task) {
      await ctx.cap("actions.invoke", "endTask", { task });
    },
  };
}
