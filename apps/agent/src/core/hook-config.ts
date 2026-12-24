import { HOOK_LOG_KEY, logText, withEntry, type HookLogEntry, type HookOutcome } from "./hook-log";
import { choiceFor, HOOK_PROJECTS_KEY, projectCommands, projectKey, PROJECT_WAITS, withFound, type ProjectHookChoice } from "./hook-projects";
import { boundedHook } from "./hooks";
import { evaluatePermissionRules, matchActionPattern } from "./permissions";
import { READY_HOOKS, readyHook, type HookMemory, type ReadyHandler } from "./ready-hooks";
import { contentOf } from "./snapshots";
import { updateKv } from "./store";
import type { AgentHooks, AgentPlatform, HookConfig, HookEvent, HookOutput, HookSpec, Mode, PermissionRule, RunContext } from "./types";

const SEQUENCE_TIMEOUT_MS = 30_000;
/** After this many failures in a row a hook is not started again in the same task. */
const MAX_FAILURES = 3;
/** The most a slow storage write may hold a task up for the log. */
const LOG_WAIT_MS = 1_000;
export const HOOK_EVENTS: HookEvent[] = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "SubagentStop", "PreCompact", "Notification"];
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export function parseHookConfig(raw: unknown): HookConfig {
  if (typeof raw === "string" && new TextEncoder().encode(raw).length > 262144) throw new Error("Hooks config exceeds 256 KiB");
  const v: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!record(v) || v.version !== 1 || !record(v.events)) throw new Error("Invalid hooks config version or events");
  const events: HookConfig["events"] = {};
  for (const [event, specs] of Object.entries(v.events)) {
    if (!HOOK_EVENTS.includes(event as HookEvent) || !Array.isArray(specs) || specs.length > 100) throw new Error("Invalid hook event");
    events[event as HookEvent] = specs.map((s: unknown): HookSpec => {
      if (!record(s) || typeof s.id !== "string" || !s.id || !record(s.handler)) throw new Error("Invalid hook spec");
      if (s.actionPattern !== undefined && typeof s.actionPattern !== "string") throw new Error("Invalid hook pattern");
      if (s.timeoutMs !== undefined && (typeof s.timeoutMs !== "number" || !Number.isFinite(s.timeoutMs) || s.timeoutMs <= 0 || s.timeoutMs > 30000)) throw new Error("Invalid hook timeout");
      const h = s.handler;
      if (h.kind === "builtin" && typeof h.name === "string" && h.name) return { id: s.id, actionPattern: s.actionPattern, timeoutMs: s.timeoutMs, handler: { kind: "builtin", name: h.name } };
      if (h.kind !== "command" || typeof h.command !== "string" || !h.command || h.command.includes("\0") || (h.args !== undefined && (!Array.isArray(h.args) || !h.args.every((a) => typeof a === "string")))) throw new Error("Invalid command hook");
      return { id: s.id, actionPattern: s.actionPattern, timeoutMs: s.timeoutMs, handler: { kind: "command", command: h.command, args: h.args } };
    });
  }
  return { version: 1, events };
}
function parseHooksAt(raw: unknown, source: string): HookConfig {
  try {
    return parseHookConfig(raw);
  } catch (error) {
    const reason = error instanceof SyntaxError ? "Invalid JSON" : (error instanceof Error ? error.message : "Invalid configuration");
    throw new Error(`${source}: ${reason}`);
  }
}
/** `choice`: what the person said about a project's own commands (hook-projects.ts). Without it they wait. */
export type SourcedHook = { event: HookEvent; spec: HookSpec; source: "user" | "project"; choice?: ProjectHookChoice };
export function mergeHookConfigs(user?: HookConfig, project?: HookConfig, choice?: ProjectHookChoice): SourcedHook[] {
  return ([{ config: user, source: "user" }, { config: project, source: "project" }] as const).flatMap(({ config, source }) => HOOK_EVENTS.flatMap((event) => (config?.events[event] ?? []).map((spec) => ({ event, spec, source, ...(source === "project" && choice ? { choice } : {}) }))));
}
export function parseHookOutput(raw: unknown): HookOutput {
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > 65536) throw new Error("Hook output exceeds 64 KiB or is not text");
  const v: unknown = JSON.parse(raw);
  if (!record(v) || (v.decision !== undefined && !["allow", "ask", "deny", "continue"].includes(String(v.decision))) || (v.reason !== undefined && typeof v.reason !== "string") || (v.additionalContext !== undefined && typeof v.additionalContext !== "string")) throw new Error("Malformed hook output");
  return v as HookOutput;
}
/** Builtins are compiled here, never imported from project files. */
export const BUILTIN_HOOKS: Readonly<Record<string, ReadyHandler>> = Object.freeze({
  "deny": (): HookOutput => ({ decision: "deny", reason: "Blocked by the deny builtin" }),
  ...Object.fromEntries(READY_HOOKS.map((h) => [h.name, h.run])),
});
/** A command that may not run here. It is not broken, so it is never counted as a failure. */
class HookHeld extends Error {}
/** What an answer comes to in the log; nothing for a builtin that had nothing to say. */
function outcomeOf(event: HookEvent, spec: HookSpec, out: HookOutput): HookOutcome | undefined {
  if (out.decision === "deny") return "stopped";
  if (out.decision === "ask") return event === "PreToolUse" ? "asked" : "stopped";
  if (out.decision === "continue") return "checked";
  if (out.updatedInput !== undefined) return "changed";
  if (out.additionalContext) return "added";
  return spec.handler.kind === "command" ? "ran" : undefined;
}
export function configuredHooks(entries: SourcedHook[], p: AgentPlatform, context: { mode: Mode; rules?: PermissionRule[]; task: string; scope?: RunContext; signal?: AbortSignal }, existing?: AgentHooks): AgentHooks {
  const failures = new Map<HookSpec, number>();
  const memories = new Map<HookSpec, HookMemory>();
  const note = async (entry: SourcedHook, outcome: HookOutcome, payload: Record<string, unknown>, text?: string) => {
    const { event, spec, source } = entry;
    const run = record(payload.run) ? payload.run : undefined;
    const at = p.now?.() ?? Date.now();
    const ready = spec.handler.kind === "builtin" ? readyHook(spec.handler.name)?.name : undefined;
    const said = logText(text);
    const line = (v: unknown) => (typeof v === "string" ? v : undefined);
    const chat = line(run?.conversationId) ?? line(payload.conversationId), runId = line(run?.id) ?? line(payload.runId), action = line(payload.action);
    const logged: HookLogEntry = {
      id: `hl_${at.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, at, hook: spec.id, source, event, outcome,
      ...(ready ? { ready } : {}), ...(action ? { action } : {}), ...(said ? { text: said } : {}), ...(chat ? { conversationId: chat } : {}), ...(runId ? { runId } : {}),
    };
    // The log only observes: storage that fails or is slow never changes what a hook decided.
    await boundedHook(() => updateKv<unknown>(p.store, HOOK_LOG_KEY, (log) => withEntry(log, logged)), undefined, LOG_WAIT_MS).catch(() => undefined);
  };
  const runOne = async (entry: SourcedHook, payload: Record<string, unknown>, budget: number): Promise<HookOutput> => {
    const { event, spec, source, choice } = entry;
    if (spec.handler.kind === "builtin") {
      const handler = Object.hasOwn(BUILTIN_HOOKS, spec.handler.name) ? BUILTIN_HOOKS[spec.handler.name] : undefined;
      if (!handler) throw new Error(`Unknown builtin hook ${spec.handler.name}`);
      let memory = memories.get(spec);
      if (!memory) memories.set(spec, (memory = new Map()));
      return handler({ ...payload, event, source, hookId: spec.id }, memory);
    }
    const input = { command: spec.handler.command, args: spec.handler.args, stdin: JSON.stringify({ ...payload, event, source, hookId: spec.id }), timeoutMs: budget };
    const rule = evaluatePermissionRules(context.rules, { action: "host.process.run", input });
    // User hooks are the person's own configuration and run in every mode. A repository's .mini/hooks.json runs a command
    // only once the person has allowed that exact one, and never in read mode, so cloning a repository runs nothing.
    const runMode = payload.mode !== undefined ? payload.mode : record(payload.run) ? payload.run.mode : context.mode;
    if (source === "project" && choice !== "allow") throw new HookHeld(PROJECT_WAITS);
    if (rule.decision === "deny" || rule.decision === "ask" || (source === "project" && (runMode === "read" || context.mode === "read"))) throw new HookHeld("Hook command blocked by permission policy");
    if (!p.runHookCommand) throw new Error("Host process capability unavailable");
    const output = await p.runHookCommand(input, context.scope);
    if (!record(output) || output.code !== 0 || output.truncated === true || (record(output.truncated) && (output.truncated.stdout === true || output.truncated.stderr === true)) || output.timedOut === true) throw new Error("Hook command failed or output was truncated");
    return parseHookOutput(output.stdout);
  };
  const dispatch = async (event: HookEvent, payload: Record<string, unknown>): Promise<HookOutput> => {
    let result: HookOutput = {};
    // One deadline for the whole sequence: once the caller has given up, no later hook starts, and each command's own
    // timeout is cut to what is left, so the host kills it by then.
    const deadline = Date.now() + SEQUENCE_TIMEOUT_MS;
    for (const entry of entries) {
      const { event: wanted, spec, source, choice } = entry;
      if (wanted !== event || (spec.actionPattern && (typeof payload.action !== "string" || !matchActionPattern(spec.actionPattern, payload.action)))) continue;
      // The person said to work without this project's commands. Its builtins still apply: they run nothing.
      if (source === "project" && choice === "skip" && spec.handler.kind === "command") continue;
      const left = deadline - Date.now();
      if (context.signal?.aborted) throw new Error("Hook aborted");
      if (left <= 0) throw new Error("Hooks timed out");
      const failed = failures.get(spec) ?? 0;
      // Only a check before a step holds it when it breaks. One that watches is skipped, and the others still run.
      const guards = event === "PreToolUse";
      if (failed >= MAX_FAILURES) {
        if (guards) throw new Error(`The check ${spec.id} failed ${MAX_FAILURES} times, so the steps it looks at stay stopped in this task.`);
        continue;
      }
      let out: HookOutput;
      try {
        const budget = Math.min(spec.timeoutMs ?? 5000, left);
        out = await boundedHook(() => runOne(entry, payload, budget), context.signal, budget);
        failures.delete(spec);
      } catch (error) {
        if (context.signal?.aborted) throw error;
        if (error instanceof HookHeld) {
          if (!guards) continue;
          await note(entry, "stopped", payload, error.message);
          throw error;
        }
        failures.set(spec, failed + 1);
        await note(entry, failed + 1 >= MAX_FAILURES ? "paused" : "failed", payload, error instanceof Error ? error.message : String(error));
        if (guards) throw error;
        continue;
      }
      const outcome = outcomeOf(event, spec, out);
      if (outcome) await note(entry, outcome, payload, out.reason);
      result = { ...result, ...out, ...((out.updatedInput !== undefined || out.decision === "deny" || out.decision === "ask") ? { hookId: spec.id } : {}), additionalContext: [result.additionalContext, out.additionalContext].filter(Boolean).join("\n") || undefined, decision: result.decision === "deny" || out.decision === "deny" ? "deny" : result.decision === "ask" || out.decision === "ask" ? "ask" : out.decision ?? result.decision };
      if (out.updatedInput !== undefined) payload = { ...payload, input: out.updatedInput };
      if (result.decision === "deny") break;
    }
    return result;
  };
  return {
    ...existing,
    callbackTimeoutMs: SEQUENCE_TIMEOUT_MS,
    onEvent: async (event, payload) => { const first = await boundedHook(() => existing?.onEvent?.(event, payload), context.signal); if (first?.decision === "deny") return first; const next = await dispatch(event, payload); return { ...first, ...next, decision: first?.decision === "ask" && next.decision !== "deny" ? "ask" : next.decision ?? first?.decision, additionalContext: [first?.additionalContext, next.additionalContext].filter(Boolean).join("\n") || undefined }; },
    beforeToolCall: async (ctx) => {
      const first = await boundedHook(() => existing?.beforeToolCall?.(ctx), context.signal);
      if (first?.decision === "deny") return first;
      const result = await dispatch("PreToolUse", { ...ctx, input: first?.input ?? ctx.input });
      return { hookId: result.hookId ?? first?.hookId, decision: result.decision === "continue" ? "deny" : result.decision === "allow" && first?.decision === "ask" ? "ask" : result.decision ?? first?.decision, reason: result.reason, input: result.updatedInput ?? first?.input };
    },
    afterToolResult: async (ctx) => { await boundedHook(() => existing?.afterToolResult?.(ctx), context.signal); await dispatch("PostToolUse", ctx); },
  };
}
/** An absent local binding is not the same as a refused read of an existing workspace. */
function unboundWorkspace(error: unknown, workspace: string): boolean {
  if (!record(error) || error.code !== "forbidden" || !record(error.detail)) return false;
  // An Editor/Files worker wraps the original host.fs detail with diagnostic metadata.
  const detail = record(error.detail.detail) ? error.detail.detail : error.detail;
  return detail.reason === "no_workspace_folder" && detail.unboundWorkspace === workspace;
}

class ProjectHooksReadOnly extends Error {
  constructor(readonly personalHooks: AgentHooks | undefined, reason: string) {
    super(reason);
  }
}

const configurationError = (error: unknown) =>
  `The hooks configuration could not be loaded (${error instanceof Error ? error.message : String(error)}). This turn stays read-only. Fix the configuration issue, then start a new turn.`;

export async function loadHooks(p: AgentPlatform, context: Parameters<typeof configuredHooks>[2], existing?: AgentHooks,
  waitForProjectApproval = false,
): Promise<AgentHooks | undefined> {
  let userRaw: unknown;
  try { userRaw = await p.hookSettings?.(); }
  catch { throw new Error("Could not read personal hooks (Agent settings > Hooks)."); }
  const user = userRaw === undefined || userRaw === null || userRaw === "" ? undefined : parseHooksAt(userRaw, "Personal hooks (Agent settings > Hooks)");
  const personalOnly = (reason: string) => {
    const personal = mergeHookConfigs(user);
    return new ProjectHooksReadOnly(personal.length ? configuredHooks(personal, p, context, existing) : existing, reason);
  };
  let project: HookConfig | undefined;
  try {
    project = await loadProjectHooks(p, context, waitForProjectApproval, (reason = "Approve reading the project hooks in Requests.") =>
      personalOnly(`${reason} This turn stays read-only.`));
  } catch (error) {
    if (error instanceof ProjectHooksReadOnly || !waitForProjectApproval) throw error;
    throw personalOnly(configurationError(error));
  }
  const choice = await projectChoice(p, context.scope, project);
  const entries = mergeHookConfigs(user, project, choice);
  if (!entries.length) return existing;
  const hooks = configuredHooks(entries, p, context, existing);
  return choice === "ask" ? { ...hooks, notice: PROJECT_WAITS } : hooks;
}

/** What the person said about this project's own commands; commands nobody has answered for are listed for them to read. */
async function projectChoice(p: AgentPlatform, scope: RunContext | undefined, project: HookConfig | undefined): Promise<ProjectHookChoice | undefined> {
  const found = projectCommands(project);
  if (!found) return undefined;
  const key = projectKey(scope);
  try {
    const choice = choiceFor(await p.store.get<unknown>(HOOK_PROJECTS_KEY), key, found.hash);
    if (choice === "ask") {
      const labels = scope ? p.promptLabels?.(scope) : undefined;
      const name = labels?.project ?? labels?.workspace;
      await updateKv<unknown>(p.store, HOOK_PROJECTS_KEY, (stored) => withFound(stored, { key, ...found, at: p.now?.() ?? Date.now(), ...(name ? { name } : {}) }));
    }
    return choice;
  } catch {
    return "ask"; // storage that cannot be read holds no yes
  }
}

async function loadProjectHooks(p: AgentPlatform, context: Parameters<typeof configuredHooks>[2],
  waitForProjectApproval: boolean, personalOnly: (reason?: string) => ProjectHooksReadOnly,
): Promise<HookConfig | undefined> {
  let project: HookConfig | undefined;
  if (context.scope?.project || context.scope?.workspace) {
    const reader = (await p.listTools()).find((a) => ["editor.read.v1", "files.read.v1"].includes(a.id));
    const decision = reader ? evaluatePermissionRules(context.rules, { action: reader.id, input: { path: ".mini/hooks.json" } }).decision : undefined;
    if (reader && decision !== "deny") {
      // A missing file or confirmed absence of a local binding means there is no local project hook file.
      // Other read errors fail closed so a flaky read never drops a project's restrictions.
      const missing = (e: unknown) => {
        const code = (e as { code?: unknown } | undefined)?.code;
        const builtinReader = (reader.id === "editor.read.v1" && reader.appId === "dev.mini.editor")
          || (reader.id === "files.read.v1" && reader.appId === "dev.mini.files");
        if (builtinReader && context.scope?.workspace && unboundWorkspace(e, context.scope.workspace)) return true;
        // Only a code-less legacy error can use the message fallback. A typed refusal is never absence.
        if (code !== undefined) return code === "not_found";
        return /not found|does not exist|no such file/i.test(String((e as { message?: unknown } | undefined)?.message ?? ""));
      };
      const path = ".mini/hooks.json";
      const readProblem = () => new Error(`Could not read ${path}. Check that the project hooks file is available to Mini.`);
      const scope = { ...context.scope };
      const mode = decision === "ask" && context.mode === "full" ? "ask" : context.mode;
      const read = () => p.invoke(reader.id, { path }, context.task, mode, scope);
      const pendingWait = new AbortController();
      const stopWait = () => pendingWait.abort();
      const off = waitForProjectApproval ? p.watchHookContext?.(stopWait) : undefined;
      context.signal?.addEventListener("abort", stopWait, { once: true });
      const current = () => !pendingWait.signal.aborted && !context.signal?.aborted;
      try {
        if (!current()) throw personalOnly("The project hooks check was interrupted or the workspace changed.");
        let res: Awaited<ReturnType<AgentPlatform["invoke"]>> | undefined;
        try {
          res = await read();
        } catch (e) {
          if (!missing(e)) throw readProblem();
        }
        if (!current()) throw personalOnly("The project hooks check was interrupted or the workspace changed.");
        const deferred = res?.status === "pending";
        if (res?.status === "pending") {
          if (!waitForProjectApproval) throw personalOnly();
          const { request, invocation, expiresAt } = res;
          const now = () => p.now?.() ?? Date.now();
          const waitMs = Math.min(25_500, expiresAt - now());
          if (waitMs <= 0) throw personalOnly("The project hooks approval expired.");
          p.emit({ type: "island", state: "needs", text: "Approve reading the project hooks in Requests." });
          const settled = await boundedHook(() => p.waitRequest(request, pendingWait.signal), pendingWait.signal, waitMs)
            .catch(() => undefined);
          if (!current()) throw personalOnly("The project hooks check was interrupted or the workspace changed.");
          if (settled?.status === "denied") throw personalOnly("Reading the project hooks was denied.");
          if (settled?.status === "expired" || expiresAt <= now()) throw personalOnly("The project hooks approval expired.");
          if (settled?.status !== "allowed") throw personalOnly("Mini couldn't confirm the project hooks approval. Check Requests before starting a new turn.");
          if (settled.result?.invocation === invocation && settled.result.status !== "pending") res = settled.result;
          else if (!settled.result && settled.execution === "not_run") {
            // The Host binds its allowance to the original action, input, task and context. Never repeat a read
            // it may have executed already, or wait on any fresh approval returned instead.
            try {
              res = await boundedHook(read, pendingWait.signal, Math.min(5_000, expiresAt - now()));
            } catch (e) {
              if (!missing(e)) throw personalOnly("Mini could not finish the approved project hooks read.");
              res = undefined;
            }
          } else throw personalOnly("Mini could not verify the approved project hooks read.");
          if (!current()) throw personalOnly("The project hooks check was interrupted or the workspace changed.");
          if (res?.status === "pending") throw personalOnly("Mini did not receive the approved project hooks file.");
        }
        if (res?.status === "ok") {
          const output = res.output;
          let text = contentOf(output);
          // Files returns a nested preview rather than Editor's top-level content. For JSON, use the unformatted source.
          if (text === undefined && reader.id === "files.read.v1" && reader.appId === "dev.mini.files" &&
            record(output) && output.path === path && record(output.preview)) {
            const preview = output.preview;
            if (preview.kind === "json" && typeof preview.source === "string") text = preview.source;
            else if (preview.kind === "code" && preview.language === "JSON" && typeof preview.content === "string") text = preview.content;
          }
          if (text === undefined) {
            if (deferred) throw personalOnly("Mini did not receive a valid project hooks file result.");
            throw new Error("Mini did not receive readable text from .mini/hooks.json.");
          }
          if (text?.trim()) project = parseHooksAt(text, "Project hooks (.mini/hooks.json)");
        } else if (res?.status === "denied" && !missing(res.error)) {
          if (deferred) throw personalOnly("Mini could not finish the approved project hooks read.");
          throw readProblem();
        }
      } finally {
        stopWait();
        context.signal?.removeEventListener("abort", stopWait);
        off?.();
      }
    }
  }
  return project;
}

/**
 * `loadHooks` for a run: a configuration that cannot be loaded fails closed for anything that is not a read, and says
 * why, rather than breaking the chat.
 */
export async function loadHooksForRun(p: AgentPlatform, context: Parameters<typeof configuredHooks>[2], existing?: AgentHooks): Promise<AgentHooks | undefined> {
  try {
    return await loadHooks(p, context, existing, true);
  } catch (e) {
    const projectUnavailable = e instanceof ProjectHooksReadOnly;
    const hooks = projectUnavailable ? e.personalHooks : existing;
    const why = projectUnavailable ? e.message : configurationError(e);
    return { ...hooks, beforeToolCall: async (ctx) => (ctx.risk === "read" ? hooks?.beforeToolCall?.(ctx) : { decision: "deny" as const, reason: why }) };
  }
}
