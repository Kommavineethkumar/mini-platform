// Screenshots of the real shell served by the real binary, with a seeded portal behind it.
//
//   node tools/shell-shots.mjs [path/to/mini]      (default target/debug/mini)
//   env: SHOTS=/tmp/mini-shell-shots  CHROME=/usr/bin/google-chrome  THEME=light|dark
//
// Everything is set up through the public host API (connect account, install, switch context);
// the browser only renders and is clicked like a person would. Fails on console errors.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
const SHOTS = process.env.SHOTS ?? "/tmp/mini-shell-shots";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
mkdirSync(SHOTS, { recursive: true });

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond, what, detail) => { console.log(`${cond ? "ok  " : "FAIL"}  ${what}`); if (!cond) { failures++; if (detail) console.log("      " + JSON.stringify(detail).slice(0, 600)); } };

const tmp = mkdtempSync(join(tmpdir(), "mini-shots-"));
const procs = [];
const env = { ...process.env, MINI_HOME: join(tmp, "home"), RUST_LOG: "warn", MINI_KEYSTORE: "keyfile" };
const [pport, hport] = [await freePort(), await freePort()];
const P = `http://127.0.0.1:${pport}`, H = `http://127.0.0.1:${hport}`;

let portalOut = "";
const portal = spawn(BIN, ["portal", "--data", join(tmp, "portal"), "--listen", `127.0.0.1:${pport}`, "--seed-demo"], { env });
portal.stdout.on("data", (d) => (portalOut += d));
procs.push(portal);
procs.push(spawn(BIN, ["serve", "--port", String(hport), "--profile", join(tmp, "home"), "--dev"], { env, stdio: "ignore" }));

