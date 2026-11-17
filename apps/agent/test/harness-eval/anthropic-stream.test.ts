import { afterEach, describe, expect, it, vi } from "vitest";
import { TurnAssembler } from "../../src/core/stream";
import type { CompleteRequest } from "../../src/core/types";
import { anthropicComplete, parseAnthropicSSE, toAnthropicRequest } from "./anthropic-stream";

const textReply = `event: message_start
data: {"type":"message_start","message":{"usage":{"input_tokens":11,"output_tokens":1,"cache_read_input_tokens":30,"cache_creation_input_tokens":5}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Hi"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":", café!"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}

event: message_stop
data: {"type":"message_stop"}

`;

const toolReply = String.raw`event: message_start
data: {"type":"message_start","message":{"usage":{"input_tokens":20,"output_tokens":1,"cache_read_input_tokens":7}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Reading. "}}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"read_file","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"path\":"}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\"notes/"}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"plan.txt\"}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":12}}

event: message_stop
data: {"type":"message_stop"}

`;

async function* lines(fixture: string): AsyncIterable<string> {
  yield* fixture.split("\n");
}

async function assemble(chunks: AsyncIterable<import("../../src/core/types").ModelChunk>) {
  const assembler = new TurnAssembler();
  for await (const chunk of chunks) assembler.push(chunk);
  expect(assembler.done).toBe(true);
  return assembler.finish();
}

const request: CompleteRequest = {
  model: "claude-test",
  maxTokens: 1234,
  system: "Be helpful.",
  messages: [
    { role: "user", content: "Read it." },
    { role: "assistant", content: [{ type: "text", text: "Reading." }, { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "x.txt" } }] },
    { role: "user", content: [{ type: "tool_result", toolUseId: "toolu_1", isError: true, content: [{ type: "text", text: "No file." }, { type: "image", mediaType: "image/png", data: "aW1hZ2U=" }] }] },
  ],
  tools: [{ name: "read_file", description: "Read a file", inputSchema: { type: "object", properties: { path: { type: "string" } } } }],
  stream: true,
};

afterEach(() => vi.unstubAllGlobals());

describe("Anthropic harness adapter", () => {
  it("assembles text, cumulative usage and end_turn from SSE", async () => {
    const turn = await assemble(parseAnthropicSSE(lines(textReply)));
    expect(turn).toMatchObject({ text: "Hi, café!", toolUses: [], stopReason: "end_turn", usage: { inputTokens: 46, outputTokens: 7, cachedInputTokens: 30, cacheWriteInputTokens: 5 } });
  });

  it("assembles a tool input streamed in three JSON deltas", async () => {
    const turn = await assemble(parseAnthropicSSE(lines(toolReply)));
    expect(turn).toMatchObject({ text: "Reading. ", toolUses: [{ id: "toolu_1", name: "read_file", input: { path: "notes/plan.txt" } }], stopReason: "tool_use", usage: { inputTokens: 27, outputTokens: 12, cachedInputTokens: 7 } });
  });

  it("preserves signed thinking blocks for the next tool request", async () => {
    const thinkingReply = `event: message_start
 data: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":1}}}

event: content_block_start
 data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}

event: content_block_delta
 data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"First"}}

event: content_block_delta
 data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":" think"}}

event: content_block_delta
 data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"signed-value"}}

event: content_block_stop
 data: {"type":"content_block_stop","index":0}

event: content_block_start
 data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"read_file","input":{}}}

event: message_delta
 data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}

event: message_stop
 data: {"type":"message_stop"}

`.replaceAll("\n data:", "\ndata:");
    const turn = await assemble(parseAnthropicSSE(lines(thinkingReply)));
    expect(turn.thinking).toBe("First think");
    expect(turn.thinkingBlocks).toEqual([{ type: "thinking", thinking: "First think", signature: "signed-value" }]);
    const mapped = toAnthropicRequest({ ...request, messages: [{ role: "assistant", content: [...turn.thinkingBlocks, { type: "tool_use", id: "toolu_1", name: "read_file", input: {} }] }] });
    expect(mapped.messages[0].content).toEqual([{ type: "thinking", thinking: "First think", signature: "signed-value" }, { type: "tool_use", id: "toolu_1", name: "read_file", input: {} }]);
  });

  it("maps the request and tool results to Anthropic content blocks", () => {
    expect(toAnthropicRequest(request)).toEqual({
      model: "claude-test", max_tokens: 1234, system: "Be helpful.", stream: true,
      tools: [{ name: "read_file", description: "Read a file", input_schema: { type: "object", properties: { path: { type: "string" } } } }],
      messages: [
        { role: "user", content: "Read it." },
        { role: "assistant", content: [{ type: "text", text: "Reading." }, { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "x.txt" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: [{ type: "text", text: "No file." }, { type: "image", source: { type: "base64", media_type: "image/png", data: "aW1hZ2U=" } }] }] },
      ],
    });
  });

  it("posts the request and decodes SSE across arbitrary byte boundaries", async () => {
    const bytes = new TextEncoder().encode(textReply.replaceAll("\n", "\r\n"));
    const stream = new ReadableStream<Uint8Array>({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(stream));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    expect((await assemble(anthropicComplete("secret", request, signal))).text).toBe("Hi, café!");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init).toMatchObject({ method: "POST", signal, headers: { "x-api-key": "secret", "anthropic-version": "2023-06-01", "content-type": "application/json" } });
    expect(JSON.parse(String(init?.body))).toEqual(toAnthropicRequest(request));
  });

  it("fails on a truncated stream and an API error", async () => {
    await expect(assemble(parseAnthropicSSE(lines(textReply.split("event: message_stop")[0])))).rejects.toThrow("before message_stop");
    const streamError = 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n';
    await expect(assemble(parseAnthropicSSE(lines(streamError)))).rejects.toThrow("overloaded_error");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("secret", { status: 401 })));
    await expect(assemble(anthropicComplete("secret", request))).rejects.toThrow("HTTP 401");
  });
});
