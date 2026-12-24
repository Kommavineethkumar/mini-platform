// Where a file is used (Labs): Files, Notes and Recipes in the real Mini host, called with Files' own token as its view calls
// them. A picture is renamed on a real disk and the note and the routine that point at it follow; an agent, another app and the
// person's own token are told nothing and move nothing. No browser. `--binary <mini>` or MINI_E2E_BINARY; the packages come from
// packages/.local, or from the folder after `--packages`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { startRealHost } from "./lib.mjs";

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = arg("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "file-uses.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
const host = await startRealHost(binary, ...(arg("packages") ? [resolve(arg("packages"))] : []));
const FILES = "dev.mini.files", NOTES = "dev.mini.notes", RECIPES = "dev.mini.recipes";
const http = async (method, path, body, token = host.shellToken, headers = {}) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const context = { workspace: host.workspaceId };
const call = (action, input, token, headers) => http("POST", "/api/v1/actions/invoke", { action, input, context, waitMs: 0 }, token, headers);
const run = async (action, input, token) => { const r = await call(action, input, token); assert.equal(r.status, 200, `${action}: ${JSON.stringify(r.body)}`); return r.body.output; };
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log(`ok ${checks} ${name}`); };
try {
  for (const app of [FILES, NOTES, RECIPES]) await host.install(app);
  const token = async (app) => (await http("POST", `/api/v1/apps/${app}/token`, {})).body.token;
  const files = await token(FILES), notes = await token(NOTES);
  mkdirSync(join(host.workspace, "Pictures"), { recursive: true });
  writeFileSync(join(host.workspace, "Pictures/a b.png"), "png");
  const text = "Garden\n\n![Beds](Pictures/a%20b.png)\n\nWater the beds.";
  const { id } = await run("notes.create.v1", { text });
  const read = async () => (await run("notes.get.v1", { id })).note.text;
  await run("recipes.save.v1", { recipe: { id: "look", title: "Look", prompt: "Look in {{folder}}", inputs: [{ name: "folder", label: "Folder", type: "folder" }] } });
  const { routine } = await run("recipes.routine.create.v1", { recipeId: "look", label: "Weekly look", inputs: { folder: "Pictures" }, daily: "09:00", enabled: false });
  const folder = async () => (await run("recipes.routine.list.v1", {})).routines.find((r) => r.id === routine.id).inputs.folder;

  await check("Files finds both apps in the catalogue", async () => {
    const listed = await http("POST", "/api/v1/cap/actions.invoke/list", {}, files);
    const ids = JSON.stringify(listed.body);
    for (const action of ["notes.file.used.v1", "notes.file.moved.v1", "recipes.file.used.v1", "recipes.file.moved.v1"]) assert.ok(ids.includes(action), action);
  });
  await check("Files is told which note shows the picture and which routine runs on its folder", async () => {
    const used = await run("notes.file.used.v1", { paths: ["Pictures/a b.png"] }, files);
    assert.deepEqual(used.uses, [{ path: "Pictures/a b.png", id, title: "Garden", how: "shows", open: { view: "main", params: { noteId: id, line: 2 } } }]);
    assert.equal((await run("recipes.file.used.v1", { paths: ["Pictures"] }, files)).uses[0].id, routine.id);
  });
  await check("nobody else is told, or can move anything", async () => {
    const others = [[undefined, {}], [notes, {}], [undefined, { "x-mini-as-agent": "robot" }]];
    for (const [who, headers] of others) {
      const asked = await call("recipes.file.used.v1", { paths: ["Pictures"] }, who, headers);
      assert.deepEqual(asked.body.output ?? { uses: [], total: 0 }, { uses: [], total: 0 });
      const moved = await call("recipes.file.moved.v1", { moves: [{ from: "Pictures", to: "x" }] }, who, headers);
      assert.notEqual(moved.body.status, "ok", JSON.stringify(moved.body));
    }
    assert.deepEqual(await run("notes.file.used.v1", { paths: ["Pictures/a b.png"] }), { uses: [], total: 0 });
    assert.equal(await folder(), "Pictures");
  });
  await check("the note follows the picture, and nothing else in it changes", async () => {
    const renamed = await run("files.rename.v1", { path: "Pictures/a b.png", name: "Beds (new).png" }, files);
    assert.ok(existsSync(join(host.workspace, renamed.path)));
    const moves = [{ from: renamed.from, to: renamed.path }];
    assert.equal((await run("notes.file.moved.v1", { moves }, files)).changed, 1);
    assert.equal(await read(), text.replace("a%20b.png", "Beds%20%28new%29.png"));
    assert.equal((await run("notes.file.moved.v1", { moves }, files)).changed, 0);
    assert.equal((await run("notes.revisions.list.v1", { id })).revisions.length, 1);
  });
  await check("a renamed folder takes the note and the routine along, and back", async () => {
    const there = await run("files.rename.v1", { path: "Pictures", name: "Our photos" }, files);
    const moves = [{ from: there.from, to: there.path }], back = [{ from: there.path, to: there.from }];
    assert.equal((await run("notes.file.moved.v1", { moves }, files)).changed, 1);
    assert.equal((await run("recipes.file.moved.v1", { moves }, files)).changed, 1);
    assert.equal(await folder(), "Our photos");
    assert.ok((await read()).includes("(Our%20photos/Beds%20%28new%29.png)"));
    await run("files.rename.v1", { path: "Our photos", name: "Pictures" }, files);
    for (const action of ["notes.file.moved.v1", "recipes.file.moved.v1"]) assert.equal((await run(action, { moves: back }, files)).changed, 1);
    assert.equal(await folder(), "Pictures");
  });
  await check("a rename that Files' own view did not make leaves the note alone, and is written down only with the switch on", async () => {
    const waiting = async () => (await http("POST", "/api/v1/cap/storage.kv/get", { key: "files:moved-elsewhere" }, files)).body?.value ?? null;
    const before = await read();
    await run("files.rename.v1", { path: "Pictures/Beds (new).png", name: "one.png" });
    assert.equal(await waiting(), null);
    const set = await http("PUT", `/api/v1/apps/${FILES}/settings`, { labsUsedIn: true });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    await run("files.rename.v1", { path: "Pictures/one.png", name: "two.png" });
    assert.deepEqual((await waiting()).map(({ from, to, by }) => [from, to, by]), [["Pictures/one.png", "Pictures/two.png", "person"]]);
    assert.equal(await read(), before);
    // The view takes the list as one, so two views of Files never both act on it.
    const take = async () => (await http("POST", "/api/v1/cap/storage.kv/compareExchange", { key: "files:moved-elsewhere", expected: { present: true, value: waits }, replacement: { present: false }, expectedWorkspace: host.workspaceId }, files)).body.swapped;
    const waits = await waiting();
    assert.deepEqual([await take(), await take(), await waiting()], [true, false, null]);
  });
  console.log(`${checks} of ${checks} checks`);
} finally { await host.close(); }
