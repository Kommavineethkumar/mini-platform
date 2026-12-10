// The live gate scenarios (shared-gate.ts) driven through the real agent loop against the Qwen model served by the
// "stellar" Ollama host. No Mini host in between: `ollamaBackend` below speaks Ollama's /api/chat straight to the
// endpoint, behind the same `HarnessBackend` interface the host backend uses, so `hostSource` and `runGate` judge it
// with the same checks as every other backend.
//
// Off unless STELLAR_EVAL=1 (a 35b model is slow). Even then it skips, never fails, when the endpoint or the model is
// unreachable. Endpoint and model are configurable: STELLAR_OLLAMA_URL (default http://stellar:11434), STELLAR_MODEL
// (default qwen4:35b-a3b). No credentials are involved.
import { describe, expect, it } from "vitest";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import { hostSource, type HarnessBackend, type HarnessTarget } from "./host-backend";
import { gateScenarios, runGate, scenarioById, type Limits } from "./shared-gate";

const URL_BASE = (process.env.STELLAR_OLLAMA_URL ?? "http://stellar:11434").replace(/\/+$/, "");
const MODEL = process.env.STELLAR_MODEL ?? "qwen4:35b-a3b";
const OPTED_IN = process.env.STELLAR_EVAL === "1";
// The agent sends no temperature, so through a Mini host the model runs at its own default (1 for this one). Left
// unset here for the same reason: a run pinned to 0 passes scenarios that the shipped path fails. STELLAR_TEMPERATURE
// sets one, to compare.
const TEMPERATURE = process.env.STELLAR_TEMPERATURE === undefined || process.env.STELLAR_TEMPERATURE === "" ? undefined : Number(process.env.STELLAR_TEMPERATURE);

type OllamaMessage = { role: string; content: string; tool_calls?: unknown[]; tool_name?: string };

/** Mini's content blocks to Ollama chat messages. Tool results become `tool` messages; thinking is dropped. */
export function toOllamaMessages(req: CompleteRequest): OllamaMessage[] {
  const out: OllamaMessage[] = [{ role: "system", content: req.system }];
  const names = new Map<string, string>();
  for (const m of req.messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    let text = "";
    const calls: unknown[] = [];
    const flush = () => { if (text || calls.length) out.push({ role: m.role, content: text, ...(calls.length ? { tool_calls: [...calls] } : {}) }); text = ""; calls.length = 0; };
    for (const b of m.content as Array<Record<string, unknown>>) {
      if (b.type === "text") text += String(b.text ?? "");
      else if (b.type === "tool_use") { names.set(String(b.id), String(b.name)); calls.push({ function: { name: b.name, arguments: b.input ?? {} } }); }
      else if (b.type === "tool_result") {
        flush();
        const c = b.content;
        out.push({ role: "tool", tool_name: names.get(String(b.toolUseId ?? b.tool_use_id)) ?? "", content: typeof c === "string" ? c : JSON.stringify(c) });
      }
    }
    flush();
  }
  if (req.tail) out.push({ role: "user", content: req.tail });
  return out;
}

/** For a server that sends no tool-call ids. They must differ across the turns of a run: the gate reads each call's outcome by its id. */
let callSeq = 0;

