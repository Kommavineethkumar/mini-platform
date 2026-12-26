import { BG_NAMES } from "./bg-tasks";
import { classifyActionRisk, evaluatePermissionRules } from "./permissions";
import { minMode } from "./guard";
import { boundedHook } from "./hooks";
import { RUN_SCRIPT } from "./virtual-names";
import { inputProblems } from "./step-failure";
import { coerceArguments } from "./tool-repair";
import type { ActionInfo, AgentHooks, Mode, PermissionRule, RiskClass, Run } from "./types";

/** `mustAsk`: a hook, or a rule the person wrote, asked for the person's yes, so a permission they gave for good does not answer it. */
export interface PreparedToolCall { mustAsk?: true; cause?: import("./observability").StepCause; action: string; input: unknown; risk: RiskClass; mode: Mode; requiresApproval: boolean }
export type GateResult = { kind: "ready"; call: PreparedToolCall } | { kind: "denied"; call: PreparedToolCall; reason: string; /** The request was wrong, which the model can put right. Nobody refused anything. */ wrongInput?: true };

/** Validate the JSON schema subset used by action and virtual-tool contracts. */
export function validateArguments(value: unknown, schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return true;
  const s = schema as Record<string, unknown>;
  if (Array.isArray(s.enum) && !s.enum.some((v) => JSON.stringify(v) === JSON.stringify(value))) return false;
  if (s.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const v = value as Record<string, unknown>;
    if (Array.isArray(s.required) && s.required.some((k) => typeof k === "string" && !(k in v))) return false;
    const props = s.properties && typeof s.properties === "object" ? s.properties as Record<string, unknown> : {};
    return Object.entries(v).every(([k, x]) => k in props ? validateArguments(x, props[k]) : s.additionalProperties !== false);
  }
  if (s.type === "array") return Array.isArray(value) && (typeof s.minItems !== "number" || value.length >= s.minItems) && (typeof s.maxItems !== "number" || value.length <= s.maxItems) && value.every((v) => validateArguments(v, s.items));
  if (s.type === "string") return typeof value === "string" && (typeof s.minLength !== "number" || value.length >= s.minLength) && (typeof s.maxLength !== "number" || value.length <= s.maxLength);
  if (s.type === "number" || s.type === "integer") return typeof value === "number" && Number.isFinite(value) && (s.type !== "integer" || Number.isInteger(value)) && (typeof s.minimum !== "number" || value >= s.minimum) && (typeof s.maximum !== "number" || value <= s.maximum);
  if (s.type === "boolean") return typeof value === "boolean";
  if (s.type === "null") return value === null;
  return true;
}

function permissionHost(input: unknown, fallback?: string): string | undefined {
  if (input && typeof input === "object" && "url" in input && typeof input.url === "string") {
    try { return new URL(input.url).hostname; } catch { return fallback; }
  }
  return fallback;
}

