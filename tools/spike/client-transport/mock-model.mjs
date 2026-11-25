// SPIKE ONLY. An OpenAI-compatible model that streams a fixed reply in small
// timed chunks, so the session can measure how a streamed agent reply arrives
// over each transport (time to first text, and how evenly the rest follows).
import { createServer } from "node:http";

export const MODEL_ID = "mock-agent-1";

/** `chunks` pieces of text, one every `everyMs`. Resolves to { port, calls, close() }. */
export async function startMockModel({ chunks = 60, everyMs = 30 } = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: MODEL_ID }] }));
      return;
    }
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch { /* answered as an empty request */ }
    const call = { at: Date.now(), firstChunkAt: null, doneAt: null };
    calls.push(call);
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model ?? MODEL_ID, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    for (let i = 0; i < chunks; i++) {
      if (res.destroyed) return;
      // The first word is a marker the session waits for; the last one closes the reply.
      const text = i === 0 ? "SPIKE-START " : i === chunks - 1 ? "SPIKE-END" : `word${i} `;
      send({ choices: [{ index: 0, delta: { content: text } }] });
      if (i === 0) call.firstChunkAt = Date.now();
      await new Promise((r) => setTimeout(r, everyMs));
    }
    send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: chunks } });
    res.end("data: [DONE]\n\n");
    call.doneAt = Date.now();
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    port: server.address().port,
    calls,
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); }),
  };
}
