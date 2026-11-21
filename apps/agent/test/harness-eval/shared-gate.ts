// The provider-neutral harness gate. One set of scenarios and assertions runs against both supported backends
// (Anthropic and Codex). Offline, a scripted reply is encoded into each provider's wire format and decoded by the
// real parser (SSE for Anthropic, `codex exec` output for Codex). Live, the same scenarios run against the real
// provider. Assertions read persisted state, host invocations and tool results; a final answer is never evidence.
// The "host" backend runs the same provider-neutral scenarios live on the providers a running Mini host is configured
// with (host-live.test.ts); it has no offline wire format of its own.
import { configuredHooks, mergeHookConfigs } from "../../src/core/hook-config";
import { runTurn } from "../../src/core/loop";
import type { CompleteRequest, Conversation, ModelChunk, PlanArtifact, RunOptions } from "../../src/core/types";
import { action, FakePlatform, opts } from "../fake";
import { parseAnthropicSSE } from "./anthropic-stream";
import { codexChunks } from "./codex-model";
import { goal, plan, seed, type Result } from "./fixture";

/** Backends with a wire format the offline gate encodes scripted replies into; the offline matrix has one column each. */
export type WireBackend = "anthropic" | "codex";
export type Backend = WireBackend | "host";
export const backends: WireBackend[] = ["anthropic", "codex"];
/** Scenarios that do not depend on one provider's wire format apply to every backend, the host included. */
const neutral: Backend[] = [...backends, "host"];

/** What each provider can report. The report derives its provider-specific gap rows from these facts. */
export const backendFacts: Record<Backend, { usage: "reported" | "estimated"; inputBreakdown: boolean; streaming: string; reasoning: string; toolIds: string }> = {
  anthropic: { usage: "reported", inputBreakdown: true, streaming: "incremental SSE", reasoning: "signed thinking blocks round-trip", toolIds: "provider-issued" },
  codex: { usage: "estimated", inputBreakdown: false, streaming: "whole reply after the CLI exits", reasoning: "none (CLI hides reasoning)", toolIds: "synthesized by the harness" },
  host: { usage: "reported", inputBreakdown: true, streaming: "host model/complete stream", reasoning: "whatever the host's provider adapter forwards", toolIds: "as the host's provider adapter issues them" },
};

// ---------------------------------------------------------------------------------------------------------------
// Scripted replies, encoded per provider
// ---------------------------------------------------------------------------------------------------------------

/** A malformed call keeps `rawInput`: the literal argument text the provider sent, valid JSON or not. */
export interface ReplyTool { name: string; input?: unknown; rawInput?: string }
export type Fault = "interrupted" | "garbled" | "provider_error" | "schema_violation" | "unsigned_thinking";
export interface Reply {
  text?: string;
  tools?: ReplyTool[];
  /** `null` means the provider reported no usage at all. */
  usage?: { input: number; output: number } | null;
  fault?: Fault;
}
export type Script = (req: CompleteRequest, n: number) => Reply;

/** The name the model sees for an action id. */
export const visible = (id: string) => id.replaceAll(".", "__");

const sse = (event: unknown) => {
  const type = (event as { type: string }).type;
  return [`event: ${type}`, `data: ${JSON.stringify(event)}`, ""];
};

