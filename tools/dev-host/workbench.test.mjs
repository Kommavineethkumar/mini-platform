import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startDevHost } from "./server.mjs";
import { inputProblem, reaches, readScene, workbenchFiles } from "./workbench.mjs";

const MANIFEST = {
  schema: "mini.app/v1", id: "dev.acme.standup", name: "Standup", version: "1.0.0", entry: { worker: "worker.js" },
  actions: [{ id: "standup.today.v1", sideEffect: "none", handler: "worker" }, { id: "standup.save.v1", sideEffect: "local", handler: "worker" }],
  capabilities: [{ id: "storage.kv", reason: "x" }, { id: "host.fs", reason: "x" }, { id: "actions.invoke", reason: "x", actions: ["schedule.events.list.v1"] }],
};
const worker = (word = "one") => `export default {
  "standup.today.v1": async (input, ctx) => ({ word: ${JSON.stringify(word)}, out: await ctx.invoke(input.action ?? "schedule.events.list.v1", {}) }),
  "standup.save.v1": async (input, ctx) => ctx.cap(input.cap ?? "storage.kv", input.op ?? "set", { key: "note", value: "saved", path: "." }),
};`;

/** An app folder with a build in it, and the dev host on it. */
async function setup(t, scene, manifest = MANIFEST) {
  const folder = mkdtempSync(join(tmpdir(), "mini-bench-"));
  mkdirSync(join(folder, "dist"));
  writeFileSync(join(folder, "package.json"), "{}");
  const build = (m, js) => { writeFileSync(join(folder, "dist/worker.js"), js); writeFileSync(join(folder, "dist/manifest.json"), JSON.stringify(m)); };
  build(manifest, worker());
  if (scene) writeFileSync(join(folder, "dev.json"), JSON.stringify(scene));
  const host = await startDevHost({ folder, port: 0 });
  t.after(async () => { await host.close(); rmSync(folder, { recursive: true, force: true }); });
  const api = async (method, path, body, token = host.shellToken) => {
    const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = (action, input = {}) => api("POST", "/actions/invoke", { action, input });
  return { folder, host, build, api, call, scene: "/dev/apps/dev.acme.standup" };
}
const code = (r) => r.json.error?.code;

test("an app comes from its folder with the data and answers of dev.json, and reset puts them back", async (t) => {
  const { api, call, scene } = await setup(t, { data: { note: "seed" }, answers: { "schedule.events.list.v1": { events: [1] } } });
  assert.deepEqual((await api("GET", scene)).json.kv, { note: "seed" });
  assert.deepEqual((await call("standup.today.v1")).json.output, { word: "one", out: { events: [1] } });
  await call("standup.save.v1");
  assert.deepEqual((await api("GET", scene)).json.kv, { note: "saved" });
  assert.deepEqual((await api("POST", `${scene}/reset`)).json.kv, { note: "seed" });
});

test("a capability the person said no to fails in the host's words, and works again when allowed", async (t) => {
  const { api, call, scene } = await setup(t, { refused: ["host.fs"], answers: { "schedule.events.list.v1": 1 } });
  const r = await call("standup.save.v1", { cap: "host.fs", op: "stat" });
  assert.equal(code(r), "capability_not_granted");
  assert.equal(r.json.error.message, "Standup has not been allowed to use host.fs.");
  await api("PUT", scene, { refused: ["actions.invoke", "storage.kv"] });
  assert.equal((await call("standup.save.v1", { cap: "host.fs", op: "stat" })).status, 200);
  assert.match((await call("standup.today.v1")).json.error.message, /has not been allowed to use actions\.invoke/);
  assert.equal((await call("standup.save.v1")).status, 200, "storage needs no yes, so there is no no");
});

test("another app's action: a written answer, a written refusal, one the manifest does not list, one nobody answers", async (t) => {
  const { api, call, scene } = await setup(t, { answers: { "notes.create.v1": {} } });
  assert.match((await call("standup.today.v1")).json.error.message, /No installed app provides schedule\.events\.list\.v1 here.*dev\.json/);
  assert.match((await call("standup.today.v1", { action: "notes.create.v1" })).json.error.message, /may only use some actions of other apps/);
  await api("PUT", scene, { answers: { "schedule.events.list.v1": { $error: { code: "request_denied", message: "Not today." } } } });
  assert.match((await call("standup.today.v1")).json.error.message, /Not today\./);
});

test("a capability the dev host does not have says so, and takes a written answer", async (t) => {
  const { api, call, scene } = await setup(t, null, { ...MANIFEST, capabilities: [{ id: "model", reason: "x" }] });
  const ask = () => call("standup.save.v1", { cap: "model", op: "complete" });
  assert.match((await ask()).json.error.message, /as "model\/complete"/);
  await api("PUT", scene, { answers: { "model/complete": { text: "hi" } } });
  assert.deepEqual((await ask()).json.output, { text: "hi" });
  await api("PUT", scene, { refused: ["model"] });
  assert.equal(code(await ask()), "capability_not_granted");
});

test("several keys are written together, or none of them", async (t) => {
  const { host, api, scene } = await setup(t, { data: { a: 1 } });
  const app = host.apps.get("dev.acme.standup").token;
  const kv = (op, body) => api("POST", `/cap/storage.kv/${op}`, body, app);
  assert.deepEqual((await kv("setMany", { entries: { b: 2, c: 3 } })).json, { ok: true, count: 2 });
  assert.equal((await kv("setMany", { entries: { d: 4, "": 5 } })).status, 400);
  assert.deepEqual((await kv("deleteMany", { keys: ["a", "zz"] })).json, { ok: true, deleted: 1 });
  assert.deepEqual((await api("GET", scene)).json.kv, { b: 2, c: 3 });
});

test("a new build is served without a restart, and storage stays", async (t) => {
  const { build, call, api, scene } = await setup(t, { answers: { "schedule.events.list.v1": 1 } });
  await call("standup.save.v1");
  assert.equal((await call("standup.today.v1")).json.output.word, "one");
  build({ ...MANIFEST, version: "1.1.0" }, worker("two"));
  for (let i = 0; i < 60 && (await call("standup.today.v1")).json.output.word !== "two"; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal((await call("standup.today.v1")).json.output.word, "two");
  assert.deepEqual((await api("GET", scene)).json.kv, { note: "saved" });
});

test("an app's own token cannot turn the page's switches", async (t) => {
  const { host, api, scene } = await setup(t);
  const app = host.apps.get("dev.acme.standup").token;
  for (const [method, path] of [["GET", scene], ["PUT", scene], ["POST", `${scene}/reset`]]) assert.equal((await api(method, path, {}, app)).status, 403, `${method} ${path}`);
});

test("dev.json that cannot be used is refused with what to write", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-scene-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(readScene(dir), { data: {}, answers: {}, refused: [] });
  for (const [text, says] of [["{", /not valid JSON/], ["[]", /must be an object/], ['{"seed":{}}', /has "seed".*Use "data"/], ['{"data":[]}', /"data" must be an object/], ['{"refused":"net.fetch"}', /"refused" must be a list/]]) {
    writeFileSync(join(dir, "dev.json"), text);
    assert.throws(() => readScene(dir), says);
  }
});

test("a *. entry reaches only actions that change nothing", () => {
  assert.equal(reaches({}, "a.b.v1", false), true);
  assert.equal(reaches({ actions: ["*.kept.list.v1"] }, "notes.kept.list.v1", true), true);
  assert.equal(reaches({ actions: ["*.kept.list.v1"] }, "notes.kept.list.v1", false), false);
  assert.equal(reaches({ actions: ["notes.create.v1"] }, "notes.create.v2", true), false);
});

test("the page builds, and is served with its styles", async (t) => {
  const { host } = await setup(t);
  assert.match(await (await fetch(host.url)).text(), /workbench\/page\.js/);
  const files = await workbenchFiles();
  assert.ok(files["page.js"].length > 10_000 && files["page.css"].includes(".bench"));
});

test("an action's input is held to its schema, in the host's order and words", async (t) => {
  const def = { id: "standup.save.v1", input: { type: "object", properties: { text: { type: "string" }, n: { type: "integer" }, tags: { type: "array" }, any: {} }, required: ["text"] } };
  assert.equal(inputProblem(def, undefined, false), "standup.save.v1 needs text.");
  assert.equal(inputProblem(def, "hello", false), "standup.save.v1 expects an object as input.");
  assert.equal(inputProblem(def, { text: 1 }, false), "text must be a string.");
  assert.equal(inputProblem(def, { text: "a", n: 1.5 }, false), "n must be a integer.");
  assert.equal(inputProblem(def, { text: null, n: null, any: 1, extra: true }, true), null, "null passes, and so does a field nobody listed");
  assert.equal(inputProblem(def, { text: "a", path: "/etc" }, false), null, "a person is not limited");
  assert.equal(inputProblem(def, { text: "a", path: "/etc" }, true), "standup.save.v1 does not take path.");
  assert.equal(inputProblem({ id: "x.y.v1" }, "anything", false), null);

  const today = { ...MANIFEST.actions[0], input: { type: "object", properties: { action: { type: "string" } } } };
  const { call } = await setup(t, { answers: { "schedule.events.list.v1": 1 } }, { ...MANIFEST, actions: [today, MANIFEST.actions[1]] });
  const bad = await call("standup.today.v1", { action: 5 });
  assert.deepEqual([bad.status, code(bad), bad.json.error.message], [400, "invalid_input", "action must be a string."]);
});

test("a widget is read from its source: storage, an address, another app's action, or its own", async (t) => {
  const site = createServer((q, r) => { r.writeHead(q.url === "/ok" ? 200 : 500); r.end('{"kind":"metric","value":3}'); });
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  t.after(() => site.close());
  const at = `http://127.0.0.1:${site.address().port}`;
  const widgets = [
    { id: "kept", source: { kv: "card" } }, { id: "web", source: { url: `${at}/ok` } }, { id: "down", source: { url: `${at}/no` } },
    { id: "other", source: { action: "schedule.widget.next.v1", app: "dev.mini.schedule", input: { limit: 2 } } },
    { id: "own", action: "standup.today.v1" }, { id: "changes", source: { action: "standup.save.v1" } }, { id: "narrow", action: "standup.today.v1", needs: ["storage.kv"] },
  ];
  const capabilities = [{ id: "storage.kv" }, { id: "net.fetch", hosts: [`127.0.0.1:${site.address().port}`] }, { id: "actions.invoke" }];
  const { host, api } = await setup(t, { answers: { "schedule.widget.next.v1": { kind: "list", items: [] }, "schedule.events.list.v1": 1 } }, { ...MANIFEST, widgets, capabilities });
  const read = (id, token) => api("GET", `/dev/apps/dev.acme.standup/widgets/${id}`, undefined, token);
  assert.match((await read("kept")).json.error.message, /Nothing has been stored for this widget yet/);
  await api("PUT", "/dev/apps/dev.acme.standup", { kv: { card: { kind: "metric", value: 7 } } });
  assert.deepEqual((await read("kept")).json, { data: { kind: "metric", value: 7 } });
  assert.deepEqual((await read("web")).json, { data: { kind: "metric", value: 3 } });
  assert.match((await read("down")).json.error.message, /answered 500/);
  assert.deepEqual((await read("other")).json, { data: { kind: "list", items: [] } });
  assert.deepEqual((await read("own")).json, { data: { word: "one", out: 1 } });
  assert.match((await read("changes")).json.error.message, /not a read-only action, so it cannot feed a widget/);
  assert.match((await read("narrow")).json.error.message, /This widget did not ask for actions\.invoke/);
  assert.equal((await read("own", host.apps.get("dev.acme.standup").token)).status, 403);
});
