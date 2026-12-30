// A model on an Ollama host, spoken to straight through /api/chat, behind the same interface as the host backend.
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import type { HarnessBackend, HarnessTarget } from "./host-backend";

export interface OllamaOptions {
  temperature?: number;
  /** Whether the model may think first. Its thoughts are not passed on. */
  think?: boolean;
  /** Ollama silently drops the start of a prompt longer than this, so it must be the window the loop was told. */
  contextWindow?: number;
}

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
export function ollamaBackend(base: string, { temperature, think = false, contextWindow }: OllamaOptions = {}): HarnessBackend {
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
          think,
          ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
          options: { ...(req.maxTokens ? { num_predict: req.maxTokens } : {}), ...(temperature === undefined ? {} : { temperature }), ...(contextWindow ? { num_ctx: contextWindow } : {}) },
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
