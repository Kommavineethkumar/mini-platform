// pnpm replay:agent: what it prints, and how it ends for a run that comes out the same, one that does not, and a wrong file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { report, runCli } from "./replay-agent.mjs";

const tool = fileURLToPath(new URL("./replay-agent.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "replay-agent-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args) => runCli(args, { cwd: dir, savedDir: join(dir, "kept") });

const NOTE = "notes.create.v1";
const file = (o = {}) => ({
  kind: "mini.agent-run", version: 1, id: "r1", title: "A note for Sam", prompt: "Write a note for Sam", status: "done", reason: "end_turn", startedAt: 1, endedAt: 9, mode: "full", research: false, maxSteps: 25,
  turns: [{ text: "", uses: [{ id: "u1", name: "notes__create__v1", input: { text: "Hello Sam" }, action: NOTE, result: { status: "ok", output: { id: "n1" } } }] }, { text: "Written.", uses: [] }],
  answers: [], tokens: { inputTokens: 0, outputTokens: 0 }, helpers: [], hidden: 0, gaps: [],
  actions: [{ id: NOTE, title: "Create a note", appId: "dev.mini.notes", risk: "write_local", sideEffect: "local", inputSchema: { type: "object", properties: { text: { type: "string" } } } }],
  ...o,
});
const save = (name, value) => { writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value)); return name; };

test("a run that comes out the same ends with 0, and can write what the model would be sent", async () => {
  const r = await run(save("same.json", file()), "--requests", "sent");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Replayed “A note for Sam” offline: 2 model answers and 1 step from the file\. Nothing was sent, written or paid for\./);
  assert.match(r.stdout, /Same steps, same ending\./);
  assert.deepEqual(readdirSync(join(dir, "sent")), ["turn-001.json", "turn-002.json"]);
  assert.match(readFileSync(join(dir, "sent/turn-002.json"), "utf8"), /n1/);
  // Also verify CLI entrypoint exit code handling via subprocess.
  const cli = spawnSync(process.execPath, [tool], { cwd: dir, encoding: "utf8", env: { ...process.env, INIT_CWD: dir } });
  assert.equal(cli.status, 2);
  assert.match(cli.stderr, /Which saved run\?/);
});

test("one that parts from the file ends with 1 and names the step", async () => {
  const changed = file();
  delete changed.turns[0].uses[0].result;
  const r = await run(save("other.json", changed));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /Refused, because the file has no result for them: notes\.create\.v1/);
  assert.match(r.stdout, /Not the same\./);
  assert.equal(JSON.parse((await run("other.json", "--json")).stdout).same, false);
});

test("a file it can't use ends with 2 and says why", async () => {
  for (const [args, words] of [[[], /Which saved run\?/], [["none.json"], /Could not read none\.json/], [[save("text.json", "hello")], /Could not read text\.json/], [[save("wrong.json", {})], /not a run saved from Mini/]]) {
    const r = await run(...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, words);
  }
});

test("a run is kept as a test of what the agent does now, says why, and can be kept again", async () => {
  const from = save("mail.json", file({ prompt: "Write a note for Sam, the password is marigold" }));
  const need = await run(from, "--keep", "a-note");
  assert.equal(need.status, 2);
  assert.match(need.stderr, /Say why it is worth keeping/);
  assert.match((await run(from, "--keep", "a-note", "--why", "x", "--told", "never said")).stderr, /The model was not told “never said”/);
  assert.equal(existsSync(join(dir, "kept/a-note.json")), false);
  const r = await run(from, "--keep", "a-note", "--why", "It has to be told the id", "--told", "n1", "--hide", "Sam");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Read it first/);
  const text = readFileSync(join(dir, "kept/a-note.json"), "utf8"), kept = JSON.parse(text);
  assert.doesNotMatch(text, /marigold|Sam/);
  assert.deepEqual([kept.why, kept.expected], ["It has to be told the id", { ended: { status: "done", reason: "end_turn" }, steps: [{ tool: "notes__create__v1", did: "worked" }], told: ["n1"] }]);
  assert.match((await run("kept/a-note.json")).stdout, /Kept as a test \(It has to be told the id\), and it passes\./);
  // Another run may not take its name; the same one is kept again with its reason.
  assert.match((await run(from, "--keep", "a-note", "--why", "other")).stderr, /There is a saved run called a-note already/);
  assert.equal((await run("kept/a-note.json", "--keep", "a-note")).status, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, "kept/a-note.json"), "utf8")).why, "It has to be told the id");
  save("kept/a-note.json", { ...kept, expected: { ...kept.expected, steps: [{ tool: "notes__create__v1", did: "failed" }] } });
  const off = await run("kept/a-note.json");
  assert.equal(off.status, 1);
  assert.match(off.stdout, /no longer passes:\n {2}Step 1: expected notes__create__v1 failed, got notes__create__v1 worked/);
  assert.match((await run(from, "--why", "x")).stderr, /go with --keep/);
});

test("the report says what the file leaves out", () => {
  const text = report({ title: "T", same: false, steps: [{ n: 1, title: "Read a page", was: "worked", now: "not run", same: false }], was: { status: "done" }, now: { status: "stopped", reason: "max_steps" }, modelCalls: 1, unused: 2, extra: 0, unknown: [], calls: [], gaps: ["Passwords, card numbers and the like were taken out."] }, 3);
  assert.match(text, /≠ +1 +Read a page +was: worked, now: not run/);
  assert.match(text, /Ended: stopped, max_steps \(before: done\)/);
  assert.match(text, /taken out\. \(3\)/);
});
