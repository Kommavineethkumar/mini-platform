// Harness backend "host": the model providers configured in a running Mini host, reached through the same `model`
// capability the Agent app calls (`model/models`, streaming `model/complete`), with an Agent app token.
import { asModels } from "../../src/platform/common";
import { SseParser } from "../../src/core/stream";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import type { Source } from "./shared-gate";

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
  /** Tokens (input + output, as counted by the harness) the whole run may spend across targets and scenarios. */
  budgetTokens: number;
  maxSteps: number;
  /**
   * Test-only: a provider whose models are the scripted replay model (e2e/harness-mock-model.mjs). The negative controls
   * run only on it (a real model will not lie on cue), and the replay fixture is written to `replayFixture` for it.
   */
  replay?: { provider: string; fixture: string };
}

export const ALL_CONFIGURED = "all-configured";
/** Kinds that run on this machine and cost nothing per token. Anything else (including unknown kinds) counts as paid. */
const LOCAL_KINDS = new Set(["ollama"]);
const DEFAULT_MAX_STEPS = 8;

type Env = Record<string, string | undefined>;

/**
 * The host backend's settings, or why it stays off. Nothing here touches the network. The live rule is the one every
 * backend follows (`HARNESS_EVAL_LIVE=1`, `HARNESS_EVAL_BACKEND=host`, `HARNESS_EVAL_BUDGET_TOKENS`); on top of it the
 * host needs its URL, an Agent app token and an explicit `HARNESS_EVAL_MODELS`.
 */
export function hostEvalConfig(env: Env = process.env): { config: HostEvalConfig } | { skip: string } {
  if (env.HARNESS_EVAL_BACKEND !== "host") return { skip: "HARNESS_EVAL_BACKEND is not host" };
  if (env.HARNESS_EVAL_LIVE !== "1") return { skip: "HARNESS_EVAL_LIVE=1 is not set" };
  const budgetTokens = positiveInt(env.HARNESS_EVAL_BUDGET_TOKENS);
  if (budgetTokens === undefined) return { skip: "HARNESS_EVAL_BUDGET_TOKENS=<positive integer> is not set (live runs need a budget)" };
  const url = env.HARNESS_EVAL_HOST_URL?.trim().replace(/\/+$/, "");
  const token = env.HARNESS_EVAL_HOST_TOKEN?.trim();
  if (!url || !token) return { skip: "HARNESS_EVAL_HOST_URL and HARNESS_EVAL_HOST_TOKEN (an Agent app token) are required" };
  const raw = env.HARNESS_EVAL_MODELS?.trim();
  if (!raw) return { skip: `HARNESS_EVAL_MODELS is not set (provider/model[,...] or ${ALL_CONFIGURED})` };
  const models = raw === ALL_CONFIGURED ? ALL_CONFIGURED : raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (models !== ALL_CONFIGURED && !models.length) return { skip: "HARNESS_EVAL_MODELS names no model" };
  const maxSteps = positiveInt(env.HARNESS_EVAL_MAX_STEPS) ?? DEFAULT_MAX_STEPS;
  const provider = env.HARNESS_EVAL_REPLAY_PROVIDER?.trim();
  const fixture = env.HARNESS_EVAL_REPLAY_FIXTURE?.trim();
  if (!provider !== !fixture) return { skip: "HARNESS_EVAL_REPLAY_PROVIDER and HARNESS_EVAL_REPLAY_FIXTURE go together" };
  return { config: { url, token, models, budgetTokens, maxSteps, ...(provider && fixture ? { replay: { provider, fixture } } : {}) } };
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
 * local agents, unconfigured keys and paid providers without an explicit opt-in are rows with a `skip` reason. Naming a
 * paid or unknown-cost model in `HARNESS_EVAL_MODELS` is the opt-in; the run's budget applies to it like to any other.
 */
export function selectTargets(listed: HarnessTarget[], config: Pick<HostEvalConfig, "models">): HarnessTarget[] {
  const gate = (t: HarnessTarget, explicit: boolean): HarnessTarget => {
    if (t.kind === "local_agent") return { ...t, skip: "local_agent provider: no HTTP completion path (it runs a CLI agent)" };
    if (LOCAL_KINDS.has(t.kind)) return t;
    if (!explicit) return { ...t, skip: `paid or unknown-cost provider (${t.kind}): name it in HARNESS_EVAL_MODELS to run it` };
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

// ---------------------------------------------------------------- the gate's model source

/** Connection-level failures: the provider behind the host is not there, so its target is skipped, not failed. */
const UNREACHABLE = /connect|refused|unreachable|resolve|dns|timed? ?out|network|ECONN|EHOSTUNREACH|ENOTFOUND|socket/i;

const noUsage = (u: unknown) => {
  if (!u || typeof u !== "object") return false;
  const { inputTokens, outputTokens } = u as { inputTokens?: unknown; outputTokens?: unknown };
  return !(Number(inputTokens ?? 0) > 0) && !(Number(outputTokens ?? 0) > 0);
};

/** A shared-gate `Source` for one host target, which also remembers enough to tell an unreachable provider apart. */
export interface HostSource extends Source {
  /** Why the target never produced a reply, when every call failed on a connection-level error; otherwise undefined. */
  unreachable(): string | undefined;
}

/**
 * The gate's model source for one host target (`model` overrides the target's, for the scripted replay model). The host
 * fills `{inputTokens: 0, outputTokens: 0}` when the provider sent no usage, so an all-zero count is dropped: the gate
 * then labels the usage `unknown` (or `partial`), never 0.
 */
export function hostSource(backend: HarnessBackend, target: HarnessTarget, model = target.model): HostSource {
  const errors: { message: string; code?: string }[] = [];
  let replies = 0;
  return {
    backend: "host",
    async *complete(req, _n, signal) {
      try {
        for await (const chunk of backend.complete({ ...target, model }, req, signal)) {
          if (chunk.type === "error") {
            const e = chunk.error && typeof chunk.error === "object" ? chunk.error as { code?: unknown; message?: unknown } : undefined;
            errors.push({ message: String(chunk.message ?? e?.message ?? chunk.error ?? "model error"), ...(typeof e?.code === "string" ? { code: e.code } : {}) });
            yield chunk;
            continue;
          }
          if (chunk.type === "done") replies++;
          const usage = chunk.type === "usage" ? chunk : chunk.type === "done" ? chunk.usage : undefined;
          if (chunk.type === "usage" && noUsage(usage)) continue;
          if (chunk.type === "done" && noUsage(usage)) {
            const { usage: _none, ...rest } = chunk as Record<string, unknown>;
            yield rest as ModelChunk;
            continue;
          }
          yield chunk;
        }
      } catch (error) {
        errors.push({ message: error instanceof Error ? error.message : String(error), ...(error instanceof HostCallError && error.code ? { code: error.code } : {}) });
        throw error;
      }
    },
    unreachable() {
      if (replies || !errors.length) return undefined;
      const e = errors.find(x => x.code === "upstream_error" || x.code === "timeout" || UNREACHABLE.test(x.message));
      return e ? `provider unreachable: ${e.message.slice(0, 160)}` : undefined;
    },
  };
}
