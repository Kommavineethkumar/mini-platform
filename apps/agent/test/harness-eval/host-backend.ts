// Harness backend "host": the model providers configured in a running Mini host, reached through the same `model`
// capability the Agent app calls (`model/models`, streaming `model/complete`), with an Agent app token.
import { asModels } from "../../src/platform/common";
import { SseParser } from "../../src/core/stream";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";

/** One provider/model a backend can run, or the reason it will not run. */
export interface HarnessTarget {
  /** `provider/model`, the key `HARNESS_EVAL_MODELS` names. */
  key: string;
  provider: string;
  model: string;
  /** Provider kind as the host reports it (`anthropic`, `openai`, `ollama`, `openai_compatible`, `local_agent`, ...). */
  kind: string;
  contextWindow?: number;
  /** Set when the target is reported but not run. */
  skip?: string;
}

/** What a harness eval needs from a model backend: the targets it offers and one streamed model step. */
export interface HarnessBackend {
  readonly id: string;
  listTargets(): Promise<HarnessTarget[]>;
  complete(target: HarnessTarget, req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk>;
}

export interface HostEvalConfig {
  url: string;
  token: string;
  models: "all-configured" | string[];
  /** Tokens (input + output) one scenario run may use; required before any non-local provider runs. */
  tokenBudget?: number;
  maxSteps: number;
}

export const ALL_CONFIGURED = "all-configured";
/** Kinds that run on this machine and cost nothing per token. Anything else (including unknown kinds) counts as paid. */
const LOCAL_KINDS = new Set(["ollama"]);
const DEFAULT_MAX_STEPS = 8;

type Env = Record<string, string | undefined>;

/**
 * The host backend's settings, or why it stays off. Nothing here touches the network: a config is returned only with
 * `HARNESS_EVAL_BACKEND=host`, `HARNESS_EVAL_LIVE=1`, a host URL and token, and an explicit `HARNESS_EVAL_MODELS`.
 */
export function hostEvalConfig(env: Env = process.env): { config: HostEvalConfig } | { skip: string } {
  if (env.HARNESS_EVAL_BACKEND !== "host") return { skip: "HARNESS_EVAL_BACKEND is not host" };
  if (env.HARNESS_EVAL_LIVE !== "1") return { skip: "HARNESS_EVAL_LIVE=1 is not set" };
  const url = env.HARNESS_EVAL_HOST_URL?.trim().replace(/\/+$/, "");
  const token = env.HARNESS_EVAL_HOST_TOKEN?.trim();
  if (!url || !token) return { skip: "HARNESS_EVAL_HOST_URL and HARNESS_EVAL_HOST_TOKEN (an Agent app token) are required" };
  const raw = env.HARNESS_EVAL_MODELS?.trim();
  if (!raw) return { skip: `HARNESS_EVAL_MODELS is not set (provider/model[,...] or ${ALL_CONFIGURED})` };
  const models = raw === ALL_CONFIGURED ? ALL_CONFIGURED : raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (models !== ALL_CONFIGURED && !models.length) return { skip: "HARNESS_EVAL_MODELS names no model" };
  const tokenBudget = positiveInt(env.HARNESS_EVAL_TOKEN_BUDGET);
  if (env.HARNESS_EVAL_TOKEN_BUDGET !== undefined && tokenBudget === undefined) return { skip: "HARNESS_EVAL_TOKEN_BUDGET must be a positive integer" };
  const maxSteps = positiveInt(env.HARNESS_EVAL_MAX_STEPS) ?? DEFAULT_MAX_STEPS;
  return { config: { url, token, models, tokenBudget, maxSteps } };
}

function positiveInt(v: string | undefined): number | undefined {
  if (v === undefined || !/^\d+$/.test(v.trim())) return undefined;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** `provider/model` or the Agent's `provider::model`, split at the first separator (model ids may contain `/`). */
export function parseTargetKey(key: string): { provider: string; model: string } | undefined {
  const sep = key.includes("::") ? "::" : "/";
  const i = key.indexOf(sep);
  if (i <= 0 || i + sep.length >= key.length) return undefined;
  return { provider: key.slice(0, i), model: key.slice(i + sep.length) };
}

/**
 * Which listed targets run, and why the others do not. Every requested or listed target comes back exactly once:
 * local agents, unconfigured keys and paid providers without an explicit opt-in are rows with a `skip` reason.
 */
export function selectTargets(listed: HarnessTarget[], config: Pick<HostEvalConfig, "models" | "tokenBudget">): HarnessTarget[] {
  const gate = (t: HarnessTarget, explicit: boolean): HarnessTarget => {
    if (t.kind === "local_agent") return { ...t, skip: "local_agent provider: no HTTP completion path (it runs a CLI agent)" };
    if (LOCAL_KINDS.has(t.kind)) return t;
    if (!explicit) return { ...t, skip: `paid or unknown-cost provider (${t.kind}): name it in HARNESS_EVAL_MODELS to run it` };
    if (config.tokenBudget === undefined) return { ...t, skip: `paid or unknown-cost provider (${t.kind}): HARNESS_EVAL_TOKEN_BUDGET is not set` };
    return t;
  };
  if (config.models === ALL_CONFIGURED) return listed.map((t) => gate(t, false));
  const out: HarnessTarget[] = [];
  const seen = new Set<string>();
  for (const key of config.models) {
    const parsed = parseTargetKey(key);
    const norm = parsed ? `${parsed.provider}/${parsed.model}` : key;
    if (seen.has(norm)) continue;
    seen.add(norm);
    const found = parsed && listed.find((t) => t.provider === parsed.provider && t.model === parsed.model);
    if (found) out.push(gate(found, true));
    else out.push({ key: norm, provider: parsed?.provider ?? "", model: parsed?.model ?? key, kind: "unknown",
      skip: parsed ? "not configured on this host" : "not a provider/model key" });
  }
  return out;
}

/** A host API call that did not succeed, with the host's error code when it sent one. */
export class HostCallError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message);
    this.name = "HostCallError";
  }
}

