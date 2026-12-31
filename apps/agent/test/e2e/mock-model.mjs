// Test-only OpenAI-compatible model server (never shipped). Scripted: for prompts that mention a note it lists notes,
// creates one, then answers; otherwise it streams a short text answer. Streams like OpenAI's chat completions SSE.
import { createServer } from "node:http";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return i;
  return -1;
}

function plan(body) {
  const msgs = body.messages ?? [];
  const ui = lastUserIndex(msgs);
  const user = String(msgs[ui]?.content ?? "");
  const after = msgs.slice(ui + 1);
  const lookup = new Set(after.flatMap((m) => m.tool_calls ?? []).filter((c) => c.function?.name === "activate_tools").map((c) => c.id));
  const toolMsgs = after.filter((m) => m.role === "tool" && !lookup.has(m.tool_call_id));
  const tools = new Set((body.tools ?? []).map((t) => t.function?.name));
  // restart.e2e.mjs: one call to the counting fixture tool, then a short answer (whatever the tool said).
  if (/\bcounter\b/i.test(user) && tools.has("mcp__fixture__bump")) {
    return toolMsgs.length === 0 ? { tool: ["mcp__fixture__bump", { label: "e2e" }] } : { text: "Counter step finished." };
  }
  // menubar.e2e.mjs: an answer long enough to be seen while it is written.
  // Asked again it takes longer: something is pressed meanwhile, also on a busy computer.
  if (/\bslowly\b/i.test(user)) return { text: `First words. ${Array.from({ length: /\bslowly again\b/i.test(user) ? 600 : 120 }, (_, i) => `word${i + 1}`).join(" ")} last words.` };
  // With many actions installed the Agent offers an app's own only once the model has asked for them, as a real model does.
  if (/\bnote\b/i.test(user) && !tools.has("notes__create__v1") && tools.has("activate_tools") && !lookup.size) return { tool: ["activate_tools", { namespaces: ["notes"] }] };
  const wantsNote = /\bnote\b/i.test(user) && tools.has("notes__create__v1");
  if (wantsNote && toolMsgs.length === 0 && tools.has("notes__list__v1")) return { tool: ["notes__list__v1", {}], text: "Let me check your notes first." };
  if (wantsNote && toolMsgs.length === 1) {
    const m = /note[:\s]+(.+)$/i.exec(user.split("\n").pop() ?? user);
    return { tool: ["notes__create__v1", { text: (m?.[1] ?? user).trim() }] };
  }
  if (wantsNote) {
    const last = toolMsgs[toolMsgs.length - 1]?.content ?? "";
    const denied = /Denied|denied/.test(last);
    return {
      text: denied
        ? "I could not save the note because the request was denied. Nothing was changed."
        : `Saved it as a new note. You had ${countNotes(toolMsgs[0]?.content)} notes before; the new one is at the top of **Notes**.\n\n- Text: “${(/"text":\s*"([^"]+)"/.exec(last) ?? [])[1] ?? "your note"}”\n- Where: Notes, this workspace`,
    };
  }
  return { text: `Hello! I'm Mini's agent. I can use ${tools.size} actions from your apps — for example, ask me to make a note.` };
}

function countNotes(content) {
  try {
    const v = JSON.parse(content);
    const list = Array.isArray(v) ? v : v.notes ?? v.items ?? [];
    return list.length;
  } catch {
    return 0;
  }
}

export function startMockModel(port = 0) {
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] }));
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
    if (p.text) {
      for (const w of p.text.split(/(?<= )/)) {
        send({ choices: [{ index: 0, delta: { content: w } }] });
        await sleep(25);
      }
    }
    if (p.tool) {
      const args = JSON.stringify(p.tool[1]);
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: p.tool[0], arguments: "" } }] } }] });
      for (let i = 0; i < args.length; i += 8) {
        send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + 8) } }] } }] });
        await sleep(10);
      }
    }
    send({ choices: [{ index: 0, delta: {}, finish_reason: p.tool ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 900 + calls.length * 150, completion_tokens: 40 } });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port, calls })));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const { port } = await startMockModel(Number(process.argv[2] ?? 0));
  console.log(`mock model on http://127.0.0.1:${port}/v1`);
}
