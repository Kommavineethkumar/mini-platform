// Scripted OpenAI-compatible model for the host harness eval (test-only). When a `read_file` tool is offered and no tool
// result has come back yet it calls it for `release.txt`; otherwise it answers with text that quotes the last tool
// result. `usage: false` leaves usage out of the stream, as some providers do.
import { createServer } from "node:http";

function plan(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const tools = (Array.isArray(body.tools) ? body.tools : []).map((t) => t?.function?.name).filter(Boolean);
  const results = msgs.filter((m) => m.role === "tool");
  const read = tools.find((n) => /read_file/.test(n));
  if (read && !results.length) return { tool: [read, { path: "release.txt" }] };
  const last = results.at(-1);
  const content = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
  return { text: last ? `release.txt says: ${content.replace(/\s+/g, " ").slice(0, 200)}` : "Ready." };
}

export function startHarnessMockModel({ port = 0, usage = true, model = "harness-1" } = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: model }] }));
      return;
    }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    calls.push(body);
    const p = plan(body);
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (obj) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...obj })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (p.text) send({ choices: [{ index: 0, delta: { content: p.text } }] });
    if (p.tool) {
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: p.tool[0], arguments: JSON.stringify(p.tool[1]) } }] } }] });
    }
    send({ choices: [{ index: 0, delta: {}, finish_reason: p.tool ? "tool_calls" : "stop" }] });
    if (usage) send({ choices: [], usage: { prompt_tokens: 500 + calls.length * 100, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port, calls })));
}
