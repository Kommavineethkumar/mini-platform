// CUT-D AC-3. Linux headless Chrome with the real shell; not the macOS desktop window.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { shots, startRealHost } from "./lib.mjs";

const id = "com.pilot.update";
const name = "Update Pilot";
const v1 = "1.0.0", v2 = "2.0.0";
const app = "/api/v1/apps/" + id;
const update = app + "/update", started = app + "/started";
const arg = process.argv.indexOf("--binary");
assert.ok(arg > 0 && process.argv[arg + 1], "pass --binary PATH");
const binary = resolve(process.argv[arg + 1]);
assert.equal(process.env.MINI_KEYSTORE, "keyfile");
assert.ok(process.env.MINI_HOME && process.env.MINI_SHOTS, "provide a temporary MINI_HOME and MINI_SHOTS");
assert.equal(resolve(process.env.MINI_DEV_UI ?? ""), resolve("ui/shell/dist"));
const scratch = mkdtempSync(join(process.env.MINI_HOME, "ac3-"));
const proof = {
  header: "Linux headless Chrome with the real shell; not the macOS desktop window.",
  binary: { path: binary }, appId: id, requests: [], passed: false,
};
const proofPath = join(shots, "d-ac3-api-proof.json");
const secrets = new Set();
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const cli = args => execFileSync(binary, args, { encoding: "utf8" }).trim();
let host, portal, browser;

async function until(description, predicate) {
  const deadline = Date.now() + 15000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(description);
    await delay(100);
  }
}

// The fixture only speaks the documented iframe hello/init handshake. All host API reports come from AppFrame.
function pack(version) {
  const dir = join(scratch, version);
  mkdirSync(join(dir, "ui"), { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    schema: "mini.app/v1", id, name, version, description: "Shell update button fixture.",
    publisher: { id: "pilot", name: "Pilot" }, entry: { ui: "ui/index.html" },
    views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }], capabilities: [],
  }));
  writeFileSync(join(dir, "ui/index.html"), '<!doctype html><title>Update Pilot</title><body><script src="view.js"></script></body>');
  writeFileSync(join(dir, "ui/view.js"), `
    const hello = () => parent.postMessage({ mini: 1, type: "hello", doc: "pilotview" }, "*");
    const timer = setInterval(hello, 200);
    addEventListener("message", event => {
      if (event.source === parent && event.data?.type === "init") {
        clearInterval(timer);
        document.body.textContent = event.data.app.version;
      }
    });
    hello();
  `);
  const file = join(scratch, version + ".minipkg");
  cli(["app", "pack", dir, "--out", file]);
  return file;
}

async function api(base, method, path, body, token) {
  const form = body instanceof FormData;
  const response = await fetch(base + path, { method, headers: {
    ...(token && { authorization: "Bearer " + token }), ...(!form && { "content-type": "application/json" }),
  }, body: form ? body : JSON.stringify(body) });
  const data = await response.json();
  assert.ok(response.ok, method + " " + path + " returned " + response.status + " " + JSON.stringify(data.error));
  return data;
}

async function installAndOffer() {
  const first = pack(v1), second = pack(v2);
  portal = spawn(binary, ["portal", "--data", join(scratch, "portal"), "--listen", "127.0.0.1:0"], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "", spawnError;
  portal.on("error", e => { spawnError = e; });
  for (const stream of [portal.stdout, portal.stderr]) stream.on("data", chunk => { output += chunk; });
  const address = /Mini portal running at (http:\/\/127\.0\.0\.1:\d+)/;
  const setup = /Setup code: ([\w-]+)/;
  await until("local portal did not announce its address and setup code", () => {
    if (spawnError) throw spawnError;
    assert.equal(portal.exitCode, null, "local portal exited during setup");
    return address.test(output) && setup.test(output);
  });
  const url = address.exec(output)[1], base = url + "/portal/v1";
  const creds = { email: "pilot@example.test", password: randomUUID() };
  secrets.add(creds.password);
  await api(base, "POST", "/auth/register", { ...creds, name: "Pilot", setupCode: setup.exec(output)[1] });
  const { token } = await api(base, "POST", "/auth/login", creds);
  secrets.add(token);
  const publish = file => {
    const form = new FormData();
    form.set("file", new Blob([readFileSync(file)]), "pilot.minipkg");
    form.set("scopeKind", "user");
    return api(base, "POST", "/packages", form, token);
  };
  const call = (method, path, body) => api(host.url, method, "/api/v1" + path, body, host.shellToken);
  const account = await call("POST", "/accounts", { portalUrl: url, ...creds });
  await publish(first);
  let result = await call("POST", "/apps/install", { source: {
    kind: "catalog", from: account.id, packageId: id, version: v1, sha256: hash(first),
  } });
  if (result.status === "review") result = await call("POST", "/apps/install/confirm", { reviewId: result.review.id, grants: [] });
  assert.equal(result.app?.version, v1);
  await publish(second);
  const offers = await call("GET", "/updates?context=current");
  proof.offer = offers.updates.find(o => o.appId === id && o.version === v2);
  assert.ok(proof.offer, "host did not offer v2");
}

function observe(page) {
  const rows = new Map(), reads = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin !== host.url || ![update, started].includes(url.pathname) || request.method() !== "POST") return;
    if (request.serviceWorker() || request.frame() !== page.mainFrame()) return;
    const row = { source: "shell main frame", method: request.method(), path: url.pathname,
      requestBody: request.postDataJSON(), status: null, responseBody: null };
    rows.set(request, row);
    proof.requests.push(row);
  });
  page.on("response", response => {
    const row = rows.get(response.request());
    if (row) {
      row.status = response.status();
      reads.push(response.text().then(text => {
        try { row.responseBody = JSON.parse(text); } catch { row.responseBody = text; }
      }).catch(e => { row.readError = e.message; }));
    }
  });
  page.on("requestfailed", request => {
    const row = rows.get(request);
    if (row) row.failure = request.failure()?.errorText;
  });
  return reads;
}