/** Streams one Ollama chat completion as Mini model chunks. */
export function ollamaBackend(base: string): HarnessBackend {
  return {
    id: "stellar-ollama",
    async listTargets(): Promise<HarnessTarget[]> {
      const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { models?: { name: string }[] };
      return (body.models ?? []).map(m => ({ key: `ollama/${m.name}`, provider: "ollama", kind: "ollama", model: m.name }) as HarnessTarget);
    },
    async *complete(target, req, signal): AsyncIterable<ModelChunk> {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify({
          model: target.model,
          messages: toOllamaMessages(req),
          stream: true,
          think: false,
          ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
          options: { ...(req.maxTokens ? { num_predict: req.maxTokens } : {}), ...(TEMPERATURE === undefined ? {} : { temperature: TEMPERATURE }) },
        }),
      });
      if (!res.ok || !res.body) throw new Error(`ollama ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let calls = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buf += decoder.decode(value, { stream: !done });
        const lines = buf.split("\n");
        buf = done ? "" : (lines.pop() ?? "");
        for (const line of done ? [...lines, buf] : lines) {
          if (!line.trim()) continue;
          const j = JSON.parse(line) as { message?: { content?: string; tool_calls?: { id?: string; function: { name: string; arguments: unknown } }[] }; done?: boolean; done_reason?: string; prompt_eval_count?: number; eval_count?: number };
          if (j.message?.content) yield { type: "text", text: j.message.content };
          for (const c of j.message?.tool_calls ?? []) { calls++; yield { type: "tool_use", id: c.id || `call_${++callSeq}`, name: c.function.name, input: c.function.arguments }; }
          if (j.done) yield { type: "done", stopReason: calls ? "tool_use" : (j.done_reason === "length" ? "max_tokens" : "end_turn"), usage: { inputTokens: j.prompt_eval_count ?? 0, outputTokens: j.eval_count ?? 0 } };
        }
        if (done) return;
      }
    },
  };
}

async function probe(): Promise<{ target: HarnessTarget } | { skip: string }> {
  if (!OPTED_IN) return { skip: "set STELLAR_EVAL=1 to run against the stellar model" };
  try {
    const targets = await ollamaBackend(URL_BASE).listTargets();
    const target = targets.find(t => t.model === MODEL);
    return target ? { target } : { skip: `model ${MODEL} not served at ${URL_BASE}` };
  } catch (error) {
    return { skip: `${URL_BASE} unreachable: ${error instanceof Error ? error.message : String(error)}` };
  }
}

const gate = await probe();
if (OPTED_IN && "skip" in gate) console.warn(`Stellar live eval skipped: ${gate.skip}`);

/** Per scenario ceiling (tokens as counted by the harness) and loop steps. */
const limits: Limits = { maxSteps: 8, tokenBudget: 60_000, maxTokens: 2048 };
// goal_completion: multi-step tool task (read, judge, finish the goal). denied_write: permission-denied path.
// approved_write and person_denied_write: the host holds the write for the person's approval, who then allows or denies it.
// stall_recovery and plan_approval: the loop's recovery and plan paths. Assertions are the shared gate's own checks.
const CASES = gateScenarios.filter(s => s.live).map(s => s.id);

describe.skipIf("skip" in gate)("stellar live eval (qwen via ollama)", () => {
  const target = "target" in gate ? gate.target : undefined;
  const backend = ollamaBackend(URL_BASE);

  it("answers a plain prompt with text and token usage", async () => {
    if (!target) return;
    let text = "";
    let done: ModelChunk | undefined;
    for await (const c of backend.complete(target, { system: "Answer briefly.", messages: [{ role: "user", content: "Reply with a short sentence about the color of the sky." }], maxTokens: 256, stream: true })) {
      if (c.type === "text") text += String(c.text);
      if (c.type === "done") done = c;
    }
    expect(text.trim().length).toBeGreaterThan(0);
    expect(done).toBeDefined();
  }, 120_000);

  for (const id of CASES) {
    it(`gate scenario: ${id}`, async () => {
      if (!target) return;
      const source = hostSource(backend, target);
      const outcome = await runGate(scenarioById(id), source, { live: true, limits, model: target.model, tokenBudget: limits.tokenBudget });
      const down = source.unreachable();
      if (down) { console.warn(`stellar became unreachable during ${id}: ${down}`); return; }
      // A pass that never met the situation is not evidence about it: always say so.
      if (outcome.notExercised) console.warn(`NOT EXERCISED ${id}: ${outcome.notExercised}`);
      if (process.env.STELLAR_DEBUG) console.log(id, JSON.stringify({ status: outcome.status, error: outcome.error, final: outcome.finalText?.slice(0, 300) }));
      const failed = outcome.checks.filter(c => !c.ok).map(c => `${c.name}${c.detail ? ` (${c.detail})` : ""}`);
      expect(failed, `${id}${outcome.error ? ` error: ${outcome.error}` : ""}`).toEqual([]);
      expect(outcome.passed).toBe(true);
    }, 300_000);
  }
});
