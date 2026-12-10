#!/usr/bin/env node
// node tools/e2e/reader-extension.e2e.mjs --binary <prebuilt mini> [--packages-dir packages] [--evidence proof.json]
// mini serve has no native webview. Its sandboxed Browser preview cannot extract a nested cross-origin page.
// Serve the unmodified Browser package in its supported standalone mode beside a same-origin article.
// The shell, app credentials, API, event socket, installed worker and package lifecycle all use real Mini.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { packExperiment } from "../pack-experiment.mjs";
import { startRealHost } from "./lib.mjs";

const { unzipSync } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({ options: { binary: { type: "string" }, "packages-dir": { type: "string" }, evidence: { type: "string" } } });
const supplied = values.binary ?? process.env.MINI_E2E_BINARY;
assert.ok(supplied, "Pass --binary pointing to an existing Mini binary.");
const binary = resolve(supplied);
const packages = resolve(values["packages-dir"] ?? join(root, "packages"));
const browserId = "dev.mini.browser";
const archive = join(packages, `${browserId}.minipkg`);
const sample = join(root, "experiments/reader-quote");
const { id, name } = JSON.parse(readFileSync(join(sample, "manifest.json"), "utf8"));
const scratch = mkdtempSync(join(tmpdir(), "mini-reader-extension-"));
process.env.MINI_HOME = scratch;
process.env.MINI_KEYSTORE = "keyfile";
delete process.env.MINI_DEV_UI;
let host, browser, server;

async function api(method, path, body) {
  const response = await fetch(`${host.url}/api/v1${path}`, {
    method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
  const result = await response.json();
  assert.ok(response.ok, `${method} ${path} failed: ${result.error?.message ?? response.status}`);
  return result;
}
const get = (path) => api("GET", path);
const post = (path, body = {}) => api("POST", path, body);

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}
async function fingerprint() {
  const [mini, sha, app, status] = await Promise.all([sha256(binary), sha256(archive), get(`/apps/${browserId}`), get("/status")]);
  assert.equal(app.sha256, sha);
  assert.ok(app.enabled && app.firstParty && app.source === "local");
  return { mini, shellBuild: status.shellBuild, browser: { version: app.version, sha256: sha, installedAt: app.installedAt } };
}

const passage = "The tide had gone out before the first ferry left the harbour.";
const article = `<!doctype html><title>Along the shore</title>
<article><h1>Along the shore</h1>
<p>${passage} I watched from the pier as a row of small boats began to stir.
The wind had fallen and the only sound I heard was water moving past the wooden posts.</p>
<p>The shore looked different in winter. I walked down the narrow path to the edge of the bay,
past a row of nets hanging from an old oak tree. A gull stood on the sea wall watching
the first fishermen carry their catch into the little market at the end of the street.</p></article>`;

async function servePreview() {
  const files = unzipSync(readFileSync(archive), { filter: ({ name }) => name.startsWith("ui/") });
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith(".js")) assert.ok(!Buffer.from(bytes).includes(id), "The sample plugin is already in Browser");
  }
  const mime = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" };
  server = createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    res.setHeader("referrer-policy", "no-referrer");
    if (pathname.startsWith("/shared/v1/")) return res.writeHead(302, { location: host.url + pathname }).end();
    const data = pathname === "/article.html" ? article : files[pathname.slice(1)];
    if (!data || !mime[extname(pathname)]) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": `${mime[extname(pathname)]}; charset=utf-8` }).end(data);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

