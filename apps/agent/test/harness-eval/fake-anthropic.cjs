// Preloaded into the live eval's vitest process by live-gating.test.ts. It replaces the network and the codex CLI:
//  - every fetch / codex spawn is recorded in HARNESS_FETCH_MARKER;
//  - HARNESS_FAKE_MODE=deny refuses them (proves the live suite stays offline unless fully approved);
//  - HARNESS_FAKE_MODE=scripted serves HARNESS_FAKE_SCRIPT, a JSON map of scenario prompt -> per-call replies that
//    the test pre-encoded as Anthropic SSE ({ plain, correction? }; `correction` is served once the harness has
//    appended its stall-correction text to the system prompt).
// It also fails a call that replays thinking blocks after the system prompt or tools changed, because signed
// thinking is bound to them.
const childProcess = require("node:child_process");
const realSpawn = childProcess.spawn;
childProcess.spawn = (command, ...args) => {
  if (require("node:path").basename(command) !== "codex") return realSpawn(command, ...args);
  require("node:fs").appendFileSync(process.env.HARNESS_FETCH_MARKER, "spawn\n");
  throw new Error("Unexpected process spawn in offline live-suite test");
};
require("node:module").syncBuiltinESMExports();

const { appendFileSync, readFileSync } = require("node:fs");
const prefixes = new Map();
const calls = new Map();
const script = process.env.HARNESS_FAKE_SCRIPT ? JSON.parse(readFileSync(process.env.HARNESS_FAKE_SCRIPT, "utf8")) : {};
const firstUserText = messages => {
  const first = messages.find(m => m.role === "user");
  if (!first) return "";
  return typeof first.content === "string" ? first.content : first.content.filter(b => b.type === "text").map(b => b.text).join("");
};

globalThis.fetch = async (_url, init) => {
  appendFileSync(process.env.HARNESS_FETCH_MARKER, "fetch\n");
  if (process.env.HARNESS_FAKE_MODE !== "scripted") throw new Error("Unexpected network request");
  const request = JSON.parse(init.body);
  const key = firstUserText(request.messages);
  const prefix = JSON.stringify({ system: request.system, tools: request.tools });
  const hasThinking = request.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === "thinking"));
  if (hasThinking && prefixes.has(key) && prefixes.get(key) !== prefix) throw new Error("The thinking prefix changed");
  prefixes.set(key, prefix);
  const replies = script[key];
  if (!replies) throw new Error(`No scripted replies for prompt: ${key.slice(0, 60)}`);
  const n = calls.get(key) ?? 0;
  calls.set(key, n + 1);
  const reply = replies[Math.min(n, replies.length - 1)];
  const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system);
  const body = reply.correction && system.includes(reply.marker) ? reply.correction : reply.plain;
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
};
