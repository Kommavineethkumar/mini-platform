// The platform for the agent loop running in the app's UI (iframe): SDK calls with the app token.
import type { Mini } from "@mini/sdk";
import { asSkillBody, asSkills } from "../core/skills";
import type { AgentEvent, AgentPlatform, BudgetQuestion, CompleteRequest, InvokeResponse, Mode, ModelChunk, RunContext, WaitResult } from "../core/types";
import { abortable, answerOf, askAndWait, asActions } from "./common";

export interface UiPlatformOptions {
  mini: Mini;
  token: string;
  hostUrl: string;
  onEvent: (ev: AgentEvent) => void;
  /** Ask the person whether a run over its token budget may go on. */
  onBudget: (q: BudgetQuestion, signal?: AbortSignal) => Promise<"continue" | "stop">;
}

const WAIT_SLICE_MS = 25_000;

export function createUiPlatform(o: UiPlatformOptions): AgentPlatform {
  const { mini } = o;
  const workspace = mini.context?.workspace;
  const host = o.hostUrl.replace(/\/+$/, "");
  return {
    complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
      return abortable(mini.capStream<ModelChunk>("model", "complete", req), signal);
    },
    async listSkills() {
      try {
        return asSkills(await mini.cap("actions.invoke", "skills", {}));
      } catch {
        return []; // older host: no skills
      }
    },
    async readSkill(id) {
      return asSkillBody(await mini.cap("actions.invoke", "skill", { id }));
    },
    askBudget: (q, signal) => o.onBudget(q, signal),
    async listTools() {
      try {
        return asActions(await mini.cap("actions.invoke", "list", {}));
      } catch {
        return asActions(await mini.actions.list());
      }
    },
    async invoke(action, input, task, mode?: Mode, context?: RunContext): Promise<InvokeResponse> {
      // A chat scoped to a project runs its calls in that project's context. Only the HTTP route takes a context.
      if (context?.workspace || context?.project) {
        const r = await fetch(`${host}/api/v1/actions/invoke`, {
          method: "POST",
          headers: { Authorization: `Bearer ${o.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ action, input: input ?? {}, task, waitMs: 0, ...(mode ? { mode } : {}), context: { workspace: context.workspace ?? workspace, ...(context.project ? { project: context.project } : {}) } }),
        });
        const data = (await r.json().catch(() => null)) as Record<string, unknown> | null;
        if (data && (data.status === "ok" || data.status === "pending" || data.status === "denied")) return data as unknown as InvokeResponse;
        const err = (data?.error ?? {}) as { code?: string; message?: string };
        throw Object.assign(new Error(err.message ?? `Request failed (${r.status})`), { code: err.code ?? "upstream_error" });
      }
      // The run's mode goes with the call: the host applies it as a downgrade only (CR A4), which is how a run that a
      // page pushed to Ask stays in Ask. The SDK's invoke has no `mode`, so this goes through the capability.
      if (!mode) return mini.invoke(action, input, { task, waitMs: 0 });
      return mini.cap<InvokeResponse>("actions.invoke", "invoke", { action, input, task, waitMs: 0, mode });
    },
    ask(task, q, onRequest, signal) {
      return askAndWait((args) => mini.cap("actions.invoke", "ask", args), (id, s) => this.waitRequest(id, s), task, q, onRequest, signal);
    },
    async waitRequest(id, signal): Promise<WaitResult> {
      const ctl = new AbortController();
      const abort = () => ctl.abort();
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const r = await fetch(`${host}/api/v1/requests/${encodeURIComponent(id)}/wait?timeoutMs=${WAIT_SLICE_MS}`, {
          headers: { Authorization: `Bearer ${o.token}` },
          signal: ctl.signal,
        });
        if (!r.ok) {
          if (r.status === 404) return { status: "expired", note: "The request is gone." };
          // Transient (host restarting, proxy): back off briefly and report still pending.
          await new Promise((res) => setTimeout(res, 1500));
          return { status: "pending" };
        }
        const body = (await r.json()) as Record<string, unknown>;
        const req = (body.request && typeof body.request === "object" ? body.request : body) as Record<string, unknown>;
        const status = String(req.status ?? "pending") as WaitResult["status"];
        const result = (body.result ?? req.result) as InvokeResponse | undefined;
        return { status, decision: typeof req.decision === "string" ? req.decision : undefined, answer: answerOf(req), result: result && typeof result === "object" && "status" in result ? result : undefined };
      } catch (e) {
        if (signal?.aborted) return { status: "pending" };
        await new Promise((res) => setTimeout(res, 1500));
        return { status: "pending" };
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    },
    store: {
      async compareExchange(key, expected, replacement) {
        const wrap = (v: unknown) => v === undefined ? { present: false } : { present: true, value: v };
        const r = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: workspace });
        if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
        return r.swapped;
      },
      get: (k) => mini.kv.get(k, workspace),
      set: (k, v) => mini.kv.set(k, v, workspace),
      delete: (k) => mini.kv.delete(k, workspace),
    },
    personStore: {
      async get(k) {
        const r = (await mini.cap("storage.person", "get", { key: k })) as { value?: unknown } | undefined;
        return (r?.value ?? undefined) as never;
      },
      async set(k, v, o) {
        await mini.cap("storage.person", "set", { key: k, value: v, ...(o?.aboutMe ? { aboutMe: true } : {}) });
      },
      async delete(k) {
        await mini.cap("storage.person", "delete", { key: k });
      },
    },
    emit(ev) {
      if (ev.type === "island") {
        const p = ev.progress && ev.progress.total ? ev.progress.done / ev.progress.total : undefined;
        try {
          mini.ui.island(ev.state, ev.text, p);
        } catch {
          // outside the shell
        }
      }
      o.onEvent(ev);
    },
    async endTask(task) {
      await mini.cap("actions.invoke", "endTask", { task });
    },
  };
}
