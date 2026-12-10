#!/usr/bin/env node
// node tools/e2e/independent-experiments.e2e.mjs --binary target/debug/mini [--packages-dir packages] [--reader] [--evidence proof.json]
// Use an already built Mini with its embedded shell and catalog. Nothing here builds Mini or any bundled app.
// The only model is a loopback fixture. The shell, Portal, workers, storage and package lifecycle are real.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { accessSync, constants, cpSync, createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { packExperiment } from "../pack-experiment.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const option = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return;
  assert.ok(process.argv[i + 1] && !process.argv[i + 1].startsWith("--"), `Missing value for --${name}`);
  return process.argv[i + 1];
};
const supplied = option("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(supplied, "Pass --binary pointing to a prebuilt Mini with its shell and bundled apps.");
const binary = resolve(supplied);
const packages = resolve(option("packages-dir") ?? join(root, "packages"));
const evidence = option("evidence");
const reader = process.argv.includes("--reader");
const bundled = ["dev.mini.agent", "dev.mini.browser", "dev.mini.dashboard"];
const archive = (id) => join(packages, `${id}.minipkg`);
accessSync(binary, constants.X_OK);
for (const id of bundled) accessSync(archive(id), constants.R_OK);
const { startRealHost } = await import("./lib.mjs");
const experiments = ["agent-run-summary", "moving-day", ...(reader ? ["reader-quote"] : [])].map((folder) => {
  const dir = join(root, "experiments", folder);
  const { id, name, version } = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  return { dir, id, name, version, next: version.replace(/\d+$/, (patch) => String(Number(patch) + 1)) };
});
const [summary, moving] = experiments;
const widget = { app: summary.id, widget: "summary" };
const scratch = mkdtempSync(join(tmpdir(), "mini-independent-"));
process.env.MINI_HOME = scratch;
process.env.MINI_KEYSTORE = "keyfile";
delete process.env.MINI_DEV_UI;
let host, portal, model, browser;

async function digest(file) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}

// These tests use only local fixtures. Block requests to any external site,
// including background loads from a future change to the shell.
function localEndpoint(url) {
  const { protocol, hostname } = new URL(url);
  return (protocol === "http:" || protocol === "ws:") && hostname === "127.0.0.1";
}

async function request(base, token, method, path, body, expected = 200) {
  assert.ok(localEndpoint(base + path), "This test only uses its loopback services");
  const upload = body instanceof FormData;
  const response = await fetch(base + path, {
    method, redirect: "error", signal: AbortSignal.timeout(45000),
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(!upload && { "content-type": "application/json" }) },
    body: upload ? body : JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, expected, `${method} ${path}: HTTP ${response.status}, ${result.error?.message ?? "unexpected response"}`);
  return result;
}
const api = (method, path, body, status) => request(`${host.url}/api/v1`, host.shellToken, method, path, body, status);
const get = (path) => api("GET", path);
const post = (path, body = {}, status) => api("POST", path, body, status);
async function invoke(action, input = {}) {
  const result = await post("/actions/invoke", { action, input, waitMs: 30000 });
  assert.equal(result.status, "ok", `${action}: ${result.error?.message ?? result.status}`);
  return result.output;
}

