// Mini's real agent loop on one benchmark task. It runs on the host, next to the model's sign-in.
// Every tool call goes out as a JSON line and is run in the task's VM by mini_agent.py.
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { runTurn } from "../../src/core/loop";
import type { CompleteRequest, InvokeResponse, ModelChunk } from "../../src/core/types";
import { FakePlatform, opts } from "../fake";
import { anthropicComplete } from "../harness-eval/anthropic-stream";
import { codexComplete } from "../harness-eval/codex-model";
import { ollamaBackend } from "../harness-eval/ollama-model";
import { vmActions, vmTools, type ExecResult } from "./vm-tools";

interface Job { instruction: string; workspace: string; log: string; backend: "codex" | "anthropic" | "ollama"; model: string; maxSteps: number; contextWindow: number; tokenBudget: number; deadlineSec: number }

const job = JSON.parse(readFileSync(process.argv[2], "utf8")) as Job;
const log = (event: Record<string, unknown>) => appendFileSync(job.log, `${JSON.stringify({ at: Date.now(), ...event })}\n`);
const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);

const waiting = new Map<number, (r: ExecResult) => void>();
let calls = 0;
const input = createInterface({ input: process.stdin });
input.on("line", line => {
  const { id, ...result } = JSON.parse(line) as ExecResult & { id: number };
  waiting.get(id)?.(result);
  waiting.delete(id);
});
const exec = (cmd: string, timeout: number) => new Promise<ExecResult>(done => {
  const id = ++calls;
  waiting.set(id, done);
  send({ id, cmd, timeout });
});

const usage = { modelCalls: 0, inputTokens: 0, outputTokens: 0, modelMs: 0, toolMs: 0, toolCalls: 0, toolErrors: 0 };
const call = vmTools(job.workspace, exec);

const ollama = ollamaBackend(process.env.MINI_BENCH_OLLAMA_URL ?? "http://127.0.0.1:11434", { think: true, contextWindow: job.contextWindow });

async function* complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
  const start = Date.now();
  usage.modelCalls++;
  try {
    const chunks = job.backend === "codex" ? codexComplete(req, signal, { isolated: true, timeoutMs: 300_000 })
      : job.backend === "ollama" ? ollama.complete({ key: job.model, provider: "ollama", kind: "ollama", model: job.model }, req, signal)
      : anthropicComplete(process.env.ANTHROPIC_API_KEY ?? "", { ...req, model: job.model }, signal);
    for await (const c of chunks) {
      // Codex reports a turn's tokens on the chunk itself, Anthropic inside `usage`.
      const spent = (c.type === "done" ? c.usage : c.type === "usage" ? { ...c, ...(c as { usage?: object }).usage } : undefined) as { inputTokens?: number; outputTokens?: number } | undefined;
      usage.inputTokens += spent?.inputTokens ?? 0;
      usage.outputTokens += spent?.outputTokens ?? 0;
      if (c.type === "usage" || c.type === "text" || c.type === "tool_use") log({ model: c });
      yield c;
    }
  } catch (error) {
    log({ modelError: String(error) });
    throw error;
  } finally { usage.modelMs += Date.now() - start; }
}

class VmPlatform extends FakePlatform {
  deadlineAt = Date.now() + job.deadlineSec * 1000;
  override now() { return Date.now(); }
  override complete(req: CompleteRequest, signal?: AbortSignal) { return complete(req, signal); }
}

const p = new VmPlatform({ actions: vmActions(), invoke: async (action: string, value: unknown): Promise<InvokeResponse> => {
  const start = Date.now(), invocation = `inv_${++usage.toolCalls}`;
  try {
    const output = await call(action, value);
    log({ tool: action, input: value, output, ms: Date.now() - start });
    return { status: "ok", output, invocation };
  } catch (error) {
    usage.toolErrors++;
    const message = error instanceof Error ? error.message : String(error);
    log({ tool: action, input: value, error: message, ms: Date.now() - start });
    return { status: "denied", error: { code: "worker_error", message }, invocation } as InvokeResponse;
  } finally { usage.toolMs += Date.now() - start; }
} });

const result = await runTurn(p, { text: job.instruction, options: opts({ mode: "full", maxSteps: job.maxSteps, contextWindow: job.contextWindow, tokenBudget: job.tokenBudget, model: job.model }) });
const summary = { ...usage, status: result.run.status, reason: result.run.reason ?? null, error: result.run.error ?? null, steps: result.run.steps.length };
log({ summary, text: result.text });
send({ done: summary });
input.close();
process.exit(0);
