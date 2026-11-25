// Prompt 5: a person joins a team, from the invite to a first run with the team's apps and policy in place.
//
// A fresh Mini profile (the real binary, no accounts) and a scratch Portal on its own data folder. The Portal's owner
// publishes Notes, an organisation template that requires it, a workspace, and the "apps" policy (updates are
// off); invites one person. Then a person does what the onboarding page asks of them: Get started, Join my
// organisation, an expired invite (refused in plain words), the real invite, Continue through every step, Open Dashboard.
// Checks: the account is Acme's, the workspace is the team's, the required app is installed and cannot be removed,
// and the policy is in force on the joiner's Mini (the host's effective policy and Notes' update policy locked to Off).
//
//   node tools/e2e/first-run.e2e.mjs --binary target/debug/mini
//
// Needs packages/dev.mini.notes.minipkg (pnpm build) and `sqlite3` (to age one invite). Nothing is published outside the scratch Portal.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { check, done, snap } from "./lib.mjs";

const bi = process.argv.indexOf("--binary");
if (bi < 0 || !process.argv[bi + 1]) { console.error("usage: node tools/e2e/first-run.e2e.mjs --binary <path to mini>"); process.exit(2); }
const BIN = resolve(process.argv[bi + 1]);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PKG = resolve("packages/dev.mini.notes.minipkg");
if (!existsSync(BIN)) { console.error(`no mini binary at ${BIN}`); process.exit(2); }
if (!existsSync(PKG)) { console.error("packages/dev.mini.notes.minipkg is missing: run pnpm build"); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const dir = mkdtempSync(join(tmpdir(), "mini-first-run-"));
const procs = [];
const cleanup = () => { for (const p of procs) { try { p.kill("SIGKILL"); } catch {} } try { rmSync(dir, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
const waitFor = async (fn, what, ms = 20000) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() > end) throw new Error(`timeout: ${what}`); await sleep(100); } };

// ---- the scratch Portal and what the team's owner sets up
const PP = await freePort(), HP = await freePort();
const PORTAL = `http://127.0.0.1:${PP}`;
let pout = "";
const pp = spawn(BIN, ["portal", "--data", join(dir, "portal"), "--listen", `127.0.0.1:${PP}`], { stdio: ["ignore", "pipe", "pipe"] });
procs.push(pp);
pp.stdout.on("data", (d) => (pout += d)); pp.stderr.on("data", (d) => (pout += d));
const code = (await waitFor(() => /Setup code: ([\w-]+)/.exec(pout), "portal setup code"))[1];
const portal = async (method, path, body, token, form) => {
  const r = await fetch(`${PORTAL}/portal/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(form ? {} : { "content-type": "application/json" }) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
};
const owner = { email: "owner@acme.test", password: "owner-pass-1234" };
await portal("POST", "/auth/register", { ...owner, name: "Owner", setupCode: code });
const ownerToken = (await portal("POST", "/auth/login", owner)).body.token;
const org = (await portal("POST", "/orgs", { name: "Acme", slug: "acme" }, ownerToken)).body.org.id;
const wsId = (await portal("POST", `/orgs/${org}/workspaces`, { name: "Engineering" }, ownerToken)).body.workspace.id;
const form = new FormData();
form.set("file", new Blob([readFileSync(PKG)]), "dev.mini.notes.minipkg"); form.set("scopeKind", "org"); form.set("scopeId", org);
const published = await portal("POST", "/packages", null, ownerToken, form);
await portal("POST", `/orgs/${org}/templates`, { scopeKind: "org", name: "Starter", items: [{ packageId: "dev.mini.notes", required: true }] }, ownerToken);
await portal("PUT", `/orgs/${org}/policies/apps`, { autoUpdate: "off" }, ownerToken);
const policyPublished = await portal("POST", `/orgs/${org}/policies/apps/publish`, {}, ownerToken);
const invite = async (email) => (await portal("POST", `/orgs/${org}/invites`, { email, role: "member", workspaceIds: [wsId] }, ownerToken)).body;
const stale = await invite("late@acme.test");
const fresh = await invite("newhire@acme.test");
// "late" is invited, and a day passes: age that one invite in the Portal's own database.
const aged = spawnSync("sqlite3", [join(dir, "portal", "portal.db"), `UPDATE invites SET expires_at = ${Date.now() - 1000} WHERE id = '${stale.invite.id}'`]);

// ---- a fresh Mini profile with no account
const home = join(dir, "profile");
mkdirSync(home, { recursive: true });
let hout = "";
const hp = spawn(BIN, ["serve", "--dev", "--port", String(HP), "--profile", home], { stdio: ["ignore", "pipe", "pipe"] });
procs.push(hp);
hp.stdout.on("data", (d) => (hout += d)); hp.stderr.on("data", (d) => (hout += d));
await waitFor(() => existsSync(join(home, "runtime.json")) && /Mini host running/.test(hout), "host start");
const HOST = `http://127.0.0.1:${HP}/api/v1`;
const hostToken = JSON.parse(readFileSync(join(home, "runtime.json"), "utf8")).shellToken;
const host = async (method, path, body) => {
  const r = await fetch(`${HOST}${path}`, { method, headers: { authorization: `Bearer ${hostToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
};

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
const errors = [];
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
page.setDefaultTimeout(15000);
// The expired invite's refusal (a 400 the page shows in words) is the one console error this run expects.
let expectRefusal = true;
page.on("console", (m) => { if (m.type() !== "error") return; if (expectRefusal && /status of 400/.test(m.text())) { expectRefusal = false; return; } errors.push(`console.error: ${m.text()}`); });
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
const button = (name) => page.getByRole("button", { name, exact: true }).first();
const text = () => page.locator("body").textContent();

console.log("Task 14: joining a team, from an invite to a first run");
await check("the Portal's owner set the team up (Notes, a required-app template, a workspace, a published policy, two invites)", async () => {
  if (published.status !== 200 || policyPublished.status !== 200) throw new Error(`publish ${published.status}, policy ${policyPublished.status}`);
  if (!stale.token || !fresh.token) throw new Error("no invite tokens");
  if (aged.status !== 0) throw new Error(`sqlite3: ${aged.stderr}`);
});

await check("a fresh Mini has no account and onboarding is waiting", async () => {
  const ctx = (await host("GET", "/contexts")).body;
  if ((ctx.accounts ?? []).length !== 0) throw new Error(`accounts: ${JSON.stringify(ctx.accounts)}`);
  await page.goto(`http://127.0.0.1:${HP}/`);
  await button("Get started").waitFor();
});

await check("Get started, Continue, then Join my organisation leads to the join form", async () => {
  await button("Get started").click();
  await button("Continue").click(); // the workspace name step
  await page.getByRole("radio", { name: /Join my organisation/ }).first().click();
  await button("Continue").click();
  await page.getByLabel("Invite link or token").first().waitFor();
});

const fill = async (token, email) => {
  await page.getByLabel("Invite link or token").first().fill(token);
  await page.getByLabel("Portal address").first().fill(PORTAL);
  await page.getByLabel("Your name").first().fill("New Hire");
  await page.getByLabel("Email").first().fill(email);
  await page.getByLabel("Choose a password").first().fill("hire-pass-1234");
};

await check("an expired invite is refused in plain words and nothing is joined", async () => {
  await fill(stale.token, "late@acme.test");
  await button("Join and register").click();
  await waitFor(async () => /This invite has expired\. Ask the person who invited you to send a new one\./.test(await text()), "the expired message");
  const ctx = (await host("GET", "/contexts")).body;
  if ((ctx.accounts ?? []).length !== 0) throw new Error("an account was made from an expired invite");
  await snap(page, "first-run-expired");
});

await check("the real invite joins the team and the join page moves on", async () => {
  await fill(fresh.token, "newhire@acme.test");
  await button("Join and register").click();
  await page.getByText("Acme manages a few things").waitFor();
  for (const want of ["newhire@acme.test", "Notes", "Engineering"]) await waitFor(async () => (await text()).includes(want), `the team panel shows ${want}`);
  await snap(page, "first-run-joined");
});

await check("onboarding continues through every step to the last one", async () => {
  await button("Continue").click();                 // browser engine
  await button("Continue").click();                 // starter apps
  await page.getByRole("button", { name: /^Continue with \d+/ }).first().click();
  await button("Continue").click();                 // model (nothing found: skipped by Continue)
  await page.getByText("You are set").waitFor();
});

await check("the last step shows the recovery key with Copy, Download and Print", async () => {
  await page.getByRole("button", { name: /Save recovery key/ }).first().click();
  const box = page.getByRole("group", { name: "Your recovery key" });
  await box.waitFor();
  const shown = (await box.textContent() ?? "").replace(/\s+/g, "");
  if (!/^[A-Z0-9]{32,}$/.test(shown)) throw new Error(`not a recovery key: ${shown.slice(0, 80)}`);
  for (const b of ["Copy", "Download", "Print"]) await button(b).waitFor();
  const doc = (await host("GET", "/data-protection/recovery-key")).body;
  if (!doc.pending || doc.recovery.key.replace(/[^A-Za-z0-9]/g, "") !== shown) throw new Error("the key on screen is not the host's pending key");
  await page.getByLabel("I saved my recovery key").check();
  await button("Done").click();
  await waitFor(async () => (await host("GET", "/data-protection/recovery-key")).body.pending === false, "the host records the key as saved");
  await snap(page, "first-run-recovery");
});

await check("Open Dashboard finishes onboarding", async () => {
  await button("Open Dashboard").click();
  await page.getByText("12 installed").first().waitFor({ state: "detached" }).catch(() => {});
  await snap(page, "first-run-done");
});

await check("the team's account, workspace and required app are on the joiner's Mini", async () => {
  const ctx = (await host("GET", "/contexts")).body;
  const orgs = JSON.stringify(ctx);
  if (!orgs.includes("Acme")) throw new Error(`no Acme in contexts: ${orgs.slice(0, 400)}`);
  if (!orgs.includes("Engineering")) throw new Error(`no Engineering workspace in contexts: ${orgs.slice(0, 400)}`);
  const apps = (await host("GET", "/apps")).body;
  const list = Array.isArray(apps) ? apps : apps.apps ?? [];
  const notes = list.find((a) => a.id === "dev.mini.notes");
  if (!notes) throw new Error("Notes is not installed");
  if (!notes.required) throw new Error(`Notes is installed but not marked required: ${JSON.stringify(notes).slice(0, 300)}`);
});

await check("the team's policy is in force: the host reads it and Notes' updates are locked to Off", async () => {
  const p = await host("GET", "/policy");
  if (p.status !== 200) throw new Error(`GET /policy ${p.status}`);
  if (p.body.org == null) throw new Error(`no organisation in the effective policy: ${JSON.stringify(p.body).slice(0, 300)}`);
  if (p.body.policy?.apps?.autoUpdate !== "off") throw new Error(`apps.autoUpdate in force is ${JSON.stringify(p.body.policy?.apps)}`);
  const u = (await host("GET", "/apps/dev.mini.notes/update-policy")).body;
  if (u.value !== "off" || u.locked !== true) throw new Error(`update policy ${JSON.stringify(u)}`);
  const put = await host("PUT", "/apps/dev.mini.notes/update-policy", { value: "auto-update" });
  if (put.status < 400) throw new Error("the person could change an update policy their organisation locked");
});

await check("the used invite cannot be used again, by anyone", async () => {
  const again = await portal("POST", "/invites/accept", { token: fresh.token });
  if (again.status < 400) throw new Error(`replaying a spent invite: ${again.status}`);
});

await check("the Dashboard shows the team's workspace and Notes is in All apps", async () => {
  const t = await text();
  if (!t.includes("Engineering")) throw new Error("the workspace menu does not show Engineering");
  await button("All apps").click();
  await page.getByText("Notes", { exact: true }).first().waitFor();
});

await browser.close().catch(() => {});
done(errors);