async function fingerprint() {
  const apps = await Promise.all(bundled.map(async (id) => {
    const [{ version, sha256, source, enabled, installedAt, scope, firstParty }, archiveHash] = await Promise.all([
      get(`/apps/${id}`), digest(archive(id)),
    ]);
    assert.equal(sha256, archiveHash, `${id} is different from the supplied prebuilt package`);
    assert.ok(firstParty && source === "local" && enabled && installedAt, `${id} must be installed from the bundled catalog`);
    return [id, { version, sha256, installedAt, scope }];
  }));
  const { version, shellBuild, role, dev } = await get("/status");
  return { mini: await digest(binary), version, shellBuild, role, dev, apps: Object.fromEntries(apps) };
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
async function stopPortal() {
  if (!portal || portal.exitCode !== null || portal.signalCode !== null) return;
  const gone = once(portal, "exit");
  portal.kill("SIGTERM");
  const timer = setTimeout(() => portal.kill("SIGKILL"), 10000);
  try { await gone; } finally { clearTimeout(timer); }
}
async function startPortal(address, firstStart) {
  portal = spawn(binary, ["portal", "--data", join(scratch, "portal"), "--listen", address]);
  let log = "", failure;
  portal.once("error", (e) => { failure = e; });
  for (const stream of [portal.stdout, portal.stderr]) stream.on("data", (part) => { log += part; });
  const deadline = Date.now() + 20000;
  for (;;) {
    if (failure) throw failure;
    assert.ok(portal.exitCode === null && Date.now() < deadline, "Could not start the scratch Portal");
    const code = /Setup code: ([\w-]+)/.exec(log)?.[1];
    if ((!firstStart || code) && await fetch(`http://${address}/portal/v1/catalog`).then((r) => r.status < 500, () => false)) return code;
    await delay(100);
  }
}
async function localPortal() {
  const probe = createServer();
  const address = `127.0.0.1:${await listen(probe)}`;
  await new Promise((done) => probe.close(done));
  const url = `http://${address}`;
  const base = `${url}/portal/v1`;
  const setupCode = await startPortal(address, true);
  const creds = { email: "pilot@example.test", password: randomUUID() };
  const { token } = await request(base, null, "POST", "/auth/register", { ...creds, name: "Pilot", setupCode });
  const { id } = await post("/accounts", { portalUrl: url, ...creds });
  assert.ok(token && id);
  return {
    id, source: `portal:${id}`,
    resume: () => startPortal(address, false),
    async publish(file) {
      const form = new FormData();
      form.set("file", new Blob([readFileSync(file)]), "experiment.minipkg");
      form.set("scopeKind", "user");
      await request(base, token, "POST", "/packages", form);
    },
  };
}

// Alter executable output as well as the version in the disposable update. This catches a stale worker or iframe.
async function release(store, experiment, update) {
  const { id, dir, version: initial, next } = experiment;
  const version = update ? next : initial;
  const file = join(scratch, `${id}-${version}.minipkg`);
  let source = dir;
  if (update) {
    source = join(scratch, id);
    cpSync(dir, source, { recursive: true });
    const replace = (name, before, after) => {
      const path = join(source, name);
      const text = readFileSync(path, "utf8");
      assert.ok(text.includes(before), `Update fixture no longer matches ${name}`);
      writeFileSync(path, text.replace(before, after));
    };
    if (experiment === summary) replace("worker.js", "Agent run summary", "Agent run summary updated");
    else if (experiment === moving) replace("ui/index.html", "<h1>Moving Day</h1>", "<h1>Moving Day updated</h1>");
    else replace("worker.js", "`> ", "`>> ");
  }
  const { sha256 } = packExperiment(source, file, update ? version : undefined);
  await store.publish(file);
  const entry = (await get("/catalog")).find((e) => e.packageId === id && e.source === store.source && e.version === version);
  assert.equal(entry?.sha256, sha256, `${id} ${version} missing or changed in the host catalog`);
  return { version, sha256 };
}

async function verifyInstalled(store, id, expected) {
  const app = await get(`/apps/${id}`);
  assert.equal(app.source, store.source);
  assert.equal(app.firstParty, false);
  assert.equal(app.enabled, true);
  assert.deepEqual({ version: app.version, sha256: app.sha256 }, expected);
  return app;
}
async function install(store, id, info) {
  const source = { kind: "catalog", from: store.id, packageId: id, ...info };
  await post("/apps/install", { source: { ...source, sha256: "00".repeat(32) } }, 409);
  let result = await post("/apps/install", { source });
  if (id === summary.id || id === moving.id) {
    assert.equal(result.status, "review");
    assert.deepEqual(result.review.capabilities.map((c) => c.id), ["actions.invoke"]);
    result = await post("/apps/install/confirm", { reviewId: result.review.id, grants: ["actions.invoke"] });
  }
  assert.equal(result.status, "installed");
  await verifyInstalled(store, id, info);
}
const updateRequest = (store, next) => ({ version: next.version, expectedSource: store.source, expectedSha256: next.sha256 });

// Try a future version before it is published. Then disconnect the actual Portal between discovery and download.
// In either case the exact previous installation must keep running, including in a fresh browser context.
async function testUnavailableUpdates(store, releases) {
  const failures = {};
  for (const { id, next } of experiments) {
    const { installedAt } = await verifyInstalled(store, id, releases[id].first);
    const missing = await post(`/apps/${id}/update`, { version: next }, 409);
    assert.equal(missing.error.detail.reason, "no_update");
    assert.equal((await verifyInstalled(store, id, releases[id].first)).installedAt, installedAt);
    failures[id] = { unpublished: missing.error.detail.reason, installedAt };
  }
  await exercise();
  for (const experiment of experiments) releases[experiment.id].next = await release(store, experiment, true);
  const { updates } = await get("/updates");
  for (const { id } of experiments) {
    const offer = updates.find((o) => o.appId === id);
    assert.equal(offer?.version, releases[id].next.version);
    assert.equal(offer?.sha256, releases[id].next.sha256);
  }
  await stopPortal();
  for (const { id } of experiments) {
    const { first, next } = releases[id];
    const unavailable = await post(`/apps/${id}/update`, updateRequest(store, next), 502);
    assert.equal(unavailable.error.detail.reason, "portal_catalog_unavailable");
    assert.equal((await verifyInstalled(store, id, first)).installedAt, failures[id].installedAt);
    failures[id].offline = unavailable.error.detail.reason;
  }
  await exercise();
  await store.resume();
  return failures;
}
async function upgrade(store, id, first, next) {
  const path = `/apps/${id}/update`;
  const update = updateRequest(store, next);
  const stale = await post(path, { ...update, expectedSha256: first.sha256 }, 409);
  assert.equal(stale.error.detail.reason, "update_offer_changed");
  await verifyInstalled(store, id, first);
  assert.equal((await post(path, update)).status, "updated");
  await verifyInstalled(store, id, next);
}

// Seed one real Agent run. Keep the model deterministic and independent of any external service or API key.
async function seedRun() {
  model = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] }));
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const reply = { id: "chatcmpl_1", model: body.model };
    const message = { role: "assistant", content: "The test is complete." };
    if (body.stream === false) {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ ...reply, object: "chat.completion", choices: [{ index: 0, message, finish_reason: "stop" }] }));
    }
    res.setHeader("content-type", "text/event-stream");
    for (const choice of [{ delta: message }, { delta: {}, finish_reason: "stop" }]) {
      res.write(`data: ${JSON.stringify({ ...reply, object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`);
    }
    res.end("data: [DONE]\n\n");
  });
  const baseUrl = `http://127.0.0.1:${await listen(model)}/v1`;
  await post("/models/providers", { id: "mock", kind: "openai_compatible", baseUrl, models: ["mock-agent-1"], default: true });
  const run = await invoke("agent.ask.v1", { prompt: "Report final status.", mode: "read" });
  assert.equal(run.status, "done", "Agent did not finish the fixture run");
}

