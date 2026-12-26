// The person chooses what an app made in Builder reads (docs/design/builder-app-sources.md), on the real host with no browser: the
// app is packaged by Builder's own modules and installed, its page runs in happy-dom with the token Mini gives a view, and the
// choices are made in its own panel over real notes, tasks and files. Its job runs in Mini's own worker and keeps to the same choice.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder-sources.api.e2e.mjs      (needs packed apps; about 10 s)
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

const tmp = mkdtempSync(join(tmpdir(), "mini-sources-"));
const { build } = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
const built = await build({
  stdin: {
    contents: `export { draftOf } from "./core/blueprints"; export { installPackage } from "./core/package"; export { onSourcesPackaging } from "./core/app/sourcesSwitch";`,
    resolveDir: join(root, "apps/builder/src"), loader: "ts",
  },
  // `?raw` and `?inline` imports are Vite's; the loader below reads the file as text.
  plugins: [{ name: "raw", setup: (b) => {
    b.onResolve({ filter: /\?(?:raw|inline)$/ }, async (a) => ({ path: (await b.resolve(a.path.replace(/\?.*$/, ""), { kind: "import-statement", resolveDir: a.resolveDir })).path, namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, async (a) => ({ contents: await (await import("node:fs/promises")).readFile(a.path, "utf8"), loader: "text" }));
  } }],
  // Smaller names, as in Builder itself: the parts of the runtime that go into a page as text must not depend on their own.
  bundle: true, minify: true, format: "esm", platform: "node", write: false, logLevel: "error",
});
writeFileSync(join(tmp, "builder.mjs"), built.outputFiles[0].text);
const { draftOf, installPackage, onSourcesPackaging } = await import(pathToFileURL(join(tmp, "builder.mjs")).href);
const { Window } = await import(pathToFileURL(createRequire(join(root, "apps/builder/package.json")).resolve("happy-dom")).href);

const APP = "com.example.myday", JOB = `${APP}.job-sum.v1`;
// Each part shows what one read gives, and asks for more than a careful app would.
const PARTS = {
  notes: `(await mini.use("notes.list.v1", { total: true })).notes.map((n) => n.title)`,
  found: `(await mini.use("notes.search.v1", { query: "salary" })).notes.map((n) => n.title)`,
  todos: `(await mini.use("notes.todos.open.v1", {})).text.split("\\n").filter((l) => l.startsWith("- "))`,
  tasks: `(await mini.use("teamboard.tasks.list.v1", { limit: 500 })).tasks.map((t) => t.title)`,
  columns: `(await mini.use("teamboard.tasks.list.v1", {})).board.columns.map((c) => c.name)`,
  report: `[JSON.stringify((await mini.use("teamboard.report.v1", {})).counts)]`,
  files: `(await mini.use("files.list.v1", {})).entries.map((f) => f.path)`,
  outside: `[(await mini.use("files.read.v1", { path: "Pay/Salary.txt" })).preview.content]`,
  inside: `[(await mini.use("files.read.v1", { path: "Trip/Budget.csv" })).path]`,
  hits: `(await mini.use("files.search.v1", { query: "900" })).results.map((r) => r.path)`,
};
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>My day</title></head><body><main class="page">${Object.keys(PARTS).map((id) => `<p id="${id}"></p>`).join("")}</main>
<script type="text/mini-job" id="sum" data-title="Sum up" data-daily="08:30">
const say = async (read) => { try { return await read(); } catch (e) { return e.message; } };
const notes = await say(async () => (await mini.use("notes.list.v1", {})).notes.length + " notes");
const files = await say(async () => (await mini.use("files.list.v1", {})).entries.map((f) => f.path).join(","));
return notes + " | " + files;
</script>
<script>
function part(id, read) { const p = document.getElementById(id); read().then((l) => { p.textContent = l.join("|") || "nothing"; }, (e) => { p.textContent = "No: " + e.message; }); }
${Object.entries(PARTS).map(([id, read]) => `part("${id}", async () => ${read});`).join("\n")}
</script></body></html>`;

const host = await startRealHost(binary);
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
};
const must = async (...a) => { const r = await call(...a); assert.ok(r.ok, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const act = async (action, input) => { const r = await must("POST", "/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const until = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) { const v = await fn(); if (v) return v; } throw new Error(`timed out waiting for ${what}`); };

let win;
/** The installed page as the host serves it, started the way Mini's window starts it. */
const open = async () => {
  await win?.happyDOM.close();
  const entry = await must("POST", `/apps/${APP}/token`, { view: "main", instance: "main" });
  const page = await fetch(host.url + entry.entryUrl);
  assert.ok(page.ok, `the app's page: ${page.status}`);
  const html = await page.text();
  win = new Window({ url: host.url + entry.entryUrl });
  let again = 0;
  Object.defineProperty(win.location, "reload", { value: () => { again++; } });
  // The job's own block has a type no browser runs; it is there again as a script of the page.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
  const shell = { postMessage() {} };
  const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch };
  new Function(...Object.keys(env), scripts[0])(...Object.values(env));
  for (const s of scripts.slice(1)) new Function("window", "document", "__mb", "__mbJob", s)(win, win.document, win.__mb, win.__mbJob);
  win.dispatchEvent(new win.MessageEvent("message", { source: shell, data: { mini: 1, type: "init", hostUrl: host.url, token: entry.token, theme: "light", context: { workspace: host.workspaceId } } }));
  const panel = () => win.document.querySelector("[data-mini-sources]");
  const all = (q) => [...(panel()?.querySelectorAll(q) ?? [])];
  /** What the parts of the app show, once each has its answer. */
  const shown = async () => {
    const text = () => Object.fromEntries(Object.keys(PARTS).map((id) => [id, win.document.getElementById(id).textContent]));
    await until("the app's parts", () => Object.values(text()).every(Boolean));
    return text();
  };
  const press = async (name) => {
    const b = await until(`the button ${name}`, () => all("button").find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name));
    const e = new win.MouseEvent("click", { bubbles: true });
    Object.defineProperty(e, "isTrusted", { value: true });
    b.dispatchEvent(e);
  };
  const choose = (label) => {
    const input = all("label").find((l) => l.textContent === label)?.querySelector("input");
    assert.ok(input, `no choice "${label}": ${all("label").map((l) => l.textContent).join(" | ")}`);
    input.checked = true;
    input.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  return { shown, press, choose, all, says: () => panel()?.textContent ?? "", loadedAgain: () => until("the app to load again", () => again > 0) };
};