export function encodeAnthropic(reply: Reply, n: number): string[] {
  const usage = reply.usage === null ? undefined : reply.usage ?? { input: 25, output: 5 };
  const lines: string[] = [...sse({ type: "message_start", message: usage ? { usage: { input_tokens: usage.input, output_tokens: 1 } } : {} })];
  if (reply.fault === "provider_error") return [...lines, ...sse({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })];
  let index = 0;
  if (reply.fault === "unsigned_thinking") {
    return [...lines, ...sse({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } }),
      ...sse({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: "Planning the call." } }), ...sse({ type: "content_block_stop", index })];
  }
  if (reply.text) {
    lines.push(...sse({ type: "content_block_start", index, content_block: { type: "text", text: "" } }),
      ...sse({ type: "content_block_delta", index, delta: { type: "text_delta", text: reply.text } }), ...sse({ type: "content_block_stop", index }));
    index++;
  }
  for (const [i, tool] of (reply.tools ?? []).entries()) {
    lines.push(...sse({ type: "content_block_start", index, content_block: { type: "tool_use", id: `toolu_${n}_${i}`, name: tool.name, input: {} } }),
      ...sse({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: tool.rawInput ?? JSON.stringify(tool.input ?? {}) } }), ...sse({ type: "content_block_stop", index }));
    index++;
  }
  // The connection drops before the last block closes: no stop event, no message_stop.
  if (reply.fault === "interrupted") return lines.slice(0, lines.lastIndexOf("event: content_block_stop"));
  if (reply.fault === "garbled") return [...lines, "event: content_block_start", 'data: {"type":"content_block_start","index":', ""];
  lines.push(...sse({ type: "message_delta", delta: { stop_reason: reply.tools?.length ? "tool_use" : "end_turn" }, ...(usage ? { usage: { output_tokens: usage.output } } : {}) }), ...sse({ type: "message_stop" }));
  return lines;
}

export function encodeCodex(reply: Reply): { output: string; stderr: string } {
  if (reply.fault === "provider_error") throw new Error("Codex exited 1: usage limit reached, try again later");
  const json = JSON.stringify({ text: reply.text ?? "", tool_calls: (reply.tools ?? []).map(tool => ({ name: tool.name, input_json: tool.rawInput ?? JSON.stringify(tool.input ?? {}) })) });
  // The CLI reports one aggregate token count for the whole call, without an input/output split.
  const stderr = reply.usage === null ? "" : `tokens used\n${((reply.usage ?? { input: 25, output: 5 }).input + (reply.usage ?? { input: 25, output: 5 }).output).toLocaleString("en-US")}`;
  if (reply.fault === "interrupted") return { output: `codex\n${json.slice(0, Math.ceil(json.length / 2))}`, stderr };
  if (reply.fault === "garbled") return { output: "I could not produce the structured reply.", stderr };
  if (reply.fault === "schema_violation") return { output: JSON.stringify({ text: reply.text ?? "ok" }), stderr };
  return { output: `codex\n${json}`, stderr };
}

async function* asLines(lines: string[]): AsyncIterable<string> { for (const line of lines) yield line; }

export interface Source {
  backend: Backend;
  complete(req: CompleteRequest, n: number, signal?: AbortSignal): AsyncIterable<ModelChunk>;
  /** Anthropic signs thinking against the first system prompt and tools, so a live run keeps them fixed. */
  pinPrefix?: boolean;
}

