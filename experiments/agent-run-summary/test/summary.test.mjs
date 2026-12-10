import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Run the exact import-free module the host receives, independent of the repo's module type.
const files = await Promise.all(["manifest.json", "worker.js"].map(name => readFile(new URL(`../${name}`, import.meta.url), "utf8")));
const manifest = JSON.parse(files[0]);
const { default: actions } = await import(`data:text/javascript;base64,${Buffer.from(files[1]).toString("base64")}`);
const widget = manifest.widgets[0];
const read = invoke => actions[widget.action]({}, { invoke });

test("the Dashboard contribution requests only action dispatch and returns aggregate counts", async () => {
  assert.equal(widget.privacy, "secret");
  assert.deepEqual(widget.needs, ["actions.invoke"]);
  assert.deepEqual(manifest.capabilities.map(c => c.id), widget.needs);
  assert.deepEqual(Object.keys(actions), [manifest.actions[0].id]);
  const calls = [];
  const result = await read(async (...args) => {
    calls.push(args);
    return { runs: ["waiting", "running", "done", "done", "error", "stopped", "interrupted", "future private status"]
      .map(status => ({ status, conversationId: "private id", title: "private task" })) };
  });
  assert.deepEqual(calls, [["agent.runs.list.v1", { limit: 20 }]]);
  assert.equal(result.kind, "list");
  assert.equal(result.title, widget.title);
  assert.deepEqual(Object.fromEntries(result.items.map(i => [i.title, i.badge])), {
    Waiting: "1", Running: "1", Finished: "2", Failed: "1", Stopped: "1", Interrupted: "1", Other: "1",
  });
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test("a large response cannot increase the window beyond 20", async () => {
  const result = await read(() => ({ runs: Array(100).fill({ status: "done" }) }));
  assert.equal(result.items[0].badge, "20");
});

test("empty, incompatible, disabled and denied Agent states are distinct and disclose no provider details", async () => {
  const title = async invoke => (await read(invoke)).items[0].title;
  assert.equal(await title(() => ({ runs: [] })), "No recent runs");
  assert.match(await title(() => null), /unreadable/);
  assert.match(await title(() => { throw { code: "not_found" }; }), /enable Agent/);
  assert.equal(await title(() => { throw new Error("private"); }), "Could not read runs. Check Agent and its permissions.");
});

test("Agent's worker filters deleted conversations before the widget counts runs", async t => {
  const { createServer } = await import("vite");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const vite = await createServer({
    root, configFile: false, server: { middlewareMode: true, watch: null, ws: false },
    resolve: { alias: { "@mini/types": `${root}sdk/types/index.ts`, "@mini/sdk/worker": `${root}sdk/js/src/worker.ts` } },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const agent = (await vite.ssrLoadModule("/apps/agent/src/worker.ts")).default;
  const { K, tombstoneKey } = await vite.ssrLoadModule("/apps/agent/src/core/store.ts");
  const records = new Map([
    [K.runIndex, [
      { id: "r1", conversationId: "deleted", status: "done" },
      { id: "r2", conversationId: "visible", status: "waiting" },
      { id: "r3", conversationId: "visible", status: "done" },
    ]],
    [tombstoneKey("deleted"), { at: 100 }],
  ]);
  const summary = await read((action, input) => agent[action](input, {
    async cap(name, op, { key }) {
      assert.equal(name, "storage.kv");
      assert.equal(op, "get");
      return { value: records.get(key) };
    },
  }));
  assert.deepEqual(summary.items.map(i => [i.title, i.badge]), [["Waiting", "1"], ["Finished", "1"]]);
});