async function openApp(page, name) {
  const frame = page.locator(`iframe[data-item][title="${name}"]:visible`).first();
  if (!(await frame.isVisible())) {
    const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
    if (await pinned.count()) await pinned.first().click();
    else {
      await page.getByRole("button", { name: /All apps/ }).first().click();
      await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click();
    }
  }
  await frame.waitFor();
  return frame.contentFrame();
}

async function inShell(check) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: "block" });
  try {
    await page.context().route("**/*", (route) => localEndpoint(route.request().url()) ? route.continue() : route.abort());
    await page.context().routeWebSocket("**/*", (socket) => {
      if (localEndpoint(socket.url())) socket.connectToServer();
      else void socket.close();
    });
    await page.goto(host.url);
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor();
    await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
    await check(page);
  } finally { await page.close(); }
}

// Only hosts with the new Labs UI have catalog navigation. Neither clicking Review nor Manage grants anything.
async function checkLabs(installed) {
  await inShell(async (page) => {
    const nav = page.locator(".set-layout nav:visible").first();
    if (!(await nav.isVisible())) await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await nav.getByRole("button", { name: "Labs", exact: true }).click();
    const section = page.getByTestId("package-labs");
    const row = (id) => section.locator(`[data-setting="package-${id}"]`);
    for (const { id } of experiments) await row(id).waitFor();
    await row(summary.id).getByRole("button", { name: installed ? /Manage/ : /Review/ }).click();
    if (installed) {
      await page.getByRole("heading", { name: summary.name, exact: true }).waitFor();
      await page.getByRole("button", { name: "Uninstall", exact: true }).waitFor();
    } else {
      const details = page.getByRole("dialog", { name: summary.name, exact: true });
      await details.getByRole("button", { name: "Install", exact: true }).waitFor();
    }
  });
  assert.equal((await get("/apps")).some((a) => a.id === summary.id), installed);
}

