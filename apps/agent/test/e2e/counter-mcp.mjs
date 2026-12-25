#!/usr/bin/env node
// Test-only stdio MCP server (never shipped) for restart.e2e.mjs: one harmless tool, `bump`, whose only side effect
// is one line appended to <countFile> per call. The e2e counts those lines out-of-band to learn how many times the
// action really ran, whatever the host or the Agent recorded. While <holdFile> exists a call records its line and then
// never answers: it was dispatched and ran, but its outcome never reaches the caller (the "after dispatch" boundary).
//   node counter-mcp.mjs <countFile> <holdFile>
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

const [countFile, holdFile] = process.argv.slice(2);
if (!countFile || !holdFile) {
  process.stderr.write("usage: counter-mcp.mjs <countFile> <holdFile>\n");
  process.exit(2);
}
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
const tool = {
  name: "bump",
  title: "Bump the test counter",
  description: "Adds one to the test counter.",
  inputSchema: { type: "object", properties: { label: { type: "string" } }, additionalProperties: false },
};

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return; // notifications
  if (msg.method === "initialize") {
    reply(msg.id, { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "counter", version: "1.0.0" } });
  } else if (msg.method === "tools/list") {
    reply(msg.id, { tools: [tool] });
  } else if (msg.method === "tools/call" && msg.params?.name === "bump") {
    appendFileSync(countFile, `${JSON.stringify({ at: Date.now(), pid: process.pid, args: msg.params.arguments ?? {} })}\n`);
    if (existsSync(holdFile)) return; // ran, but the answer never comes back
    reply(msg.id, { content: [{ type: "text", text: "Counter bumped." }] });
  } else {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } })}\n`);
  }
});
// The host owns this process: when it goes away (even by SIGKILL) stdin closes and so does the fixture.
rl.on("close", () => process.exit(0));
