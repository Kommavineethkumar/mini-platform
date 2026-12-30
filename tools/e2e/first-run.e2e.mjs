// Prompt 5: a person joins a team, from the invite to a first run with the team's apps and policy in place.
//
// A fresh Mini profile (the real binary, no accounts) and a scratch Portal on its own data folder. The Portal's owner
// publishes Notes, an organisation template that requires it, a workspace, and the "apps" policy (updates are
// off); invites one person. Then a person does what the onboarding page asks of them: Choose each step, Join my
// organisation, an expired invite (refused in plain words), the real invite, Continue through every step, Just look around.
// Checks: the account is Acme's, the workspace is the team's, the required app is installed and cannot be removed,
// and the policy is in force on the joiner's Mini (the host's effective policy and Notes' update policy locked to Off).
//
//   node tools/e2e/first-run.e2e.mjs --binary target/debug/mini
//
// Needs packages/.local/dev.mini.notes.minipkg (pnpm build). Nothing is published outside the scratch Portal.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { check, done, snap, openLibrary } from "./lib.mjs";

// The binary comes from --binary, or from MINI_E2E_BINARY, which is how the gate runs this script (no arguments).
const bi = process.argv.indexOf("--binary");
const binArg = bi >= 0 ? process.argv[bi + 1] : process.env.MINI_E2E_BINARY;
if (!binArg) { console.error("usage: node tools/e2e/first-run.e2e.mjs --binary <path to mini> (or set MINI_E2E_BINARY)"); process.exit(2); }
const BIN = resolve(binArg);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PKG = resolve("packages/.local/dev.mini.notes.minipkg");
if (!existsSync(BIN)) { console.error(`no mini binary at ${BIN}`); process.exit(2); }
if (!existsSync(PKG)) { console.error("packages/.local/dev.mini.notes.minipkg is missing: run pnpm build"); process.exit(2); }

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
// Setup calls must work or the run is meaningless: fail at the call, naming the route and the status.
const must = (what, r) => { if (r.status !== 200) throw new Error(`setup: ${what} answered ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };
must("register the owner", await portal("POST", "/auth/register", { ...owner, name: "Owner", setupCode: code }));
const ownerToken = must("owner login", await portal("POST", "/auth/login", owner)).token;
const org = must("create the org", await portal("POST", "/orgs", { name: "Acme", slug: "acme" }, ownerToken)).org.id;
const wsId = must("create the workspace", await portal("POST", `/orgs/${org}/workspaces`, { name: "Engineering" }, ownerToken)).workspace.id;
const form = new FormData();
form.set("file", new Blob([readFileSync(PKG)]), "dev.mini.notes.minipkg"); form.set("scopeKind", "org"); form.set("scopeId", org);
const published = await portal("POST", "/packages", null, ownerToken, form);
must("publish Notes", published);
must("create the required-app template", await portal("POST", `/orgs/${org}/templates`, { scopeKind: "org", name: "Starter", items: [{ packageId: "dev.mini.notes", required: true }] }, ownerToken));
must("draft the apps policy", await portal("PUT", `/orgs/${org}/policies/apps`, { autoUpdate: "off" }, ownerToken));
const policyPublished = await portal("POST", `/orgs/${org}/policies/apps/publish`, {}, ownerToken);
must("publish the apps policy", policyPublished);
const invite = async (email) => must(`invite ${email}`, await portal("POST", `/orgs/${org}/invites`, { email, role: "member", workspaceIds: [wsId] }, ownerToken));
const stale = await invite("late@acme.test");
const fresh = await invite("newhire@acme.test");
// "late" is invited, and a day passes: age that one invite in the Portal's own database.
// This is set-up, not a product step: it bypasses the Portal's own checks on purpose, and the expiry comparison that
// refuses the invite still runs in the real Portal. The values go in as parameters, not into the SQL text.
const db = new DatabaseSync(join(dir, "portal", "portal.db"), { timeout: 5000 });
const aged = db.prepare("UPDATE invites SET expires_at = ? WHERE id = ?").run(Date.now() - 1000, stale.invite.id).changes;
db.close();

// ---- a fresh Mini profile with no account
const home = join(dir, "profile");
mkdirSync(home, { recursive: true });
let hout = "";
// The keystore is a key file in the profile, never the login Keychain (a caller's own MINI_KEYSTORE still wins; see lib.mjs).
const hp = spawn(BIN, ["serve", "--dev", "--port", String(HP), "--profile", home], { env: { MINI_KEYSTORE: "keyfile", ...process.env }, stdio: ["ignore", "pipe", "pipe"] });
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
/** The sidebar's All apps button; its name also says how many apps are behind it. */
const allApps = () => page.getByRole("button", { name: /^All apps/ }).first();
const text = () => page.locator("body").textContent();

console.log("Task 14: joining a team, from an invite to a first run");
await check("the Portal's owner set the team up (Notes, a required-app template, a workspace, a published policy, two invites)", async () => {
  if (published.status !== 200 || policyPublished.status !== 200) throw new Error(`publish ${published.status}, policy ${policyPublished.status}`);
  if (!stale.token || !fresh.token) throw new Error("no invite tokens");
  if (aged !== 1) throw new Error(`ageing the invite changed ${aged} rows, not one`);
});

await check("a fresh Mini has no account and onboarding is waiting", async () => {
  const ctx = (await host("GET", "/contexts")).body;
  if ((ctx.accounts ?? []).length !== 0) throw new Error(`accounts: ${JSON.stringify(ctx.accounts)}`);
  await page.goto(`http://127.0.0.1:${HP}/`);
  await button("Choose each step").waitFor();
});

