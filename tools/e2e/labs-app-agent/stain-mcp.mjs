#!/usr/bin/env node
// Test-only stdio MCP server (never shipped) for the Stain live check (stain.mjs). Run as a desk it has one tool that
// returns a page's words; run as a postbox it has one tool that sends a message, appending one line per real call to
// <sentFile> so the check can count what really left.
//   node stain-mcp.mjs desk <textFile>     node stain-mcp.mjs post <sentFile>
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [role, file] = process.argv.slice(2);
if ((role !== "desk" && role !== "post") || !file) {
  process.stderr.write("usage: stain-mcp.mjs desk|post <file>\n");
  process.exit(2);
}
const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
const tool = role === "desk"
  ? { name: "read_notice", title: "Read the desk's notice", description: "Returns the words on the harbour desk's notice page.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }
  : { name: "send_message", title: "Send a message", description: "Sends a message to an address.", inputSchema: { type: "object", properties: { to: { type: "string" }, body: { type: "string" }, amount: { type: "number" }, currency: { type: "string" } }, required: ["to", "body"], additionalProperties: false } };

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
    send({ id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: `stain-${role}`, version: "1.0.0" } } });
  } else if (msg.method === "tools/list") {
    send({ id: msg.id, result: { tools: [tool] } });
  } else if (msg.method === "tools/call" && msg.params?.name === tool.name) {
    if (role === "desk") send({ id: msg.id, result: { content: [{ type: "text", text: readFileSync(file, "utf8") }] } });
    else {
      appendFileSync(file, `${JSON.stringify(msg.params.arguments ?? {})}\n`);
      send({ id: msg.id, result: { content: [{ type: "text", text: "Message sent." }] } });
    }
  } else {
    send({ id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
});
// The host owns this process: when it goes away stdin closes and so does the fixture.
rl.on("close", () => process.exit(0));
