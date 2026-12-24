// pnpm replay:agent: what it prints, and how it ends for a run that comes out the same, one that does not, and a wrong file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { report } from "./replay-agent.mjs";

const tool = fileURLToPath(new URL("./replay-agent.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "replay-agent-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, [tool, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, INIT_CWD: dir } });

const NOTE = "notes.create.v1";
const file = (o = {}) => ({
  kind: "mini.agent-run", version: 1, id: "r1", title: "A note for Sam", prompt: "Write a note for Sam", status: "done", reason: "end_turn", startedAt: 1, endedAt: 9, mode: "full", research: false, maxSteps: 25,
  turns: [{ text: "", uses: [{ id: "u1", name: "notes__create__v1", input: { text: "Hello Sam" }, action: NOTE, result: { status: "ok", output: { id: "n1" } } }] }, { text: "Written.", uses: [] }],
  answers: [], tokens: { inputTokens: 0, outputTokens: 0 }, helpers: [], hidden: 0, gaps: [],
  actions: [{ id: NOTE, title: "Create a note", appId: "dev.mini.notes", risk: "write_local", sideEffect: "local", inputSchema: { type: "object", properties: { text: { type: "string" } } } }],
  ...o,
});
const save = (name, value) => { writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value)); return name; };

test("a run that comes out the same ends with 0, and can write what the model would be sent", () => {
  const r = run(save("same.json", file()), "--requests", "sent");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Replayed “A note for Sam” offline: 2 model answers and 1 step from the file\. Nothing was sent, written or paid for\./);
  assert.match(r.stdout, /Same steps, same ending\./);
  assert.deepEqual(readdirSync(join(dir, "sent")), ["turn-001.json", "turn-002.json"]);
  assert.match(readFileSync(join(dir, "sent/turn-002.json"), "utf8"), /n1/);
});

test("one that parts from the file ends with 1 and names the step", () => {
  const changed = file();
  delete changed.turns[0].uses[0].result;
  const r = run(save("other.json", changed));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /Refused, because the file has no result for them: notes\.create\.v1/);
  assert.match(r.stdout, /Not the same\./);
  assert.equal(JSON.parse(run("other.json", "--json").stdout).same, false);
});

test("a file it can't use ends with 2 and says why", () => {
  for (const [args, words] of [[[], /Which saved run\?/], [["none.json"], /Could not read none\.json/], [[save("text.json", "hello")], /Could not read text\.json/], [[save("wrong.json", {})], /not a run saved from Mini/]]) {
    const r = run(...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, words);
  }
});

test("the report says what the file leaves out", () => {
  const text = report({ title: "T", same: false, steps: [{ n: 1, title: "Read a page", was: "worked", now: "not run", same: false }], was: { status: "done" }, now: { status: "stopped", reason: "max_steps" }, modelCalls: 1, unused: 2, extra: 0, unknown: [], calls: [], gaps: ["Passwords, card numbers and the like were taken out."] }, 3);
  assert.match(text, /≠ +1 +Read a page +was: worked, now: not run/);
  assert.match(text, /Ended: stopped, max_steps \(before: done\)/);
  assert.match(text, /taken out\. \(3\)/);
});
