// The platform for the agent loop running headless in the host's worker runtime (QuickJS).
// Model streams arrive as one array of chunks (the runtime collects them); invocations wait on the host side.
import type { GitStatus, GitWorktreeAdded } from "@mini/types";
import type { WorkerCtx } from "@mini/sdk/worker";
import { forAnotherApp, isAnotherApp } from "../core/app-asks";
import { bgOperation } from "../core/bg-tasks";
import { reportScopeOf } from "../core/run-health-reports";
import { runHealthSettingOf } from "../core/run-health-store";
import { tableInput } from "../core/tableAsks";
import type { AgentPlatform, CompleteRequest, InvokeExtra, InvokeResponse, Mode, ModelChunk, Run, WaitResult, RunContext } from "../core/types";
import { skillPorts } from "./skills";
import { asCallOutcome, answerOf, askAndWait, asActions, asModels, asWaitStatus, batchKvReader, decidedByOf, islandText, swappedInputOf } from "./common";

/** Host-side wait for a person's decision per invoke (the runtime caps the whole call at the action timeout). */
const INVOKE_WAIT_MS = 120_000;


/** `invokeWaitMs`: how long the host holds a call that needs a decision (a run nobody watches asks for none: 0). `quiet`: who asked shows the run itself, so the island says nothing of it. `forApp`: the words are another app's, though one of Mini's own calls (core/app-asks.ts). */
export function createWorkerPlatform(ctx: WorkerCtx, o: { invokeWaitMs?: number; live?: boolean; quiet?: boolean; forApp?: boolean } = {}): AgentPlatform {
  const waitMs = o.invokeWaitMs ?? INVOKE_WAIT_MS;
  const runs = new Map<string, Run>();
  // Older hosts expose no deadline; use their conservative default call limit.
  const deadlineAt = ctx.deadlineAt ?? Date.now() + 30_000;
  async function bounded<T>(call: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([call, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Worker action deadline reached.")), Math.max(0, deadlineAt - Date.now() - 5_000));
      })]);
    } finally { clearTimeout(timer); }
  }
  const platform: AgentPlatform = {
    asyncChildren: true,
    deadlineAt,
    async createWorktree(input) {
      const wt = await ctx.cap<GitWorktreeAdded>("host.git", "worktreeAdd", input);
      return { path: wt.path, branch: wt.branch, repo: wt.repo, ...(wt.head ? { head: wt.head } : {}), ...(wt.workspaceFolder ? { workspaceFolder: wt.workspaceFolder } : {}) };
    },
    async finishChildWorktree(wt) {
      const status = await ctx.cap<GitStatus>("host.git", "status", { repo: wt.path });
      if (!status.clean || status.head !== (wt.head ?? null)) return true;
      await ctx.cap("host.git", "worktreeRemove", { repo: wt.repo, path: wt.path, deleteBranch: true });
      return false;
    },
    statPath: (path) => ctx.cap("host.fs", "stat", { path }),
    hookSettings: async () => ctx.settings?.hooks,
    fileAgentSettings: async () => ctx.settings?.agents,
    fileCommandSettings: async () => ctx.settings?.commands,
    runHealthSetting: () => runHealthSettingOf(ctx.settings?.runHealth, platform.store, Date.now),
    selfReportScope: async () => reportScopeOf({ runHealth: ctx.settings?.runHealth !== false, reportIssueChats: ctx.settings?.reportIssueChats === true }),
    runHookCommand: async (input, scope) => bounded(ctx.cap("host.process", "run", { ...input, context: scope })),
    bgStart: (start, scope) => { const { op, input } = bgOperation(start); return ctx.cap("host.process", op, { ...input, context: scope }); },
    bgStatus: (taskId) => ctx.cap("host.process", "status", { taskId }),
    bgRead: (taskId, cursor) => ctx.cap("host.process", "read", { taskId, cursor, maxBytes: 1048576 }),
    bgKill: (taskId) => ctx.cap("host.process", "kill", { taskId }),
    async *complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
      if (signal?.aborted) return;
      let abort: (() => void) | undefined;
      const stopped = new Promise<undefined>((resolve) => {
        abort = () => resolve(undefined);
        signal?.addEventListener("abort", abort, { once: true });
      });
      // A run someone is watching reads the reply as it is written; any other takes it whole.
      if (o.live && typeof ctx.capStream === "function") {
        const chunks = ctx.capStream<ModelChunk>("model", "complete", req);
        try {
          for (;;) {
            const next = await Promise.race([bounded(chunks.next()), stopped]);
            if (!next || next.done || signal?.aborted) return;
            yield next.value;
          }
        } finally {
          if (abort) signal?.removeEventListener("abort", abort);
          await chunks.return?.();
        }
      }
      let out: unknown;
      try { out = await Promise.race([bounded(ctx.cap<unknown>("model", "complete", req)), stopped]); }
      finally { if (abort) signal?.removeEventListener("abort", abort); }
      if (signal?.aborted) return;
      const chunks = Array.isArray(out) ? out : out && typeof out === "object" && Array.isArray((out as { chunks?: unknown }).chunks) ? (out as { chunks: unknown[] }).chunks : [out];
      for (const c of chunks) yield c as ModelChunk;
    },
    listModels: async () => asModels(await bounded(ctx.cap("model", "models", {}))),
    ...skillPorts((op, args) => ctx.cap("actions.invoke", op, args), () => platform),
    // No askBudget: nobody is there to answer, so a headless run that reaches its budget stops.
    async listTools() {
      return asActions(await ctx.cap("actions.invoke", "list", { connect: true }));
    },
    async invoke(action, given, task, mode?: Mode, _context?: RunContext, extra?: InvokeExtra): Promise<InvokeResponse> {
      // Nobody asked in a run without a view: Tables is never told that somebody did.
      const input = tableInput(action, given);
      // waitMs: the host holds the call until someone decides, then runs it, so headless runs need no polling.
      // Labs (Stain): a stained call carries its stain, so the host asks (TRUST-HOST.md Part 2).
      // The retry key goes along, so a call sent twice (a resumed run) runs once.
      const key = { ...(extra?.idempotencyKey ? { idempotencyKey: extra.idempotencyKey } : {}), ...(extra?.mustAsk ? { mustAsk: true } : {}), ...(extra?.private ? { private: extra.private } : {}) };
      return bounded(ctx.cap<InvokeResponse>("actions.invoke", "invoke", { action, input, task, waitMs, ...(mode ? { mode } : {}), ...(extra?.stain ? { stain: extra.stain } : {}), ...key }));
    },
    async callOutcome(task, idempotencyKey) {
      try {
        return asCallOutcome(await ctx.cap("actions.invoke", "outcome", { task, idempotencyKey }));
      } catch {
        return undefined; // an older host cannot say
      }
    },
    cancelRequest: async (id) => ({ status: asWaitStatus((await bounded(ctx.cap<{ status?: string }>("actions.invoke", "withdraw", { request: id })))?.status) }),
    changeTogether: (task, o) => bounded(ctx.cap("actions.invoke", "together", { task, ...o })),
    ask(task, q, onRequest, signal) {
      return askAndWait((args) => bounded(ctx.cap("actions.invoke", "ask", args)), (id, s) => this.waitRequest(id, s), task, q, onRequest, signal);
    },
    async waitRequest(id): Promise<WaitResult> {
      try {
        const r = await bounded(ctx.cap<Record<string, unknown>>("actions.invoke", "wait", { request: id, timeoutMs: INVOKE_WAIT_MS }));
        const req = (r?.request && typeof r.request === "object" ? r.request : r) as Record<string, unknown>;
        const status = asWaitStatus(req?.status);
        const raw = (r?.result ?? req?.result) as InvokeResponse | undefined;
        const result = raw && typeof raw === "object" && "status" in raw ? raw : undefined;
        // The invoke that raised this request held the call for `waitMs` and, on Mini's host, ended with that `pending`
        // answer: an approval decided later is only recorded on the request (used up by the next matching invoke), never
        // run by that ended invocation. So `allowed` without a result means the action has not run (`WaitResult.execution`).
        // Stain (labs): a request whose address the person swapped on the card binds its approval to the rewritten input.
        const swapped = swappedInputOf(req);
        const decidedBy = decidedByOf(req, status);
        return { status, decision: typeof req?.decision === "string" ? req.decision : undefined, answer: answerOf(req), ...(decidedBy ? { decidedBy } : {}), result, ...(status === "allowed" && !result ? { execution: "not_run" as const } : {}), ...(status === "allowed" && !result && swapped ? { input: swapped } : {}) };
      } catch (e) {
        if ((e as { code?: string })?.code !== "not_found") throw e;
        // `not_found` does not say whether this host has no wait op (docs/CHANGE_REQUESTS.md) or no such request: either
        // way nothing proves the request was denied or expired, and someone may still approve it. It stays pending, so
        // the run never treats its action as withdrawn and its bot stays held for a person to check the request.
        return { status: "pending", note: "Mini could not check this request; it may still be approved." };
      }
    },
    store: {
      async compareExchange(key, expected, replacement) {
        const wrap = (v: unknown) => v === undefined ? { present: false } : { present: true, value: v };
        const r = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: ctx.context?.workspace });
        if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
        return r.swapped;
      },
      async compareExchangeMany(ops) {
        const checks: Record<string, unknown> = {};
        const entries: Record<string, unknown> = {};
        const deleteKeys: string[] = [];
        for (const op of ops) {
          checks[op.key] = op.expected === undefined ? { present: false } : { present: true, value: op.expected };
          if (op.value !== undefined) entries[op.key] = op.value;
          else if (op.expected !== undefined) deleteKeys.push(op.key);
        }
        const r = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
          checks,
          entries,
          ...(deleteKeys.length ? { deleteKeys } : {}),
          expectedWorkspace: ctx.context?.workspace,
        });
        if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
        return r.swapped;
      },
      async get(key) {
        const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key });
        return (r?.value ?? undefined) as never;
      },
      getMany: batchKvReader(
        (keys) => ctx.cap("storage.kv", "getMany", { keys }),
        async (key) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined,
      ),
      async list(prefix) {
        return (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [];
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
      if (ev.type !== "island" || o.quiet) return;
      ctx.cap("notify", "island", { state: ev.state, text: islandText(ev.text, runs.values()) }).catch(() => {});
    },
    async endTask(task) {
      await ctx.cap("actions.invoke", "endTask", { task });
    },
    async stainChat(task, chat) {
      await ctx.cap("actions.invoke", "stainChat", { task, chat });
    },
  };
  if (o.forApp || isAnotherApp(ctx.actor)) Object.assign(platform, forAnotherApp({ listTools: platform.listTools, invoke: platform.invoke }));
  return platform;
}
