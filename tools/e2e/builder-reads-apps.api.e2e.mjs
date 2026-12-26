// An app made in Builder reads other apps on the real host, with no browser (docs/design/builder-cross-app-data.md): Builder's own
// modules make the app from the real list of actions, the real install review takes it, and its installed page, as the host serves
// it, runs in happy-dom with the token Mini gives a view. builder-reads-apps.e2e.mjs is the same story in Mini's window.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder-reads-apps.api.e2e.mjs      (needs packed apps; about 10 s)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, done, startRealHost } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const at = process.argv.indexOf("--binary");
const binary = at > 0 ? process.argv[at + 1] : process.env.MINI_E2E_BINARY;
if (!binary) { console.log("This check needs the real host: MINI_E2E_BINARY=target/debug/mini"); process.exit(1); }

const tmp = mkdtempSync(join(tmpdir(), "mini-reads-"));
const { build } = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
const built = await build({
  stdin: {
    contents: `export { readCatalog, usesSentence } from "./core/app/crossApp"; export { runTurn } from "./core/app/engine"; export { draftOf } from "./core/blueprints"; export { installPackage } from "./core/package"; export { buildAppDoc } from "./core/preview"; export { previewReader, realReads } from "./core/app/realPreview";`,
    resolveDir: join(root, "apps/builder/src"), loader: "ts",
  },
  // `?raw` and `?inline` imports are Vite's; the loader below reads the file as text.
  plugins: [{ name: "raw", setup: (b) => {
    b.onResolve({ filter: /\?(?:raw|inline)$/ }, async (a) => ({ path: (await b.resolve(a.path.replace(/\?.*$/, ""), { kind: "import-statement", resolveDir: a.resolveDir })).path, namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, async (a) => ({ contents: await (await import("node:fs/promises")).readFile(a.path, "utf8"), loader: "text" }));
  } }],
  bundle: true, format: "esm", platform: "node", write: false, logLevel: "error",
});
writeFileSync(join(tmp, "builder.mjs"), built.outputFiles[0].text);
const { readCatalog, usesSentence, runTurn, draftOf, installPackage, buildAppDoc, previewReader, realReads } = await import(pathToFileURL(join(tmp, "builder.mjs")).href);
const { Window } = await import(pathToFileURL(createRequire(join(root, "apps/builder/package.json")).resolve("happy-dom")).href);

const READS = ["notes.list.v1", "teamboard.tasks.list.v1", "schedule.events.list.v1", "files.list.v1", "files.read.v1"];
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>My Day</title></head>
<body><main class="page"><button id="refresh" class="button">Refresh</button>
<ul id="notes"></ul><ul id="tasks"></ul><ul id="events"></ul><ul id="files"></ul><ul id="cells"></ul></main>
<script>
function part(id, none, read) {
  const say = function (lines) { document.getElementById(id).textContent = lines.length ? lines.join("|") : none; };
  read().then(say, function (e) { say([none + " " + e.message]); });
}
function load() {
  part("notes", "No notes.", async function () { return (await mini.use("notes.list.v1", { limit: 5 })).notes.map(function (n) { return n.title; }); });
  part("tasks", "No tasks.", async function () { return (await mini.use("teamboard.tasks.list.v1", {})).tasks.map(function (t) { return t.title + ", " + t.column; }); });
  part("events", "No meetings.", async function () { return (await mini.use("schedule.events.list.v1", {})).events.map(function (e) { return e.start.slice(11) + " " + e.title; }); });
  part("files", "No files.", async function () { return (await mini.use("files.list.v1", { path: "Trip" })).entries.map(function (f) { return f.name; }); });
  part("cells", "No table.", async function () { return (await mini.use("files.read.v1", { path: "Trip/Budget.csv" })).preview.rows.map(function (r) { return r.join("="); }); });
}
document.getElementById("refresh").addEventListener("click", load);
load();
</script></body></html>`;
const ASK = "My day on one page: my notes, my tasks, my meetings and the csv file in the Trip folder.";

const host = await startRealHost(binary);
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
};
const must = async (...a) => { const r = await call(...a); assert.ok(r.ok, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const act = async (action, input) => { const r = await must("POST", "/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const until = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; } throw new Error(`timed out waiting for ${what}`); };

const windows = [];
try {
  for (const id of ["builder", "notes", "teamboard", "schedule", "files"]) await host.install(`dev.mini.${id}`);
  await act("notes.create.v1", { text: "Packing for Goa\nSunscreen, charger" });
  await act("teamboard.task.create.v1", { title: "Book the taxi", column: "To do" });
  mkdirSync(join(host.workspace, "Trip"));
  writeFileSync(join(host.workspace, "Trip", "Budget.csv"), "what,cost\nTaxi,900\n");

  // Schedule makes events in its own view, so one is put where that view keeps it, with Schedule's own token.
  const schedule = (await must("POST", "/apps/dev.mini.schedule/token", {})).token;
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(10, 30, 0, 0);
  const value = { title: "Call the hotel", kind: "meeting", start: start.getTime(), end: start.getTime() + 1_800_000, host: { id: "me", name: "Me" }, attendees: [] };
  await must("POST", "/cap/storage.kv/set", { key: "collab/v1/p/schedule/e/e1", value: { value, seq: 1 } }, schedule);

  let draft, appId, token, catalog;
  await check("from the actions this Mini lists, the planner is shown the fitting reads, and the person is asked in words", async () => {
    // As Builder asks: with its own view's token.
    const own = (await must("POST", "/apps/dev.mini.builder/token", {})).token;
    const listed = await must("GET", "/actions?context=current", undefined, own);
    catalog = readCatalog((listed.actions ?? listed).map((a) => ({ ...a, appName: a.appName ?? a.appId })));
    const seen = [], asked = [];
    const model = async function* (messages) {
      seen.push(messages.map((m) => m.content).join("\n"));
      yield { type: "text", text: seen.length === 1 ? `APP: My Day.\nMINI: mini.use of ${READS.join(", ")}.\n${"DONE WHEN: the lists show. ".repeat(5)}` : `@@APP\n{"name":"My Day","description":"One page.","icon":"calendar","permissions":[]}\n@@END\n${HTML}` };
      yield { type: "done" };
    };
    const result = await runTurn({ draft: draftOf("focus"), ask: ASK, model, plan: true, actions: catalog, mine: true, signal: new AbortController().signal, emit: () => {}, approveUses: async (added) => { asked.push(usesSentence(added)); return true; } });
    assert.ok(result.committed, JSON.stringify(result.problems));
    const shown = seen[0].split("\n").filter((l) => /^- [\w.]+\.v\d+ \(/.test(l)).map((l) => l.slice(2, l.indexOf(" (")));
    for (const id of READS) assert.ok(shown.includes(id), `${id} is not in what the planner was shown: ${shown.join(", ")}`);
    assert.deepEqual(asked, ['read "List notes" from Notes, "List team board tasks" from Board, "Read my schedule" from Schedule, "List workspace files" from Files and "Preview a workspace file" from Files']);
    draft = result.draft;
  });

  await check("Use my data: before it is added, its locked preview shows the same notes, tasks and files, read by Builder with its own right", async () => {
    const real = realReads(draft, catalog);
    assert.deepEqual([...real.ids].sort(), [...READS].sort());
    const own = (await must("POST", "/apps/dev.mini.builder/token", {})).token;
    const doc = buildAppDoc(draft.app.html, { theme: "light", real: true }, "ch");
    const win = new Window({ url: host.url });
    windows.push(win);
    const reader = previewReader(real.ids, async (action, input) => {
      const { ok, json } = await call("POST", "/actions/invoke", { action, input, waitMs: 15000 }, own);
      if (!ok || json?.status !== "ok") throw new Error(json?.error?.message ?? "Waiting for approval in Mini.");
      return json.output;
    }, (body) => win.dispatchEvent(new win.MessageEvent("message", { source: builder, data: { mini_preview_cmd: 1, channel: "ch", type: "use-result", ...body } })));
    const builder = { postMessage: (m) => { if (m.payload) reader.onEvent(JSON.parse(m.payload)); } };
    Object.defineProperty(win, "parent", { value: builder });
    win.document.write(doc.replace(/<script>[\s\S]*?<\/script>/g, ""));
    for (const [, script] of doc.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function("window", "document", "__mb", script)(win, win.document, win.__mb);
    const text = (id) => win.document.getElementById(id)?.textContent ?? "";
    const ids = ["notes", "tasks", "events", "files", "cells"];
    await until("the lists", () => ids.every(text));
    assert.ok(text("tasks").split("|").includes("Book the taxi, To do"), text("tasks"));
    assert.deepEqual(ids.filter((id) => id !== "tasks").map(text), ["Packing for Goa", "10:30 A private event", "Budget.csv", "what=cost|Taxi=900"]);
    reader.dispose();
  });

  await check("Mini's review of the app names exactly those actions, and installs it", async () => {
    const path = join(tmp, "my-day.minipkg");
    writeFileSync(path, installPackage(draft));
    const r = await must("POST", "/apps/install", { source: { kind: "file", path } });
    assert.equal(r.status, "review", JSON.stringify(r).slice(0, 300));
    const invoke = r.review.capabilities.filter((c) => c.id === "actions.invoke");
    assert.equal(invoke.length, 1);
    for (const id of READS) assert.ok(JSON.stringify(invoke[0]).includes(id), `the review does not name ${id}: ${JSON.stringify(invoke[0])}`);
    await must("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    appId = draft.id;
    assert.ok((await must("GET", "/apps")).some((a) => a.id === appId), "the app is not among Mini's apps");
    token = (await must("POST", `/apps/${appId}/token`, {})).token;
  });

  /** The installed page as the host serves it, started the way Mini's window starts it. */
  const open = async () => {
    const entry = await must("POST", `/apps/${appId}/token`, { view: "main", instance: "main" });
    token = entry.token;
    const page = await fetch(host.url + entry.entryUrl);
    assert.ok(page.ok, `the app's page: ${page.status}`);
    const html = await page.text();
    const win = new Window({ url: host.url + entry.entryUrl });
    windows.push(win);
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const shell = { postMessage() {} };
    const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch };
    new Function(...Object.keys(env), scripts[0])(...Object.values(env));
    new Function("window", "document", "__mb", scripts[1])(win, win.document, win.__mb);
    win.dispatchEvent(new win.MessageEvent("message", { source: shell, data: { mini: 1, type: "init", hostUrl: host.url, token, theme: "light", context: { workspace: host.workspaceId } } }));
    const text = (id) => win.document.getElementById(id)?.textContent ?? "";
    return { win, text };
  };

  let view;
  await check("opened, it shows the real note, task and files, and a private event as busy, with no further question", async () => {
    view = await open();
    const ids = ["notes", "tasks", "events", "files", "cells"];
    await until("the lists", () => ids.every(view.text));
    assert.ok(view.text("tasks").split("|").includes("Book the taxi, To do"), view.text("tasks")); // a new board has starter tasks too
    assert.deepEqual(ids.filter((id) => id !== "tasks").map(view.text), ["Packing for Goa", "10:30 A private event", "Budget.csv", "what=cost|Taxi=900"]);
    const waiting = (await must("GET", "/requests")); // questions for the person
    assert.equal(JSON.stringify(waiting).includes(appId), false, JSON.stringify(waiting).slice(0, 400));
  });

  await check("Refresh shows a new note, and an app that is gone fails in words, the others standing", async () => {
    await act("notes.create.v1", { text: "Ask about late checkout" });
    await must("DELETE", "/apps/dev.mini.teamboard");
    view.win.document.getElementById("refresh").click();
    await until("the new note", () => view.text("notes").includes("Ask about late checkout"));
    await until("the tasks' empty state", () => /^No tasks\. \S/.test(view.text("tasks")));
    assert.equal(view.text("files"), "Budget.csv");
    console.log(`       a read of an app that is gone says: ${view.text("tasks").slice("No tasks. ".length)}`);
  });

  await check("Schedule's own setting is what lets an app read a private event's words", async () => {
    const settings = await must("GET", "/apps/dev.mini.schedule/settings");
    await must("PUT", "/apps/dev.mini.schedule/settings", { ...(settings.values ?? settings), chatReadsPrivate: true });
    view.win.document.getElementById("refresh").click();
    await until("the event's title", () => view.text("events") === "10:30 Call the hotel");
  });

  await check("the host itself refuses it anything else: a write, and a read its manifest does not name", async () => {
    for (const [action, input] of [["notes.create.v1", { title: "No", text: "No" }], ["notes.search.v1", { query: "Goa" }]]) {
      const r = await call("POST", "/actions/invoke", { action, input, waitMs: 2000 }, token);
      assert.equal(r.status, 403, `${action}: ${r.status} ${JSON.stringify(r.json)}`);
      assert.equal(r.json.error?.detail?.reason, "action_not_declared", JSON.stringify(r.json));
    }
    assert.equal((await act("notes.list.v1", {})).notes.length, 2);
  });
} finally {
  for (const w of windows) await w.happyDOM.close();
  await host.close();
  rmSync(tmp, { recursive: true, force: true });
}
done();
