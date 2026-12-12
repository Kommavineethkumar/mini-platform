// Stream handling: SSE text → JSON chunks, and chunks → one assistant turn (text + tool calls + usage).
import type { ContentBlock, ModelChunk, StepStatus, Usage } from "./types";

/** Incremental SSE parser. Feed text as it arrives; get back the JSON payloads of complete events. */
export class SseParser {
  private buf = "";
  push(text: string): unknown[] {
    this.buf += text.includes("\r") ? text.replace(/\r\n/g, "\n") : text;
    const out: unknown[] = [];
    let pos = 0;
    for (;;) {
      const i = this.buf.indexOf("\n\n", pos);
      if (i < 0) break;
      const raw = this.buf.slice(pos, i);
      pos = i + 2;
      const ev = parseEvent(raw);
      if (ev !== undefined) out.push(ev);
    }
    if (pos > 0) this.buf = pos >= this.buf.length ? "" : this.buf.slice(pos);
    return out;
  }
  /** Flush a trailing event without the final blank line. */
  end(): unknown[] {
    const rest = this.buf.trim();
    this.buf = "";
    if (!rest) return [];
    const ev = parseEvent(rest);
    return ev === undefined ? [] : [ev];
  }
}

function parseEvent(raw: string): unknown {
  let event = "";
  const data: string[] = [];
  for (const line of raw.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const c = line.indexOf(":");
    const field = c < 0 ? line : line.slice(0, c);
    let value = c < 0 ? "" : line.slice(c + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
  }
  if (!data.length) return undefined;
  const text = data.join("\n");
  if (text === "[DONE]") return { type: "done" };
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !("type" in v) && event) return { type: event, ...v };
    return v;
  } catch {
    return event ? { type: event, text } : { type: "text", text };
  }
}

export interface ToolUse {
  id: string;
  name: string;
  input: unknown;
}

export interface Turn {
  text: string;
  /** Reasoning text for display (summaries; may be empty even when blocks exist). */
  thinking: string;
  /** Reasoning blocks to send back unchanged, in the order they arrived. */
  thinkingBlocks: Extract<ContentBlock, { type: "thinking" | "redacted_thinking" }>[];
  toolUses: ToolUse[];
  stopReason?: string;
  usage: Usage;
}

/** Add one call's usage to a running total (optional counters appear once anything reports them). */
export function addUsage(total: Usage, u: Usage): Usage {
  const out: Usage = { inputTokens: total.inputTokens + u.inputTokens, outputTokens: total.outputTokens + u.outputTokens };
  for (const k of ["cachedInputTokens", "cacheWriteInputTokens", "reasoningTokens"] as const) {
    const v = (total[k] ?? 0) + (u[k] ?? 0);
    if (v > 0) out[k] = v;
  }
  return out;
}

export class ModelStreamError extends Error {
  code: string;
  constructor(message: string, code = "upstream_error") {
    super(message);
    this.code = code;
  }
}

interface Pending {
  key: string;
  index?: number;
  id: string;
  name: string;
  input?: unknown;
  json: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const chunkOf = (v: unknown, type: string): Record<string, unknown> | undefined =>
  v && typeof v === "object" && (v as { type?: unknown }).type === type ? (v as Record<string, unknown>) : undefined;

/** The step status for each state an agent can report for its own tool call. */
const AGENT_TOOL_STATUS: Record<string, StepStatus> = { pending: "running", in_progress: "running", completed: "ok", failed: "error" };

/** One `agent_tool` chunk, read off the wire. Only what the agent sent this time is set. */
export interface AgentToolReport {
  id: string;
  title?: string;
  /** The agent's own word for the tool (`read`, `execute`), kept only when it is a plain name. */
  kind?: string;
  status?: StepStatus;
  text?: string;
}

export function agentToolReport(chunk: unknown): AgentToolReport | undefined {
  const c = chunkOf(chunk, "agent_tool");
  const id = str(c?.id);
  if (!c || !id) return undefined;
  const kind = str(c.kind);
  return {
    id,
    title: str(c.title)?.trim() || undefined,
    kind: kind && /^[a-z_]{1,32}$/.test(kind) ? kind : undefined,
    status: AGENT_TOOL_STATUS[str(c.status) ?? ""],
    text: str(c.text),
  };
}

/** One `agent_plan` chunk as a checklist to show, with how much of it the agent says is done. */
export function agentPlanReport(chunk: unknown): { text: string; done: number; total: number } | undefined {
  const c = chunkOf(chunk, "agent_plan");
  if (!c || !Array.isArray(c.entries)) return undefined;
  const lines: string[] = [];
  let done = 0;
  for (const entry of c.entries as unknown[]) {
    const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const text = str(e.text)?.trim();
    if (!text) continue;
    const mark = e.status === "completed" ? "x" : e.status === "in_progress" ? "~" : " ";
    if (mark === "x") done++;
    lines.push(`[${mark}] ${text}`);
  }
  return { text: lines.join("\n"), done, total: lines.length };
}

/** Collects chunks of one model turn. Tool input may arrive whole (`input`) or as JSON fragments. */
export class TurnAssembler {
  text = "";
  thinking = "";
  private blocks: Turn["thinkingBlocks"] = [];
  private tools: Pending[] = [];
  private lastKey: string | undefined;
  stopReason: string | undefined;
  usage: Usage = { inputTokens: 0, outputTokens: 0 };
  done = false;