export async function prepareToolCall(ctx: { action: string; info?: Pick<ActionInfo, "sideEffect"> & Partial<Pick<ActionInfo, "appId" | "appName">>; schema?: unknown; input: unknown; mode: Mode; rules?: PermissionRule[]; host?: string; hooks?: AgentHooks; run: Run; signal?: AbortSignal }): Promise<GateResult> {
  // A script only looks and writes down: each change on its list comes through here again, with the risk of its own.
  const riskOf = (input: unknown): RiskClass => (ctx.action === SCRIPT_ACTION ? "read" : classifyActionRisk(ctx.action, ctx.info, input));
  const call: PreparedToolCall = { action: ctx.action, input: ctx.input, mode: ctx.mode, requiresApproval: false, risk: riskOf(ctx.input) };
  const deny = (reason: string): GateResult => ({ kind: "denied", call, reason });
  const wrongInput = (): GateResult => ({ kind: "denied", call, reason: "Tool arguments do not match the tool schema.", wrongInput: true });
  const policy = () => {
    const r = evaluatePermissionRules(ctx.rules, { action: call.action, input: call.input, host: permissionHost(call.input, ctx.host) });
    if (r.decision === "ask") { call.mode = minMode(call.mode, "ask"); call.requiresApproval = true; }
    return r.decision === "deny" ? `A permission rule${r.rule?.note ? ` (${r.rule.note})` : ""} blocks ${call.action}.` : undefined;
  };
  if (ctx.signal?.aborted) return deny("The task was stopped.");
  // A wrong JSON type whose meaning is plain ("20" for a number) is put right before anything judges the call, so the
  // rules, the hooks and the person all see the input that will run. Kept only when the whole input then fits (a text over
  // its length is left to the app, which may cut it itself).
  if (!validateArguments(call.input, ctx.schema)) {
    const repaired = coerceArguments(call.input, ctx.schema);
    if (validateArguments(repaired, ctx.schema) || !inputProblems(repaired, ctx.schema, "", false).length) {
      call.input = repaired;
      call.risk = riskOf(call.input);
    }
  }
  const originalDenial = policy();
  if (originalDenial) return deny(originalDenial);
  try {
    // A hook judges a background command as the command it runs, the same risk the gate gives it below.
    const risk = ctx.action === "agent.bash_background.v1" ? classifyActionRisk("host.process.run", { sideEffect: "external" }, call.input) : call.risk;
    const h = await boundedHook(() => ctx.hooks?.beforeToolCall?.({ mode: call.mode, action: call.action, input: call.input, risk, run: ctx.run }), ctx.signal, ctx.hooks?.callbackTimeoutMs);
    if (ctx.signal?.aborted) return deny("The task was stopped.");
    if (h && (h.input !== undefined || h.decision === "deny" || (h.decision === "ask" && h.hookId))) call.cause = { kind: "hook", ref: h.hookId, text: h.reason };
    if (h?.decision === "deny") return deny(h.reason ? `${h.hookId ? "Stopped by an automatic check" : "Blocked by a hook"}: ${h.reason}` : `A hook blocked ${call.action}.`);
    if (h?.decision === "ask") { call.mode = minMode(call.mode, "ask"); call.requiresApproval = true; call.mustAsk = true; }
    if (h?.input !== undefined) call.input = h.input;
    call.risk = riskOf(call.input);
    if (ctx.hooks?.beforeToolCall && !validateArguments(call.input, ctx.schema)) return wrongInput();
    const rewrittenDenial = policy();
    if (rewrittenDenial) return deny(rewrittenDenial);
    if (BG_NAMES.has(ctx.action.replace(/^agent\./, "").replace(/\.v1$/, ""))) {
      if (ctx.action === "agent.bash_background.v1" || ctx.action === "agent.task_kill.v1") {
        call.risk = classifyActionRisk("host.process.run", { sideEffect: "external" }, call.input);
        if (call.mode === "read") return deny("Background commands are unavailable in read mode.");
        if (call.mode === "ask") call.requiresApproval = true;
      } else call.risk = "read";
      if (!validateArguments(call.input, ctx.schema)) return wrongInput();
    }
    // Last, so that the person's rules judge the very input that would run. They can stop a call or ask first, never allow one.
    const ruled = await ctx.hooks?.rules?.judge({ action: call.action, input: call.input, risk: call.risk, info: ctx.info, host: permissionHost(call.input, ctx.host) }, ctx.run);
    if (ruled) {
      call.cause = { kind: "rule", ref: ruled.rule, text: ruled.reason };
      if (ruled.then === "stop") return deny(ruled.reason);
      call.mode = minMode(call.mode, "ask"); call.requiresApproval = true; call.mustAsk = true;
    }
    return { kind: "ready", call };
  } catch (e) { return deny(`A hook failed: ${e instanceof Error ? e.message : String(e)}`); }
}

export function virtualActionId(name: string): string {
  if (BG_NAMES.has(name)) return `agent.${name}.v1`;
  const ids: Record<string, string> = { agent_status: "agent.status.v1", agent_cancel: "agent.cancel.v1", agent_send: "agent.send.v1", agent_wait: "agent.wait.v1", delegate: "agent.delegate.v1", delegate_parallel: "agent.delegate.v1", handoff_to_bot: "agent.handoff.v1", submit_plan: "agent.plan.submit.v1", start_plan: "agent.plan.start.v1", check_plan: "agent.plan.check.v1", submit_task_graph: "agent.task_graph.submit.v1", submit_review: "agent.review.submit.v1" };
  return ids[name] ?? `agent.${name.replace(/_/g, ".")}.v1`;
}

export const SCRIPT_ACTION = virtualActionId(RUN_SCRIPT);