await check("Join my organisation, Choose each step, then Continue leads to the join form", async () => {
  await page.getByRole("radio", { name: /Join my organisation/ }).first().click();
  await button("Choose each step").click();
  await page.getByRole("heading", { name: "Name your workspace" }).waitFor();
  await button("Continue").click();
  await page.getByLabel("Invite link or code").first().waitFor();
  // The progress is a named stepper: the join path's steps by name, the join step being the current one.
  const stepper = page.getByRole("list", { name: "Setup progress" });
  await stepper.waitFor();
  const current = await stepper.locator('li[aria-current="step"] .step-label').allTextContents();
  if (current.join("|") !== "Join portal") throw new Error(`the stepper's current step is ${JSON.stringify(current)}, not "Join portal"`);
  const names = await stepper.locator(".step-label").allTextContents();
  // "How should Mini browse?" is asked only where there is more than one way: a Mini without a window has just the one.
  if (names.join("|") !== "Workspace|Join portal|Your organisation|Apps|Model") throw new Error(`the stepper's steps are ${JSON.stringify(names)}`);
});

const fill = async (token, email) => {
  await page.getByLabel("Invite link or code").first().fill(token);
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
  await page.getByRole("heading", { name: "Acme manages a few things" }).waitFor();
  for (const want of ["newhire@acme.test", "Notes", "Engineering"]) await waitFor(async () => (await text()).includes(want), `the team panel shows ${want}`);
  await snap(page, "first-run-joined");
});

