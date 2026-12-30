// Prompt: setting up a portal, or joining one, always ends with a team workspace to work in, and every state says what to do.
// Real `mini` binary: a scratch portal, a fresh profile per person, the shell in Chrome.
//   node tools/e2e/portal-team.e2e.mjs --binary target/debug/mini
// (MINI_E2E_BINARY works too; set MINI_DEV_UI=$PWD/ui/shell/dist to try a shell newer than the binary's.)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { check, done, snap, openSettingsTab } from "./lib.mjs";

const bi = process.argv.indexOf("--binary");
const binArg = bi >= 0 ? process.argv[bi + 1] : process.env.MINI_E2E_BINARY;
if (!binArg) { console.error("usage: node tools/e2e/portal-team.e2e.mjs --binary <path to mini> (or set MINI_E2E_BINARY)"); process.exit(2); }
const BIN = resolve(binArg);
if (!existsSync(BIN)) { console.error(`no mini binary at ${BIN}`); process.exit(2); }
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const dir = mkdtempSync(join(tmpdir(), "mini-portal-team-"));
const procs = new Set();
const cleanup = () => { for (const p of procs) { try { p.kill("SIGKILL"); } catch {} } try { rmSync(dir, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
const waitFor = async (fn, what, ms = 20000) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() > end) throw new Error(`timeout: ${what}`); await sleep(100); } };

