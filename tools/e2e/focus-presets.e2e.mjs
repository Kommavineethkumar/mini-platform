import assert from "node:assert/strict";
import { startRealHost } from "./lib.mjs";

const binary = process.env.MINI_E2E_BINARY;
const packageDir = process.env.MINI_FOCUS_STAGE;
assert.ok(binary && packageDir, "Set MINI_E2E_BINARY and MINI_FOCUS_STAGE to the real Host and staged Focus package.");
assert.equal(process.env.MINI_KEYSTORE, "keyfile");
assert.equal(process.env.MINI_SHELL_ENV, "0");
assert.ok(process.env.MINI_HOME, "Use a disposable MINI_HOME.");

const host = await startRealHost(binary, packageDir);
try {
  await host.install("dev.mini.focus");
  const workspace = host.workspaceId;
  const invoke = async (action, input = {}) => {
    const response = await fetch(host.url + "/api/v1/actions/invoke", {
      method: "POST",
      headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action, input, context: { workspace } }),
      signal: AbortSignal.timeout(8000),
    });
    return { http: response.status, body: await response.json() };
  };
  const requireSuccess = ({ http, body }) => {
    assert.equal(http, 200, JSON.stringify(body));
    assert.equal(body.status, "ok", JSON.stringify(body));
    return body.output;
  };
  const list = async () => requireSuccess(await invoke("focus.presets.list.v1")).presets;
  const save = (expected, preset) => invoke("focus.presets.save.v1", {
    expectedWorkspace: workspace, expectedPresets: expected, presets: [...expected, preset],
  });

  const [firstReview, secondReview] = await Promise.all([list(), list()]);
  assert.ok(firstReview.length, "The initial list includes the built-in presets");
  assert.deepEqual(firstReview, secondReview);
  const changes = [{ title: "Disposable reading block", minutes: 35 }, { title: "Disposable review block", minutes: 45 }];
  const replies = await Promise.all([save(firstReview, changes[0]), save(secondReview, changes[1])]);
  const winners = replies.flatMap((reply, i) => reply.body.status === "ok" ? [i] : []);
  assert.equal(winners.length, 1, JSON.stringify(replies));
  const winner = winners[0], loser = 1 - winner;
  assert.match(JSON.stringify(replies[loser].body.error), /Saved presets changed/);
  const recorded = await list();
  assert.deepEqual(recorded, [...firstReview, changes[winner]]);
  console.log("PASS: two clients reviewed the same list; exactly one saved and the stale write was refused.");

  requireSuccess(await save(recorded, changes[loser]));
  const final = [...recorded, changes[loser]];
  assert.deepEqual(await list(), final);
  await host.restart();
  assert.deepEqual(await list(), final);
  console.log("PASS: a fresh review saved both additions and the entire list survived a disposable Host restart.");
} finally {
  await host.close();
}
