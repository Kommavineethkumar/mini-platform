// P363: real Shell assets, a provider-disabled rehearsal Host and a disposable loopback Portal.
// Usage: node tools/e2e/onboarding-template-first-use.e2e.mjs HOST HOST_SHA256 PORTAL_CLI PORTAL_SHA256 SHELL_DIST CHROME
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "playwright-core";

const [hostPath, hostHash, portalPath, portalHash, shellDist, chromePath] = process.argv.slice(2);
assert(process.argv.length === 8, "Pass the guarded Host, separate Portal CLI, hashes, built Shell and Chrome.");
const verify = async (path, hash) => {
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(createHash("sha256").update(await readFile(path)).digest("hex"), hash, "Fixture executable changed.");
};
assert.notEqual(resolve(hostPath), resolve(portalPath), "Use a separate provider-disabled Host.");
await verify(hostPath, hostHash);
await verify(portalPath, portalHash);

const app = "dev.fixture.first-use", title = "First use checklist", version = "1.0.0";
const marker = "The approved onboarding app opened";
const home = await mkdtemp(join(tmpdir(), "mini-app-host-reopen-"));
const profile = join(home, "profile");
const processes = [];
let browser, stage = "Start the isolated fixtures";
const env = { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" };
const boot = (path, args) => {
  const child = spawn(resolve(path), args, { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
  processes.push(child);
  let output = "", problem;
  child.on("error", error => { problem = error; });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { output += bytes; });
  return { child, read() { if (problem) throw problem; return output; } };
};
async function waitFor(label, get) {
  for (let until = Date.now() + 9000; Date.now() < until;) {
    const value = await get();
    if (value) return value;
    await pause(50);
  }
  throw new Error(label);
}
async function call(origin, method, path, token, body) {
  const form = body instanceof FormData;
  const response = await fetch(origin + path, { method, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(!form && { "Content-Type": "application/json" }) },
    body: form ? body : JSON.stringify(body) });
  assert(response.ok, `Fixture ${method} ${path} returned ${response.status}`);
  return response.json();
}

try {
  await mkdir(profile);
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = `127.0.0.1:${listener.address().port}`, portal = `http://${address}`;
  await new Promise(resolveClose => listener.close(resolveClose));
  const portalProcess = boot(portalPath, ["portal", "--data", join(home, "portal"), "--listen", address, "--public-url", portal, "--closed"]);
  const setupCode = await waitFor("Portal did not start", () => {
    const output = portalProcess.read();
    return output.includes("Mini portal running at " + portal) && /Setup code:\s*([\w-]+)/.exec(output)?.[1];
  });
  const portalApi = (method, path, token, body) => call(portal, method, "/portal/v1" + path, token, body);
  const owner = (await portalApi("POST", "/auth/register", undefined,
    { name: "Fixture owner", email: "owner@first-use.test", password: randomUUID(), setupCode })).token;
  const org = (await portalApi("POST", "/orgs", owner, { name: "First use team", slug: "first-use" })).org.id;
  const workspace = (await portalApi("POST", `/orgs/${org}/workspaces`, owner, { name: "Design" })).workspace.id;
  const other = (await portalApi("POST", `/orgs/${org}/workspaces`, owner, { name: "Outside" })).workspace.id;

  stage = "Publish a capability-free workspace fixture";
  const pkg = join(home, "package");
  await mkdir(join(pkg, "ui"), { recursive: true });
  await writeFile(join(pkg, "manifest.json"), JSON.stringify({
    schema: "mini.app/v1", id: app, name: title, version, description: "Fixture for first-use onboarding.",
    publisher: { id: "first-use", name: "First use fixture" }, entry: { ui: "ui/index.html" },
    views: [{ id: "main", title, slots: ["pane"], default: "pane" }], capabilities: [],
  }));
  await writeFile(join(pkg, "ui/index.html"), '<!doctype html><title>First use</title><body><main id="app"></main><script src="view.js"></script></body>');
  await writeFile(join(pkg, "ui/view.js"), `
    const hello = () => parent.postMessage({ mini: 1, type: "hello", doc: "firstusedoc" }, "*");
    const timer = setInterval(hello, 200);
    addEventListener("message", e => {
      if (e.source !== parent || e.data?.type !== "init" || e.data.app?.id !== ${JSON.stringify(app)}) return;
      clearInterval(timer);
      const box = document.querySelector("#app");
      box.dataset.workspace = e.data.context?.workspace ?? "";
      box.textContent = ${JSON.stringify(marker)};
    });
    hello();`);
  const archive = join(home, "fixture.minipkg");
  execFileSync(resolve(portalPath), ["app", "pack", pkg, "--out", archive], { cwd: home, env, stdio: "ignore" });
  const bytes = await readFile(archive);
  const form = new FormData();
  form.set("file", new Blob([bytes]), "fixture.minipkg");
  form.set("scopeKind", "workspace");
  form.set("scopeId", workspace);
  const published = await portalApi("POST", "/packages", owner, form);
  if (published.listing?.status !== "approved") {
    assert(published.listing?.id, "No listing to approve");
    const result = await portalApi("POST", `/listings/${published.listing.id}/decide`, owner, { decision: "approve" });
    assert.equal(result.listing?.status, "approved");
  }
  await portalApi("POST", `/orgs/${org}/templates`, owner, {
    name: "Reviewed Designer defaults", scopeKind: "workspace", scopeId: workspace,
    items: [{ packageId: app, version, required: true }],
  });
  const invite = (email, id) => portalApi("POST", `/orgs/${org}/invites`, owner, { email, role: "member", workspaceIds: [id] });
  const email = "invitee@first-use.test", password = randomUUID();
  const issued = await invite(email, workspace);
  const outsider = await invite("outside@first-use.test", other);
  const outside = (await portalApi("POST", "/auth/register", undefined, {
    name: "Fixture outsider", email: "outside@first-use.test", password: randomUUID(), inviteToken: outsider.token,
  })).token;
  const outsideItems = (await portalApi("GET", `/orgs/${org}/templates/effective?workspace=${other}`, outside)).items;
  assert(!outsideItems.some(item => item.packageId === app), "Another workspace was offered the required app");

  stage = "Boot a fresh provider-disabled Shell";
  const hostProcess = boot(hostPath, ["serve", "--port", "0", "--profile", profile]);
  const runtime = await waitFor("Host did not start", async () => {
    hostProcess.read();
    try {
      const json = JSON.parse(await readFile(join(profile, "runtime.json"), "utf8"));
      return json.pid === hostProcess.child.pid && json.port > 0 && json.shellToken ? json : null;
    } catch { return null; }
  });
  const base = `http://127.0.0.1:${runtime.port}`;
  const hostApi = (path) => call(base, "GET", "/api/v1" + path, runtime.shellToken);
  stage = "Check the fixture Host has no providers";
  assert.deepEqual(await hostApi("/models/providers"), [], "Fixture Host must not discover providers");
  stage = "Launch fixture-only headless Chrome";
  browser = await chromium.launch({ executablePath: resolve(chromePath), headless: true });
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base && url.origin !== portal) return route.abort();
    // The rehearsal Host intentionally serves no shell directory. Fulfill only its shell
    // document and Vite assets with the real built files, leaving the API, grant and app
    // frame entirely on the live Host.
    if (url.origin === base && url.pathname === "/") return route.fulfill({ path: resolve(shellDist, "index.html") });
    const asset = /^\/assets\/([\w.-]+)$/.exec(url.pathname)?.[1];
    if (url.origin === base && asset) return route.fulfill({ path: resolve(shellDist, "assets", asset) });
    return route.continue();
  });
  const page = await context.newPage();
  await page.addInitScript(({ origin, token }) => {
    if (self !== top || location.origin !== origin || location.pathname !== "/") return;
    window.__MINI__ = { hostUrl: origin, token, platform: "linux", desktop: false };
  }, { origin: base, token: runtime.shellToken });

  stage = "Enroll by link in the rendered Shell";
  await page.goto(base);
  const click = (name) => page.getByRole("button", { name, exact: true }).first().click({ timeout: 6000 });
  const fill = (name, value) => page.locator(`input[name="${name}"]`).fill(value, { timeout: 6000 });
  await page.locator('[data-path="org"] [role="radio"]').click({ timeout: 6000 });
  await page.locator('[data-onb-continue="org"]').click({ timeout: 6000 });
  await click("Continue");
  const link = issued.url;
  assert(typeof link === "string", "Disposable Portal did not issue the link.");
  assert.equal(new URL(link).origin, portal);
  await fill("invite", link);
  assert.equal(await page.locator('input[name="portal"]').inputValue(), portal);
  await fill("name", "Fixture invitee"); await fill("email", email); await fill("password", password);
  await click("Join and register");
  await page.getByText("Workspace in use:", { exact: false }).waitFor({ timeout: 8000 });
  const active = (await hostApi("/contexts")).active;
  assert.equal(active.org, org);
  assert.equal(active.workspace, `${active.account}/${workspace}`);
  const member = (await portalApi("POST", "/auth/login", undefined, { email, password })).token;
  const me = await portalApi("GET", "/me", member);
  const mine = me.orgs.find(row => row.id === org);
  assert.equal(mine?.role, "member");
  assert.deepEqual(mine.workspaces.map(row => row.id), [workspace]);

  stage = "Verify the required workspace install";
  const installed = await waitFor("The approved app was not installed from the template", async () =>
    (await hostApi("/apps")).find(row => row.id === app));
  assert.equal(installed.version, version);
  assert.equal(installed.source, `portal:${active.account}`);
  assert.equal(installed.required, true);
  assert.deepEqual(installed.scope, { kind: "workspace", id: active.workspace });
  // Use the rendered Shell's own open action: do not call app install, token or views/open directly.
  stage = "Continue from managed workspace rules";
  await click("Continue");
  stage = "Skip the optional browser engine setup";
  await click("Skip");
  stage = "Skip unrelated starter apps";
  await click("Continue without apps");
  stage = "Skip optional provider setup";
  await click("Skip for now");
  stage = "Finish onboarding";
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const finish = page.getByRole("button", { name: /^(Start using Mini|Open Dashboard|Just look around)$/ });
  await finish.or(sidebar).filter({ visible: true }).first().waitFor({ timeout: 10000 });
  if (await finish.isVisible()) await finish.click({ timeout: 6000 });
  await page.locator(".onb-step").waitFor({ state: "hidden", timeout: 8000 });
  stage = "Open the installed app from the Sidebar";
  const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: title, exact: true });
  await sidebar.waitFor({ timeout: 7000 });
  if (await pinned.count()) await pinned.first().click();
  else {
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: title, exact: true }).first().click();
  }
  stage = "Verify the actual app frame and active workspace";
  const frame = page.frameLocator(`iframe[src*="/apps/${app}/"][src*="view=main"]:visible`);
  const opened = frame.getByText(marker, { exact: true });
  await opened.waitFor({ timeout: 8000 });
  assert.equal(await opened.getAttribute("data-workspace"), active.workspace);
  console.log("PASS: fresh member followed its invite, received the exact required app, and opened its actual Shell view");
} catch {
  // Generic stage only: a failed Playwright locator can otherwise echo an invite URL or token.
  throw new Error(`Onboarding fixture stopped: ${stage}`);
} finally {
  await browser?.close();
  for (const child of processes.reverse()) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      if (!await Promise.race([exited.then(() => true), pause(6000, false, { ref: false })])) {
        child.kill("SIGKILL");
        await exited;
      }
    }
  }
  await rm(home, { recursive: true, force: true });
}
