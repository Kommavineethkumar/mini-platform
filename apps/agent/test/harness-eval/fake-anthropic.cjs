const childProcess = require("node:child_process");
const realSpawn = childProcess.spawn;
childProcess.spawn = (command, ...args) => {
  if (require("node:path").basename(command) !== "codex") return realSpawn(command, ...args);
  require("node:fs").appendFileSync(process.env.HARNESS_FETCH_MARKER, "spawn\n");
  throw new Error("Unexpected process spawn in offline live-suite test");
};
require("node:module").syncBuiltinESMExports();
const { appendFileSync } = require("node:fs");
const prefixes = new Map();

globalThis.fetch = async (_url, init) => {
  appendFileSync(process.env.HARNESS_FETCH_MARKER, "fetch\n");
  if (process.env.HARNESS_FAKE_MODE !== "scripted") throw new Error("Unexpected network request");
  const request = JSON.parse(init.body);
  const messages = JSON.stringify(request.messages);
  const goal = messages.includes("Read release.txt");
  const prefix = JSON.stringify({ system: request.system, tools: request.tools });
  if (prefixes.has(goal) && prefixes.get(goal) !== prefix) { appendFileSync(process.env.HARNESS_FETCH_MARKER, "prefix changed\n"); throw new Error("The thinking prefix changed"); }
  prefixes.set(goal, prefix);
  for (const message of request.messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content) || !message.content.some(block => block.type === "tool_use")) continue;
    if (!message.content.some(block => block.type === "thinking" && block.signature === "signed-value")) { appendFileSync(process.env.HARNESS_FETCH_MARKER, "thinking missing\n"); throw new Error("Signed thinking was not returned"); }
  }
  let name;
  let input;
  if (goal && !messages.includes('"name":"files__read_file__v1"')) {
    name = "files__read_file__v1"; input = { path: "release.txt" };
  } else if (goal && !messages.includes('"name":"goal_update"')) {
    name = "goal_update"; input = { criteria: [{ id: "release", met: true, evidence: "release: ready" }, { id: "tests", met: true, evidence: "tests: passing" }] };
  } else if (goal && !messages.includes('"name":"goal_complete"')) {
    name = "goal_complete"; input = {};
  } else if (!goal && !messages.includes('"name":"files__write__v1"')) {
    name = "files__write__v1"; input = { text: "hello" };
  }
  const events = [{ type: "message_start", message: { usage: { input_tokens: 25, output_tokens: 1 } } }];
  if (name) {
    events.push({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
    events.push({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "" } });
    events.push({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed-value" } });
    events.push({ type: "content_block_stop", index: 0 });
    events.push({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: `toolu_${name}`, name, input: {} } });
    events.push({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
  } else {
    events.push({ type: "content_block_start", index: 0, content_block: { type: "text", text: "Finished." } });
  }
  events.push({ type: "message_delta", delta: { stop_reason: name ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } });
  events.push({ type: "message_stop" });
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
};