async function waitUp(url) {
  for (let i = 0; i < 100; i++) { try { await fetch(url); return; } catch { await sleep(100); } }
  throw new Error("timed out: " + url);
}
let browser;
try {
  await waitUp(P + "/portal/v1/health");
  await waitUp(H + "/api/v1/status");
  await sleep(300);
  const pw = (who) => portalOut.match(new RegExp(`${who}@acme\\.test\\s+\\S+\\s+(\\S+)`))?.[1];
  const { token: T } = await (await fetch(H + "/api/v1/dev/shell-token")).json();
  const api = async (method, path, body, tok = T) => {
    const r = await fetch(H + path, { method, headers: { "content-type": "application/json", ...(tok ? { authorization: "Bearer " + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const install = async (packageId, from = "local", scope = { kind: "user" }) => {
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "catalog", from, packageId }, scope });
    if (r.body?.status === "review") {
      const rev = r.body.review;
      const caps = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
      r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: caps });
    }
    return r;
  };

  // Local workspace with a few apps and real data
  for (const id of ["dev.mini.notes", "dev.mini.terminal", "dev.mini.editor", "dev.mini.browser", "dev.mini.portal"]) {
    const r = await install(id);
    check(r.body?.status === "installed", `install ${id}`, r.body);
  }
  for (const text of ["Launch checklist\n- portal seeded\n- agents connected", "Ideas\nTemplates per project", "Groceries\noat milk, coffee"]) {
    await api("POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text } });
  }

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const errors = [];
  const theme = process.env.THEME ?? "light";
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: theme });
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const snap = async (name) => { await sleep(500); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); console.log(`      shot ${name}.png`); };
  const openCore = async (viewId, params) => { await api("POST", "/api/v1/views/open", { appId: "core", viewId, params }); await sleep(700); };

  await page.goto(H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 10000 });
  check(true, "shell loads from the binary");
  await snap("01-local-home");

  await page.click('button.app-btn[aria-label="Notes"]');
  await page.waitForTimeout(1200);
  const frames = page.frames().filter((f) => f.url().includes("/apps/dev.mini.notes/"));
  check(frames.length > 0, "Notes opens in a sandboxed iframe");
  if (frames[0]) {
    const txt = await frames[0].evaluate(() => document.body.innerText).catch(() => "");
    check(txt.includes("Launch checklist"), "Notes shows the notes created through the worker", txt.slice(0, 200));
  }
  await snap("02-notes");

  await page.click('button.app-btn[aria-label="Terminal"]').catch(() => {});
  await page.waitForTimeout(1500);
  await snap("03-terminal");

  await page.click("button.search-pill");
  await page.keyboard.type("note");
  await page.waitForTimeout(500);
  await snap("04-palette");
  await page.keyboard.press("Escape");

  await openCore("library");
  await snap("05-library");

  // Install an app that needs a permission review, through the Library UI (the review comes from the host as
  // {id, appId, name, …}; the shell must confirm with that id).
  check(!(await api("GET", "/api/v1/apps")).body.some((a) => a.id === "dev.mini.agent"), "Agent is not installed yet");
  await page.fill('input[placeholder="Search library"]', "Agent");
  await page.waitForTimeout(500);
  // Other packages mention agents too: click Get on the card whose title is exactly "Agent".
  await page.getByText("Agent", { exact: true }).first()
    .locator("xpath=ancestor::*[.//button[normalize-space()='Get']][1]")
    .getByRole("button", { name: "Get", exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText("Review install").waitFor({ timeout: 8000 });
  const reviewText = await page.locator('[role="dialog"]').innerText().catch(() => "");
  check(/Agent/.test(reviewText) && /permissions/i.test(reviewText), "the install review names the app and lists its permissions", reviewText.slice(0, 300));
  await snap("05b-install-review");
  await page.getByRole("button", { name: /^Install( and allow)?$/ }).click();
  let agentInstalled = false;
  for (let i = 0; i < 30 && !agentInstalled; i++) { await sleep(300); agentInstalled = (await api("GET", "/api/v1/apps")).body.some((a) => a.id === "dev.mini.agent"); }
  check(agentInstalled, "confirming the review in the Library installs the app");
  const agentGrants = (await api("GET", "/api/v1/grants?app=dev.mini.agent")).body ?? [];
  check(agentGrants.length > 1, "the permissions shown were granted", agentGrants.map((g) => g.capability));
  await page.fill('input[placeholder="Search library"]', "");

  // Connect the portal account, then switch to the org workspace through the switcher
  const acct = await api("POST", "/api/v1/accounts", { portalUrl: P, email: "admin@acme.test", password: pw("admin") });
  check(acct.status < 300, "connect admin@acme.test", acct.body);
  await sleep(500);
  await page.click("button.ctx-btn");
  await page.waitForTimeout(500);
  await snap("06-workspace-switcher");
  const ctx = (await api("GET", "/api/v1/contexts")).body;
  const org = ctx.accounts[0].orgs[0];
  const ws = org.workspaces.find((w) => w.projects?.length) ?? org.workspaces[0];
  const accountId = ctx.accounts[0].id;
  await page.keyboard.press("Escape");
  await api("PUT", "/api/v1/contexts/active", { account: accountId, org: org.id, workspace: ws.id, ...(ws.projects?.length ? { project: ws.projects[0].id } : {}) });
  await sleep(2000);
  await snap("07-org-workspace");

  await page.click("button.acct-btn").catch(() => {});
  await page.waitForTimeout(500);
  await snap("08-account-menu");
  await page.keyboard.press("Escape");

  // An external agent asks to connect, then tries a destructive action: both land in Requests
  const conn = await api("POST", "/api/v1/agents/connect", { name: "Claude Code", kind: "claude-code" }, null);
  await sleep(600);
  await snap("09-agent-connect-request");
  await openCore("requests");
  await snap("10-requests");
  await api("POST", `/api/v1/requests/${conn.body.requestId}/decide`, { decision: "allow_always" });

  await openCore("activity");
  await snap("11-activity");
  await openCore("settings", { section: "accounts" });
  await snap("12-settings-accounts");
  for (const [section, name] of [["general", "12a-settings-general"], ["privacy", "12b-settings-privacy-and-data"], ["developer", "12c-settings-developer"], ["about", "12d-settings-about"], ["engine", "12e-settings-browser-engine"]]) {
    await openCore("settings", { section });
    await page.waitForTimeout(500);
    await snap(name);
  }

  await page.click('button.app-btn[aria-label="Portal"]').catch(() => {});
  await page.waitForTimeout(2500);
  await snap("13-portal-app");

  await page.click('button.app-btn[aria-label="Browser"]').catch(() => {});
  await page.waitForTimeout(1500);
  await snap("14-browser");

  // First-time sign-up from Settings > Accounts > Connect a portal > Create an account (the demo portal is self-serve).
  await openCore("settings", { section: "accounts" });
  await page.getByRole("button", { name: "Connect a portal" }).first().click();
  await page.getByRole("radio", { name: "Create an account" }).click().catch(async () => { await page.getByText("Create an account", { exact: true }).click(); });
  await page.getByLabel("Portal address").fill(P);
  await page.getByLabel("Your name").fill("Nia New");
  await page.getByLabel("Email").fill("nia.new@acme.test");
  await page.getByLabel("Choose a password").fill("a-long-password");
  await snap("15-create-account");
  await page.getByRole("button", { name: "Create account" }).click();
  let created = false;
  for (let i = 0; i < 30 && !created; i++) { await sleep(300); created = ((await api("GET", "/api/v1/accounts")).body ?? []).some((a) => a.user?.email === "nia.new@acme.test"); }
  check(created, "Create an account signs up on the portal and connects it");

  const real = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED|net::ERR_/.test(e));
  check(real.length === 0, "no console errors in the shell or apps", [...new Set(real)]);

  // Last, because only a passphrase or the recovery key opens Mini again: Lock now covers the shell with the lock screen.
  const locked = await api("POST", "/api/v1/data-protection/lock", { reason: "manual" });
  check(locked.status === 200 && locked.body?.state === "locked", "Lock now locks Mini", locked.body);
  await page.waitForSelector('[data-testid="lock-screen"]', { timeout: 15000 }).catch(() => {});
  check(await page.locator('[data-testid="lock-screen"]').count() === 1, "the lock screen covers the shell");
  await page.waitForTimeout(400);
  await snap("16-locked");
} finally {
  await browser?.close();
  for (const p of procs) p.kill();
  if (process.env.KEEP !== "1") rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : `\nall checks passed; screenshots in ${SHOTS}`);
process.exit(failures ? 1 : 0);