const bookmarks = () => invoke("browser.bookmarks.list.v1");
const readWidget = () => post("/widgets/read", { ...widget, force: true });
const hasWidget = async () => (await get("/widgets")).widgets.some((w) => w.appId === summary.id && w.id === widget.widget);

async function movingDay(frame, updated) {
  await frame.getByRole("heading", { name: updated ? "Moving Day updated" : "Moving Day", exact: true }).waitFor();
  const before = await bookmarks();
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><H3>Examples</H3>
<DL><p>
<DT><A HREF="https://one.example.test/">One</A>
<DT><A HREF="https://two.example.test/">Two</A>
<DT><A HREF="https://keep.example.test/">Already saved</A>
</DL><p>
<DT><H3>Skip</H3>
<DL><p>
<DT><A HREF="https://skip.example.test/">Skip me</A>
</DL><p>
</DL><p>`;
  await frame.locator("#file:enabled").setInputFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(html) });
  await frame.getByRole("checkbox", { name: /Skip/ }).uncheck();
  const status = (hasText) => frame.locator("#status").filter({ hasText }).waitFor();
  await frame.locator("#preview").click();
  await status(/2 new bookmarks/i);
  assert.deepEqual(await bookmarks(), before, "Preview wrote to Browser");
  await frame.locator("#import").click();
  await status(/Imported 2/i);
  const imported = await bookmarks();
  assert.equal(imported.bookmarks.length, before.bookmarks.length + 2);
  assert.deepEqual(imported.bookmarks.filter((b) => b.folder === "Examples").map((b) => b.url).sort(),
    ["https://one.example.test/", "https://two.example.test/"]);
  await frame.locator("#undo").click();
  await status(/Removed 2/i);
  assert.deepEqual(await bookmarks(), before, "Undo must restore folders and preserve existing bookmarks");
}

async function exercise(updated = false) {
  assert.ok(await hasWidget());
  const { runs } = await invoke("agent.runs.list.v1", { limit: 20 });
  const finished = runs.filter((r) => r.status === "done").length;
  assert.ok(finished > 0);
  const state = await readWidget();
  assert.equal(state.status, "ok", state.error?.message);
  assert.equal(state.data.kind, "list");
  assert.equal(state.data.title, updated ? "Agent run summary updated" : "Agent run summary");
  assert.equal(state.data.items.find((item) => item.title === "Finished")?.badge, String(finished));

  await inShell(async (page) => {
    const dashboard = await openApp(page, "Dashboard");
    const tile = dashboard.locator(".grid section[data-id]").filter({ hasText: /Agent run summary/i });
    await tile.getByText("Finished", { exact: true }).first().waitFor();
    await movingDay(await openApp(page, "Moving Day"), updated);
  });
  if (reader) await checkReader(true, updated);
}

// Use Browser's own app identity. The shell has no right to invoke this point as Browser.
async function checkReader(enabled, updated = false) {
  const { token } = await post("/apps/dev.mini.browser/token");
  const point = "browser.reader.actions";
  const id = "com.example.reader-quote/quote";
  const base = `${host.url}/api/v1`;
  const contributions = await request(base, token, "GET", `/extensions?point=${point}`);
  assert.equal(contributions.some((c) => c.id === id && c.calls.includes("call")), enabled);
  const body = { point, id, call: "call", input: { text: "First\nSecond" } };
  const result = await request(base, token, "POST", "/extensions/call", body, enabled ? 200 : 404);
  if (enabled) assert.equal(result.output.text, updated ? ">> First\n>> Second" : "> First\n> Second");
}

async function verifyUnavailable(disabled) {
  assert.ok(!(await hasWidget()));
  const state = await readWidget();
  assert.equal(state.status, "off");
  assert.equal(state.reason, disabled ? "disabled" : "not_installed");
  await post("/views/open", { appId: moving.id, viewId: "main", slot: "pane" }, disabled ? 403 : 404);
  if (reader) await checkReader(false);
}

async function main() {
  host = await startRealHost(binary, packages);
  const originalSession = host.shellToken;
  for (const packageId of bundled) {
    const install = await post("/apps/install", { source: { kind: "catalog", from: "local", packageId }, trustFirstParty: true });
    assert.equal(install.status, "installed");
  }
  const initialCatalog = await get("/catalog");
  for (const { id } of experiments) assert.ok(!initialCatalog.some((e) => e.packageId === id), `${id} is already bundled`);
  const before = await fingerprint();
  await verifyUnavailable(false);
  console.log("Verified clean Mini and prebuilt bundled apps");
  await seedRun();
  await invoke("browser.bookmark.add.v1", { url: "https://keep.example.test/", title: "Keep" });
  const originalBookmarks = await bookmarks();
  assert.ok(originalBookmarks.bookmarks.some((b) => b.title === "Keep"));

  const store = await localPortal();
  const releases = {};
  for (const experiment of experiments) releases[experiment.id] = { first: await release(store, experiment, false) };
  browser = await chromium.launch({
    executablePath: chromePath(),
    args: ["--disable-background-networking", "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  if (reader) await checkLabs(false);
  for (const { id } of experiments) await install(store, id, releases[id].first);
  if (reader) await checkLabs(true);
  assert.equal((await invoke("dashboard.tile.add.v1", { kind: "widget", ...widget, size: "m" })).queued, true);
  await exercise();
  console.log("Published, installed and exercised", Object.keys(releases).join(", "));

  const unavailableUpdates = await testUnavailableUpdates(store, releases);
  console.log("Verified original versions still operate before publication and while the update Portal is offline");
  for (const { id } of experiments) await upgrade(store, id, releases[id].first, releases[id].next);
  await exercise(true);
  const upgraded = await fingerprint();
  assert.deepEqual(upgraded, before);
  console.log("Verified live update and unchanged host and bundled apps");

  for (const { id } of experiments) {
    const { first, next } = releases[id];
    const { scope, sha256, installedAt } = await verifyInstalled(store, id, next);
    const rollback = await post(`/apps/${id}/started`, { scope, sha256, installedAt, ok: false, error: "Simulated startup failure" });
    assert.equal(rollback.rolledBack, true);
    assert.equal(rollback.version, first.version);
    await verifyInstalled(store, id, first);
  }
  await exercise();
  for (const { id } of experiments) assert.equal((await post(`/apps/${id}/disable`)).enabled, false);
  await verifyUnavailable(true);
  for (const { id } of experiments) assert.equal((await post(`/apps/${id}/enable`)).enabled, true);
  await exercise();
  assert.ok(host.shellToken === originalSession, "Mini restarted during the live check");
  console.log("Verified rollback on simulated failure, disable and re-enable without a restart");

  await stopPortal();
  await host.restart();
  for (const { id } of experiments) await verifyInstalled(store, id, releases[id].first);
  await exercise();
  for (const { id } of experiments) assert.equal((await api("DELETE", `/apps/${id}?purge=1`)).removed, id);
  await verifyUnavailable(false);
  assert.deepEqual(await bookmarks(), originalBookmarks);
  const after = await fingerprint();
  assert.deepEqual(after, before);
  const proof = {
    platform: process.platform, browser: browser.version(), before, releases, unavailableUpdates, upgraded, after,
    labsCatalogChecked: reader, updatesRanWithoutRestart: true, simulatedStartupFailure: true,
    disabledAndEnabled: true, portalOfflineRestart: true, removed: true,
  };
  if (evidence) writeFileSync(evidence, `${JSON.stringify(proof, null, 2)}\n`);
  console.log("Verified Portal-offline restart, uninstall and unchanged SHA-256 values", JSON.stringify(after));
}

try { await main(); }
finally {
  model?.close();
  try { await Promise.all([browser?.close(), host?.close(), stopPortal()]); }
  finally { rmSync(scratch, { force: true, recursive: true }); }
}
