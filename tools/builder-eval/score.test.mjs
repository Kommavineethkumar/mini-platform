import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileSdk } from "./files.mjs";
import { score, table } from "./score.mjs";

const app = (states, pass = true) => ({ gate: { pass }, everyday: { findings: Object.entries(states).map(([step, state]) => ({ step, state })) } });
const STEPS = ["add", "keep", "edit", "search", "remove", "undo"];

test("an app is scored by what its request calls for and was seen to work", () => {
  assert.equal(score(app({ add: "works", keep: "works" }), ["add", "keep"]).points, 100);
  assert.deepEqual(score(app({ add: "works", edit: "broken", undo: "none" }), ["add", "edit", "undo"]), { points: 60, works: 1, of: 3, missed: ["edit", "undo"], broken: ["edit"] });
  assert.equal(score(app({}), []).points, 100, "a timer has nothing to add");
  assert.equal(score(app({ add: "works" }, false), ["add"]).points, 0, "an app that does not run");
  assert.equal(score({ gate: { pass: false } }, ["add"]).points, 0, "no app at all");
});

test("two runs are compared on the requests both have, samples averaged", () => {
  const rec = (id, points, missed = []) => ({ id, ask: `make ${id}`, gate: { pass: true }, score: { points, missed } });
  const text = table([rec("a", 50, ["undo"]), rec("a", 70), rec("b", 0)], [rec("a", 100), rec("c", 10)], ["old", "new"]);
  assert.match(text, /\| a \| make a \| 60 \| 100 \| undo \| nothing \|/);
  assert.match(text, /mean of 1\*\* \| \*\*60\*\* \| \*\*100\*\*/);
});

test("every request says what it calls for, under an id of its own", () => {
  const all = Object.values(JSON.parse(readFileSync(new URL("./prompts.json", import.meta.url), "utf8"))).flat();
  assert.equal(new Set(all.map((p) => p.id)).size, all.length);
  for (const p of all) {
    assert.ok(p.ask && p.kind, p.id);
    assert.ok(Array.isArray(p.wants) && p.wants.every((w) => STEPS.includes(w)), p.id);
  }
});

test("a request goes out as a file and the reply beside it comes back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "builder-files-"));
  try {
    const sdk = fileSdk({ dir, name: "x", callTimeoutMs: 5000, pollMs: 5 });
    const ask = async () => {
      const out = [];
      for await (const c of sdk.complete({ system: "Be brief.", messages: [{ role: "user", content: "Hello" }], maxTokens: 10 })) out.push(c);
      return out;
    };
    setTimeout(() => writeFileSync(join(dir, "001.reply.txt"), "Hi"), 30);
    const [text, done] = await ask();
    assert.deepEqual(text, { type: "text", text: "Hi" });
    assert.equal(done.stopReason, "end_turn");
    assert.match(readFileSync(join(dir, "001.request.md"), "utf8"), /Be brief\.[\s\S]*Hello/);
    const slow = fileSdk({ dir: join(dir, "late"), name: "y", callTimeoutMs: 20, pollMs: 5 });
    const late = [];
    for await (const c of slow.complete({ messages: [] })) late.push(c);
    assert.equal(late[0].type, "error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
