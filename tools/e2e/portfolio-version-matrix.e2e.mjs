// P50: exact old/new Team Board package and real Portal binary, in disposable profiles only.
// Run once per --case: old-board-new-portal, new-board-old-portal, or new-new.
// Required: --binary <Mini host with this Board embedded>, --portal-binary <Mini Portal>,
// --package <Team Board .minipkg>, --host-sha, --portal-sha, --package-sha.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 2 ? process.argv[i + 1] : undefined;
  assert(value && !value.startsWith("--"), `Missing --${name}`);
  return value;
};
const lane = arg("case");
assert(["old-board-new-portal", "new-board-old-portal", "new-new"].includes(lane), "Unknown matrix pairing");
const pin = (path, key) => {
  const expected = arg(key);
  assert.match(expected, /^[0-9a-f]{64}$/);
  assert.equal(createHash("sha256").update(readFileSync(path)).digest("hex"), expected, `${key} did not match`);
  return expected;
};
const hostPath = resolve(arg("binary")), portalPath = resolve(arg("portal-binary")), pkg = resolve(arg("package"));
const pins = {
  host: pin(hostPath, "host-sha"), portal: pin(portalPath, "portal-sha"), teamboard: pin(pkg, "package-sha"),
};
const dir = mkdtempSync(join(tmpdir(), "mini-portfolio-matrix-"));
const password = randomBytes(16).toString("hex");
const email = "matrix-lead@acme.test";
const app = "dev.mini.teamboard";
const sleepUntil = async (test, description) => {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`Timed out: ${description}`);
    await pause(50);
  }
};

async function freePort() {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address();
  await new Promise((resolve, reject) => s.close(err => err ? reject(err) : resolve()));
  return port;
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const done = once(child, "exit");
  child.kill("SIGTERM");
  if (!await Promise.race([done.then(() => true), pause(4000, false, { ref: false })])) {
    child.kill("SIGKILL");
    await done;
  }
}

