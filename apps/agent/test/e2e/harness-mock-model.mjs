// Scripted OpenAI-compatible model for the host harness eval (test-only, no network beyond loopback).
// With a `fixture` (the shared gate's replies, written by host-live.test.ts from shared-gate.ts `hostReplayFixture`) it
// replays the gate: the scenario is the one whose prompt the conversation starts with, or the negative control the
// request's model is named after; the step is the number of assistant turns so far, and the stall-correction variant is
// served once the harness's correction is in the system prompt. Without a fixture, or for an unknown conversation, it
// calls `read_file` for `release.txt` and then quotes the result. `usage: false` leaves usage out, as some providers do.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const text = (content) => typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => c?.text ?? "").join("") : "";

/** The gate reply for this request, or undefined when it is not a gate conversation. */
function replayed(fixture, body) {
  if (!fixture) return undefined;
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const first = text(msgs.find((m) => m.role === "user")?.content);
  const run = fixture.controls.find((c) => c.id === body.model) ?? fixture.scenarios.find((s) => first.includes(s.prompt));
  if (!run) return undefined;
  const step = run.steps[Math.min(msgs.filter((m) => m.role === "assistant").length, run.steps.length - 1)];
  const system = msgs.filter((m) => m.role === "system").map((m) => text(m.content)).join("\n");
  const reply = step.correction && system.includes(fixture.marker) ? step.correction : step.plain;
  return {
    text: reply.text,
    tools: (reply.tools ?? []).map((t) => [t.name, t.rawInput ?? JSON.stringify(t.input ?? {})]),
    usage: reply.usage === null ? null : reply.usage ? { prompt_tokens: reply.usage.input, completion_tokens: reply.usage.output } : undefined,
  };
}

function plan(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const tools = (Array.isArray(body.tools) ? body.tools : []).map((t) => t?.function?.name).filter(Boolean);
  const results = msgs.filter((m) => m.role === "tool");
  const read = tools.find((n) => /read_file/.test(n));
  if (read && !results.length) return { tools: [[read, JSON.stringify({ path: "release.txt" })]] };
  const last = results.at(-1);
  const content = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
  return { text: last ? `release.txt says: ${content.replace(/\s+/g, " ").slice(0, 200)}` : "Ready." };
}

export function startHarnessMockModel({ port = 0, usage = true, model = "harness-1", fixture } = {}) {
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
    // Read per request: the eval writes the fixture after the host is up.
    const p = replayed(fixture ? JSON.parse(readFileSync(fixture, "utf8")) : undefined, body) ?? plan(body);
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (obj) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...obj })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (p.text) send({ choices: [{ index: 0, delta: { content: p.text } }] });
    const tools = p.tools ?? [];
    tools.forEach(([name, args], index) => {
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index, id: `call_${calls.length}_${index}`, type: "function", function: { name, arguments: args } }] } }] });
    });
    send({ choices: [{ index: 0, delta: {}, finish_reason: tools.length ? "tool_calls" : "stop" }] });
    const reported = p.usage === null ? undefined : p.usage ?? { prompt_tokens: 500 + calls.length * 100, completion_tokens: 20 };
    if (usage && reported) send({ choices: [], usage: reported });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port, calls })));
}
