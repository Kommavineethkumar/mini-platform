import { SseParser } from "../../src/core/stream";
import type { CompleteRequest, ContentBlock, ModelChunk, ToolResultContentBlock } from "../../src/core/types";

function imageBlock(block: Extract<ToolResultContentBlock, { type: "image" }>) {
  return { type: "image", source: { type: "base64", media_type: block.mediaType, data: block.data } };
}

function contentBlock(block: ContentBlock): unknown {
  switch (block.type) {
    case "text":
    case "tool_use":
    case "thinking":
    case "redacted_thinking":
      return block;
    case "image":
      return imageBlock(block);
    case "tool_result":
      return {
        type: "tool_result",
        tool_use_id: block.toolUseId,
        content: typeof block.content === "string" ? block.content : block.content.map(item => item.type === "image" ? imageBlock(item) : item),
        ...(block.isError === undefined ? {} : { is_error: block.isError }),
      };
  }
}

function withTail<M extends { role: string; content: string | unknown[] }>(messages: M[], tail: string | undefined): (M | { role: "user"; content: string | unknown[] })[] {
  if (!tail) return messages;
  const block = { type: "text", text: tail };
  const last = messages.at(-1);
  if (last?.role === "user") return [...messages.slice(0, -1), { ...last, content: [...(typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content), block] }];
  return [...messages, { role: "user", content: [block] }];
}

export function toAnthropicRequest(req: CompleteRequest) {
  return {
    model: req.model ?? "claude-sonnet-5-5",
    max_tokens: req.maxTokens ?? 4096,
    system: req.system,
    // The tail goes after the history: a text block at the end of the last user message, or a message of its own.
    messages: withTail(req.messages.map(message => ({
      role: message.role,
      content: typeof message.content === "string" ? message.content : message.content.map(contentBlock),
    })), req.tail),
    ...(req.tools?.length ? { tools: req.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })) } : {}),
    stream: true,
  };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Anthropic SSE event");
  return Object.fromEntries(Object.entries(value));
}

function stringField(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid Anthropic SSE event");
  return value;
}

function indexField(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error("Invalid Anthropic SSE event");
  return value;
}

/** Accepts complete SSE lines, with or without their trailing newline. */
export async function* parseAnthropicSSE(lines: AsyncIterable<string>): AsyncIterable<ModelChunk> {
  const parser = new SseParser();
  let stopReason: string | undefined;
  let stopped = false;
  const usage = { input: 0, output: 0, read: 0, write: 0 };
  const thinking = new Map<number, { text: string; signature: string }>();

  function usageChunk(value: unknown): ModelChunk {
    const u = record(value);
    for (const [field, key] of [["input_tokens", "input"], ["output_tokens", "output"], ["cache_read_input_tokens", "read"], ["cache_creation_input_tokens", "write"]] as const) {
      const count = u[field];
      if (count !== undefined) {
        if (typeof count !== "number" || !Number.isFinite(count) || count < 0) throw new Error("Invalid Anthropic SSE usage");
        usage[key] = count;
      }
    }
    return { type: "usage", inputTokens: usage.input + usage.read + usage.write, outputTokens: usage.output, cachedInputTokens: usage.read, cacheWriteInputTokens: usage.write };
  }

  function* convert(value: unknown): Generator<ModelChunk> {
    const event = record(value);
    switch (event.type) {
      case "message_start": {
        const message = record(event.message);
        if (message.usage !== undefined) yield usageChunk(message.usage);
        break;
      }
      case "content_block_start": {
        const block = record(event.content_block);
        if (block.type === "text") yield { type: "text", text: stringField(block.text) };
        else if (block.type === "tool_use") yield { type: "tool_use", index: indexField(event.index), id: stringField(block.id), name: stringField(block.name), input: block.input };
        else if (block.type === "thinking") {
          const text = stringField(block.thinking);
          thinking.set(indexField(event.index), { text, signature: stringField(block.signature) });
          if (text) yield { type: "thinking", text };
        } else if (block.type === "redacted_thinking") yield { type: "redacted_thinking", data: stringField(block.data) };
        break;
      }
      case "content_block_delta": {
        const delta = record(event.delta);
        if (delta.type === "text_delta") yield { type: "text", text: stringField(delta.text) };
        else if (delta.type === "input_json_delta") yield { type: "tool_use_delta", index: indexField(event.index), partialJson: stringField(delta.partial_json) };
        else if (delta.type === "thinking_delta" || delta.type === "signature_delta") {
          const block = thinking.get(indexField(event.index));
          if (!block) throw new Error("Anthropic sent a thinking delta without a block");
          if (delta.type === "thinking_delta") {
            const text = stringField(delta.thinking);
            block.text += text;
            if (text) yield { type: "thinking", text };
          } else block.signature += stringField(delta.signature);
        }
        break;
      }
      case "content_block_stop": {
        const index = indexField(event.index);
        const block = thinking.get(index);
        if (block) {
          if (!block.signature) throw new Error("Anthropic thinking block is missing its signature");
          yield { type: "thinking_block", thinking: block.text, signature: block.signature };
          thinking.delete(index);
        }
        break;
      }
      case "message_delta": {
        const delta = record(event.delta);
        if (typeof delta.stop_reason === "string") stopReason = delta.stop_reason;
        if (event.usage !== undefined) yield usageChunk(event.usage);
        break;
      }
      case "message_stop":
        stopped = true;
        yield { type: "done", stopReason };
        break;
      case "error": {
        const error = record(event.error);
        yield { type: "error", message: `Anthropic stream error: ${stringField(error.type)}` };
        break;
      }
    }
  }

  for await (const line of lines) {
    for (const event of parser.push(`${line.replace(/\r?\n$/, "").replace(/\r$/, "")}\n`)) yield* convert(event);
  }
  for (const event of parser.end()) yield* convert(event);
  if (!stopped) throw new Error("Anthropic stream ended before message_stop");
}

async function* responseLines(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let complete = false;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) { complete = true; break; }
      pending += decoder.decode(part.value, { stream: true });
      let end: number;
      while ((end = pending.indexOf("\n")) !== -1) {
        yield pending.slice(0, end);
        pending = pending.slice(end + 1);
      }
    }
    pending += decoder.decode();
    if (pending) yield pending;
  } finally {
    if (!complete) await reader.cancel();
    reader.releaseLock();
  }
}

export async function* anthropicComplete(apiKey: string, req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(toAnthropicRequest(req)),
    signal,
  });
  if (!response.ok) throw new Error(`Anthropic Messages API returned HTTP ${response.status}`);
  if (!response.body) throw new Error("Anthropic Messages API returned no stream");
  yield* parseAnthropicSSE(responseLines(response.body));
}
