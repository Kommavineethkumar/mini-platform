// The platform for the agent loop running in the app's UI (iframe): SDK calls with the app token.
import type { Mini } from "@mini/sdk";
import { bgOperation } from "../core/bg-tasks";
import { reportScopeOf } from "../core/run-health-reports";
import { runHealthSettingOf } from "../core/run-health-store";
import { askedHere, tableInput } from "../core/tableAsks";
import type { AgentEvent, AgentPlatform, BudgetQuestion, CompleteRequest, InvokeExtra, InvokeResponse, MailPort, Mode, ModelChunk, Run, RunContext, WaitResult } from "../core/types";
import { allowSkill, forgetSkill } from "../core/skillChoices";
import { skillPorts } from "./skills";
import { answerOf, askAndWait, asActions, asModels, asWaitStatus, batchKvReader, decidedByOf, endedText, islandText, swappedInputOf } from "./common";
import { inThread } from "../core/script-thread";
import { asCallOutcome } from "./common";
export { islandText };

export interface UiPlatformOptions {
  mini: Mini;
  token: string;
  hostUrl: string;
  onEvent: (ev: AgentEvent) => void;
  /** Ask the person whether a run over its token budget may go on. */
  onBudget: (q: BudgetQuestion, signal?: AbortSignal) => Promise<"continue" | "stop">;
  /** The title of a run's chat while the person can see that chat in this view. */
  chatOnScreen?: (run: Run) => string | undefined;
  /** Bots' mail (`platform/mail.ts`). */
  mail?: MailPort;
}

const WAIT_SLICE_MS = 25_000;
const RETRY_BACKOFF_MS = 1_500;

/** Wait before the next poll after a failed one; a stop cuts it short. */
function backOff(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, RETRY_BACKOFF_MS);
    signal?.addEventListener("abort", done, { once: true });
  });
}