async function exercise() {
  host = await startRealHost(binary, packages);
  const session = host.shellToken;
  const installed = await post("/apps/install", { source: { kind: "catalog", from: "local", packageId: browserId }, trustFirstParty: true });
  assert.equal(installed.status, "installed");
  assert.ok(!(await get("/apps")).some((a) => a.id === id));
  const before = await fingerprint();
  const origin = await servePreview();
  browser = await chromium.launch({ executablePath: chromePath() });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  context.setDefaultTimeout(10000);
  const shell = await context.newPage();
  await shell.goto(host.url);
  await shell.getByRole("complementary", { name: "Sidebar" }).waitFor();
  await shell.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const page = await context.newPage();
  const instance = "reader-proof";
  const { token } = await post(`/apps/${browserId}/token`, { instance });
  const query = new URLSearchParams({ host: host.url, instance, token });
  const calls = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url() === `${host.url}/api/v1/extensions/call`) calls.push(r.postDataJSON());
  });
  await page.goto(`${origin}/ui/index.html?${query}`).catch(() => { throw new Error("Could not open the Browser preview"); });
  await page.evaluate(() => history.replaceState(null, "", location.pathname));
  const address = page.getByLabel("Address and search");
  await address.click();
  await address.fill(`${origin}/article.html`);
  await address.press("Enter");
  await page.frameLocator(".br-page iframe:visible").getByText(passage, { exact: false }).waitFor();
  const isList = (r) => r.request().method() === "GET" && r.url() === `${host.url}/api/v1/extensions?point=browser.reader.actions`;
  const [initial] = await Promise.all([
    page.waitForResponse(isList), page.getByRole("button", { name: "Reader mode", exact: true }).click(),
  ]);
  assert.equal(initial.status(), 200);
  assert.deepEqual(await initial.json(), []);
  const paragraph = page.locator(".reader [data-b]").filter({ hasText: passage }).first();
  // The first render after a lazy import switches from Suspense to the resolved component.
  // Open and close Reader settings before selecting so the selection belongs to the settled article.
  await paragraph.waitFor();
  await page.getByRole("button", { name: "Reader settings", exact: true }).click();
  await page.keyboard.press("Escape");
  const original = await paragraph.elementHandle();
  await paragraph.evaluate((p, text) => {
    const range = document.createRange();
    range.setStart(p.firstChild, 0);
    range.setEnd(p.firstChild, text.length);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, passage);
  const command = page.getByRole("button", { name: "Format as Markdown quote", exact: true });
  const result = page.getByLabel("Add-on result");
  const expected = { point: "browser.reader.actions", id: `${id}/quote`, call: "call", input: { text: passage } };
  // Observe the SDK's own refresh. A local render change alone doesn't prove the view received invalidation.
  async function changeAvailability(enabled, change) {
    await Promise.all([
      page.waitForResponse(async (response) => {
        if (!isList(response) || response.status() !== 200) return false;
        const rows = await response.json();
        return rows.some((item) => item.id === expected.id) === enabled;
      }),
      change(),
    ]);
    assert.equal((await get(`/apps/${id}`)).enabled, enabled);
  }
  assert.equal(await command.count(), 0);
  assert.deepEqual(calls, []);
  console.log("Opened Reader and selected a passage before creating the experiment archive");

  const file = join(scratch, `${id}.minipkg`);
  const plugin = packExperiment(sample, file);
  await changeAvailability(true, async () => {
    const install = await post("/apps/install", { source: { kind: "file", path: file } });
    assert.equal(install.status, "installed");
  });
  assert.equal((await get(`/apps/${id}`)).sha256, plugin.sha256);
  await command.waitFor();
  assert.deepEqual(calls, []);
  await command.click();
  await result.waitFor();
  assert.equal(await result.inputValue(), `> ${passage}`);
  assert.deepEqual(calls, [expected]);
  console.log("Installed the plugin and ran the command on the original selection");

  await shell.bringToFront();
  const nav = shell.locator(".set-layout nav:visible").first();
  if (!(await nav.isVisible())) await shell.getByRole("button", { name: "Settings", exact: true }).first().click();
  await nav.getByRole("button", { name: "Labs", exact: true }).click();
  await shell.getByTestId("package-labs").locator(`[data-setting="package-${id}"]`).getByRole("button", { name: "Manage" }).click();
  const toggle = (checked) => shell.getByRole("switch", { name: `Enable ${name}`, exact: true, checked });
  await changeAvailability(false, () => toggle(true).click());
  await result.waitFor({ state: "detached" });
  assert.equal(await command.count(), 0);
  await changeAvailability(true, () => toggle(false).click());
  await page.bringToFront();
  await command.waitFor();
  assert.equal(await page.evaluate(() => document.getSelection()?.toString()), passage);
  await command.click();
  await result.waitFor();
  assert.equal(await result.inputValue(), `> ${passage}`);
  assert.deepEqual(calls, [expected, expected]);
  assert.ok(await original.evaluate((el) => el.isConnected), "The Reader view reloaded or was replaced");
  assert.equal(host.shellToken, session);
  const after = await fingerprint();
  assert.deepEqual(after, before);
  const report = { platform: process.platform, chromium: browser.version(), mode: "standalone Browser and Mini shell", before, plugin, after,
    checks: ["selected before install", "live install", "explicit invocation", "Labs disable", "Labs enable", "selection preserved", "second invocation", "same Reader DOM"] };
  if (values.evidence) writeFileSync(values.evidence, `${JSON.stringify(report, null, 2)}\n`);
  console.log("Disabled and re-enabled from Mini's shell without reloading Reader or changing Mini or Browser");
}

try { await exercise(); }
finally {
  await browser?.close();
  server?.close();
  await host?.close();
  rmSync(scratch, { recursive: true, force: true });
}