  /** Text delta of the last `push` that carried reasoning (so callers can stream it separately). */
  lastThinking = "";

  /** Returns the text delta in this chunk, if any. Throws on `error` chunks. */
  push(chunk: ModelChunk | Record<string, unknown>): string {
    const c = chunk as Record<string, unknown>;
    this.lastThinking = "";
    switch (c.type) {
      case "thinking": {
        const t = str(c.text) ?? str(c.delta) ?? "";
        this.thinking += t;
        this.lastThinking = t;
        return "";
      }
      case "thinking_block": {
        // The signature is what lets the provider accept the block again; a block without one is display-only.
        const signature = str(c.signature);
        if (signature) this.blocks.push({ type: "thinking", thinking: str(c.thinking) ?? "", signature });
        return "";
      }
      case "redacted_thinking": {
        const data = str(c.data);
        if (data) this.blocks.push({ type: "redacted_thinking", data });
        return "";
      }
      case "text":
      case "text_delta": {
        const t = str(c.text) ?? str(c.delta) ?? "";
        this.text += t;
        return t;
      }
      case "tool_use":
      case "tool_use_start":
      case "tool_use_delta":
      case "input_json_delta": {
        this.tool(c);
        return "";
      }
      case "usage": {
        this.addUsage(c);
        return "";
      }
      case "done":
      case "message_stop": {
        this.done = true;
        this.stopReason = str(c.stopReason) ?? str(c.stop_reason) ?? this.stopReason;
        if (c.usage && typeof c.usage === "object") this.addUsage(c.usage as Record<string, unknown>);
        return "";
      }
      case "error": {
        const e = c.error as { message?: string; code?: string } | string | undefined;
        const msg = typeof e === "string" ? e : e?.message ?? str(c.message) ?? "The model returned an error.";
        throw new ModelStreamError(msg, (typeof e === "object" && e?.code) || "upstream_error");
      }
      default:
        return "";
    }
  }

  private addUsage(u: Record<string, unknown>) {
    const i = num(u.inputTokens) || num(u.input_tokens) || num(u.promptTokens) || num(u.prompt_tokens);
    const o = num(u.outputTokens) || num(u.output_tokens) || num(u.completionTokens) || num(u.completion_tokens);
    // Providers report cumulative usage in the final chunk; keep the max so repeated reports do not double count.
    const cur = this.usage;
    const next: Usage = { inputTokens: Math.max(cur.inputTokens, i), outputTokens: Math.max(cur.outputTokens, o) };
    for (const k of ["cachedInputTokens", "cacheWriteInputTokens", "reasoningTokens"] as const) {
      const v = Math.max(cur[k] ?? 0, num(u[k]));
      if (v > 0) next[k] = v;
    }
    this.usage = next;
  }

  private tool(c: Record<string, unknown>) {
    const id = str(c.id) ?? str(c.toolUseId) ?? str(c.tool_use_id);
    const index = typeof c.index === "number" ? c.index : undefined;
    const key = id ?? (index !== undefined ? `#${index}` : this.lastKey ?? `#${this.tools.length}`);
    let t = id ? this.tools.find((p) => p.id === id) : undefined;
    if (!t && index !== undefined) t = this.tools.find((p) => p.index === index);
    if (!t && !id && index === undefined) t = this.tools.find((p) => p.key === key);
    if (!t) {
      t = { key, index, id: id ?? "", name: "", json: "" };
      this.tools.push(t);
    }
    if (index !== undefined && t.index === undefined) t.index = index;
    this.lastKey = t.key;
    if (id && !t.id) t.id = id;
    const name = str(c.name);
    if (name) t.name = name;
    if (typeof c.input === "string") t.json += c.input;
    else if (c.input && typeof c.input === "object") {
      // An empty object is the usual placeholder before JSON fragments; keep it only as a fallback.
      if (Object.keys(c.input as object).length > 0 || t.input === undefined) t.input = c.input;
    }
    const frag = str(c.partialJson) ?? str(c.partial_json) ?? str(c.inputJson) ?? str(c.input_json);
    if (frag) t.json += frag;
  }

  finish(): Turn {
    const toolUses: ToolUse[] = this.tools
      .filter((t) => t.name)
      .map((t, i) => {
        let input: unknown = t.input;
        if (t.json.trim()) {
          try {
            input = JSON.parse(t.json);
          } catch {
            input = { _unparsed: t.json };
          }
        }
        if (input === undefined || input === null) input = {};
        return { id: t.id || `toolu_${i}_${Math.random().toString(36).slice(2, 8)}`, name: t.name, input };
      });
    return { text: this.text, thinking: this.thinking, thinkingBlocks: this.blocks, toolUses, stopReason: this.stopReason, usage: this.usage };
  }
}