export function createUiPlatform(o: UiPlatformOptions): AgentPlatform {
  const { mini } = o;
  const workspace = mini.context?.workspace;
  const account = mini.context?.account;
  const host = o.hostUrl.replace(/\/+$/, "");
  // A chat stays open for days and the token does not: the SDK holds the one that counts now, and asks again when the host says one is
  // over (a night asleep). The token this view started with is only for a surrounding without the SDK's own fetch.
  const send = (path: string, init: RequestInit = {}): Promise<Response> => typeof mini.hostFetch === "function"
    ? mini.hostFetch(path, init)
    : fetch(`${host}${path}`, { ...init, headers: { Authorization: `Bearer ${o.token}`, ...(init.headers as Record<string, string> | undefined) } });
  const runs = new Map<string, Run>();
  const platform: AgentPlatform = {
    runScript: inThread,
    asyncChildren: true,
    ...(o.mail ? { mail: o.mail } : {}),
    statPath: (path) => mini.cap("host.fs", "stat", { path }),
    readPath: (path) => mini.cap("host.fs", "read", { path }),
    async createWorktree(input) {
      if (!mini.git) throw new Error("Git worktrees unavailable here.");
      const wt = await mini.git.worktreeAdd(input);
      return { path: wt.path, branch: wt.branch, repo: wt.repo, ...(wt.workspaceFolder ? { workspaceFolder: wt.workspaceFolder } : {}), ...(wt.head ? { head: wt.head } : {}) };
    },
    async finishChildWorktree(wt) {
      if (!mini.git) return true;
      const status = await mini.git.status({ repo: wt.path });
      if (!status.clean || status.head !== (wt.head ?? null)) return true;
      await mini.git.worktreeRemove({ repo: wt.repo, path: wt.path, deleteBranch: true });
      return false;
    },
    hookSettings: async () => mini.settings?.hooks,
    fileAgentSettings: async () => mini.settings?.agents,
    fileCommandSettings: async () => mini.settings?.commands,
    runHealthSetting: () => runHealthSettingOf(mini.settings?.runHealth, platform.store, Date.now),
    selfReportScope: async () => reportScopeOf({ runHealth: mini.settings?.runHealth !== false, reportIssueChats: mini.settings?.reportIssueChats === true }),
    runHookCommand: async (input, scope) => mini.cap("host.process", "run", { ...input, context: scope }),
    bgStart: (start, scope) => { const { op, input } = bgOperation(start); return mini.cap("host.process", op, { ...input, context: scope }); },
    bgStatus: (taskId) => mini.cap("host.process", "status", { taskId }),
    bgRead: (taskId, cursor) => mini.cap("host.process", "read", { taskId, cursor, maxBytes: 1048576 }),
    bgKill: (taskId) => mini.cap("host.process", "kill", { taskId }),
    async *complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
      if (signal?.aborted) return;
      try {
        yield* mini.capStream<ModelChunk>("model", "complete", req, { signal });
      } catch (e) {
        if (!signal?.aborted) throw e;
      }
    },
    listModels: async () => asModels(await mini.model.models()),
    ...skillPorts((op, args) => mini.cap("actions.invoke", op, args), () => platform),
    async canSaveSkills() {
      try {
        return (await mini.cap<{ ok?: unknown }>("skills.write", "check", {}))?.ok === true;
      } catch {
        return false; // not granted yet, an organisation's workspace, or an older host
      }
    },
    async saveSkill(s) {
      // The host's refusal (name taken, limit reached, invalid input) is thrown as it came: `saveRefusal` reads it.
      const saved = await mini.cap<{ id: string; name: string; hash?: string }>("skills.write", "save", { name: s.name, description: s.description, body: s.body });
      // The person has just read it: these words, and no others, are in use from now.
      await allowSkill(platform, saved).catch(() => undefined);
      return { id: saved.id, name: saved.name };
    },
    async updateSkill(s) {
      const saved = await mini.cap<{ id: string; name: string; copied?: unknown; hash?: string }>("skills.write", "update", { name: s.name, description: s.description, body: s.body, ...(s.was ? { was: s.was } : {}) });
      await allowSkill(platform, saved).catch(() => undefined);
      return { id: saved.id, name: saved.name, copied: saved.copied === true };
    },
    async resetSkill(name) {
      const done = await mini.cap<{ name?: unknown; reset?: unknown }>("skills.write", "reset", { name });
      await forgetSkill(platform, `profile:${name}`).catch(() => undefined);
      return { name, reset: done?.reset === true };
    },
    async removeSkill(name) {
      const was = await mini.cap<{ description?: unknown; body?: unknown }>("skills.write", "remove", { name });
      await forgetSkill(platform, `profile:${name}`).catch(() => undefined);
      return { name, description: String(was?.description ?? ""), body: String(was?.body ?? "") };
    },
    copySkillToPersonal(skill) {
      if (typeof window === "undefined" || !window.parent || window.parent === window) return;
      const onResult = (event: MessageEvent) => {
        const d: unknown = event.data;
        if (!d || typeof d !== "object" || (d as { type?: unknown }).type !== "mini.skill.copyToPersonal.result") return;
        window.removeEventListener("message", onResult);
        const r = d as { ok?: unknown; id?: unknown; hash?: unknown };
        if (r.ok === true && typeof r.id === "string" && r.id) {
          void allowSkill(platform, { id: r.id, ...(typeof r.hash === "string" ? { hash: r.hash } : {}) }).catch(() => undefined);
        }
      };
      window.addEventListener("message", onResult);
      window.parent.postMessage({ type: "mini.skill.copyToPersonal", ...skill }, "*");
    },
    askBudget: (q, signal) => o.onBudget(q, signal),
    promptLabels(scope) {
      try {
        const s = mini.collab?.scope();
        const active = mini.context;
        if (!s || !workspace || workspace !== scope.workspace || workspace !== s.workspaceId || workspace !== active.workspace
          || account !== active.account || s.account !== account || s.orgId !== active.org
          || s.projectId !== scope.project || s.projectId !== active.project) return;
        // The shell may use the account email as its display name when no name is set.
        const name = s.kind !== "personal" && s.self?.id ? s.self.name : undefined;
        return { workspace: s.label.workspace, project: s.label.project, person: name?.includes("@") ? undefined : name };
      } catch { return undefined; } // A host without collaboration labels can still run the chat.
    },
    async listTools() {
      try {
        // `connect`: also list the "connect" action of a tool that is set up but not started (the host asks the person).
        return asActions(await mini.cap("actions.invoke", "list", { connect: true }));
      } catch {
        return asActions(await mini.actions.list());
      }
    },
    async invoke(action, given, task, mode?: Mode, context?: RunContext, extra?: InvokeExtra, signal?: AbortSignal): Promise<InvokeResponse> {
      const input = tableInput(action, given, extra?.askedByPerson ? askedHere() : undefined);
      // Labs (Stain): a stained call carries its stain on every route, so the host asks (TRUST-HOST.md Part 2).
      const stain = extra?.stain ? { stain: extra.stain } : {};
      // The retry key goes on every route too, so a call sent twice (a resumed run) runs once.
      const key = { ...(extra?.idempotencyKey ? { idempotencyKey: extra.idempotencyKey } : {}), ...(extra?.mustAsk ? { mustAsk: true } : {}), ...(extra?.private ? { private: extra.private } : {}) };
      // Whether the person is in this chat: the host takes it from an open view only (CONTRACT § 4.2).
      const here = extra?.attended ? { attended: true } : {};
      // A chat scoped to a project runs its calls in that project's context. Only the HTTP route takes a context.
      if (context?.workspace || context?.project) {
        const r = await send("/api/v1/actions/invoke", {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, input: input ?? {}, task, waitMs: 0, ...(mode ? { mode } : {}), ...stain, ...key, ...here, context: { workspace: context.workspace ?? workspace, ...(context.project ? { project: context.project } : {}) } }),
        });
        const data = (await r.json().catch(() => null)) as Record<string, unknown> | null;
        if (data && (data.status === "ok" || data.status === "pending" || data.status === "denied")) return data as unknown as InvokeResponse;
        const err = (data?.error ?? {}) as { code?: string; message?: string; detail?: unknown };
        throw Object.assign(new Error(err.message ?? `Request failed (${r.status})`), { code: err.code ?? "upstream_error", detail: err.detail });
      }
      // The run's mode goes with the call: the host applies it as a downgrade only (CR A4), which is how a run that a
      // page pushed to Ask stays in Ask. The SDK's invoke has neither `mode`, a retry key nor `attended`, so a call with one goes
      // through the capability.
      if (!mode && !extra?.idempotencyKey && !extra?.mustAsk && !extra?.private && !extra?.attended) return mini.invoke(action, input, { task, waitMs: 0, ...stain });
      return mini.cap<InvokeResponse>("actions.invoke", "invoke", { action, input, task, waitMs: 0, ...(mode ? { mode } : {}), ...stain, ...key, ...here });
    },
    async callOutcome(task, idempotencyKey) {
      try {
        return asCallOutcome(await mini.cap("actions.invoke", "outcome", { task, idempotencyKey }));
      } catch {
        return undefined; // an older host cannot say
      }
    },
    cancelRequest: async (id) => ({ status: asWaitStatus((await mini.cap<{ status?: string }>("actions.invoke", "withdraw", { request: id }))?.status) }),
    changeTogether: (task, o, context) =>
      mini.cap("actions.invoke", "together", { task, ...o, ...(context?.workspace || context?.project ? { context: { workspace: context.workspace ?? workspace, ...(context.project ? { project: context.project } : {}) } } : {}) }),
    ask(task, q, onRequest, signal) {
      return askAndWait((args) => mini.cap("actions.invoke", "ask", args), (id, s) => this.waitRequest(id, s), task, q, onRequest, signal);
    },
    watchHookContext(invalidate) {
      const binding = () => {
        const c = mini.context;
        return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
      };
      const expected = binding();
      return mini.on("context", () => { if (binding() !== expected) invalidate(); });
    },
    async waitRequest(id, signal): Promise<WaitResult> {
      if (signal?.aborted) return { status: "pending" };
      try {
        const r = await send(`/api/v1/requests/${encodeURIComponent(id)}/wait?timeoutMs=${WAIT_SLICE_MS}`, { signal });
        if (!r.ok) {
          // The host answers 404 both for a request that does not exist and for one this caller may not see
          // (`may_see_request`), so it proves neither denial nor expiry: someone may still approve it and the action run.
          // Like any other failure (host restarting, proxy) it stays pending, backed off so the caller does not spin;
          // only a body that says `denied` or `expired` settles it.
          await backOff(signal);
          return r.status === 404 ? { status: "pending", note: "Mini could not find this request; it may still be approved." } : { status: "pending" };
        }
        const body = (await r.json()) as Record<string, unknown>;
        const req = (body.request && typeof body.request === "object" ? body.request : body) as Record<string, unknown>;
        const status = asWaitStatus(req.status);
        const raw = (body.result ?? req.result) as InvokeResponse | undefined;
        const result = raw && typeof raw === "object" && "status" in raw ? raw : undefined;
        // This view invokes with `waitMs: 0`: Mini's host answers `pending` at once and that invocation ends there (it is
        // never resumed). An approval is only recorded on the request, used up by the next matching invoke, so an
        // `allowed` answer without a result means the action has not run (`WaitResult.execution`).
        // Stain (labs): a request whose address the person swapped on the card binds its approval to the rewritten input.
        const swapped = swappedInputOf(req);
        const decidedBy = decidedByOf(req, status);
        return { status, decision: typeof req.decision === "string" ? req.decision : undefined, answer: answerOf(req), ...(decidedBy ? { decidedBy } : {}), result, ...(status === "allowed" && !result ? { execution: "not_run" as const } : {}), ...(status === "allowed" && !result && swapped ? { input: swapped } : {}) };
      } catch {
        if (!signal?.aborted) await backOff(signal);
        return { status: "pending" };
      }
    },
    store: {
      async compareExchange(key, expected, replacement) {
        const wrap = (v: unknown) => v === undefined ? { present: false } : { present: true, value: v };
        const r = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: workspace });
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
        const r = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
          checks,
          entries,
          ...(deleteKeys.length ? { deleteKeys } : {}),
          expectedWorkspace: workspace,
        });
        if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
        return r.swapped;
      },
      get: (k) => mini.kv.get(k, workspace),
      getMany: batchKvReader(
        (keys) => mini.cap("storage.kv", "getMany", { keys, ...(workspace === undefined ? {} : { expectedWorkspace: workspace }) }),
        (key) => mini.kv.get(key, workspace),
      ),
      list: (prefix) => mini.kv.list(prefix, workspace),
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
      if (ev.type === "run") {
        // The latest copy of each run, so the island can say which step is running (a few runs at most are live).
        runs.delete(ev.run.id);
        runs.set(ev.run.id, ev.run);
        while (runs.size > 16) runs.delete(runs.keys().next().value!);
      }
      if (ev.type === "island") {
        // No progress fraction: `progress` is steps taken against the step budget, which says nothing about how far the
        // task is, so it is not drawn as a progress bar either.
        try {
          mini.ui.island(ev.state, endedText(islandText(ev.text, runs.values()), runs.values(), (run) => o.chatOnScreen?.(run)), undefined);
        } catch {
          // outside the shell
        }
      }
      o.onEvent(ev);
    },
    async endTask(task) {
      await mini.cap("actions.invoke", "endTask", { task });
    },
    async stainChat(task, chat) {
      await mini.cap("actions.invoke", "stainChat", { task, chat });
    },
  };
  return platform;
}