// The keystore is a key file in the profile: a computer with no keychain of its own would keep the vault locked (see lib.mjs).
const env = { MINI_KEYSTORE: "keyfile", ...process.env };
/** `resume` starts the portal again on the data and port of an earlier run (a restart): there is no setup code to wait for then. */
async function startPortal(name, resume) {
  const port = resume?.port ?? await freePort(); let out = "";
  const p = spawn(BIN, ["portal", "--data", join(dir, name), "--listen", `127.0.0.1:${port}`], { env, stdio: ["ignore", "pipe", "pipe"] });
  procs.add(p); p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  const url = `http://127.0.0.1:${port}`;
  let code;
  if (resume) await waitFor(() => fetch(`${url}/portal/v1/health`).then((r) => r.status > 0), "portal restart");
  else code = (await waitFor(() => /Setup code: ([\w-]+)/.exec(out), "portal setup code"))[1];
  const call = async (method, path, body, token) => {
    const r = await fetch(`${url}/portal/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  return { url, port, code, call, kill: () => { p.kill("SIGKILL"); procs.delete(p); } };
}

async function startHost(name) {
  const home = join(dir, name); mkdirSync(home, { recursive: true });
  const port = await freePort(); let out = "";
  const h = spawn(BIN, ["serve", "--dev", "--port", String(port), "--profile", home], { env, stdio: ["ignore", "pipe", "pipe"] });
  procs.add(h); h.stdout.on("data", (d) => (out += d)); h.stderr.on("data", (d) => (out += d));
  await waitFor(() => existsSync(join(home, "runtime.json")) && /Mini host running/.test(out), "host start");
  const token = JSON.parse(readFileSync(join(home, "runtime.json"), "utf8")).shellToken;
  const api = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  };
  return { base: `http://127.0.0.1:${port}`, api, kill: () => { h.kill("SIGKILL"); procs.delete(h); } };
}

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
const errors = [];
const btn = (page, name) => page.getByRole("button", { name, exact: true }).first();
const newPage = async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15000);
  page.on("console", (m) => { if (m.type() === "error" && !/status of (0|4\d\d|5\d\d)|Failed to load resource/.test(m.text())) errors.push(`console.error: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return page;
};
const shape = (tree) => tree.accounts.flatMap((a) => a.orgs.map((o) => ({ org: o.name, role: o.role, workspaces: o.workspaces.map((w) => w.name) })));
const heading = async (page) => ((await page.locator("h1").first().textContent()) ?? "").trim();

/** Welcome asks who Mini is for first; the way chosen there leads to the workspace's name, and past it to that way's own steps. */
async function pastWelcome(page, way, go) {
  await page.getByRole("radio", { name: way }).click();
  await btn(page, go).click();
  await page.getByRole("heading", { name: "Name your workspace" }).waitFor();
  await btn(page, "Continue").click();
}

async function operatorToTeamForm(page, host, portal, email = "olive@acme.test") {
  await page.goto(`${host.base}/`);
  await pastWelcome(page, /Set up a team portal/, "Continue");
  await page.getByText("Team server", { exact: true }).first().click();
  await btn(page, "Enter portal address").click();
  await page.getByText("Create an account", { exact: true }).first().click();
  await page.getByLabel("Portal address").first().fill(portal.url);
  await page.getByLabel("Your name").first().fill("Olive Operator");
  await page.getByLabel("Email").first().fill(email);
  await page.getByLabel("Password").first().fill("operator-pass-123");
  await page.getByLabel(/Setup code/).first().fill(portal.code);
  await btn(page, "Create account").click();
  await page.getByLabel("Team name").waitFor();
}

// ---- a new portal's operator: the account, then the team and its first workspace, in the same walk
const portalA = await startPortal("portal-a");
const hostA = await startHost("profile-a");
const pageA = await newPage();
await check("a new portal has no team, and the operator is asked to name one right after creating the account", async () => {
  await operatorToTeamForm(pageA, hostA, portalA);
  if ((await heading(pageA)) !== "Set up your team") throw new Error(`heading: ${await heading(pageA)}`);
  const tree = await hostA.api("GET", "/contexts");
  if (shape(tree).length !== 0) throw new Error(`the portal already had an organisation: ${JSON.stringify(shape(tree))}`);
  if ((await pageA.getByText("Connected", { exact: true }).count()) !== 1) throw new Error("the connected pill shows more than once");
  if ((await pageA.getByLabel("Team name").inputValue()) !== "Acme") throw new Error("the team name is not suggested from the email");
  await snap(pageA, "portal-team-form");
});
await check("an empty team name is refused in words and nothing is created", async () => {
  await pageA.getByLabel("Team name").fill("");
  await btn(pageA, "Create team and workspace").click();
  await pageA.getByText("Give the team a name.").waitFor();
  if (shape(await hostA.api("GET", "/contexts")).length !== 0) throw new Error("an organisation was created for an empty name");
  await pageA.getByLabel("Team name").fill("Acme");
});
await check("when the portal does not answer the page says it is offline and creates nothing", async () => {
  portalA.kill();
  await btn(pageA, "Create team and workspace").click();
  await pageA.getByRole("heading", { name: "Your Portal is offline" }).waitFor();
  await btn(pageA, "Check Portal again").waitFor();
  if (shape(await hostA.api("GET", "/contexts")).length !== 0) throw new Error("an organisation was created while the portal was down");
});
await check("the operator walks on with the team workspace made, signed in and selected", async () => {
  // a portal restarted on the same data is the same portal; here a second one stands in, so take the operator there instead
  const portalA2 = await startPortal("portal-a2");
  const pageA2 = await newPage();
  const hostA2 = await startHost("profile-a2");
  await operatorToTeamForm(pageA2, hostA2, portalA2);
  await btn(pageA2, "Create team and workspace").click();
  await pageA2.getByRole("heading", { name: /Acme manages/ }).waitFor();
  const s = shape(await hostA2.api("GET", "/contexts"));
  if (JSON.stringify(s) !== JSON.stringify([{ org: "Acme", role: "owner", workspaces: ["General"] }])) throw new Error(JSON.stringify(s));
  const active = (await hostA2.api("GET", "/contexts")).active.workspace;
  if (!active.includes("/")) throw new Error(`the active workspace is still personal: ${active}`);
  await snap(pageA2, "portal-team-created");
  portalA2.kill(); hostA2.kill(); await pageA2.close();
});

// ---- a person who joins by invite
const portalB = await startPortal("portal-b");
const op = (await portalB.call("POST", "/auth/register", { email: "o@acme.test", password: "operator-pass-123", name: "O", setupCode: portalB.code })).body.token;
const org = (await portalB.call("POST", "/orgs", { name: "Acme" }, op)).body.org.id;
const ws = (await portalB.call("POST", `/orgs/${org}/workspaces`, { name: "Engineering" }, op)).body.workspace.id;
const invite = async (email, workspaceIds) => (await portalB.call("POST", `/orgs/${org}/invites`, { email, role: "member", workspaceIds }, op)).body.token;
async function joinByInvite(tag, email) {
  const token = await invite(email, tag === "with" ? [ws] : []);
  const host = await startHost(`profile-${tag}`); const page = await newPage();
  await page.goto(`${host.base}/`);
  await pastWelcome(page, /Join my organisation/, "Choose each step");
  await page.getByLabel("Invite link or code").first().fill(token);
  await page.getByLabel("Portal address").first().fill(portalB.url);
  await page.getByLabel("Your name").first().fill("Mem");
  await page.getByLabel("Email").first().fill(email);
  await page.getByLabel("Password").first().fill("member-pass-1234");
  await page.getByRole("button", { name: /^Join/ }).last().click();
  // With a workspace the page is "Acme manages a few things"; with none it is "Connected to Acme".
  await page.getByRole("heading", { name: /Acme manages|Connected to Acme/ }).waitFor();
  return { host, page };
}
await check("a member invited to a workspace lands in it", async () => {
  const { host, page } = await joinByInvite("with", "with@acme.test");
  const s = shape(await host.api("GET", "/contexts"));
  if (JSON.stringify(s[0]?.workspaces) !== JSON.stringify(["Engineering"])) throw new Error(JSON.stringify(s));
  if ((await host.api("GET", "/contexts")).active.workspace.startsWith("local:")) throw new Error("still on the personal workspace");
  await page.close(); host.kill();
});
await check("a plain member invited to no workspace is told to ask an owner or admin, not given a form", async () => {
  const { host, page } = await joinByInvite("none", "none@acme.test");
  await page.getByText(/not in a workspace yet/).waitFor();
  await page.getByText(/Ask an owner or admin/).waitFor();
  if (await page.getByLabel("First workspace").count()) throw new Error("a member was offered a workspace form");
  await snap(page, "portal-team-member-none");
  await page.close(); host.kill();
});

// ---- more states of the same form
await check("a public mail address gives the person's name plus 'team', never the provider; an IP-address mail host does the same", async () => {
  for (const [tag, email] of [["gmail", "olive@gmail.com"], ["ip", "olive@127.0.0.1"]]) {
    const portal = await startPortal(`portal-${tag}`); const host = await startHost(`profile-${tag}`); const page = await newPage();
    await operatorToTeamForm(page, host, portal, email);
    const v = await page.getByLabel("Team name").inputValue();
    if (v !== "Olive Operator team") throw new Error(`${email}: suggested "${v}"`);
    if (tag === "gmail") await snap(page, "portal-team-public-mail");
    await page.close(); host.kill(); portal.kill();
  }
});
await check("a team name the portal already has is refused in words", async () => {
  const portal = await startPortal("portal-taken"); const host = await startHost("profile-taken"); const page = await newPage();
  await operatorToTeamForm(page, host, portal);
  const acct = (await host.api("GET", "/contexts")).accounts[0].id;
  await host.api("POST", `/portal/${acct}/orgs`, { name: "Acme" }); // someone else's team of that name appears while the form is open
  await btn(page, "Create team and workspace").click();
  await page.getByText("That name is already taken on this portal. Choose another.").waitFor();
  await snap(page, "portal-team-taken");
  await page.close(); host.kill(); portal.kill();
});
await check("a portal that is stopped mid-setup and started again: an offline card, then the same form with the typed names kept, then it works", async () => {
  const portal = await startPortal("portal-restart"); const host = await startHost("profile-restart"); const page = await newPage();
  await operatorToTeamForm(page, host, portal);
  await page.getByLabel("Team name").fill("Acme Labs"); await page.getByLabel("First workspace").fill("Core");
  portal.kill();
  await btn(page, "Create team and workspace").click();
  await page.getByRole("heading", { name: "Your Portal is offline" }).waitFor();
  await btn(page, "Check Portal again").click();
  await btn(page, "Check Portal again").waitFor(); // still down, so the card stays
  const again = await startPortal("portal-restart", { port: portal.port });
  // Mini often sees by itself that the portal is back, and then the card is gone before it can be pressed.
  await btn(page, "Check Portal again").click({ timeout: 2000 }).catch(() => {});
  await page.getByLabel("Team name").waitFor();
  if ((await page.getByLabel("Team name").inputValue()) !== "Acme Labs" || (await page.getByLabel("First workspace").inputValue()) !== "Core") throw new Error("the typed names were lost");
  await btn(page, "Create team and workspace").click();
  await page.getByRole("heading", { name: /Acme Labs manages/ }).waitFor();
  const s = shape(await host.api("GET", "/contexts"));
  if (JSON.stringify(s) !== JSON.stringify([{ org: "Acme Labs", role: "owner", workspaces: ["Core"] }])) throw new Error(JSON.stringify(s));
  await page.close(); host.kill(); again.kill();
});
await check("a member with no workspace who opens Settings › Accounts › Workspaces is told to ask an owner or admin, with no form", async () => {
  const { host, page } = await joinByInvite("settings", "settings@acme.test");
  await page.evaluate(() => { localStorage.setItem("mini.onboarded", "true"); localStorage.removeItem("mini.onboarding.progress"); });
  await page.reload();
  await openSettingsTab(page, "Accounts", "Workspaces");
  await page.getByText(/Ask an owner or admin/).waitFor();
  if (await page.getByLabel("First workspace").count()) throw new Error("a member was offered a workspace form in Settings");
  await snap(page, "portal-team-settings-member");
  await page.close(); host.kill();
});

await browser.close();
portalB.kill();
done(errors);
