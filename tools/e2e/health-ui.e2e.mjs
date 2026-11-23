#!/usr/bin/env node
// Prompt 49: the operator's Server screen, rendered. One disposable portal and two real `mini serve --dev` hosts (the
// operator's and a plain member's) in the real shell with the packed Portal app, during ONE simulated failure (a backup
// report older than the policy). Asserts the Backup row and its status text appear for the operator, that Collaboration
// events are not shown as a failure, and that a member sees no Server section and no health table.
//
//   node tools/pack-apps.mjs --apps portal --out /tmp/p49-pkgs      (the app must be built: pnpm --filter ./apps/portal build)
//   node tools/e2e/health-ui.e2e.mjs --binary target/debug/mini [--pkg /tmp/p49-pkgs/dev.mini.portal.minipkg]
// Inconclusive (exit 2, says so) when Chrome or the packed Portal app is missing. No real services, localhost only.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startRealHost } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, fb) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : fb; };
const binary = resolve(arg("binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const pkg = resolve(arg("pkg", join(root, "packages/dev.mini.portal.minipkg")));
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PW = "correct horse 12";
const log = (m) => console.log(`[health-ui ${new Date().toTimeString().slice(0, 8)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!existsSync(CHROME)) { log(`INCONCLUSIVE: Chrome not found at ${CHROME} (set CHROME=)`); process.exit(2); }
if (!existsSync(pkg)) { log(`INCONCLUSIVE: ${pkg} is missing (pack Portal first, see the header)`); process.exit(2); }

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const cleanups = [];
let failed = 0;
async function check(name, fn) { try { await fn(); log(`ok   ${name}`); } catch (e) { failed++; log(`FAIL ${name}: ${String(e.message ?? e).slice(0, 600)}`); } }
const must = (c, m) => { if (!c) throw new Error(m); };

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), "mini-health-ui-"));
  cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort(), portalUrl = `http://127.0.0.1:${port}`, data = join(tmp, "data");
  const p = spawn(binary, ["portal", "--data", data, "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_HOME: join(tmp, "home"), MINI_KEYSTORE: "keyfile", MINI_LOG_DIR: join(tmp, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  cleanups.push(() => p.kill("SIGTERM"));
  let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  for (let i = 0; !/Mini portal running at/.test(out); i++) { must(p.exitCode === null && i < 300, "mini portal did not start"); await sleep(100); }
  const setupCode = out.match(/Setup code:\s*([A-Z0-9-]{20,})/)?.[1];
  must(setupCode, "the fresh portal printed no setup code");
  const api = async (method, path, body, token) => { const r = await fetch(`${portalUrl}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, json: j }; };
  const op = await api("POST", "/auth/register", { email: "operator@health.test", name: "Operator", password: PW, setupCode });
  must(op.status < 300, `operator registration: ${op.status}`);
  const org = await api("POST", "/orgs", { name: "Health Co", slug: "health-co" }, op.json.token);
  must(org.status < 300, `org: ${org.status}`);
  const orgId = org.json.org.id;
  const ws = await api("POST", `/orgs/${orgId}/workspaces`, { name: "Engineering" }, op.json.token);
  must(ws.status < 300, `workspace: ${ws.status}`);
  const inv = await api("POST", `/orgs/${orgId}/invites`, { email: "member@health.test", role: "member", workspaceIds: [ws.json.workspace.id] }, op.json.token);
  must(inv.status < 300, `invite: ${inv.status}`);
  // the simulated failure: a backup report older than the policy (the format backup.py writes)
  writeFileSync(join(data, "backup-report.json"), JSON.stringify({ takenAt: Date.now() - 3 * 24 * 3600 * 1000 }));

  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
  cleanups.push(() => browser.close());
  const openPortal = async (email, body) => {
    const h = await startRealHost(binary);
    cleanups.push(() => h.close());
    const call = async (m, path, b) => { const r = await fetch(h.url + path, { method: m, headers: { Authorization: `Bearer ${h.shellToken}`, "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, json: j }; };
    const acct = await call("POST", "/api/v1/accounts", { portalUrl, email, password: PW, ...body });
    must(acct.status < 300, `${email} account on the host: ${acct.status} ${JSON.stringify(acct.json).slice(0, 200)}`);
    const tree = (await call("GET", "/api/v1/contexts")).json, mine = tree.accounts.find((a) => a.id === acct.json.id), o = mine?.orgs?.[0];
    must(o, `${email}: the host sees no organisation for the account`);
    const put = await call("PUT", "/api/v1/contexts/active", { account: acct.json.id, org: o.id, workspace: o.workspaces[0].id });
    must(put.status < 300, `${email}: making the account active: ${put.status}`);
    const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: pkg } });
    if (r.json?.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.json.review.id, grants: r.json.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    await page.goto(h.url);
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
    const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
    if (await fav.count()) await fav.click({ timeout: 15000 });
    else { await page.getByRole("button", { name: /All apps/ }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Portal", exact: true }).first().click({ timeout: 15000 }); }
    const frame = () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes("/apps/dev.mini.portal/")).at(-1);
    let f; for (let i = 0; !(f = frame()) && i < 300; i++) await sleep(100);
    must(f, "the Portal frame did not open");
    return { page, f };
  };

  await check("operator: Server screen shows the Backup row as stale, and events are not a failure", async () => {
    const { page, f } = await openPortal("operator@health.test", {});
    try { await f.getByRole("button", { name: "Server", exact: true }).first().click({ timeout: 20000 }); }
    catch (e) { await page.screenshot({ path: join(process.env.MINI_SHOTS ?? tmpdir(), "health-ui-fail.png") }); throw new Error(`no Server nav: ${(await f.locator("body").innerText().catch(() => "?")).slice(0, 300).replace(/\s+/g, " ")}`); }
    await f.getByText("Service health").waitFor({ timeout: 20000 });
    const row = f.getByRole("row").filter({ hasText: "Backup" });
    try { await row.waitFor({ timeout: 20000 }); } catch (e) { throw new Error(`no Backup row; the screen says: ${(await f.locator("body").innerText().catch(() => "?")).slice(0, 700).replace(/\s+/g, " ")}`); }
    const text = (await row.innerText()).toLowerCase();
    must(text.includes("stale"), `the Backup row does not read stale: ${text}`);
    must(text.includes("recovering the portal after data loss"), `the Backup row does not name the affected workflow: ${text}`);
    must(await f.getByRole("row").filter({ hasText: "Sign-in" }).count() === 1, "no Sign-in row");
    const ev = f.getByRole("row").filter({ hasText: "Collaboration events" });
    must(!(await ev.innerText()).toLowerCase().includes("down"), "an idle event stream is shown as down");
    await sleep(500); await page.screenshot({ path: join(process.env.MINI_SHOTS ?? tmpdir(), "health-ui-operator.png") });
  });
  await check("member: no Server section and no health table", async () => {
    const { page, f } = await openPortal("member@health.test", { name: "Member", inviteToken: inv.json.token });
    await f.getByRole("button", { name: "Messages", exact: true }).first().waitFor({ timeout: 30000 });
    must(await f.getByRole("button", { name: "Server", exact: true }).count() === 0, "a member sees a Server section");
    must(await f.getByText("Service health").count() === 0, "a member sees the health table");
    await page.close();
  });
}

try { await main(); } catch (e) { failed++; log(`FAIL setup: ${String(e.message ?? e).slice(0, 600)}`); }
for (const c of cleanups.reverse()) { try { await c(); } catch {} }
log(failed ? `${failed} failed` : "all checks ok");
process.exit(failed ? 1 : 0);