let reads = [];
try {
  assert.equal(process.platform, "linux", "proof header requires Linux");
  readFileSync(join(process.env.MINI_DEV_UI, "index.html"));
  Object.assign(proof.binary, { version: cli(["--version"]), sha256: hash(binary) });
  host = await startRealHost(binary);
  secrets.add(host.shellToken);
  await installAndOffer();
  browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ["--no-proxy-server"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  reads = observe(page);
  await page.goto(host.url);
  const allApps = page.locator('aside.sidebar button[aria-haspopup="dialog"][aria-label^="All apps"]:visible').first();
  const tile = page.locator('.lc-row[data-app="' + id + '"]:visible').first();
  await allApps.click();
  await tile.locator("button.lc-open").click();
  const frame = page.frameLocator('iframe[data-item][src*="/apps/' + id + '/"]:visible');
  await frame.getByText(v1, { exact: true }).waitFor();
  await allApps.click();
  const button = tile.locator('button.upd-btn[data-app="' + id + '"]');
  await button.waitFor();
  proof.buttonLabel = await button.getAttribute("aria-label");
  proof.requestsBeforeClick = proof.requests.length;
  await button.click();
  const afterClick = () => proof.requests.slice(proof.requestsBeforeClick);
  await until("no completed shell update response after the click", () => afterClick().some(r => r.path === update && r.responseBody !== null));
  const changed = afterClick().find(r => r.path === update);
  assert.ok(changed.status >= 200 && changed.status < 300 && changed.responseBody?.status === "updated", "shell update was refused or requires review");
  assert.equal(changed.responseBody.app?.version, v2);
  const reportsAfterUpdate = proof.requests.indexOf(changed) + 1;
  await until("no successful shell /started response keeping v2 within 15 seconds of update", () =>
    proof.requests.slice(reportsAfterUpdate).some(r => r.path === started && r.requestBody?.ok === true &&
      r.status >= 200 && r.status < 300 && r.responseBody?.kept === v2));
  proof.passed = true;
} catch (e) {
  proof.error = e.message;
  process.exitCode = 1;
} finally {
  if (host) {
    try {
      const installed = await api(host.url, "GET", app, undefined, host.shellToken);
      proof.installed = { method: "GET", path: app, id: installed.id, version: installed.version };
      assert.equal(installed.version, v2);
    } catch (e) {
      proof.installedError = e.message;
      proof.passed = false;
      process.exitCode = 1;
    }
  }
  await Promise.all(reads);
  const json = JSON.stringify(proof, (key, value) => {
    if (/token|password|authorization|setupCode/i.test(key)) return "[redacted]";
    if (typeof value === "string") for (const secret of secrets) if (secret) value = value.replaceAll(secret, "[redacted]");
    return value;
  }, 2);
  writeFileSync(proofPath, json + "\n");
  console.log((proof.passed ? "PASS" : "FAIL") + " CUT-D AC-3 — " + proofPath);
  await browser?.close();
  portal?.kill();
  await host?.close();
  rmSync(scratch, { recursive: true, force: true });
}
