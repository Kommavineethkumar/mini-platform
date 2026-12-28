// Two apps made in Builder that never heard of each other, on the real host, with no browser (docs/design/made-app-records.md): one keeps
// customers, the other looks for customers with `mini.records`. Builder's own modules make both, the real install review takes them, and
// their installed pages, as the host serves them, run in happy-dom with the token Mini gives a view.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/made-app-records.api.e2e.mjs      (about 10 s)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, done, startRealHost } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const at = process.argv.indexOf("--binary");
const binary = at > 0 ? process.argv[at + 1] : process.env.MINI_E2E_BINARY;
if (!binary) { console.log("This check needs the real host: MINI_E2E_BINARY=target/debug/mini"); process.exit(1); }

const tmp = mkdtempSync(join(tmpdir(), "mini-records-"));
const { build } = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
const built = await build({
  stdin: { contents: `export { draftOf } from "./core/blueprints"; export { withApp } from "./core/app/history"; export { installPackage } from "./core/package";`, resolveDir: join(root, "apps/builder/src"), loader: "ts" },
  // `?raw` and `?inline` imports are Vite's; the loader below reads the file as text.
  plugins: [{ name: "raw", setup: (b) => {
    b.onResolve({ filter: /\?(?:raw|inline)$/ }, async (a) => ({ path: (await b.resolve(a.path.replace(/\?.*$/, ""), { kind: "import-statement", resolveDir: a.resolveDir })).path, namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, async (a) => ({ contents: await (await import("node:fs/promises")).readFile(a.path, "utf8"), loader: "text" }));
  } }],
  bundle: true, format: "esm", platform: "node", write: false, logLevel: "error",
});
writeFileSync(join(tmp, "builder.mjs"), built.outputFiles[0].text);
const { draftOf, withApp, installPackage } = await import(pathToFileURL(join(tmp, "builder.mjs")).href);
const { Window } = await import(pathToFileURL(createRequire(join(root, "apps/builder/package.json")).resolve("happy-dom")).href);

const page = (title, script, tables = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${tables}</head><body><main class="page"><h1>${title}</h1><p id="says"></p><ul id="list"></ul><button id="go">Go</button></main><script>${script}</script></body></html>`;
const CLIENTS = page("Clients", `
  const clients = mini.table("clients");
  document.getElementById("go").addEventListener("click", function () { clients.add({ company: "Acme", city: "Rome", email: "a@example.org", notes: "Private" }); });
  clients.onChange(function () { document.getElementById("list").textContent = clients.all().map(function (r) { return r.company; }).join("|"); });`,
`<script type="application/json" data-mini-tables>{"clients":{"one":"client","many":"clients","title":"company","fields":{"company":"text!","city":"text","email":"email","notes":"long"}}}</script>`);
const VISITS = page("Visits", `
  const customers = mini.records("customers");
  customers.watch(function (rows, info) {
    document.getElementById("list").textContent = rows.map(function (r) { return r.name + ", " + r.values.city + ", " + Object.keys(r.values).join("+"); }).join("|");
    document.getElementById("says").textContent = info.state + ": " + info.says;
  });
  document.getElementById("go").addEventListener("click", function () { customers.choose(); });`);
const DESK = page("Front desk", `
  const customers = mini.records("customers");
  customers.watch(function (rows, info) { document.getElementById("list").textContent = info.state + ": " + (info.says || rows.map(function (r) { return r.name; }).join("|")); });
  document.getElementById("go").addEventListener("click", async function () {
    const says = document.getElementById("says");
    try { says.textContent = "added " + (await mini.change("local.clients.clients.add.v1", { company: "Birch" })).item.company; } catch (e) { says.textContent = e.message; }
  });`);
const made = (id, name, html) => ({ ...withApp(draftOf("focus"), { html, header: { name, description: `${name}.`, icon: "grid", permissions: [] } }), id, name, version: "1.0.0" });

const host = await startRealHost(binary);
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
};
const must = async (...a) => { const r = await call(...a); assert.ok(r.ok, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const until = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const v = await fn(); if (v) return v; } throw new Error(`timed out waiting for ${what}`); };

const windows = [];
/** Installs it as a person does, and answers what Mini's review said. */
const install = async (draft) => {
  const path = join(tmp, `${draft.id}.minipkg`);
  writeFileSync(path, installPackage(draft));
  const r = await must("POST", "/apps/install", { source: { kind: "file", path } });
  if (r.status === "installed") return null; // It asks for nothing, so there is nothing to review: what it offers is asked about when an app wants it.
  assert.equal(r.status, "review", JSON.stringify(r).slice(0, 300));
  await must("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return r.review;
};
/** The installed page as the host serves it, started the way Mini's window starts it, with the host's own news passed on to it. */
const open = async (appId) => {
  const entry = await must("POST", `/apps/${appId}/token`, { view: "main", instance: "main" });
  const served = await fetch(host.url + entry.entryUrl);
  assert.ok(served.ok, `the app's page: ${served.status}`);
  const html = await served.text();
  const win = new Window({ url: host.url + entry.entryUrl });
  windows.push(win);
  const scripts = [...html.matchAll(/<script\b(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  win.document.write(html.replace(/<script\b(?![^>]*type="application\/json")[^>]*>[\s\S]*?<\/script>/g, ""));
  const shell = { postMessage() {} };
  const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch, WebSocket, MutationObserver: win.MutationObserver };
  new Function(...Object.keys(env), scripts[0])(...Object.values(env));
  const started = new Function("window", "document", "__mb", `return ${scripts[1]}`)(win, win.document, win.__mb);
  win.dispatchEvent(new win.MessageEvent("message", { source: shell, data: { mini: 1, type: "init", hostUrl: host.url, token: entry.token, theme: "light", context: { workspace: host.workspaceId } } }));
  await started; // Nothing a person presses does anything until what the app kept is here.
  return { win, text: (id) => win.document.getElementById(id)?.textContent ?? "", press: () => win.document.getElementById("go").click() };
};
const question = () => until("the question", async () => (await must("GET", "/requests")).find((r) => r.capability === "shared.data.set" && r.status === "pending"));

try {
  let visits, clients;
  await check("Mini's review of the app that looks for customers says so, and it opens without a question while there are none", async () => {
    const review = await install(made("local.visits", "Visits", VISITS));
    assert.ok(JSON.stringify(review).includes("customer"), "the review does not name the kind");
    visits = await open("local.visits");
    await until("that there are none", () => visits.text("says") === "none: None of your apps keeps customers yet.");
    assert.deepEqual((await must("GET", "/requests")).filter((r) => r.status === "pending"), []);
  });

  await check("an app that keeps clients is found as one that keeps customers, and nothing is read before a yes", async () => {
    await install(made("local.clients", "Clients", CLIENTS));
    clients = await open("local.clients");
    clients.press();
    await until("the client", () => clients.text("list") === "Acme");
    visits = await open("local.visits");
    await until("the choice", () => visits.text("says") === "choose: Choose which app your customers come from.");
    assert.equal(visits.text("list"), "");
  });

  await check("one press and one yes later its records are there, without the personal and long fields", async () => {
    visits.press();
    const asked = await question();
    assert.match(asked.summary, /Visits wants to read “Clients” from Clients/);
    await must("POST", `/requests/${asked.id}/decide`, { decision: "allow_always" });
    await until("the customer", () => visits.text("list") === "Acme, Rome, company+city");
    assert.equal(visits.text("says"), "ready: ");
  });

  await check("opened again it shows them at once, with a customer added meanwhile", async () => {
    clients.press();
    await until("two", () => clients.text("list") === "Acme|Acme");
    const again = await open("local.visits");
    await until("both", () => again.text("list").split("|").length === 2);
    assert.deepEqual((await must("GET", "/requests")).filter((r) => r.status === "pending"), []);
  });

  await check("an app that changes another's records asks the first time, and not again", async () => {
    const review = await install(made("local.desk", "Front desk", DESK));
    assert.ok(JSON.stringify(review).includes("Add a client"), "the review does not name what it changes");
    const desk = await open("local.desk");
    const change = () => until("the question", async () => (await must("GET", "/requests")).find((r) => r.capability === "apps.records.change" && r.status === "pending"));
    desk.press();
    const asked = await change();
    assert.match(asked.summary, /Front desk wants to change “Clients” in Clients/);
    assert.equal(clients.text("list"), "Acme|Acme", "nothing changes before the yes");
    await must("POST", `/requests/${asked.id}/decide`, { decision: "allow_always" });
    await until("the client", () => desk.text("says") === "added Birch" && clients.text("list").split("|").length === 3);
    desk.press();
    await until("one more, unasked", () => clients.text("list").split("|").length === 4);
  });

  await check("the person's choice in Settings holds at once, and both apps say so", async () => {
    const pair = async () => (await must("GET", "/app-access?app=local.desk")).pairs[0];
    assert.equal((await pair()).kinds[0].can, "change");
    const desk = await open("local.desk");
    await must("POST", "/app-access", { app: "local.desk", other: "local.clients", kind: "clients", can: "look" });
    desk.press();
    await until("the no", () => /let Front desk (only )?(see|look)|only (see|look)|did not let|may only/i.test(desk.text("says")));
    assert.equal(clients.text("list").split("|").length, 4);
    await must("POST", "/apps/local.clients/disable", {});
    desk.press();
    await until("that it is off", () => /^Clients is turned off/.test(desk.text("says")));
    await must("POST", "/apps/local.clients/enable", {});
  });

  await check("when the other app is removed it says which one is missing", async () => {
    await must("DELETE", "/apps/local.clients");
    const after = await open("local.visits");
    await until("what is missing", () => /^gone: Visits uses Clients, which is not in your Mini/.test(after.text("says")));
    assert.equal(after.text("list"), "");
  });
} finally {
  for (const w of windows) await w.happyDOM.close();
  await host.close();
  rmSync(tmp, { recursive: true, force: true });
}
done();
