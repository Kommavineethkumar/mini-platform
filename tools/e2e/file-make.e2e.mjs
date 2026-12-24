// Make something from a file (Labs, docs/design/file-handles.md): Files, Notes, Board and Schedule in the real Mini host. The note, the
// task and the event are handed over as the shell hands them, with a handle in place of the path; the handle finds the file after a
// rename on a real disk; an agent and every other app are told nothing. No browser. `--binary <mini>` or MINI_E2E_BINARY; the
// packages come from packages/.local, or from the folder after `--packages`.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { startRealHost } from "./lib.mjs";

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = arg("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "file-make.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
const host = await startRealHost(binary, ...(arg("packages") ? [resolve(arg("packages"))] : []));
const FILES = "dev.mini.files", NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule";
const http = async (method, path, body, token = host.shellToken, headers = {}) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const context = { workspace: host.workspaceId };
const call = (action, input, token, headers) => http("POST", "/api/v1/actions/invoke", { action, input, context, waitMs: 0 }, token, headers);
const run = async (action, input, token) => { const r = await call(action, input, token); assert.equal(r.body?.status, "ok", `${action}: ${JSON.stringify(r.body)}`); return r.body.output; };
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log(`ok ${checks} ${name}`); };
try {
  for (const app of [FILES, NOTES, BOARD, SCHEDULE]) await host.install(app);
  const token = async (app) => (await http("POST", `/api/v1/apps/${app}/token`, {})).body.token;
  // The command line speaks for an outside agent with its own token; the shell's ignores the header.
  const cli = JSON.parse(readFileSync(join(dirname(host.workspace), "profile/runtime.json"), "utf8")).cliToken;
  assert.ok(cli, "runtime.json has no command-line token");
  const files = await token(FILES), notes = await token(NOTES);
  const setting = async (on) => { const r = await http("PUT", `/api/v1/apps/${FILES}/settings`, { labsMakeFrom: on }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
  mkdirSync(join(host.workspace, "Clients/Acme"), { recursive: true });
  writeFileSync(join(host.workspace, "Clients/Acme/Price list.pdf"), "x");
  const path = "Clients/Acme/Price list.pdf";

  await check("no handle is given while the switch is off", async () => { assert.notEqual((await call("files.handle.v1", { path }, files)).body.status, "ok"); });
  await setting(true);
  const { ref } = await run("files.handle.v1", { path }, files), back = { view: "main", params: { ref } };
  await check("nobody else gets one or learns where one leads", async () => {
    for (const [who, headers] of [[notes, {}], [cli, { "x-mini-as-agent": "robot" }]]) {
      assert.notEqual((await call("files.handle.v1", { path }, who, headers)).body?.status, "ok");
      const asked = await call("files.handle.find.v1", { ref }, who, headers);
      assert.notEqual(asked.body?.status, "ok");
      assert.ok(!JSON.stringify(asked.body).includes("Clients"));
    }
  });
  const deliver = async (intent, data) => {
    const { handlers } = (await http("GET", `/api/v1/intents?intent=${intent}&from=${FILES}&context=current`)).body;
    assert.equal(handlers.length, 1, `${intent}: ${JSON.stringify(handlers)}`);
    const r = await http("POST", "/api/v1/intents/deliver", { from: FILES, intent, data, handler: handlers[0].id });
    assert.equal(r.body?.ok, true, `${intent}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  await check("the note is made with the way back beside it, and neither the path nor the handle in it", async () => {
    const made = await deliver("create.note", { text: "Price list.pdf", back });
    const { note } = await run("notes.get.v1", { id: made.output.id });
    assert.equal(note.text, "Price list.pdf");
    const kept = (await http("POST", "/api/v1/cap/storage.kv/get", { key: `way:${note.id}` }, notes)).body.value;
    assert.deepEqual(kept, { v: 1, list: [{ app: FILES, name: "Files", title: "Price list.pdf", ...back }] });
  });
  await check("the task and the event open their app's own form", async () => {
    assert.equal((await deliver("task.link", { title: "Price list.pdf", back })).status, "opened");
    assert.equal((await deliver("create.event", { title: "Price list.pdf", start: "2026-12-31", back })).status, "opened");
  });
  await check("the handle finds the file after a rename and a move, in Trash and back", async () => {
    const found = async () => (await run("files.handle.find.v1", { ref }, files)).found;
    await run("files.rename.v1", { path: "Clients/Acme", name: "Acme Ltd" }, files);
    await run("files.move.v1", { path: "Clients/Acme Ltd/Price list.pdf", to: "" }, files);
    assert.deepEqual(await found(), { state: "here", path: "Price list.pdf", kind: "file" });
    const { item } = await run("files.trash.v1", { path: "Price list.pdf" }, files);
    assert.deepEqual(await found(), { state: "trash", name: "Price list.pdf" });
    await run("files.trash.restore.v1", { id: item.id }, files);
    assert.equal((await found()).state, "here");
  });
  await check("what was given out still opens with the switch off", async () => {
    await setting(false);
    assert.equal((await run("files.handle.find.v1", { ref }, files)).found.state, "here");
  });
  console.log(`${checks} of ${checks} checks`);
} finally { await host.close(); }
