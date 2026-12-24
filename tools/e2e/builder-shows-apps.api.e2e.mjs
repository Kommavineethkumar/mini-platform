// An app made in Builder that shows other apps' things, keeps them up to date (`mini.watch`) and opens one where it lives (`mini.show`), on
// the real host with no browser (docs/design/builder-app-opens.md, builder-cross-app-data.md): Builder's own modules make the app, the real
// install review takes it, and its installed page runs in happy-dom with the token Mini gives a view. This script stands in for the window:
// it carries the page's hand-off to the host as the shell does. The shell's own half, that one press opens it beside the app with no
// question, is held by ui/shell/src/frame/intentChooser.madeAppShows.ui.test.ts.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder-shows-apps.api.e2e.mjs      (needs packed apps; about 15 s)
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

const tmp = mkdtempSync(join(tmpdir(), "mini-shows-"));
const { build } = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
const built = await build({
  stdin: {
    contents: `export { readCatalog, usesSentence } from "./core/app/crossApp"; export { runTurn } from "./core/app/engine"; export { draftOf } from "./core/blueprints"; export { installPackage } from "./core/package";`,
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
const { readCatalog, usesSentence, runTurn, draftOf, installPackage } = await import(pathToFileURL(join(tmp, "builder.mjs")).href);
const { Window } = await import(pathToFileURL(createRequire(join(root, "apps/builder/package.json")).resolve("happy-dom")).href);

const READS = ["notes.list.v1", "teamboard.tasks.list.v1", "schedule.events.list.v1", "files.list.v1"];
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>My Desk</title></head>
<body><main class="page"><p id="says" role="status"></p>
<ul id="notes"></ul><ul id="tasks"></ul><ul id="events"></ul><ul id="files"></ul></main>
<script>
function rows(id, kind, things) {
  document.getElementById(id).replaceChildren(...things.map(function (t) {
    const b = document.createElement("button");
    b.textContent = t.name;
    b.addEventListener("click", async function () { document.getElementById("says").textContent = (await mini.show(kind, t.key)) || "Opened."; });
    return b;
  }));
}
function keep(id, kind, read) {
  return function (answer, problem) { if (answer) rows(id, kind, read(answer)); if (problem) document.getElementById(id).textContent = "Nothing here yet. " + problem; };
}
mini.watch("notes.list.v1", { limit: 5 }, keep("notes", "note", function (a) { return a.notes.map(function (n) { return { name: n.title, key: n.id }; }); }));
mini.watch("teamboard.tasks.list.v1", {}, keep("tasks", "task", function (a) { return a.tasks.map(function (t) { return { name: t.title, key: t.id }; }); }));
mini.watch("schedule.events.list.v1", {}, keep("events", "event", function (a) { return a.events.map(function (e) { return { name: e.title, key: e.id + "@" + e.day }; }); }));
mini.watch("files.list.v1", { path: "Trip" }, keep("files", "file", function (a) { return a.entries.map(function (f) { return { name: f.name, key: f.path }; }); }));
</script></body></html>`;
const ASK = "My notes, my tasks, my meetings and the files in the Trip folder on one page. I press one to open it.";

const host = await startRealHost(binary);
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
};
const must = async (...a) => { const r = await call(...a); assert.ok(r.ok, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const act = async (action, input) => { const r = await must("POST", "/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const until = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; } throw new Error(`timed out waiting for ${what}`); };


let win, socket, page;
const events = [];
try {
  for (const id of ["builder", "notes", "teamboard", "schedule", "files"]) await host.install(`dev.mini.${id}`);
  const noteId = await act("notes.create.v1", { text: "Packing for Goa\nSunscreen, charger" }).then((o) => o.id);
  const taskId = await act("teamboard.task.create.v1", { title: "Book the taxi", column: "To do" }).then((o) => o.task.id);
  mkdirSync(join(host.workspace, "Trip"));
  writeFileSync(join(host.workspace, "Trip", "Budget.csv"), "what,cost\nTaxi,900\n");
  // Schedule makes events in its own view, so one is put where that view keeps it, with Schedule's own token.
  const schedule = (await must("POST", "/apps/dev.mini.schedule/token", {})).token;
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(10, 30, 0, 0);
  const day = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  const value = { title: "Call the hotel", kind: "meeting", start: start.getTime(), end: start.getTime() + 1_800_000, host: { id: "me", name: "Me" }, attendees: [] };
  await must("POST", "/cap/storage.kv/set", { key: "collab/v1/p/schedule/e/e1", value: { value, seq: 1 } }, schedule);

  socket = new WebSocket(`${host.url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(host.shellToken)}`);
  socket.addEventListener("message", (m) => { const e = JSON.parse(m.data); if (e.type === "view.open") events.push(e); });
  await new Promise((ok, no) => { socket.addEventListener("open", ok); socket.addEventListener("error", no); });

  let draft, token;
  await check("Builder makes it with the switch on: the person is asked what it may read, and opening needs no permission", async () => {
    const own = (await must("POST", "/apps/dev.mini.builder/token", {})).token;
    const listed = await must("GET", "/actions?context=current", undefined, own);
    const catalog = readCatalog((listed.actions ?? listed).map((a) => ({ ...a, appName: a.appName ?? a.appId })));
    const seen = [], asked = [];
    const model = async function* (messages) {
      seen.push(messages.map((m) => m.content).join("\n"));
      yield { type: "text", text: seen.length === 1 ? `APP: My Desk.\nMINI: mini.watch of ${READS.join(", ")}; mini.show.\n${"DONE WHEN: the lists show. ".repeat(5)}` : `@@APP\n{"name":"My Desk","description":"One page.","icon":"calendar","permissions":[]}\n@@END\n${HTML}` };
      yield { type: "done" };
    };
    const result = await runTurn({ draft: draftOf("focus"), ask: ASK, model, plan: true, shows: true, actions: catalog, signal: new AbortController().signal, emit: () => {}, approveUses: async (added) => { asked.push(usesSentence(added)); return true; } });
    assert.ok(result.committed, JSON.stringify(result.problems));
    for (const said of seen) for (const call of ["mini.watch(", "mini.show("]) assert.ok(said.includes(call), `a model was not told of ${call}`);
    assert.deepEqual(asked, ['read "List notes" from Notes, "List team board tasks" from Board, "Read my schedule" from Schedule and "List workspace files" from Files']);
    draft = result.draft;
  });

  await check("Mini's review names those reads and no right to open other apps' views, and installs it", async () => {
    const path = join(tmp, "my-desk.minipkg");
    writeFileSync(path, installPackage(draft));
    const r = await must("POST", "/apps/install", { source: { kind: "file", path } });
    assert.equal(r.status, "review", JSON.stringify(r).slice(0, 300));
    assert.deepEqual(r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id), ["actions.invoke"], JSON.stringify(r.review.capabilities));
    const invoke = JSON.stringify(r.review.capabilities.find((c) => c.id === "actions.invoke"));
    for (const id of READS) assert.ok(invoke.includes(id), `the review does not name ${id}: ${invoke}`);
    await must("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: ["actions.invoke"] });
  });

  /** What the page asked Mini to open, and what the host said: as the shell takes it when one app takes it in a view (IntentChooser.tsx). */
  const handed = [];
  const carry = async (msg) => {
    const { handlers } = await must("GET", `/intents?intent=${msg.intent}&from=${draft.id}&context=current`);
    let result = { ok: false, handler: null, status: "none" };
    if (handlers.length === 1 && handlers[0].kind === "view") result = await must("POST", "/intents/deliver", { from: draft.id, intent: msg.intent, data: msg.data, handler: handlers[0].id });
    handed.push({ msg, handlers: handlers.map((h) => `${h.id} ${h.kind}`), result });
    page.hear({ type: "intent.result", re: msg.id, ...result });
  };
  const button = (name) => [...win.document.querySelectorAll("button")].find((b) => b.textContent === name);
  const press = async (name) => {
    const b = await until(`the row ${name}`, () => button(name));
    const e = new win.MouseEvent("click", { bubbles: true });
    Object.defineProperty(e, "isTrusted", { value: true });
    win.document.getElementById("says").textContent = "";
    b.dispatchEvent(e);
    return until("what the app says", () => win.document.getElementById("says").textContent);
  };
  const text = (id) => win.document.getElementById(id).textContent;

  await check("opened, it shows the real note, task, event and file", async () => {
    const entry = await must("POST", `/apps/${draft.id}/token`, { view: "main", instance: "main" });
    token = entry.token;
    const html = await (await fetch(host.url + entry.entryUrl)).text();
    win = new Window({ url: host.url + entry.entryUrl });
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const shell = { postMessage: (m) => { if (m.type === "intent.send") void carry(m); } };
    page = { hear: (data) => win.dispatchEvent(new win.MessageEvent("message", { source: shell, data: { mini: 1, ...data } })) };
    const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch };
    new Function(...Object.keys(env), scripts[0])(...Object.values(env));
    new Function("window", "document", "__mb", scripts[1])(win, win.document, win.__mb);
    page.hear({ type: "init", hostUrl: host.url, token, theme: "light", context: { workspace: host.workspaceId } });
    await until("the lists", () => ["Packing for Goa", "Book the taxi", "A private event", "Budget.csv"].every(button));
  });

  await check("a new note comes by itself when the person is back in the app, and not while the app is hidden", async () => {
    page.hear({ type: "visibility", visible: false });
    await act("notes.create.v1", { text: "Ask about late checkout" });
    await new Promise((r) => setTimeout(r, 6000));
    assert.equal(button("Ask about late checkout"), undefined);
    page.hear({ type: "visibility", visible: true });
    win.dispatchEvent(new win.Event("focus"));
    await until("the new note", () => button("Ask about late checkout"), 8000);
    assert.ok(button("Packing for Goa"));
  });

  await check("an event Schedule keeps private has no id to open; with its words shared, the row opens it", async () => {
    assert.equal(await press("A private event"), "This event cannot be opened from here.");
    assert.equal(handed.length, 0);
    const settings = await must("GET", "/apps/dev.mini.schedule/settings");
    await must("PUT", "/apps/dev.mini.schedule/settings", { ...(settings.values ?? settings), chatReadsPrivate: true });
    await until("the event's title", () => { win.dispatchEvent(new win.Event("focus")); return button("Call the hotel"); }, 8000);
  });

  await check("a press opens the very note, task, event and file, each in its own app, with nothing but its id", async () => {
    const want = [
      ["Packing for Goa", "show.note", "dev.mini.notes", { id: noteId }],
      ["Book the taxi", "show.task", "dev.mini.teamboard", { id: taskId }],
      ["Call the hotel", "show.event", "dev.mini.schedule", { id: `e1@${day}` }],
      ["Budget.csv", "show.file", "dev.mini.files", { path: "Trip/Budget.csv" }],
    ];
    for (const [name, intent, appId, data] of want) {
      assert.equal(await press(name), "Opened.", name);
      const { msg, handlers, result } = handed.at(-1);
      assert.deepEqual({ ...msg, id: "" }, { mini: 1, type: "intent.send", id: "", intent, data, arrive: "glow" });
      assert.deepEqual(handlers, [`${appId}/view:main view`]);
      assert.equal(result.status, "opened");
      const open = await until(`the ${intent} open`, () => events.find((e) => e.appId === appId));
      assert.deepEqual({ view: open.viewId, params: open.params }, { view: "main", params: { intent, data, from: draft.id } });
    }
    assert.equal(events.length, 4);
  });

  await check("it has no other way in: the host refuses it another app's view, and a script's own press opens nothing", async () => {
    const r = await call("POST", "/views/open", { appId: "dev.mini.notes", viewId: "main", params: { noteId } }, token);
    assert.equal(r.status, 403, `${r.status} ${JSON.stringify(r.json)}`);
    win.document.getElementById("says").textContent = "";
    button("Packing for Goa").click();
    await until("the refusal", () => text("says") === "Something is opened only when you press a button for it.");
    assert.equal(handed.length, 4);
    assert.equal(events.length, 4);
  });

  await check("an app that is gone is said in words, and so is a permission taken back, with the other lists standing", async () => {
    await must("DELETE", "/apps/dev.mini.teamboard");
    assert.equal(await press("Book the taxi"), "Board is not installed here, or it is turned off.");
    const grants = await must("GET", `/grants?app=${draft.id}`);
    const grant = (grants.grants ?? grants).find((g) => g.capability === "actions.invoke");
    assert.ok(grant, JSON.stringify(grants).slice(0, 300));
    await must("DELETE", `/grants/${grant.id}`);
    await new Promise((r) => setTimeout(r, 5000));
    win.dispatchEvent(new win.Event("focus"));
    await until("the refusal in words", () => /^Nothing here yet\. \S/.test(text("notes")), 8000);
    console.log(`       a read whose permission was taken back says: ${text("notes").slice("Nothing here yet. ".length)}`);
  });
} finally {
  socket?.close();
  await win?.happyDOM.close();
  await host.close();
  rmSync(tmp, { recursive: true, force: true });
}
done();
