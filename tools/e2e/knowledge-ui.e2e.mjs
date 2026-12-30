#!/usr/bin/env node
// The Knowledge page of the Portal app, rendered. One disposable portal, one local git repository in its data folder,
// and two real `mini serve --dev` hosts (an owner's and a plain member's) in the real shell with the packed Portal app.
// Asserts: an owner connects the repository from the page and sees it index; folders, an entry and a search read back;
// the status poll runs only while a sync is running and stops when a status read fails; coming back to the app reads
// once; a member browses without a Repository panel, never asks for the status, and never sees a folder closed to them;
// a folder on its way shows as loading with the old list gone, and a slow answer for an entry that was left never
// replaces the entry opened after it; a typed token is sent once and
// gone from the field after a save, and still there after a refused one; a portal without git shows its reason with
// the form switched off; Disconnect returns the page to "not connected".
//
//   pnpm --filter ./apps/portal build && node tools/pack-apps.mjs --apps portal --out /tmp/kn-pkgs
//   node tools/e2e/knowledge-ui.e2e.mjs --binary target/debug/mini --pkg /tmp/kn-pkgs/dev.mini.portal.minipkg
//
// Inconclusive (exit 2, says so) when Chrome, git or the packed Portal app is missing. No real services, localhost only.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer, request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startRealHost } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, fb) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : fb; };
const binary = resolve(arg("binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const pkg = resolve(arg("pkg", join(root, "packages/.local/dev.mini.portal.minipkg")));
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PW = "correct horse 12";
const NOT_CONNECTED = "has not connected a knowledge repository";
const log = (m) => console.log(`[knowledge-ui ${new Date().toTimeString().slice(0, 8)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!existsSync(CHROME)) { log(`INCONCLUSIVE: Chrome not found at ${CHROME} (set CHROME=)`); process.exit(2); }
if (!existsSync(pkg)) { log(`INCONCLUSIVE: ${pkg} is missing (pack Portal first, see the header)`); process.exit(2); }
try { execFileSync("git", ["--version"], { stdio: "ignore" }); } catch { log("INCONCLUSIVE: git is not on PATH"); process.exit(2); }

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const cleanups = [];
let failed = 0;
async function check(name, fn) { try { await fn(); log(`ok   ${name}`); } catch (e) { failed++; log(`FAIL ${name}: ${String(e.message ?? e).slice(0, 700)}`); } }
const must = (c, m) => { if (!c) throw new Error(m); };
const until = async (fn, what, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return; throw new Error(`timed out: ${what}`); };

/// Every call the hosts make to the portal goes through here, so the check can count the reads of one route and make
/// the status say what it needs: `fake.syncing` reports a sync as running, `fake.fail` answers the status with a 503,
/// `fake.unavailable` (a reason) reports the feature as not available. `fake.slow` ({ re, ms }) holds back the next read whose
/// address matches and `slowDone` says when it was answered. `fake.put` ({ status, bodies }) answers a save here instead of
/// passing it on, since the portal takes a token only with an https address and this check has no such host.
const seen = [];
const fake = { syncing: false, fail: false, unavailable: null, slow: null, slowDone: 0, put: null };
const STATUS = /\/knowledge\/repo(\?|$)/;
const count = (re, method = "GET", since = 0) => seen.filter((s) => s.at >= since && s.method === method && re.test(s.path)).length;
function startProxy(port, target) {
  const server = httpServer((req, res) => {
    seen.push({ at: Date.now(), method: req.method, path: req.url });
    const status = req.method === "GET" && STATUS.test(req.url);
    if (status && fake.fail) { req.resume(); res.writeHead(503, { "content-type": "application/json" }); res.end('{"error":{"code":"unavailable","message":"The portal is not answering."}}'); return; }
    if (fake.put && req.method === "PUT" && /\/knowledge\/repo$/.test(req.url)) {
      const put = fake.put, parts = [];
      req.on("data", (d) => parts.push(d));
      req.on("end", () => {
        put.bodies.push(Buffer.concat(parts).toString("utf8"));
        res.writeHead(put.status, { "content-type": "application/json" });
        res.end(put.status < 300 ? "{}" : '{"error":{"code":"invalid","message":"The check refused this save."}}');
      });
      return;
    }
    const headers = { ...req.headers, host: `127.0.0.1:${target}` };
    if (status) delete headers["accept-encoding"];
    const forward = (after) => {
      const up = httpRequest({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers }, (r) => {
        r.on("end", () => after?.());
        const over = { ...(fake.syncing ? { syncing: true } : {}), ...(fake.unavailable ? { available: false, reason: fake.unavailable } : {}) };
        if (!(status && r.statusCode === 200 && Object.keys(over).length)) { res.writeHead(r.statusCode, r.headers); r.pipe(res); return; }
        const parts = []; r.on("data", (d) => parts.push(d));
        r.on("end", () => {
          let body = Buffer.concat(parts);
          try { body = Buffer.from(JSON.stringify({ ...JSON.parse(body.toString("utf8")), ...over })); } catch {}
          const h = { ...r.headers, "content-length": String(body.length) }; delete h["transfer-encoding"];
          res.writeHead(200, h); res.end(body);
        });
      });
      up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.pipe(up);
    };
    if (fake.slow && req.method === "GET" && fake.slow.re.test(req.url)) {
      const ms = fake.slow.ms; fake.slow = null;
      setTimeout(() => forward(() => { fake.slowDone = Date.now(); }), ms);
      return;
    }
    forward();
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok(server)));
}

function fixture(dir) {
  const files = {
    "org/start-here.md": "# Start here\nWelcome to the handbook.\n",
    "workspaces/engineering/how-we-release.md": "# How we release\nWe cut a release train every Tuesday.\n",
    "workspaces/engineering/private/ACCESS": "read role:owner\n",
    "workspaces/engineering/private/salaries.md": "# Salaries\nThe salary bands for the zebracorn team.\n",
  };
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
  const git = (...a) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@knowledge.test", "-c", "commit.gpgsign=false", ...a], { cwd: dir, stdio: "ignore", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "fixture");
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), "mini-knowledge-ui-"));
  cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort(), data = join(tmp, "data");
  const p = spawn(binary, ["portal", "--data", data, "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_HOME: join(tmp, "home"), MINI_KEYSTORE: "keyfile", MINI_LOG_DIR: join(tmp, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  cleanups.push(() => p.kill("SIGTERM"));
  let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  for (let i = 0; !/Mini portal running at/.test(out); i++) { must(p.exitCode === null && i < 300, "mini portal did not start"); await sleep(100); }
  const setupCode = out.match(/Setup code:\s*([A-Z0-9-]{20,})/)?.[1];
  must(setupCode, "the fresh portal printed no setup code");
  const proxyPort = await freePort(), portalUrl = `http://127.0.0.1:${proxyPort}`;
  const proxy = await startProxy(proxyPort, port);
  cleanups.push(() => { proxy.closeAllConnections?.(); proxy.close(); });
  const api = async (method, path, body, token) => { const r = await fetch(`http://127.0.0.1:${port}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, json: j }; };
  const op = await api("POST", "/auth/register", { email: "owner@knowledge.test", name: "Owner", password: PW, setupCode });
  must(op.status < 300, `owner registration: ${op.status}`);
  const org = await api("POST", "/orgs", { name: "Knowledge Co", slug: "knowledge-co" }, op.json.token);
  must(org.status < 300, `org: ${org.status}`);
  const orgId = org.json.org.id;
  const ws = await api("POST", `/orgs/${orgId}/workspaces`, { name: "Engineering" }, op.json.token);
  must(ws.status < 300, `workspace: ${ws.status}`);
  const inv = await api("POST", `/orgs/${orgId}/invites`, { email: "member@knowledge.test", role: "member", workspaceIds: [ws.json.workspace.id] }, op.json.token);
  must(inv.status < 300, `invite: ${inv.status}`);
  fixture(join(data, "knowledge", "local", orgId, "notes"));

  const { chromium } = await import("playwright-core");
  const LAUNCH = { executablePath: CHROME, args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] };

  /// One `mini serve --dev` host signed in as `email`, with the packed Portal app installed.
  const hostFor = async (email, body) => {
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
    return { url: h.url, email };
  };

  const shot = (page, name) => page.screenshot({ path: join(process.env.MINI_SHOTS ?? tmpdir(), `knowledge-ui-${name}.png`) }).catch(() => {});
  const says = async (f) => ((await f.locator("body").textContent().catch(() => "?")) ?? "").replace(/\s+/g, " ");
  /// What the Knowledge section itself shows, without the app's navigation in front of it.
  const section = async (f) => { const t = await says(f); const i = t.lastIndexOf("Live Knowledge"); return (i < 0 ? t.slice(-700) : t.slice(i + 5, i + 705)); };
  const row = (f, list, name) => f.getByRole("list", { name: list }).getByRole("button", { name });

  /// The Knowledge page of `who`, in a browser of its own. A managed machine may close headless Chrome some thirty
  /// seconds after it starts, so no check keeps one longer than that: each opens its own and closes it.
  const withView = async (who, name, fn) => {
    const browser = await chromium.launch(LAUNCH);
    const started = Date.now();
    browser.on("disconnected", () => { if (Date.now() - started > 25000) log(`note: the browser of "${name}" was closed ${Math.round((Date.now() - started) / 1000)} s after it started`); });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(who.url);
      await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 20000 });
      const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
      if (await fav.count()) await fav.click({ timeout: 10000 });
      else { await page.getByRole("button", { name: /All apps/ }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Portal", exact: true }).first().click({ timeout: 10000 }); }
      const frame = () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes("/apps/dev.mini.portal/")).at(-1);
      let f = frame();
      for (let i = 0; !f && i < 150; i++) { await sleep(100); f = frame(); }
      must(f, "the Portal frame did not open");
      try {
        // The shell may restore the app's pane and load its frame a second time, which puts the app back on Home:
        // the section counts as open only once it has stayed open.
        const head = f.getByRole("heading", { name: "Knowledge", exact: true }).first();
        for (let i = 0; ; i++) {
          // Knowledge is a tab of the Library nav item.
          await f.getByRole("button", { name: "Library", exact: true }).first().click({ timeout: 10000 });
          await f.getByRole("tab", { name: "Knowledge", exact: true }).first().click({ timeout: 10000 });
          try { await head.waitFor({ timeout: 4000 }); await sleep(700); if (await head.isVisible()) break; } catch {}
          if (i >= 3) throw new Error("the Knowledge section did not open");
        }
        await fn({ page, f });
      } catch (e) { await shot(page, name); throw new Error(`${String(e.message ?? e).split("\n")[0]} | the page says: ${await section(f)}`); }
    } finally { await browser.close().catch(() => {}); }
  };
  /// The Repository panel's "More options" (branch, sign-in, Disconnect), open. It stays as the person left it.
  const options = async (f) => {
    const fold = f.getByRole("button", { name: /^More options/ });
    if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
    await f.getByRole("radiogroup", { name: "Sign-in" }).waitFor({ timeout: 5000 });
  };
  const view = (who, slug, title, fn) => check(title, () => withView(who, slug, fn));
  const shows = (f, text, ms = 10000) => f.getByText(text).first().waitFor({ timeout: ms });

  let owner = null;
  try { owner = await hostFor("owner@knowledge.test", {}); } catch (e) { failed++; log(`FAIL the owner's host: ${String(e.message ?? e).slice(0, 600)}`); return; }

  await view(owner, "start", "owner: the page starts not connected, with a Repository panel", async ({ f }) => {
    await shows(f, "No repository connected.");
    must(await f.getByText(NOT_CONNECTED).count() === 0, "an owner is shown the member's empty page instead of the panel");
    must(await f.getByText("Repository", { exact: true }).count() > 0, "no Repository panel");
    must(await f.getByRole("button", { name: "Add a source", exact: true }).isDisabled(), "Add a source is offered with no address typed");
    must(await f.getByRole("button", { name: "Sync now" }).count() === 0, "Sync now is offered with nothing connected");
  });
  if (failed) return;

  await view(owner, "connect", "owner: connecting from the page indexes the repository and shows its folders", async ({ page, f }) => {
    await f.getByPlaceholder("https://example.com/team/knowledge.git").fill("local:notes");
    await options(f);
    await f.getByRole("radio", { name: "None", exact: true }).click();
    const t0 = Date.now();
    await f.getByRole("button", { name: "Add a source", exact: true }).click();
    await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
    must(await row(f, "Folders", "Workspaces").count() === 1, "no Workspaces folder");
    must(count(/\/knowledge\/repo$/, "PUT", t0) === 1, `Add a source sent ${count(/\/knowledge\/repo$/, "PUT", t0)} writes`);
    await shows(f, /Last recorded sync/);
    await shot(page, "connected");
  });

  await view(owner, "quiet", "owner: with no sync running the status is read once and not again", async ({ f }) => {
    await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
    await sleep(2000);
    const t0 = Date.now();
    await sleep(7000);
    must(count(STATUS, "GET", t0) === 0, `${count(STATUS, "GET", t0)} status reads in 7 quiet seconds`);
    must(count(/\/knowledge\/tree/, "GET", t0) === 0, `${count(/\/knowledge\/tree/, "GET", t0)} folder reads in 7 quiet seconds`);
  });

  await view(owner, "read", "owner: a folder, a closed folder and an entry read back", async ({ page, f }) => {
    await row(f, "Folders", "Workspaces").click({ timeout: 15000 });
    await row(f, "Folders", "Engineering").click({ timeout: 10000 });
    await row(f, "Entries", "How we release").waitFor({ timeout: 10000 });
    must(await row(f, "Folders", "private").count() === 1, "an owner does not see the closed folder");
    must(await f.locator('[aria-current="page"]').filter({ hasText: "Engineering" }).count() === 1, "the open folder is not the current breadcrumb");
    await row(f, "Entries", "How we release").click();
    await shows(f, "release train every Tuesday");
    await shot(page, "entry");
    await f.getByRole("button", { name: /Back/ }).first().click();
    await row(f, "Entries", "How we release").waitFor({ timeout: 10000 });
  });

  await view(owner, "search", "owner: search finds an entry by its text and names its folder", async ({ page, f }) => {
    await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
    await f.getByPlaceholder("Search knowledge").fill("zebracorn");
    const hit = row(f, "Search results", "Salaries");
    await hit.waitFor({ timeout: 10000 });
    const hitText = (await hit.textContent()) ?? "";
    must(hitText.includes("private"), `the result does not name its folder: ${hitText}`);
    await shot(page, "search");
    await f.getByPlaceholder("Search knowledge").fill("");
    await row(f, "Folders", "Organisation").waitFor({ timeout: 10000 });
  });

  await view(owner, "poll", "owner: the status is polled while a sync runs, one read at a time, and the folder is read again when it ends", async ({ f }) => {
    try {
      await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
      fake.syncing = true;
      await f.getByRole("button", { name: "Refresh", exact: true }).click();
      await shows(f, /Syncing/);
      const t0 = Date.now();
      await sleep(7000);
      const polled = count(STATUS, "GET", t0);
      must(polled >= 2 && polled <= 4, `${polled} status reads in 7 s of a running sync (2 to 4 expected at one every 2 s)`);
      const t1 = Date.now();
      fake.syncing = false;
      await until(async () => !/Syncing/.test(await section(f)), "the status leaves Syncing", 8000);
      await until(() => count(/\/knowledge\/tree/, "GET", t1) >= 1, "the folder is read again when the sync ends", 5000);
      await sleep(4500);
      const after = count(STATUS, "GET", Date.now() - 4000);
      must(after === 0, `${after} status reads in the 4 s after the sync ended`);
    } finally { fake.syncing = false; }
  });

  await view(owner, "poll-fail", "owner: a failed status read stops the poll, and Refresh starts it again", async ({ page, f }) => {
    try {
      await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
      fake.syncing = true;
      await f.getByRole("button", { name: "Refresh", exact: true }).click();
      await shows(f, /Syncing/);
      fake.fail = true;
      await sleep(3000);
      const t0 = Date.now();
      await sleep(6000);
      must(count(STATUS, "GET", t0) === 0, `${count(STATUS, "GET", t0)} status reads in the 6 s after a failed read`);
      await shot(page, "poll-failed");
      fake.fail = false;
      const t1 = Date.now();
      await f.getByRole("button", { name: "Refresh", exact: true }).click();
      await until(() => count(STATUS, "GET", t1) >= 2, "Refresh starts the poll again", 8000);
      fake.syncing = false;
      await until(async () => !/Syncing/.test(await section(f)), "the status leaves Syncing after a good read", 8000);
    } finally { fake.syncing = false; fake.fail = false; }
  });

  await view(owner, "return", "owner: coming back to the app reads once, and hiding it reads nothing", async ({ f }) => {
    await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
    const flip = (state) => f.evaluate((s) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    const K = /\/knowledge\//, TREE = /\/knowledge\/tree/;
    await sleep(1500);
    let t0 = Date.now();
    await flip("hidden");
    await sleep(2000);
    must(count(K, "GET", t0) === 0, `${count(K, "GET", t0)} reads on hiding the app`);
    t0 = Date.now();
    await flip("visible");
    await until(() => count(TREE, "GET", t0) >= 1, "the folder is read again on return", 8000);
    await sleep(2500);
    must(count(TREE, "GET", t0) === 1, `${count(TREE, "GET", t0)} folder reads on one return`);
    must(count(STATUS, "GET", t0) === 1, `${count(STATUS, "GET", t0)} status reads on one return`);
    t0 = Date.now();
    await flip("visible");
    await sleep(2000);
    must(count(K, "GET", t0) === 0, `${count(K, "GET", t0)} reads on a second "visible" with no hiding between`);
  });

  await view(owner, "slow", "owner: a folder on its way shows as loading, and a slow entry that was left does not replace the one opened after it", async ({ page, f }) => {
    const TREE = /\/knowledge\/tree/, ENTRY = /\/knowledge\/entries\//;
    await row(f, "Folders", "Workspaces").waitFor({ timeout: 15000 });
    await sleep(1500);
    try {
      let t0 = Date.now();
      fake.slowDone = 0; fake.slow = { re: TREE, ms: 3000 };
      await row(f, "Folders", "Workspaces").click();
      await until(() => count(TREE, "GET", t0) >= 1, "the Workspaces folder is asked for", 8000);
      await f.getByRole("status", { name: "Loading" }).first().waitFor({ timeout: 2000 });
      must(await row(f, "Folders", "Organisation").count() === 0, "the folders of the page that was left can still be clicked while the next one loads");
      must(fake.slowDone === 0, "the folder answered before the loading state was looked at");
      await row(f, "Folders", "Engineering").waitFor({ timeout: 8000 });
      must(fake.slowDone > 0, "the Workspaces folder showed before its answer came");
      must(count(TREE, "GET", t0) === 1, `${count(TREE, "GET", t0)} folder reads for one click`);

      await row(f, "Folders", "Engineering").click();
      await row(f, "Entries", "How we release").waitFor({ timeout: 8000 });
      t0 = Date.now();
      fake.slowDone = 0; fake.slow = { re: ENTRY, ms: 6000 };
      await row(f, "Entries", "How we release").click();
      await until(() => count(ENTRY, "GET", t0) >= 1, "the first entry is asked for", 5000);
      await f.getByRole("button", { name: /Back/ }).first().click();
      await row(f, "Folders", "private").click({ timeout: 5000 });
      await row(f, "Entries", "Salaries").click({ timeout: 5000 });
      await shows(f, "zebracorn", 5000);
      must(fake.slowDone === 0, "the slow entry answered before the second one opened, so nothing was raced");
      await until(() => fake.slowDone > 0, "the slow answer for the first entry arrives", 10000);
      await sleep(1200);
      must(await f.getByText("zebracorn").count() > 0, "the late answer took the open entry away");
      must(await f.getByText("release train every Tuesday").count() === 0, "the late answer for the entry that was left is shown");
      await shot(page, "slow");
    } finally { fake.slow = null; }
  });

  await view(owner, "token", "owner: a typed token stays after a refused save, is sent by a good one, and is then gone from the field", async ({ f }) => {
    const TOKEN = "kn-check-token-0123456789";
    await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
    const put = { status: 400, bodies: [] };
    fake.put = put;
    try {
      await options(f);
      await f.getByRole("radio", { name: "Token", exact: true }).click();
      const field = f.locator('input[type="password"]');
      await field.fill(TOKEN);
      const save = f.getByRole("button", { name: "Save", exact: true });
      await save.click();
      await until(() => put.bodies.length === 1, "the first save is sent", 8000);
      await shows(f, "The check refused this save.");
      must(await field.inputValue() === TOKEN, "a refused save emptied the token field");
      put.status = 200;
      await save.click({ timeout: 8000 });
      await until(() => put.bodies.length === 2, "the second save is sent", 8000);
      must(JSON.parse(put.bodies[1]).token === TOKEN, `the save did not carry the typed token: ${put.bodies[1].replace(TOKEN, "<token>").slice(0, 200)}`);
      await until(async () => (await field.inputValue()) === "", "the token field is emptied after the save", 8000);
      await sleep(2500);
      must(await field.inputValue() === "", "the token came back into the field");
      must(!(await f.locator("body").innerHTML()).includes(TOKEN), "the token is still somewhere in the page");
      must(put.bodies.length === 2, `${put.bodies.length} saves for two clicks`);
    } finally { fake.put = null; }
  });

  await view(owner, "unavailable", "owner: a portal without git shows its reason and switches the form off, and Refresh brings it back", async ({ page, f }) => {
    const REASON = "The check says git is not installed on the portal.";
    const address = f.getByPlaceholder("https://example.com/team/knowledge.git");
    await row(f, "Folders", "Organisation").waitFor({ timeout: 15000 });
    must(await address.isEnabled(), "the form is off before anything was wrong");
    fake.unavailable = REASON;
    try {
      await f.getByRole("button", { name: "Refresh", exact: true }).click();
      await shows(f, REASON);
      must(await address.isDisabled(), "the address can be edited while the repository is not available");
      must(await f.getByRole("radio", { name: "None", exact: true }).isDisabled(), "the sign-in choice can be changed while the repository is not available");
      must(await f.getByRole("button", { name: "Save", exact: true }).isDisabled(), "Save is offered while the repository is not available");
      must(await f.getByRole("button", { name: "Sync now" }).isDisabled(), "Sync now is offered while the repository is not available");
      must(await row(f, "Folders", "Organisation").count() === 1, "the folders already indexed are hidden");
      await shot(page, "unavailable");
    } finally { fake.unavailable = null; }
    await f.getByRole("button", { name: "Refresh", exact: true }).click();
    await until(async () => (await f.getByText(REASON).count()) === 0, "the reason goes away", 8000);
    must(await address.isEnabled(), "the form stayed off after the repository was available again");
  });

  let member = null;
  try { member = await hostFor("member@knowledge.test", { name: "Member", inviteToken: inv.json.token }); } catch (e) { failed++; log(`FAIL the member's host: ${String(e.message ?? e).slice(0, 600)}`); }
  if (member) {
    const t0 = Date.now();
    await view(member, "member", "member: browses and reads, with no Repository panel and no closed folder", async ({ page, f }) => {
      await row(f, "Folders", "Workspaces").click({ timeout: 15000 });
      await row(f, "Folders", "Engineering").click({ timeout: 10000 });
      await row(f, "Entries", "How we release").waitFor({ timeout: 10000 });
      must(await row(f, "Folders", "private").count() === 0, "a member sees the folder closed to them");
      must(await f.getByRole("button", { name: "Sync now" }).count() === 0 && await f.getByRole("button", { name: "Disconnect" }).count() === 0, "a member sees the Repository panel");
      await row(f, "Entries", "How we release").click();
      await shows(f, "release train every Tuesday");
      await shot(page, "member");
    });
    await view(member, "member-search", "member: search never shows text from a closed folder", async ({ f }) => {
      await row(f, "Folders", "Workspaces").waitFor({ timeout: 15000 });
      await f.getByPlaceholder("Search knowledge").fill("zebracorn");
      await shows(f, "No results");
      must(!/zebracorn team|Salaries/.test((await section(f)).replace("zebracorn", "")), "a search shows a member text from a closed folder");
      await f.getByPlaceholder("Search knowledge").fill("release train");
      await row(f, "Search results", "How we release").waitFor({ timeout: 10000 });
    });
    await check("member: the status is never asked for", async () => { must(count(STATUS, "GET", t0) === 0, `${count(STATUS, "GET", t0)} status reads while only the member's page was open`); });
  }

  await view(owner, "disconnect", "owner: Disconnect asks first, then the page is not connected again", async ({ page, f }) => {
    await row(f, "Folders", "Workspaces").click({ timeout: 15000 });
    await row(f, "Folders", "Engineering").waitFor({ timeout: 10000 });
    await options(f);
    await f.getByRole("button", { name: "Disconnect", exact: true }).click();
    await shows(f, "Disconnect the repository?");
    must(await f.getByText("No repository connected.").count() === 0, "the repository went before the question was answered");
    await f.getByRole("button", { name: "Disconnect", exact: true }).last().click();
    await shows(f, "No repository connected.", 15000);
    must(await f.getByRole("list", { name: "Folders" }).count() === 0 && await f.getByRole("list", { name: "Entries" }).count() === 0, "folders or entries of the old repository are still shown");
    await shot(page, "disconnected");
  });
}

try { await main(); } catch (e) { failed++; log(`FAIL setup: ${String(e.message ?? e).slice(0, 600)}`); }
for (const c of cleanups.reverse()) { try { await c(); } catch {} }
log(failed ? `${failed} failed` : "all checks ok");
process.exit(failed ? 1 : 0);
