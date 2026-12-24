import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kept, keptScore, lines, render, worse } from "./eval-agent.mjs";

const task = (id, o = {}) => ({ id, group: "Everyday", passed: true, missed: [], modelCalls: 4, toolCalls: 3, usd: 0.1, failed: 1, repeated: 0, ...o });
const score = (...tasks) => ({ tasks });

test("a score is kept per task and in total", () => {
  assert.deepEqual(kept(score(task("a"), task("b", { passed: false, usd: 0.25 }))), {
    passed: 1, modelCalls: 8, toolCalls: 6, usd: 0.35, failed: 2, repeated: 0,
    tasks: { a: { passed: true, modelCalls: 4, toolCalls: 3, usd: 0.1 }, b: { passed: false, modelCalls: 4, toolCalls: 3, usd: 0.25 } },
  });
});

test("a kept score has a line for each task, and one that did about the same keeps its old line", () => {
  const was = kept(score(task("a"), task("b"), task("c"), task("gone"))).tasks;
  const text = lines(kept(score(task("a", { usd: 0.102 }), task("b", { usd: 0.12 }), task("c", { modelCalls: 5 }), task("new: one, two"))).tasks, was);
  const { tasks } = JSON.parse(text);
  assert.deepEqual(Object.entries(tasks).map(([id, t]) => [id, t.modelCalls, t.usd]), [["a", 4, 0.1], ["b", 4, 0.12], ["c", 5, 0.1], ["new: one, two", 4, 0.1]]);
  assert.equal(text.split("\n").length, 9);
  // The kept files hold no count of failed steps: only a comparison with a branch shows those.
  const { failed: _f, repeated: _r, ...both } = kept(score(task("a"), task("b")));
  assert.deepEqual(keptScore([{ tasks: { a: was.a } }, { tasks: { b: was.b } }]), both);
});

test("what got worse is named, and a small wobble is not", () => {
  const was = kept(score(task("a"), task("b"), task("c")));
  assert.deepEqual(worse(kept(score(task("a"), task("b"), task("c", { usd: 0.105 }))), was), []);
  assert.deepEqual(worse(kept(score(task("a", { passed: false }), task("b"))), was), ["“a” no longer passes", "“c” is gone"]);
  assert.deepEqual(worse(kept(score(task("a", { modelCalls: 9 }), task("b"), task("c"))), was), ["model calls rose from 12 to 17"]);
  assert.deepEqual(worse(kept(score(task("a", { usd: 0.2 }), task("b"), task("c"))), was), ["cost rose from $0.300 to $0.400"]);
});

test("a new task, or one that now gets to its end, is not a rise", () => {
  const was = kept(score(task("a"), task("b", { passed: false, usd: 0.02 })));
  assert.deepEqual(worse(kept(score(task("a"), task("b", { usd: 0.9 }), task("c", { usd: 3 }))), was), []);
});

test("the report says what did not pass and why", () => {
  const text = render(score(task("a"), task("b", { passed: false, missed: [{ name: "one change made", saw: "[]" }] }), task("c", { passed: false, open: "Known." })), kept(score(task("a", { usd: 0.2 }))), "Kept score");
  assert.match(text, /\*\*1 of 3 tasks passed\*\*/);
  assert.match(text, /\| a \| pass \| 4 \| 3 \| \$0\.100 \| -50\.0% \|/);
  assert.match(text, /\*\*b\*\*: one change made, but: \[\]/);
  assert.match(text, /\*\*c\*\*: Known\./);
});

test("--live spends nothing until every switch is set", () => {
  const { HARNESS_EVAL_LIVE: _l, HARNESS_EVAL_BACKEND: _b, HARNESS_EVAL_BUDGET_TOKENS: _t, ...env } = process.env;
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("eval-agent.mjs", import.meta.url)), "--live"], { env: { ...env, ANTHROPIC_API_KEY: "not-a-key" }, encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stdout, /Nothing was sent/);
  assert.match(run.stdout, /HARNESS_EVAL_BUDGET_TOKENS/);
});