export function hostBackend(opts: { url: string; token: string; fetch?: typeof globalThis.fetch }): HarnessBackend {
  const base = opts.url.replace(/\/+$/, "");
  const call = async (op: string, body: unknown, signal?: AbortSignal) => {
    // Resolved per call so a preloaded test double replaces it, as it does for the other live backends.
    const f = opts.fetch ?? globalThis.fetch;
    const res = await f(`${base}/api/v1/cap/model/${op}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.token}` },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let code: string | undefined;
      let message = text.slice(0, 500) || res.statusText;
      try {
        const v = JSON.parse(text) as { error?: { code?: unknown; message?: unknown } | string; code?: unknown; message?: unknown };
        const e = typeof v.error === "object" && v.error ? v.error : v;
        if (typeof e.code === "string") code = e.code;
        if (typeof e.message === "string") message = e.message;
        else if (typeof v.error === "string") message = v.error;
      } catch { /* not JSON: keep the text */ }
      throw new HostCallError(res.status, code, `model/${op} failed (${res.status}${code ? ` ${code}` : ""}): ${message}`);
    }
    return res;
  };
  return {
    id: "host",
    async listTargets() {
      const res = await call("models", {});
      // The Agent's own parser of `model/models`, so the eval sees the list production sees.
      return asModels(await res.json()).map((m) => ({
        key: `${m.provider ?? ""}/${m.id}`, provider: m.provider ?? "", model: m.id, kind: m.providerKind ?? "unknown",
        ...(m.contextWindow !== undefined ? { contextWindow: m.contextWindow } : {}),
      }));
    },
    async *complete(target, req, signal) {
      const res = await call("complete", { ...req, provider: target.provider, model: target.model, stream: true }, signal);
      if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
        // A host that collected the stream answers with the chunk array, like the Agent worker accepts.
        const out = await res.json() as unknown;
        const chunks = Array.isArray(out) ? out : out && typeof out === "object" && Array.isArray((out as { chunks?: unknown }).chunks) ? (out as { chunks: unknown[] }).chunks : [out];
        for (const c of chunks) yield c as ModelChunk;
        return;
      }
      if (!res.body) return;
      const parser = new SseParser();
      const decoder = new TextDecoder();
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          const events = done ? [...parser.push(decoder.decode()), ...parser.end()] : parser.push(decoder.decode(value, { stream: true }));
          for (const e of events) if (e && typeof e === "object") yield e as ModelChunk;
          if (done) return;
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}

// ---------------------------------------------------------------- usage and report rows

export type UsageLabel = "reported" | "estimated" | "unknown";
export interface UsageTally { label: UsageLabel; inputTokens?: number; outputTokens?: number; reportedCalls: number; calls: number }

/**
 * Usage of one scenario from its `done` chunks. The host fills `{inputTokens: 0, outputTokens: 0}` when the provider sent
 * no usage, so an all-zero count is treated as missing. Missing usage on any call makes the row `unknown`, never 0.
 */
export function tallyUsage(dones: Extract<ModelChunk, { type: "done" }>[], calls = dones.length): UsageTally {
  let input = 0;
  let output = 0;
  let reported = 0;
  for (const d of dones) {
    const i = typeof d.usage?.inputTokens === "number" ? d.usage.inputTokens : 0;
    const o = typeof d.usage?.outputTokens === "number" ? d.usage.outputTokens : 0;
    if (i > 0 || o > 0) { reported++; input += i; output += o; }
  }
  if (calls > 0 && reported === calls) return { label: "reported", inputTokens: input, outputTokens: output, reportedCalls: reported, calls };
  return { label: "unknown", reportedCalls: reported, calls };
}

export interface HostRow {
  key: string;
  kind: string;
  scenario: string;
  result: "PASS" | "FAIL" | "SKIP";
  /** Run status / stop reason, or the skip reason. */
  outcome: string;
  toolCallsAttempted: number;
  toolCallsCompleted: number;
  latencyMs?: number;
  usage?: UsageTally;
  commit: string;
}

const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");
const usageCell = (u: UsageTally | undefined) => !u ? "—"
  : u.label === "unknown" ? `unknown${u.calls ? ` (${u.reportedCalls}/${u.calls} calls reported)` : ""}`
  : `${u.label}: ${u.inputTokens} in / ${u.outputTokens} out`;

export function hostReport(rows: HostRow[], host: string): string {
  return [`Backend: host (${cell(host)})`, "",
    "| Model | Kind | Scenario | Result | Outcome / stop reason | Tool calls (attempted/completed) | Latency ms | Usage | Commit |",
    "|---|---|---|---|---|---:|---:|---|---|",
    ...rows.map((r) => `| ${cell(r.key)} | ${cell(r.kind)} | ${cell(r.scenario)} | ${r.result} | ${cell(r.outcome)} | ${r.toolCallsAttempted}/${r.toolCallsCompleted} | ${r.latencyMs ?? "—"} | ${usageCell(r.usage)} | ${cell(r.commit)} |`),
  ].join("\n");
}