async function call(base, method, path, token, body) {
  const response = await fetch(base + path, {
    method, signal: AbortSignal.timeout(5000),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  assert(response.ok, `${method} ${path} returned ${response.status}: ${data?.error?.code ?? "unknown"}`);
  return data;
}

let portal, host, browser;
try {
  process.env.MINI_HOME = join(dir, "host-home");
  process.env.MINI_KEYSTORE = "keyfile";
  process.env.MINI_SHELL_ENV = "0";
  process.env.MINI_SHOTS = join(dir, "shots");
  const portalHome = join(dir, "portal-home");
  mkdirSync(portalHome);
  mkdirSync(process.env.MINI_HOME);
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  portal = spawn(portalPath, ["portal", "--data", join(dir, "portal-data"), "--listen", `127.0.0.1:${port}`], {
    env: { PATH: "/usr/bin:/bin", HOME: portalHome, MINI_HOME: portalHome, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  portal.stdout.on("data", chunk => { log += chunk; });
  portal.stderr.on("data", chunk => { log += chunk; });
  const setupCode = await sleepUntil(() => {
    assert.equal(portal.exitCode, null, "The disposable Portal exited early");
    if (!log.includes("Mini portal running")) return;
    return /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
  }, "Portal setup");
  const api = `${origin}/portal/v1`;
  const lead = await call(api, "POST", "/auth/register", null, { email, name: "Matrix lead", password, setupCode });
  const auth = (method, path, body) => call(api, method, path, lead.token, body);
  const org = (await auth("POST", "/orgs", { name: "Acme", slug: "acme" })).org.id;
  const ws = (await auth("POST", `/orgs/${org}/workspaces`, { name: "Delivery" })).workspace.id;
  const makeProject = async (name) => (await auth("POST", `/workspaces/${ws}/projects`, { name })).project.id;
  const first = await makeProject("API");
  const second = await makeProject("Billing");
  const milestone = (await auth("POST", `/projects/${first}/milestones`, { title: "Ship API", dueDate: "2030-03-01" })).milestone.id;
  const portfolio = (await auth("POST", `/orgs/${org}/portfolios`, { name: "Q3 delivery", projectIds: [first, second] })).portfolio.id;
  const path = `/portfolios/${portfolio}`;
  await auth("POST", `${path}/shares`, { kind: "milestone", itemId: milestone });
  const before = await auth("GET", path);
  const newerPortal = lane !== "new-board-old-portal";
  assert.equal(typeof before.reviewVersion === "string", newerPortal, "wrong Portal generation");
  const baseline = (await auth("POST", `${path}/reviews`, newerPortal ? { reviewVersion: before.reviewVersion } : {})).review.id;

  const oldBoard = lane === "old-board-new-portal";
  const { chromium } = await import("playwright-core");
  const { chromePath } = await import("../chrome-path.mjs");
  browser = await chromium.launch({ executablePath: chromePath(), chromiumSandbox: true });
  const { startRealHost } = await import("./lib.mjs");
  process.env.PATH = "/usr/bin:/bin";
  host = await startRealHost(hostPath);
  const shell = (method, path, body) => call(host.url, method, `/api/v1${path}`, host.shellToken, body);
  const account = (await shell("POST", "/accounts", { portalUrl: origin, email, password })).id;
  const context = { account, org, workspace: `${account}/${ws}` };
  await shell("PUT", "/contexts/active", context);
  const initial = await shell("POST", "/apps/install", { source: { kind: "file", path: pkg } });
  if (initial.status === "review") await shell("POST", "/apps/install/confirm", {
    reviewId: initial.review.id, grants: initial.review.capabilities.filter(cap => !cap.autoGranted).map(cap => cap.id),
  });
  const installed = await shell("GET", `/apps/${app}`);
  assert.equal(installed.sha256, pins.teamboard, "The expected packaged Team Board must be installed");
  assert.equal(installed.source, "local", "The package must match the trusted embedded copy, not developer linking");

  const template = readFileSync(new URL("../dev-host/shell.html", import.meta.url), "utf8");
  const marker = 'context: { workspace: "local:dev" }';
  assert.equal(template.split(marker).length, 2, "Expected exactly one context placeholder");
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1150, height: 780 } });
    page.setDefaultTimeout(8000);
    await page.route("**/*", route => new URL(route.request().url()).origin === host.url ? route.continue() : route.abort());
    await page.route(`${host.url}/shell?*`, route => route.fulfill({
      contentType: "text/html", body: template.replace(marker, `context: ${JSON.stringify(context)}`),
    }));
    const query = new URLSearchParams({ app, view: "portfolio", slot: "full-page", w: "1100", h: "700", params: JSON.stringify({ portfolio }) });
    await page.goto(`${host.url}/shell?${query}`);
    const frame = page.frameLocator("#frame");
    await frame.locator("#app > *").first().waitFor();
    return { page, frame };
  };
  const { page, frame } = await open();
  await frame.getByRole("heading", { name: "Q3 delivery", exact: true }).waitFor();
  await frame.getByRole("button", { name: "Ship API", exact: true }).waitFor();
  await frame.getByText("0 changed since review", { exact: true }).waitFor();
  const mark = frame.getByRole("button", { name: "Mark reviewed", exact: true });
  const secondToken = (await call(api, "POST", "/auth/login", null, { email, password })).token;
  assert.notEqual(secondToken, lead.token, "the milestone edit needs a separate session");
  await call(api, "PATCH", `/milestones/${milestone}`, secondToken, { dueDate: "2030-07-01" });

  const assertPending = async () => {
    const report = await auth("GET", path);
    assert.equal(report.review.id, baseline, "an unseen change moved the review baseline");
    assert.deepEqual(report.items[0].changes, ["due_changed"], "the new date must stay pending");
    assert.equal(report.items[0].due, "2030-07-01");
  };

  if (!newerPortal) {
    assert(await mark.isDisabled(), "new Team Board must not post an unversioned review to old Portal");
    await frame.getByText("Update Portal to mark this portfolio reviewed.", { exact: true }).waitFor();
    await assertPending();
  } else {
    assert(await mark.isEnabled(), "the review action should be visible before acting on old data");
    await mark.click();
    await frame.getByRole("alert").filter({ hasText: oldBoard
      ? "Update Team Board before marking this portfolio reviewed."
      : "Refresh it before marking it reviewed" }).waitFor();
    await assertPending();
    if (oldBoard) {
      await page.close();
      const reopened = await open();
      await reopened.frame.getByText(/Date moved/).first().waitFor();
      await assertPending();
      await reopened.page.close();
    } else {
      assert(await mark.isDisabled(), "A rejected review needs a fresh read");
      await frame.getByRole("button", { name: "Refresh portfolio", exact: true }).click();
      await frame.getByText(/Date moved/).first().waitFor();
      await assertPending();
      await mark.click();
      await frame.getByText("0 changed since review", { exact: true }).waitFor();
      assert.notEqual((await auth("GET", path)).review.id, baseline);
    }
  }
  await page.close();
  console.log(JSON.stringify({ pairing: lane, pins, portfolioReadable: true,
    review: !newerPortal ? "disabled_update_portal" : oldBoard ? "refused_update_board" : "refused_stale_then_fresh_review_recorded",
    unseenChangeWasPreserved: true }));
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await host?.close();
    } finally {
      await stop(portal);
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
