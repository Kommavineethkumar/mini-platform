import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { openSettingsTab, shots, startRealHost } from "./lib.mjs";

export async function runEnrollment({ shellWalk }) {
  const secrets = new Set();
  function secret(s) { if (s) secrets.add(s); return s; }
  function redact(message) {
    let s = String(message);
    for (const value of secrets) s = s.replaceAll(value, "[redacted]");
    return s.replace(/(Bearer\s+|Setup code:\s*)\S+/gi, "$1[redacted]");
  }
  const pw = () => secret(randomBytes(24).toString("base64url"));
  const run = randomBytes(5).toString("hex");
  const out = await mkdtemp(join(shots, "org-enrollment-"));
  const tmp = await mkdtemp(join(tmpdir(), "mini-enrollment-"));
  const origin = process.env.MINI_E2E_PORTAL_URL ?? process.argv[2];
  const external = Boolean(origin);
  const ca = process.env.MINI_E2E_PORTAL_CA;
  const dockerTls = Boolean(external && ca && process.env.MINI_E2E_IMAGE);
  const report = {
    deployment: dockerTls ? "docker-tls" : external ? "external" : "pre-D4 rehearsal",
    form: dockerTls ? "Docker Portal behind TLS" : external ? "external URL given on the command line" : "local headless binary, plain HTTP",
    qualification: dockerTls ? "Runner-local private CA" : external ? "External infrastructure requires independent D4 verification." :
      "Local rehearsal is NOT the approved D4 deployment (Docker behind TLS) and does not satisfy the AC.",
    operatorEmail: `operator-${run}@enrollment.test`,
    ac: "open", shellWalk: shellWalk ? "incomplete" : "skipped",
  };
  let portal, host, browser, page;
  let step = "Launch Chrome";
  async function visible(name, locator) {
    step = name;
    await locator.waitFor({ state: "visible" });
    return locator;
  }
  async function click(name, locator) {
    const target = await visible(name, locator);
    await target.click();
  }
  async function fill(label, value, dialog) {
    const field = await visible(`Fill ${label}`, dialog.getByLabel(label, { exact: true }));
    await field.fill(value);
  }
  async function verifyPortalAddress() {
    const field = await visible("Verify the address to use in Mini", page.getByLabel("Portal address", { exact: true }));
    assert.equal(await field.inputValue(), report.url);
    assert.equal(await field.getAttribute("readonly"), "");
  }
  async function localTarget(binary) {
    const socket = createServer();
    await new Promise((ok, no) => socket.once("error", no).listen(0, "127.0.0.1", ok));
    const address = `127.0.0.1:${socket.address().port}`;
    await new Promise(ok => socket.close(ok));
    report.url = `http://${address}`;
    portal = spawn(binary, ["portal", "--closed", "--listen", address, "--data", join(tmp, "data"), "--public-url", report.url],
      { env: { ...process.env, MINI_HOME: join(tmp, "portal-home") }, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    for (const stream of [portal.stdout, portal.stderr]) stream.on("data", chunk => { log += chunk; });
    for (let i = 0; i < 200; i++) {
      const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
      if (code && log.includes("Mini portal running")) return secret(code);
      assert.equal(portal.exitCode, null, "Portal stopped before setup");
      await delay(100);
    }
    throw new Error("Timed out waiting for local portal setup");
  }
  async function api(path, body, token) {
    const url = `${report.url}/portal/v1${path}`;
    const options = {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    };
    if (ca) {
      const pem = await readFile(ca);
      const response = await new Promise((resolve, reject) => {
        const req = httpsRequest(url, { ...options, ca: pem }, resolve);
        req.on("error", reject);
        req.end(JSON.stringify(body));
      });
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      assert.ok(response.statusCode >= 200 && response.statusCode < 300, `Portal ${path} returned ${response.statusCode}`);
      return JSON.parse(Buffer.concat(chunks));
    }
    const res = await fetch(url, { ...options, redirect: "error", body: JSON.stringify(body) });
    assert.ok(res.ok, `Portal ${path} returned ${res.status}`);
    return res.json();
  }
  async function shot(page, filename, caption) {
    step = `Save ${filename}`;
    const lines = [`Test evidence · ${caption}`, `${report.url} · ${report.form}`, report.qualification];
    if (report.binary) lines.push(`${report.binary.path} · ${report.binary.version}`, `sha256 ${report.binary.sha256}`);
    // Evidence caption only. All identity, org and membership content comes from the visible page.
    const content = lines.map(s => JSON.stringify(s).replaceAll("<", "\\3c ")).join(' "\\a " ');
    await page.screenshot({ path: join(out, filename), style: `body::after{content:${content}!important;white-space:pre-wrap!important;position:fixed!important;bottom:0;left:0;right:0;z-index:2147483647;background:#172436;color:white;font:15px/1.4 monospace;padding:10px}` });
  }
  try {
    const binary = await realpath(process.env.MINI_E2E_BINARY ?? fileURLToPath(new URL("../../target/debug/mini", import.meta.url)));
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(binary)) hash.update(chunk);
    report.binary = { path: binary, version: execFileSync(binary, ["--version"], { encoding: "utf8" }).trim(), sha256: hash.digest("hex") };
    const chromeArgs = ["--no-sandbox"];
    if (ca) {
      process.env.MINI_PORTAL_CA_FILE = ca;
      report.caSha256 = new X509Certificate(await readFile(ca)).fingerprint256.replaceAll(":", "").toLowerCase();
    }
    if (dockerTls) {
      report.url = origin;
      report.imageTag = process.env.MINI_E2E_IMAGE;
      const pin = process.env.MINI_E2E_LEAF_SPKI;
      assert.match(pin ?? "", /^[A-Za-z0-9+/]{43}=$/);
      chromeArgs.push("--host-resolver-rules=MAP portal.mini.test 127.0.0.1", `--ignore-certificate-errors-spki-list=${pin}`);
    }
    browser = await chromium.launch({ executablePath: process.env.CHROME ?? (process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome"), headless: true, args: chromeArgs });
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    step = "Prepare enrollment environment";
    assert.ok(process.argv.length <= 3, "Pass one optional portal origin");
    process.env.MINI_KEYSTORE = "keyfile";
    process.env.MINI_HOME = join(tmp, "host-home");
    await mkdir(process.env.MINI_HOME);
    let code;
    if (external) {
      const url = new URL(origin);
      assert.ok(url.protocol === "https:" && url.href === `${url.origin}/`, "Pass a credential-free HTTPS origin");
      report.url = url.origin;
      code = secret(process.env.MINI_SETUP_CODE);
      assert.ok(code && process.env.MINI_OPERATOR_PASSWORD, "Set MINI_SETUP_CODE and MINI_OPERATOR_PASSWORD");
    } else code = await localTarget(binary);

    step = "Register portal operator";
    const registration = await api("/auth/register", { email: report.operatorEmail, name: "Enrollment operator",
      password: external ? secret(process.env.MINI_OPERATOR_PASSWORD) : pw(), setupCode: code });
    const op = secret(registration.token);
    assert.ok(registration.user.isOperator, "First-account operator setup required");
    const name = `Northstar Enrollment ${run}`;
    step = "Create organisation";
    const { org } = await api("/orgs", { name, slug: `northstar-${run}` }, op);
    step = "Create portal workspace";
    const { workspace } = await api(`/orgs/${org.id}/workspaces`, { name: "Northstar Workshop" }, op);
    const email = `member-${run}@enrollment.test`, password = pw();
    step = "Issue invitation";
    const invite = await api(`/orgs/${org.id}/invites`, { email, role: "member", workspaceIds: [workspace.id] }, op);
    secret(invite.token);
    assert.ok(invite.token && invite.url === `${report.url}/invite/${invite.token}`, "Check the portal public URL");
    step = "Open invitation link";
    const landing = await page.goto(invite.url);
    report.inviteLinkStatus = landing.status();
    assert.equal(landing.status(), 200);
    await visible("Verify invite organisation", page.getByRole("heading", { name: `Join ${name}`, exact: true }));
    await visible("Verify invite workspace", page.getByText(`Workspaces: ${workspace.name}`));
    assert.equal(await page.getByLabel("Portal address", { exact: true }).isVisible(), false);
    assert.equal(await page.getByLabel("Email").inputValue(), email);
    assert.equal(await page.getByLabel("Email").getAttribute("readonly"), "");
    await shot(page, "invite-link.png", "Invitation landing");
    await fill("Your name", "Northstar Member", page);
    await fill("Password", password, page);
    await click("Enroll through invitation", page.getByRole("button", { name: "Create account and join" }));
    await visible("Verify successful enrollment", page.getByRole("heading", { name: `You joined ${name} as member` }));
    await verifyPortalAddress();
    await shot(page, "invite-success.png", "Invitation accepted");

    step = "Recover an accepted invitation";
    const recovery = await page.goto(invite.url);
    assert.equal(recovery.status(), 200);
    await visible("Verify generic sign in", page.getByRole("heading", { name: "Sign in to continue" }));
    assert.equal(await page.getByLabel("Portal address", { exact: true }).isVisible(), false);
    assert.equal(await page.getByLabel("Email").inputValue(), "");
    assert.equal(await page.getByText(name, { exact: false }).count(), 0);
    assert.equal(await page.getByText(email, { exact: false }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Create account", exact: false }).count(), 0);
    await fill("Email", email, page);
    await fill("Password", password, page);
    await click("Sign in to recover invitation", page.getByRole("button", { name: "Sign in and continue" }));
    await visible("Verify recovered enrollment", page.getByRole("heading", { name: `You joined ${name} as member` }));
    await verifyPortalAddress();

    step = "Verify enrolled membership through portal API";
    const session = await api("/auth/login", { email, password });
    const me = await api("/me", undefined, secret(session.token));
    assert.equal(me.user.email, email);
    assert.deepEqual(me.orgs.map(o => o.id), [org.id]);
    assert.ok(me.orgs[0].role === "member" && me.orgs[0].workspaces.some(w => w.id === workspace.id));
    if (shellWalk) {
      step = "Start real shell host and activate its local workspace";
      process.env.MINI_DEV_UI = fileURLToPath(new URL("../../ui/shell/dist", import.meta.url));
      // startRealHost uses serve --dev, as in share-review. Account connect accepts HTTP loopback.
      host = await startRealHost(binary);
      secret(host.shellToken);
      step = "Open real shell";
      await page.goto(host.url);
      const skip = page.locator(".setup-band").getByRole("button", { name: "Skip for now", exact: true });
      const settings = page.locator('.shell:not(.setup) .sb-foot button[aria-label="Settings"]');
      await visible("Wait for onboarding or the active Settings button", skip.or(settings));
      if (await skip.isVisible()) await click("Skip first-run onboarding", skip);
      await click("Open Settings", settings);
      // Accounts and organisations is a tab of the Settings item Accounts.
      step = "Open Accounts and organisations";
      await openSettingsTab(page, "Accounts", "Accounts and organisations");
      await click("Open Join an organisation", page.locator('[data-setting="connect-portal"]')
        .getByRole("button", { name: "Join an organisation", exact: true }));
      const dialog = await visible("Wait for connection dialog", page.getByRole("dialog"));
      await fill("Portal address", report.url, dialog);
      await fill("Email", email, dialog);
      await fill("Password", password, dialog);
      await click("Sign in to Mini", dialog.getByRole("button", { name: "Sign in", exact: true }));
      const card = page.locator('[data-setting="account"]');
      await visible("Verify enrolled email", card.getByText(email, { exact: false }));
      await visible("Verify enrolled organisation", card.getByText(name, { exact: true }));
      const joinedWorkspace = await visible("Verify enrolled workspace", card.getByText(workspace.name, { exact: true }));
      await joinedWorkspace.scrollIntoViewIfNeeded();
      await shot(page, "enrolled.png", "Mini shell · Accounts and organisations");
      report.shellWalk = "passed";
    }
    Object.assign(report, { invitePage: "passed", email, org: { id: org.id, name }, workspaceId: workspace.id });
  } catch (error) {
    // Child startup diagnostics can include unknown shell tokens. Never echo child output.
    report.failure = redact(error.message.split("\n")[0]);
    report.failureStep = step;
    process.exitCode = 1;
    let body = "[No browser page available]";
    if (page) {
      try {
        // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText, the visible page text
        body = redact(await page.locator("body").innerText({ timeout: 5000 }));
      } catch (err) {
        body = `[Body unavailable] ${redact(err.message.split("\n")[0])}`;
      }
      try {
        await page.screenshot({ path: join(out, "failure.png"), fullPage: true, timeout: 10000,
          mask: [page.getByLabel("Invite link or code"), page.locator('input[type="password"]')] });
      } catch (err) {
        report.screenshotError = redact(err.message.split("\n")[0]);
      }
    }
    await writeFile(join(out, "failure.txt"), [step, report.failure, "", body, ""].join("\n"));
  } finally {
    await writeFile(join(out, "deployment-id.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(redact(JSON.stringify({ out, ...report }, null, 2)));
    await browser?.close();
    await host?.close();
    portal?.kill();
    await rm(tmp, { recursive: true, force: true });
  }
}