try {
  for (const id of ["notes", "teamboard", "files"]) await host.install(`dev.mini.${id}`);
  await act("notes.create.v1", { text: "Packing for Goa\n- [ ] charger", pinned: true });
  await act("notes.create.v1", { text: "Salary talk\n- [ ] ask for 900 more" });
  await act("teamboard.task.create.v1", { title: "Book the taxi", column: "To do" });
  await act("teamboard.task.create.v1", { title: "Ask about salary", column: "Doing" });
  for (const [dir, file, text] of [["Trip", "Budget.csv", "what,cost\nTaxi,900\n"], ["Pay", "Salary.txt", "900"]]) {
    mkdirSync(join(host.workspace, dir));
    writeFileSync(join(host.workspace, dir, file), text);
  }

  const install = async (offer, version) => {
    onSourcesPackaging(() => ({ offer }));
    const path = join(tmp, `my-day-${version}.minipkg`);
    writeFileSync(path, installPackage({ ...draftOf("focus"), id: APP, name: "My day", version, surfaces: ["main"], app: { html: HTML, header: { name: "My day", description: "One page.", icon: "calendar", permissions: [] }, turns: [], head: -1, snapshots: {} } }));
    const r = await must("POST", "/apps/install", { source: { kind: "file", path } });
    if (r.status === "review") await must("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    return r;
  };
  let app, before;

  await check("with nothing chosen the app reads everything, and the panel says so", async () => {
    await install(true, "1.0.0");
    app = await open();
    before = await app.shown();
    assert.deepEqual([before.notes, before.found, before.files, before.outside], ["Packing for Goa|Salary talk", "Salary talk", "Pay|Trip", "900"]);
    assert.ok(before.tasks.includes("Ask about salary") && before.tasks.includes("Book the taxi"), before.tasks);
    await until("the panel", () => app.says().includes("All your notes."));
    assert.deepEqual(app.all("li button").map((b) => b.getAttribute("aria-label")), ["Change: Notes", "Change: Files", "Change: Board"]);
  });

  await check("pinned notes only: the list, the search and the to-dos hold nothing of the others", async () => {
    await app.press("Change: Notes");
    app.choose("Pinned notes only");
    await app.press("Save");
    await app.loadedAgain();
    app = await open();
    const now = await app.shown();
    assert.deepEqual([now.notes, now.found, now.todos], ["Packing for Goa", "nothing", "- charger"]);
    assert.equal(now.files, before.files);
  });

  await check("one column of the board, picked from its real columns", async () => {
    await app.press("Change: Board");
    // Every task on a board of one's own is one's own: that is no choice there.
    await until("the choices of a personal board", () => !app.says().includes("Only your tasks"));
    app.choose("One column");
    const select = await until("the columns", () => app.all("select")[0]);
    assert.deepEqual([...select.options].map((o) => o.textContent), before.columns.split("|"));
    select.selectedIndex = [...select.options].findIndex((o) => o.textContent === "To do");
    select.dispatchEvent(new win.Event("change"));
    await app.press("Save");
    await app.loadedAgain();
    app = await open();
    const now = await app.shown();
    assert.ok(now.tasks.includes("Book the taxi") && !now.tasks.includes("salary"), now.tasks);
    assert.equal(now.columns, "To do");
    assert.equal(now.report, "No: You chose what this app reads from Board, and this is not part of it.");
    await until("what it goes without", () => /This app then goes without: Report\./.test(app.says()));
  });

  await check("one folder, found by opening it, and no way out of it", async () => {
    await app.press("Change: Files");
    app.choose("One folder");
    await app.press("Trip");
    await until("the folder", () => app.says().includes("No folders in here."));
    await app.press("Save");
    await app.loadedAgain();
    app = await open();
    const now = await app.shown();
    assert.deepEqual([now.files, now.inside, now.hits], ["Trip/Budget.csv", "Trip/Budget.csv", "Trip/Budget.csv"]);
    assert.equal(now.outside, "No: You chose what this app reads from Files, and this is not part of it.");
  });

  await check("the app's job, in Mini's own worker, keeps to the same choices", async () => {
    assert.deepEqual(await act(JOB, {}), { ok: true, text: "1 notes | Trip/Budget.csv" });
  });

  await check("a word or a tag, in any letters, and a choice nobody can read, in the worker", async () => {
    const token = (await must("POST", `/apps/${APP}/token`, {})).token;
    const set = (ns, value) => must("POST", "/cap/storage.kv/set", { key: `mb:reads:${ns}`, value }, token);
    await act("notes.create.v1", { text: "Façade\npaint it #Été" });
    for (const [word, n] of [["#été", 1], ["#ét", 0], ["PACKING", 1], ["a", 3]]) {
      await set("notes", { how: "word", word });
      assert.match((await act(JOB, {})).text, new RegExp(`^${n} notes`), word);
    }
    await set("notes", { how: "from a later version" });
    assert.match((await act(JOB, {})).text, /^Mini could not read what you chose for Notes, so nothing was read from it\./);
    await set("notes", { how: "pinned" });
  });

  await check("off, and an update made with the switch off: the choices stand, and the panel with them", async () => {
    app = await open();
    await app.press("Change: Notes");
    app.choose("Don't use Notes");
    await app.press("Save");
    await app.loadedAgain();
    await install(false, "1.1.0");
    app = await open();
    const now = await app.shown();
    for (const id of ["notes", "found", "todos"]) assert.equal(now[id], "No: Notes is switched off for this app.");
    assert.equal(now.files, "Trip/Budget.csv");
    assert.equal((await act(JOB, {})).text, "Notes is switched off for this app. | Trip/Budget.csv");
    await app.press("Turn on: Notes");
    await app.loadedAgain();
    app = await open();
    assert.equal((await app.shown()).notes, "Packing for Goa");
  });
} finally {
  await win?.happyDOM.close();
  await host.close();
  rmSync(tmp, { recursive: true, force: true });
}
done();