await check("onboarding continues through every step to the last one", async () => {
  const at = (title) => page.getByRole("heading", { name: title }).waitFor();
  await button("Continue").click();
  await at("Pick your starter apps");
  await page.getByRole("button", { name: /^Continue with \d+/ }).first().click();
  await at("Connect a model");
  await button("Continue").click();                 // model (nothing found: skipped by Continue)
  await page.getByRole("heading", { name: "What do you want to do first?" }).waitFor();
  await page.getByText("You’re all set").waitFor(); // the goals can be picked before this; the checks below need every app in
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

await check("Just look around finishes onboarding", async () => {
  await button("Just look around").click();
  // Onboarding is over when the button is gone and the Dashboard's own control is there; no wait is allowed to fail quietly.
  await button("Just look around").waitFor({ state: "detached" });
  await allApps().waitFor();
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
  // A valid value: only the organisation's lock can refuse it (an invalid value would be refused whatever the lock does).
  const put = await host("PUT", "/apps/dev.mini.notes/update-policy", { value: "click" });
  const refusal = put.body?.error;
  if (put.status !== 403 || refusal?.code !== "denied_by_rule" || refusal?.message !== "Your organisation decides how apps update, so this cannot be changed here.") {
    throw new Error(`the lock's refusal was ${put.status} ${JSON.stringify(put.body).slice(0, 300)}`);
  }
  const after = (await host("GET", "/apps/dev.mini.notes/update-policy")).body;
  if (after.value !== "off") throw new Error(`the refused change altered the policy: ${JSON.stringify(after)}`);
});

await check("the used invite cannot be used again, by anyone", async () => {
  const members = async () => (await portal("GET", `/orgs/${org}/members`, null, ownerToken)).body?.members?.length;
  const before = await members();
  if (!(before >= 2)) throw new Error(`members before the replays: ${before}`);
  // The invite must really be spent before any replay means anything: the preview route says "accepted" only for a spent invite,
  // so a still-pending invite (which the joiner's call below would accept) fails here.
  const preview = await portal("GET", `/invites/${fresh.token}/preview`);
  if (preview.status !== 200 || preview.body?.status !== "accepted") throw new Error(`the used invite is not shown as accepted: ${preview.status} ${JSON.stringify(preview.body).slice(0, 200)}`);
  // the joiner's own replay (a retry) gets the same answer as the first time and changes nothing
  const joinerToken = must("the joiner signs in", await portal("POST", "/auth/login", { email: "newhire@acme.test", password: "hire-pass-1234" })).token;
  const own = await portal("POST", "/invites/accept", { token: fresh.token }, joinerToken);
  if (own.status !== 200) throw new Error(`the joiner's own replay: ${own.status} ${JSON.stringify(own.body).slice(0, 200)}`);
  // another signed-in account holding the spent link is refused
  const other = await portal("POST", "/invites/accept", { token: fresh.token }, ownerToken);
  if (other.status !== 400 || other.body?.error?.message !== "This invite is accepted.") {
    throw new Error(`another account's replay: ${other.status} ${JSON.stringify(other.body).slice(0, 200)}`);
  }
  const after = await members();
  if (after !== before) throw new Error(`members changed by replays: ${before} -> ${after}`);
});

await check("the Dashboard shows the team's workspace, and Notes opens from All apps with its own editor", async () => {
  const t = await text();
  if (!t.includes("Engineering")) throw new Error("the workspace menu does not show Engineering");
  await allApps().click();
  await page.getByRole("dialog", { name: "All apps" }).getByRole("button", { name: "Notes", exact: true }).first().click();
  // Only the Notes app itself shows "Write your first note" (or, with notes, "Capture a thought") and "New note", so a team panel or a menu entry cannot satisfy this.
  const notesFrame = () => page.frames().find((f) => f.url().includes("/apps/dev.mini.notes/"));
  await waitFor(async () => { const f = notesFrame(); return f && /Write your first note|Capture a thought/.test(await f.locator("body").textContent()) && await f.getByRole("button", { name: /New note/ }).first().isVisible(); }, "the Notes editor in its own frame");
});

await check("the team's policy shows on the person's screen: Notes' settings say the organisation requires it and decides its updates", async () => {
  await openLibrary(page);
  await page.getByText(/^Installed/).first().click();
  await page.getByText("Notes", { exact: true }).last().click();
  for (const want of ["Required by your organisation", "Your organisation sets this.", "Your organisation decides this."]) {
    await waitFor(async () => (await text()).includes(want), `the settings page says "${want}"`);
  }
  await snap(page, "first-run-policy");
});

await browser.close().catch(() => {});
done(errors);