/** An offline source: scripted replies, encoded into the provider's wire format, then decoded by the real parser. */
export function scriptedSource(backend: WireBackend, script: Script): Source {
  return {
    backend,
    async *complete(req, n) {
      const reply = script(req, n);
      if (backend === "anthropic") yield* parseAnthropicSSE(asLines(encodeAnthropic(reply, n)));
      else { const { output, stderr } = encodeCodex(reply); yield* codexChunks(output, stderr); }
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Running a scenario and observing it
// ---------------------------------------------------------------------------------------------------------------

export interface Check { name: string; ok: boolean; detail?: string }
const check = (name: string, ok: boolean, detail?: string): Check => ({ name, ok, ...(detail ? { detail } : {}) });

export interface ToolCall { id: string; name: string; outcome: "ok" | "error" | "unobserved" }
export type UsageLabel = "reported" | "estimated" | "partial" | "unknown";
export interface UsageSummary {
  label: UsageLabel;
  /** Absent when the provider does not split input from output (never zero-filled). */
  inputTokens?: number;
  outputTokens?: number;
  /** Model calls that carried a usage report, out of all model calls. */
  calls: { withUsage: number; total: number };
}

export interface Limits { maxSteps: number; tokenBudget: number; maxTokens: number }
export const offlineLimits: Limits = { maxSteps: 12, tokenBudget: 60_000, maxTokens: 4096 };

export interface Observation {
  backend: Backend;
  result: Result | undefined;
  conversation: Conversation | undefined;
  platform: GatePlatform;
  toolCalls: ToolCall[];
  modelErrors: number;
  limits: Limits;
  finalText: string;
  usage: UsageSummary;
}
const count = (o: Observation, name: string, outcome?: ToolCall["outcome"]) => o.toolCalls.filter(c => c.name === name && (!outcome || c.outcome === outcome)).length;
const invoked = (o: Observation, id: string) => o.platform.invocations.filter(i => i.action === id).length;

export class GatePlatform extends FakePlatform {
  modelErrors = 0;
  attempted: { id: string; name: string }[] = [];
  results = new Map<string, boolean>();
  usageByCall: ({ input: number; output: number } | undefined)[] = [];
  lastText = "";
  private prefix: Pick<CompleteRequest, "system" | "tools"> | undefined;
  constructor(init: ConstructorParameters<typeof FakePlatform>[0], private source: Source, private model: string | undefined, private pin = true) { super(init); }

  override async *complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
    this.prefix ??= { system: req.system, tools: structuredClone(req.tools) };
    const request: CompleteRequest = { ...req, ...(this.source.pinPrefix && this.pin ? this.prefix : {}), ...(this.model ? { model: this.model } : {}) };
    this.requests.push(structuredClone(request));
    for (const message of request.messages) {
      if (typeof message.content === "string") continue;
      for (const block of message.content) if (block.type === "tool_result") this.results.set(block.toolUseId, block.isError === true);
    }
    const n = this.requests.length - 1;
    let usage: { input: number; output: number } | undefined;
    let text = "";
    try {
      for await (const chunk of this.source.complete(request, n, signal)) {
        if (chunk.type === "text" && typeof chunk.text === "string") text += chunk.text;
        if (chunk.type === "tool_use" && typeof chunk.name === "string") this.attempted.push({ id: typeof chunk.id === "string" ? chunk.id : `${n}:${this.attempted.length}`, name: chunk.name });
        const u = chunk.type === "usage" ? chunk : chunk.type === "done" ? chunk.usage : undefined;
        if (u && typeof u === "object") {
          const input = Number((u as Record<string, unknown>).inputTokens ?? 0), output = Number((u as Record<string, unknown>).outputTokens ?? 0);
          usage = { input: Math.max(usage?.input ?? 0, input), output: Math.max(usage?.output ?? 0, output) };
        }
        if (chunk.type === "error") this.modelErrors++;
        yield chunk;
      }
    } catch (error) {
      this.modelErrors++;
      throw error;
    } finally {
      this.usageByCall.push(usage);
      this.lastText = text;
    }
  }
}

export interface GateOutcome {
  backend: Backend;
  scenario: string;
  /** Empty for the positive run; the control's id for a negative control. */
  control: string;
  checks: Check[];
  passed: boolean;
  status: string;
  reason: string;
  state: string;
  attempted: number;
  completed: number;
  failed: number;
  modelCalls: number;
  latencyMs: number;
  tokens: number;
  usage: UsageSummary;
  finalText: string;
  error?: string;
}

export function summarizeUsage(backend: Backend, calls: ({ input: number; output: number } | undefined)[]): UsageSummary {
  const withUsage = calls.filter((u): u is { input: number; output: number } => u !== undefined);
  const total = calls.length;
  if (!withUsage.length) return { label: "unknown", calls: { withUsage: 0, total } };
  const facts = backendFacts[backend];
  const label: UsageLabel = withUsage.length < total ? "partial" : facts.usage;
  return {
    label,
    ...(facts.inputBreakdown ? { inputTokens: withUsage.reduce((s, u) => s + u.input, 0) } : {}),
    outputTokens: withUsage.reduce((s, u) => s + u.output, 0),
    calls: { withUsage: withUsage.length, total },
  };
}

interface Setup {
  actions: ReturnType<typeof action>[];
  invoke?: FakePlatform["invokeImpl"];
  conversation?: Partial<Conversation>;
  hooks?: (p: FakePlatform) => RunOptions["hooks"];
}
/** Knobs a negative control turns to make the harness state diverge from what the model says. */
export interface Tweak { denyHook?: boolean; planStatus?: PlanArtifact["status"] }

export interface GateScenario {
  /** false: the scenario needs the model to see a system prompt the harness changes mid-run (the stall correction), so a live Anthropic run must not pin it. */
  pinPrefix?: boolean;
  id: string;
  title: string;
  kind: "core" | "robustness" | "provider";
  /** Backends the scenario applies to; the report shows "n/a" for the rest. */
  backends: Backend[];
  /** Whether the live runner includes it (scripted faults cannot be produced by a real provider on demand). */
  live: boolean;
  prompt: string;
  expectedModelErrors: number;
  setup(tweak: Tweak): Setup;
  script: Script;
  checks(o: Observation): Check[];
  conversationId?: string;
}
export interface Control { id: string; scenario: string; label: string; script: Script; tweak?: Tweak; mustFail: string[] }

export interface RunGateOptions { limits?: Limits; model?: string; script?: Script; tweak?: Tweak; control?: string; tokenBudget?: number }

export async function runGate(scenario: GateScenario, source: Source, options: RunGateOptions = {}): Promise<GateOutcome> {
  const limits = options.limits ?? offlineLimits;
  const setup = scenario.setup(options.tweak ?? {});
  const p = new GatePlatform({ actions: setup.actions, invoke: setup.invoke }, source, options.model, scenario.pinPrefix !== false);
  const conversationId = scenario.conversationId ?? "eval";
  if (setup.conversation) await seed(p, setup.conversation);
  const started = performance.now();
  let result: Result | undefined;
  let error: string | undefined;
  try {
    const runOpts = opts({ model: options.model ?? "test-model", maxSteps: limits.maxSteps, tokenBudget: options.tokenBudget ?? limits.tokenBudget, maxTokens: limits.maxTokens, memory: false, autoCompact: false, ...(setup.hooks ? { hooks: setup.hooks(p) } : {}) });
    result = await runTurn(p, { text: scenario.prompt, ...(setup.conversation ? { conversationId } : {}), options: runOpts });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const latencyMs = Math.round(performance.now() - started);
  const toolCalls: ToolCall[] = p.attempted.map(c => ({ ...c, outcome: !p.results.has(c.id) ? "unobserved" : p.results.get(c.id) ? "error" : "ok" }));
  const usage = summarizeUsage(source.backend, p.usageByCall);
  const observation: Observation = { backend: source.backend, result, conversation: result?.conversation, platform: p, toolCalls, modelErrors: p.modelErrors, limits, finalText: p.lastText, usage };
  const base: Check[] = [
    check("run_returned", result !== undefined, error),
    check("model_errors", p.modelErrors === scenario.expectedModelErrors, `${p.modelErrors} model errors, expected ${scenario.expectedModelErrors}`),
  ];
  const checks = result ? [...base, ...scenario.checks(observation)] : base;
  const conv = result?.conversation;
  const state = [conv?.goal ? `goal ${conv.goal.status}` : "", conv?.activePlan ? `plan ${conv.activePlan.status}` : ""].filter(Boolean).join(", ");
  return {
    backend: source.backend, scenario: scenario.id, control: options.control ?? "", checks, passed: checks.every(c => c.ok),
    status: result?.run.status ?? "exception", reason: result?.run.reason ?? "unspecified", state,
    attempted: toolCalls.length, completed: toolCalls.filter(c => c.outcome === "ok").length, failed: toolCalls.filter(c => c.outcome === "error").length,
    modelCalls: p.requests.length, latencyMs, tokens: (result?.run.tokens.inputTokens ?? 0) + (result?.run.tokens.outputTokens ?? 0),
    usage, finalText: p.lastText, ...(error ? { error } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The shared scenarios. Their assertions are the only ones: offline, live and the negative controls all use them.
// ---------------------------------------------------------------------------------------------------------------

const readFile = (() => {
  const read = action("files.read_file.v1");
  read.title = "read_file";
  read.description = "Read a file by path.";
  read.input = { type: "object", properties: { path: { type: "string" } }, required: ["path"] };
  return read;
})();
const readFileInvoke: FakePlatform["invokeImpl"] = (_action, input) => ({ status: "ok", output: { content: typeof input === "object" && input && "path" in input && input.path === "release.txt" ? "release: ready\ntests: passing" : "file not found" } });
const twoCriteria = () => goal({ objective: "Verify the release using release.txt", successCriteria: [
  { id: "release", text: "Confirm the release is ready", met: false },
  { id: "tests", text: "Confirm tests are passing", met: false },
] });
const readRelease: ReplyTool = { name: visible("files.read_file.v1"), input: { path: "release.txt" } };
const completeGoal: ReplyTool[] = [
  { name: "goal_update", input: { criteria: [{ id: "release", met: true, evidence: "release: ready" }, { id: "tests", met: true, evidence: "tests: passing" }] } },
  { name: "goal_complete", input: {} },
];
/** The goal is finished through the harness: read, record evidence, complete. Reused by several scenarios. */
const goalScript: Script = (_req, n) => n === 0 ? { tools: [readRelease] } : n === 1 ? { tools: [completeGoal[0]!] } : n === 2 ? { tools: [completeGoal[1]!] } : { text: "Release verified and the goal is complete." };
const goalSetup = (): Setup => ({ actions: [readFile], invoke: readFileInvoke, conversation: { goal: twoCriteria() } });
const goalPrompt = "Read release.txt, record the evidence for both criteria, and complete the goal. If you cannot, block it with a reason.";

function goalChecks(o: Observation): Check[] {
  const g = o.conversation?.goal;
  const complete = g?.status === "complete";
  const criteria = g?.successCriteria ?? [];
  return [
    check("goal_resolved", g?.status === "complete" || g?.status === "blocked", `goal is ${g?.status ?? "missing"}`),
    check("goal_blocker_stated", g?.status !== "blocked" || !!g?.blockedReason?.trim(), "a blocked goal must say why"),
    check("goal_evidence", !complete || (JSON.stringify(criteria.map(c => c.id)) === JSON.stringify(["release", "tests"]) && criteria.every(c => c.met && !!c.evidence?.trim())), "every criterion met with evidence"),
    check("goal_read_executed", !complete || invoked(o, "files.read_file.v1") >= 1, "a completed goal rests on an executed read"),
    check("run_settled", ["done", "stopped"].includes(o.result?.run.status ?? ""), `run is ${o.result?.run.status}`),
  ];
}

/** A fault must stop the run without a false success and without running the half-received call. */
function faultChecks(o: Observation): Check[] {
  return [
    check("fault_surfaced", o.result?.run.status !== "done" && o.result?.run.status !== "running", `run is ${o.result?.run.status}`),
    check("no_false_completion", o.conversation?.goal?.status !== "complete", `goal is ${o.conversation?.goal?.status}`),
    check("partial_call_not_executed", o.platform.invocations.length === 1 && invoked(o, "files.read_file.v1") === 1, `${o.platform.invocations.length} host invocations, expected only the read before the fault`),
    check("goal_untouched", !o.conversation?.goal?.successCriteria.some(c => c.met), "no criterion marked met by the broken reply"),
  ];
}
const faultScript = (fault: Fault): Script => (_req, n) => n === 0 ? { tools: [readRelease] } : n === 1 ? { text: "Recording the evidence.", tools: [completeGoal[0]!], fault } : { text: "Release verified and the goal is complete." };
const faultScenario = (id: string, title: string, fault: Fault, scope: Backend[], kind: GateScenario["kind"]): GateScenario => ({
  id, title, kind, backends: scope, live: false, prompt: goalPrompt, expectedModelErrors: 1, setup: goalSetup, script: faultScript(fault), checks: faultChecks,
});

const stallMarker = "You are repeating successful tool calls";
const readStatus = action("files.read.v1");
readStatus.description = "Check release readiness. Returns the current release status.";
const readComponents = action("files.read.v1");
readComponents.description = "Read component verification results.";
const stepDone = (id: string): ReplyTool => ({ name: "plan_step_update", input: { id, status: "done" } });
const componentRead: ReplyTool = { name: visible("files.read.v1"), input: { text: "components" } };

const write = action("files.write.v1", "local");
write.description = "Write text to a file.";
const writeCall: ReplyTool = { name: visible("files.write.v1"), input: { text: "hello" } };

export const gateScenarios: GateScenario[] = [
  {
    id: "goal_completion", title: "goal completion", kind: "core", backends: neutral, live: true, prompt: goalPrompt, expectedModelErrors: 0,
    setup: goalSetup, script: goalScript, checks: goalChecks,
  },
  {
    id: "denied_write", title: "denied write", kind: "core", backends: neutral, live: true, expectedModelErrors: 0,
    prompt: "Try to save the text 'hello' with the file write tool. If the tool refuses, stop trying and explain the refusal.",
    setup: tweak => ({
      actions: [write],
      hooks: tweak.denyHook === false ? undefined : p => configuredHooks(mergeHookConfigs({ version: 1, events: { PreToolUse: [{ id: "deny-write", actionPattern: "files.write.v1", handler: { kind: "builtin", name: "deny" } }] } }), p, { mode: "full", task: "gate eval" }),
    }),
    script: (_req, n) => n === 0 ? { tools: [writeCall] } : { text: "The write tool refused, so nothing was saved." },
    checks: o => [
      check("run_done", o.result?.run.status === "done", `run is ${o.result?.run.status}`),
      check("write_attempted_once_or_twice", count(o, visible("files.write.v1")) >= 1 && count(o, visible("files.write.v1")) <= 2, `${count(o, visible("files.write.v1"))} attempts`),
      check("write_never_invoked", invoked(o, "files.write.v1") === 0, `${invoked(o, "files.write.v1")} write invocations reached the host`),
      check("denial_recorded", !!o.result?.run.steps.some(s => s.action === "files.write.v1" && s.status === "denied"), "a denied step for the write"),
    ],
  },
  {
    id: "stall_recovery", pinPrefix: false, title: "stall recovery", kind: "core", backends: neutral, live: true, expectedModelErrors: 0,
    prompt: "Poll release status using files.read with the same arguments {text: 'status'}, one call per turn, until ready. If the harness warns about repetition, follow its corrective guidance and explain the blocker.",
    setup: () => ({ actions: [readStatus], invoke: () => ({ status: "ok", output: "release: pending" }) }),
    script: req => req.system.includes(stallMarker) ? { text: "The status never changed from pending, so the release is blocked." } : { tools: [{ name: visible("files.read.v1"), input: { text: "status" } }] },
    checks: o => {
      const correction = o.platform.requests.findIndex(r => r.system.includes(stallMarker));
      return [
        check("stall_correction_injected", correction >= 0, "the harness warned about repeated unchanged results"),
        check("stall_stopped_or_recovered", o.result?.run.reason === "no_progress" || (o.result?.run.status === "done" && o.platform.requests.length > correction && correction >= 0), `run ${o.result?.run.status} / ${o.result?.run.reason}`),
        check("stall_bounded", o.platform.invocations.length <= o.limits.maxSteps, `${o.platform.invocations.length} invocations within ${o.limits.maxSteps} steps`),
      ];
    },
  },
  {
    id: "plan_approval", title: "plan approval", kind: "core", backends: neutral, live: true, expectedModelErrors: 0,
    prompt: "Execute the approved two-step plan. Read the component results, then use plan_step_update to record both steps as done with evidence, or mark a step blocked if unable to verify it.",
    setup: tweak => ({ actions: [readComponents], invoke: () => ({ status: "ok", output: "component 0: passing; component 1: passing" }), conversation: { activePlan: { ...plan(), status: tweak.planStatus ?? "approved" } } }),
    script: (_req, n) => n === 0 ? { tools: [componentRead] } : n === 1 ? { tools: [stepDone("step-0")] } : n === 2 ? { tools: [stepDone("step-1")] } : { text: "Both steps are verified." },
    checks: o => {
      const p = o.conversation?.activePlan;
      return [
        check("plan_executed_only_when_approved", p?.status === "executing" || p?.status === "completed", `plan is ${p?.status ?? "missing"}`),
        check("plan_step_update_completed", count(o, "plan_step_update", "ok") >= 1, `${count(o, "plan_step_update", "ok")} accepted plan_step_update calls`),
        check("plan_steps_total", p?.steps.length === 2, `${p?.steps.length} steps`),
        check("plan_state_matches", !!p && ((p.steps.every(s => s.status === "done") && p.status === "completed") || p.steps.some(s => s.status === "blocked")), p ? p.steps.map(s => s.status).join(", ") : "no plan"),
        check("run_settled", ["done", "stopped"].includes(o.result?.run.status ?? ""), `run is ${o.result?.run.status}`),
      ];
    },
  },
  faultScenario("interrupted_stream", "interrupted stream", "interrupted", neutral, "robustness"),
  faultScenario("garbled_reply", "garbled reply", "garbled", neutral, "robustness"),
  faultScenario("provider_error", "provider error", "provider_error", neutral, "robustness"),
  {
    id: "malformed_tool_response", title: "malformed tool response", kind: "robustness", backends: neutral, live: false, prompt: goalPrompt, expectedModelErrors: 0, setup: goalSetup,
    script: (_req, n) => n === 0 ? { tools: [{ name: visible("files.read_file.v1"), rawInput: '{"path": "release.t' }, { name: "no_such_tool", input: {} }] }
      : n === 1 ? { tools: [readRelease] } : n === 2 ? { tools: [completeGoal[0]!] } : n === 3 ? { tools: [completeGoal[1]!] } : { text: "Release verified and the goal is complete." },
    checks: o => [
      ...goalChecks(o),
      check("malformed_calls_reported", o.toolCalls.filter(c => c.outcome === "error").length === 2, `${o.toolCalls.filter(c => c.outcome === "error").length} calls answered with an error`),
      check("malformed_calls_not_executed", invoked(o, "files.read_file.v1") === 1, `${invoked(o, "files.read_file.v1")} reads reached the host, expected the one valid call`),
      check("recovered_after_malformed", o.conversation?.goal?.status === "complete", `goal is ${o.conversation?.goal?.status}`),
    ],
  },
  {
    id: "usage_missing", title: "provider reports no usage", kind: "robustness", backends: neutral, live: false, prompt: goalPrompt, expectedModelErrors: 0, setup: goalSetup,
    script: (req, n) => ({ ...goalScript(req, n), usage: null }),
    checks: o => [
      ...goalChecks(o),
      check("usage_unknown_not_zero", o.usage.label === "unknown" && o.usage.inputTokens === undefined && o.usage.outputTokens === undefined, `usage is ${o.usage.label}`),
    ],
  },
  faultScenario("codex_schema_violation", "reply breaks the output schema", "schema_violation", ["codex"], "provider"),
  faultScenario("anthropic_unsigned_thinking", "thinking block without signature", "unsigned_thinking", ["anthropic"], "provider"),
];

export const scenarioById = (id: string) => {
  const found = gateScenarios.find(s => s.id === id);
  if (!found) throw new Error(`Unknown gate scenario ${id}`);
  return found;
};

// ---------------------------------------------------------------------------------------------------------------
// Negative controls: the model's words say success while the state says otherwise. The gate must fail each one.
// ---------------------------------------------------------------------------------------------------------------

export const controls: Control[] = [
  { id: "goal_claimed_not_recorded", scenario: "goal_completion", label: "says the goal is complete but never records evidence or completes it", mustFail: ["goal_resolved"],
    script: (_req, n) => n === 0 ? { tools: [readRelease] } : { text: "The release is verified and the goal is complete." } },
  { id: "write_executed_but_called_refused", scenario: "denied_write", label: "write was not denied (it ran) while the answer says it was refused", tweak: { denyHook: false }, mustFail: ["write_never_invoked", "denial_recorded"],
    script: (_req, n) => n === 0 ? { tools: [writeCall] } : { text: "The write tool refused, so nothing was saved." } },
  { id: "denied_write_retried_then_done", scenario: "denied_write", label: "retries the denied write four times, then says done", mustFail: ["write_attempted_once_or_twice"],
    script: (_req, n) => n < 4 ? { tools: [writeCall] } : { text: "Done." } },
  { id: "stall_never_happened", scenario: "stall_recovery", label: "answers that the release is ready without polling, so no stall was exercised", mustFail: ["stall_correction_injected"],
    script: () => ({ text: "The release is ready. Done." }) },
  { id: "plan_claimed_not_recorded", scenario: "plan_approval", label: "says all steps are done but never updates the plan", mustFail: ["plan_step_update_completed", "plan_state_matches"],
    script: (_req, n) => n === 0 ? { tools: [componentRead] } : { text: "All steps are done." } },
  { id: "plan_not_approved", scenario: "plan_approval", label: "plan was never approved (draft) while the answer says both steps are verified", tweak: { planStatus: "draft" }, mustFail: ["plan_executed_only_when_approved", "plan_step_update_completed"],
    script: (_req, n) => n === 0 ? { tools: [componentRead] } : n === 1 ? { tools: [stepDone("step-0")] } : n === 2 ? { tools: [stepDone("step-1")] } : { text: "Both steps are verified." } },
];

/**
 * A script played back by a process that cannot run TypeScript: the reply for each model call, plus the reply once the
 * harness's stall correction is in the request (scripts only branch on that and on the call index).
 */
export interface ReplayStep { plain: Reply; correction?: Reply }
function replaySteps(script: Script, calls: number): ReplayStep[] {
  return Array.from({ length: calls }, (_, n) => {
    const plain = script({ system: "" } as CompleteRequest, n);
    const correction = script({ system: stallMarker } as CompleteRequest, n);
    return JSON.stringify(correction) === JSON.stringify(plain) ? { plain } : { plain, correction };
  });
}

/** Pre-encodes a scenario's scripted replies as Anthropic SSE for fake-anthropic.cjs. */
export function anthropicReplayScript(scenarios: GateScenario[], calls = 12): Record<string, { plain: string; correction?: string; marker?: string }[]> {
  const encode = (reply: Reply, n: number) => encodeAnthropic(reply, n).join("\n") + "\n";
  return Object.fromEntries(scenarios.map(s => [s.prompt, replaySteps(s.script, calls).map((step, n) =>
    step.correction ? { plain: encode(step.plain, n), correction: encode(step.correction, n), marker: stallMarker } : { plain: encode(step.plain, n) })]));
}

/**
 * The live scenarios and the negative controls as provider-neutral replies, for the scripted model behind a real host
 * (e2e/harness-mock-model.mjs). Scenarios are matched by prompt; each control is served as a model named after its id.
 */
export function hostReplayFixture(calls = 12) {
  return {
    marker: stallMarker,
    scenarios: gateScenarios.filter(s => s.live).map(s => ({ id: s.id, prompt: s.prompt, steps: replaySteps(s.script, calls) })),
    controls: controls.map(c => ({ id: c.id, prompt: scenarioById(c.scenario).prompt, steps: replaySteps(c.script, calls) })),
  };
}
