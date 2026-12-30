// Policies › Agent › "Text from web pages" (`agent.stain`), live: the real Portal app in Mini's shell, on the real host, against a
// throwaway Portal (`mini portal`) where the signed-in person owns the organisation.
//   node tools/e2e/labs-pr153.e2e.mjs [--binary <mini>]     (binary defaults to $MINI_E2E_BINARY, then ~/.cache/mini-labs-verify-bin19/mini)
// Needs the shell built (ui/shell/dist) and the apps packed (packages/.local/dev.mini.portal.minipkg). MINI_DEV_UI, MINI_KEYSTORE and
// CHROME get defaults here when unset. Screenshots go to MINI_SHOTS (default: .labs-live/shots, untracked). Exit 0 only if every check passed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
process.env.MINI_DEV_UI ??= join(root, "ui/shell/dist");
process.env.MINI_KEYSTORE ??= "keyfile";
process.env.CHROME ??= join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell");
const { chromium } = await import("playwright-core");
const { openFromAllApps, startRealHost, openLabsTab } = await import("./lib.mjs");
const { portalNav } = await import("./portal-nav.mjs");

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const binary = resolve(arg("--binary", process.env.MINI_E2E_BINARY ?? join(homedir(), ".cache/mini-labs-verify-bin19/mini")));
const packages = resolve(join(root, "packages/.local"));
const shots = resolve(process.env.MINI_SHOTS ?? join(root, ".labs-live/shots"));
mkdirSync(shots, { recursive: true });
assert(existsSync(binary), `no mini binary at ${binary}`);
assert(existsSync(join(process.env.MINI_DEV_UI, "index.html")), `no built shell at ${process.env.MINI_DEV_UI}; run pnpm build:ui`);
assert(existsSync(join(packages, "dev.mini.portal.minipkg")), "no packages/.local/dev.mini.portal.minipkg; run pnpm build:apps");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seen = async (locator) => ((await locator.textContent()) ?? "").replace(/\s+/g, " ").trim();
const until = async (what, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(150); }
};
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

let passed = 0, failed = 0;
const problems = [];
const notLive = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n       ")}`); }
}

/** A throwaway Portal with one person who registers first (so owns what she creates) and her organisation. */
async function startPortal(dir) {
  const port = await freePort(), url = `http://127.0.0.1:${port}`, home = join(dir, "portal-home");
  mkdirSync(home, { recursive: true });
  let log = "";
  const proc = spawn(binary, ["portal", "--data", join(dir, "portal-data"), "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), MINI_PORTAL_RATE_LIMIT: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (x) => { log += x; }); proc.stderr.on("data", (x) => { log += x; });
  const close = () => new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) return r(); proc.once("exit", r); proc.kill("SIGTERM"); setTimeout(r, 4000); });
  try {
    await until("the Portal to start", async () => { assert(proc.exitCode === null, "the Portal exited early"); return /Mini portal running at/.test(log); }, 60000);
    let token = null;
    const pcall = async (method, path, body, { allowFail = false } = {}) => {
      const r = await fetch(`${url}/portal/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
      if (allowFail) return { status: r.status, json };
      assert(r.ok, `portal ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
      return json;
    };
    const run = Date.now().toString(36), password = randomBytes(12).toString("base64url"), email = `owner-${run}@labs-e2e.test`;
    const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
    const reg = await pcall("POST", "/auth/register", { email, name: "Alice", password, ...(code ? { setupCode: code } : {}) });
    token = reg.token;
    const org = (await pcall("POST", "/orgs", { name: `Acme ${run}`, slug: `acme-${run}` })).org.id;
    const ws = (await pcall("POST", `/orgs/${org}/workspaces`, { name: "Platform" })).workspace.id;
    return { url, email, password, org, ws, orgName: `Acme ${run}`, pcall, close };
  } catch (e) { await close(); throw e; }
}

/** The stored agent policy as the Portal API says it: { published, draft } (each a Policy row or null). */
async function readPolicy(portal) {
  const r = await portal.pcall("GET", `/orgs/${portal.org}/policies`);
  const list = Array.isArray(r) ? r : (r.policies ?? []);
  const out = { published: null, draft: null };
  for (const e of list) {
    if (e && ("published" in e || "draft" in e)) { if (e.area === "agent") { out.published = e.published ?? null; out.draft = e.draft ?? null; } }
    else if (e?.area === "agent") out[e.isDraft ? "draft" : "published"] = e;
  }
  return out;
}
const draftOf = async (portal) => (await readPolicy(portal)).draft?.json;
const publishedOf = async (portal) => (await readPolicy(portal)).published?.json;
const seedPublished = async (portal, json) => {
  await portal.pcall("PUT", `/orgs/${portal.org}/policies/agent`, { json });
  await portal.pcall("POST", `/orgs/${portal.org}/policies/agent/publish`, { note: "seed" });
};

const dir = mkdtempSync(join(tmpdir(), "mini-labs-pr153-"));
let portal, host, browser;
const cleanups = [];
const cleanup = async () => {
  for (const fn of cleanups.reverse()) await fn().catch(() => {});
  await portal?.close().catch(() => {});
  await host?.close().catch(() => {});
  await browser?.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
};
process.on("SIGINT", () => { cleanup().finally(() => process.exit(130)); });

try {
  portal = await startPortal(dir);
  host = await startRealHost(binary, packages);
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(10000);
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 200)} (${m.location().url.replace(host.url, "").slice(0, 120)})`); });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 200)}`));
  const writes = [];
  page.on("request", (r) => { if (r.method() !== "GET" && /\/polic/.test(r.url())) writes.push(`${r.method()} ${r.url().replace(host.url, "")}`); });

  const call = async (method, path, body) => {
    const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
    return json;
  };
  const snap = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `pr153-${name}.png`) }); };
  /** A screenshot with the Text from web pages row scrolled to the middle of the Portal's pane. */
  const snapRow = async (name) => { await f.locator('select[aria-label="Text from web pages"]').evaluate((el) => el.scrollIntoView({ block: "center" })); await snap(name); };

  // ---- the shell, signed in to the Portal as the organisation's owner, with the Portal app installed
  await page.goto(host.url);
  await page.getByRole("button", { name: "Quick start" }).click();
  await page.getByRole("button", { name: "Just look around" }).click({ timeout: 90000 });
  const acct = await call("POST", "/api/v1/accounts", { portalUrl: portal.url, email: portal.email, password: portal.password, name: "Alice" });
  const wsId = `${acct.id}/${portal.ws}`;
  await until("the account to be online with its team", async () => {
    const a = (await call("GET", "/api/v1/contexts")).accounts.find((x) => x.id === acct.id);
    return a?.status === "online" && a.orgs.some((o) => o.id === portal.org && o.workspaces.some((w) => w.id === wsId));
  }, 30000);
  await call("PUT", "/api/v1/contexts/active", { account: acct.id, org: portal.org, workspace: wsId });
  if (!JSON.stringify(await call("GET", "/api/v1/apps")).includes('"dev.mini.portal"')) {
    const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(packages, "dev.mini.portal.minipkg") } });
    if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  }

  const home = async () => { await page.goto(host.url); await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 }); };
  const openApp = async () => {
    await home();
    const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
    if (await pinned.count()) await pinned.first().click();
    else await openFromAllApps(page, "dev.mini.portal");
    return until("the Portal app view", async () => {
      const f = page.frames().find((x) => !x.isDetached() && x.url().includes("/apps/dev.mini.portal/") && new URL(x.url()).searchParams.get("view") === "main");
      if (!f) return null;
      await f.waitForSelector("#app > *", { timeout: 15000 });
      return f;
    }, 30000);
  };
  // The Portal lab "Policy in plain words" is a switch in Settings › Labs.
  const turnOnPlainWords = async () => {
    await home();
    await openLabsTab(page);
    const sw = page.locator('[data-setting="lab-policyread"]').getByRole("switch");
    await sw.waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-setting="lab-policyread"] [role=switch]')?.disabled);
    if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-policyread"] [role=switch]')?.getAttribute("aria-checked") === "true");
  };

  /** The editor's own controls, in the Portal's frame. */
  const ui = (f) => {
    const dec = f.locator('select[aria-label="Text from web pages"]');
    const route = f.locator('select[aria-label="Goes to"]');
    const sla = f.locator('input[aria-label="Answer within, in minutes"]');
    const line = f.locator('[data-sentence="agent.stain"]');
    const save = f.getByRole("button", { name: "Save draft", exact: true });
    const publish = f.getByRole("button", { name: "Publish…", exact: true });
    const alert = f.locator('[role="alert"]').filter({ hasText: "The time to answer must be a whole number" });
    const toggle = (name) => f.locator(`button[role="switch"][aria-label="${name}"]`);
    const state = async () => ({
      decision: await dec.inputValue(),
      route: (await route.count()) ? await route.inputValue() : null,
      sla: (await sla.count()) ? await sla.inputValue() : null,
    });
    const toast = (text) => f.getByText(text, { exact: false }).first();
    return { dec, route, sla, line, save, publish, alert, toggle, state, toast };
  };
  const openPolicies = async () => {
    const f = await openApp();
    await f.getByRole("navigation").waitFor({ timeout: 20000 });
    await (await portalNav(f, /^Policies(\s*\d+)?$/)).click();
    // The list of areas beside the editor; in a narrow window it is a select in the editor.
    const area = f.locator('.portal-policy-area[data-area="agent"]'), pick = f.locator(".portal-policy-pick select");
    await area.or(pick).filter({ visible: true }).first().waitFor();
    if (await area.isVisible()) await area.click(); else await pick.selectOption("agent");
    await f.locator('select[aria-label="Text from web pages"]').waitFor({ timeout: 20000 });
    return { f, u: ui(f) };
  };
  const noBlob = async (f) => assert.doesNotMatch(await seen(f.locator("body")), /\[object Object\]/, "the page shows [object Object]");
  /** Save draft, wait for the Portal's draft to change (or not), return the draft json. */
  const saveDraft = async (u) => { await u.save.click(); await u.toast("Draft saved").waitFor({ timeout: 10000 }); return draftOf(portal); };
  const sameJson = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

  await turnOnPlainWords();

  let f, u, base;
  // ---------------------------------------------------------------------------------------------------------- 1
  await check("1. fresh org: Text from web pages is Member decides; Goes to and SLA are absent", async () => {
    ({ f, u } = await openPolicies());
    assert.equal(await u.dec.inputValue(), "member");
    assert.equal(await u.route.count(), 0, "Goes to is shown for Member decides");
    assert.equal(await u.sla.count(), 0, "SLA is shown for Member decides");
    assert.equal(await f.getByText("min, 10 to 1440").count(), 0);
    const opts = await u.dec.locator("option").allTextContents();
    assert.deepEqual(opts.map((o) => o.trim()), ["Member decides", "Admin approves", "Blocked"]);
    assert.equal(await f.locator('section[aria-label="What members will read"]').count(), 1, "the plain-words panel is missing with the lab on");
    await snap("1-fresh-member");
  });

  // ---------------------------------------------------------------------------------------------------------- 2
  await check("2. Admin approves shows Goes to (approvers) and SLA (30); Blocked hides them; Admin approves shows them again", async () => {
    await u.dec.selectOption("admin");
    await u.route.waitFor(); await u.sla.waitFor();
    assert.deepEqual(await u.state(), { decision: "admin", route: "approvers", sla: "30" });
    assert.deepEqual((await u.route.locator("option").allTextContents()).map((o) => o.trim().toLowerCase()), ["approvers", "admins"]);
    await f.getByText("min, 10 to 1440", { exact: false }).first().waitFor();
    await snap("2a-admin-approves");
    await u.dec.selectOption("blocked");
    await u.route.waitFor({ state: "detached" }); await u.sla.waitFor({ state: "detached" });
    assert.equal(await f.getByText("min, 10 to 1440").count(), 0);
    await snap("2b-blocked");
    await u.dec.selectOption("admin");
    await u.route.waitFor(); await u.sla.waitFor();
    assert.deepEqual(await u.state(), { decision: "admin", route: "approvers", sla: "30" });
  });

  // ---------------------------------------------------------------------------------------------------------- 3
  await check("3. Goes to Admins + SLA 45: draft pill and plain-words line change; save, publish; API stores {admin, admins, 45}; reload reads back", async () => {
    await u.route.selectOption("admins");
    await u.sla.fill("45");
    await f.getByText(/Draft · 1 change/).first().waitFor();
    const text = await seen(u.line);
    assert.match(text, /an admin must approve it first/, text);
    assert.match(text, /45 minutes/, text);
    assert.match((await u.line.getAttribute("data-change")) ?? "", /^(tighter|changed)$/, "the stain line is not marked as changed from the default");
    await snapRow("3a-edited-plainwords");
    await u.save.click();
    await u.toast("Draft saved").waitFor();
    sameJson((await draftOf(portal)).stain, { decision: "admin", routeTo: "admins", slaMinutes: 45 });
    await snap("3b-draft-saved");
    await u.publish.click();
    const dialog = f.getByRole("dialog");
    await dialog.waitFor();
    await snap("3c-publish-dialog");
    await dialog.getByRole("button", { name: /^Publish v\d+$/ }).click();
    await until("the policy to be published", async () => (await publishedOf(portal))?.stain !== undefined);
    assert.deepEqual((await publishedOf(portal)).stain, { decision: "admin", routeTo: "admins", slaMinutes: 45 });
    base = await publishedOf(portal);
    ({ f, u } = await openPolicies());
    assert.deepEqual(await u.state(), { decision: "admin", route: "admins", sla: "45" });
    await noBlob(f);
    await snapRow("3d-reloaded");
    // A draft that only moves the SLA reads as a changed line, one change.
    await u.sla.fill("60");
    await f.getByText(/Draft · 1 change/).first().waitFor();
    assert.equal(await u.line.getAttribute("data-change"), "changed");
    assert.match(await seen(u.line), /1 hour/);
    await snap("3e-sla-only-changed");
  });

  // ---------------------------------------------------------------------------------------------------------- 4
  const unrelated = async (seed, expectUi, expectLine) => {
    await seedPublished(portal, { ...base, stain: seed });
    ({ f, u } = await openPolicies());
    assert.deepEqual(await u.state(), expectUi);
    await noBlob(f);
    if (expectLine) assert.match(await seen(u.line), expectLine);
    const before = (await publishedOf(portal)).stain;
    assert.deepEqual(before, seed);
    const flipTo = !((await u.toggle("Read mode").getAttribute("aria-checked")) === "true");
    await u.toggle("Read mode").click();
    await until("the toggle", async () => (await u.toggle("Read mode").getAttribute("aria-checked")) === String(flipTo));
    writes.length = 0;
    const draft = await saveDraft(u);
    assert.equal(await u.alert.count(), 0, "an untouched stored SLA was refused");
    assert.equal(draft.allowRead, flipTo, "the unrelated change was not saved");
    assert.deepEqual(draft.stain, seed);
    sameJson(draft.stain, before);
    return draft;
  };
  await check("4a. stored object with a note survives an unrelated draft byte for byte (admin / admins / 15)", async () => {
    await unrelated({ decision: "admin", routeTo: "admins", slaMinutes: 15, note: "kept" }, { decision: "admin", route: "admins", sla: "15" });
    await snapRow("4a-unrelated-save-object");
  });
  await check("4b. stored {admin, slaMinutes 5} reads admin / approvers / 5, the line says 10 minutes, the unrelated save is not refused and writes it back", async () => {
    await unrelated({ decision: "admin", slaMinutes: 5 }, { decision: "admin", route: "approvers", sla: "5" }, /10 minutes/);
    await snapRow("4b-unrelated-save-sla5");
  });
  await check("4c. stored 10080 reads 1 day in plain words; stored plain \"admin\" survives an unrelated draft", async () => {
    await seedPublished(portal, { ...base, stain: { decision: "admin", routeTo: "approvers", slaMinutes: 10080 } });
    ({ f, u } = await openPolicies());
    assert.match(await seen(u.line), /1 day/);
    await snap("4c-sla-10080");
    await unrelated("admin", { decision: "admin", route: "approvers", sla: "30" }, /an approver must approve it first/);
    await snapRow("4c-unrelated-save-plain-admin");
  });

  // ---------------------------------------------------------------------------------------------------------- 5
  await check("5. default route and SLA save as the plain word; Member decides saves \"member\"", async () => {
    await seedPublished(portal, { ...base, stain: { decision: "admin", routeTo: "admins", slaMinutes: 15 } });
    ({ f, u } = await openPolicies());
    assert.deepEqual(await u.state(), { decision: "admin", route: "admins", sla: "15" });
    await u.route.selectOption("approvers");
    await u.sla.fill("30");
    let draft = await saveDraft(u);
    assert.strictEqual(draft.stain, "admin");
    await sleep(800);
    await until("Member decides to be chosen", async () => { await u.dec.selectOption("member"); return (await u.route.count()) === 0; });
    await u.save.click();
    await until("the draft to read member", async () => (await draftOf(portal))?.stain === "member");
    draft = await draftOf(portal);
    assert.strictEqual(draft.stain, "member");
    await snapRow("5-member-saved");
  });

  // ---------------------------------------------------------------------------------------------------------- 6
  await check("6. SLA 5, 1441, 10.5 and empty are refused for Save draft and Publish…, with the alert, aria-invalid and nothing sent", async () => {
    await seedPublished(portal, { ...base, stain: { decision: "admin", routeTo: "approvers", slaMinutes: 20 } });
    ({ f, u } = await openPolicies());
    const draftBefore = JSON.stringify((await readPolicy(portal)).draft);
    const publishedBefore = JSON.stringify((await readPolicy(portal)).published);
    for (const bad of ["5", "1441", "10.5", ""]) {
      await u.sla.fill(bad);
      if (bad === "") assert.equal(await u.sla.inputValue(), "", "the emptied field did not stay empty");
      writes.length = 0;
      await u.save.click();
      await u.toast("Fix the highlighted fields first.").waitFor();
      await u.alert.first().waitFor();
      assert.equal((await seen(u.alert.first())), "The time to answer must be a whole number of minutes, from 10 minutes to 24 hours (1440).");
      assert.equal(await u.sla.getAttribute("aria-invalid"), "true", `aria-invalid for "${bad}"`);
      assert.equal(await u.sla.inputValue(), bad, "the field changed what was typed");
      await page.waitForTimeout(500);
      assert.deepEqual(writes, [], `a write was sent for "${bad}"`);
      assert.equal(JSON.stringify((await readPolicy(portal)).draft), draftBefore, `the draft changed for "${bad}"`);
      // Publish… is refused the same way: no dialog.
      await u.publish.click();
      await u.toast("Fix the highlighted fields first.").waitFor();
      await page.waitForTimeout(300);
      assert.equal(await f.getByRole("dialog").count(), 0, `a publish dialog opened for "${bad}"`);
      assert.deepEqual(writes, [], `publish sent a write for "${bad}"`);
      assert.equal(JSON.stringify((await readPolicy(portal)).published), publishedBefore);
      if (bad === "1441" || bad === "") await snapRow(`6-refused-${bad === "" ? "empty" : bad}`);
    }
  });

  await check("6b. with the SLA emptied the plain-words line does not read NaN", async () => {
    assert.equal(await u.sla.inputValue(), "", "expects the emptied field left by check 6");
    const text = await seen(u.line);
    assert.doesNotMatch(text, /NaN/, `the plain-words line reads: ${text.slice(0, 300)}`);
  });

  // ---------------------------------------------------------------------------------------------------------- 7
  await check("7. keyboard: Tab goes decision, Goes to, SLA; the decision changes by keys; every control has an accessible name", async () => {
    ({ f, u } = await openPolicies());
    // Type-ahead on the focused select: B reaches Blocked, M reaches Member decides, A reaches Admin approves.
    const typeAhead = async (letter, want) => {
      await sleep(1200); // type-ahead keeps the letters of the last second
      await u.dec.focus();
      await page.keyboard.press(letter);
      await until(`the decision to read ${want} after pressing ${letter}`, async () => (await u.dec.inputValue()) === want, 3000);
    };
    await typeAhead("B", "blocked");
    assert.equal(await u.route.count(), 0, "Goes to is shown for Blocked");
    await typeAhead("M", "member");
    assert.equal(await u.route.count(), 0);
    await typeAhead("A", "admin");
    await u.route.waitFor(); await u.sla.waitFor();
    await u.dec.focus();
    const focused = async () => f.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    assert.equal(await focused(), "Text from web pages");
    await page.keyboard.press("Tab");
    assert.equal(await focused(), "Goes to");
    await page.keyboard.press("Tab");
    assert.equal(await focused(), "Answer within, in minutes");
    for (const loc of [u.dec, u.route, u.sla]) {
      const name = await loc.evaluate((el) => el.getAttribute("aria-label") || el.labels?.[0]?.textContent || "");
      assert(name.trim().length > 0, "a control has no accessible name");
    }
    // Typing a number by keyboard counts as an edit.
    await u.sla.fill("");
    await page.keyboard.type("60");
    assert.equal(await u.sla.inputValue(), "60");
    await snapRow("7-keyboard-focus");
  });

  // ---------------------------------------------------------------------------------------------------------- 8
  const layout = async (label) => f.evaluate((lbl) => {
    const q = (s) => document.querySelector(s);
    const els = { decision: q('select[aria-label="Text from web pages"]'), route: q('select[aria-label="Goes to"]'), sla: q('input[aria-label="Answer within, in minutes"]') };
    const hint = [...document.querySelectorAll("span")].find((s) => /^min, 10 to 1440/.test(s.textContent ?? ""));
    const boxes = Object.fromEntries(Object.entries({ ...els, hint }).map(([k, e]) => { const r = e?.getBoundingClientRect(); return [k, r ? { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) } : null]; }));
    const names = Object.keys(boxes);
    const overlaps = [];
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const a = boxes[names[i]], b = boxes[names[j]];
      if (a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) overlaps.push(`${names[i]}/${names[j]}`);
    }
    return { lbl, innerWidth: innerWidth, scrollWidth: document.documentElement.scrollWidth, boxes, overlaps };
  }, label);
  await check("8. controls stay inside the viewport and do not overlap at 1280 and 390 wide (light) and in dark", async () => {
    ({ f, u } = await openPolicies());
    await u.dec.selectOption("admin");
    await u.route.waitFor();
    await u.route.selectOption("admins");
    await u.sla.fill("45");
    for (const [w, label] of [[1280, "1280"], [390, "390"]]) {
      await page.setViewportSize({ width: w, height: 860 });
      await page.waitForTimeout(700);
      await openFrameAfterResize();
      const m = await layout(label);
      console.log(`       ${label}px: frame innerWidth ${m.innerWidth}, scrollWidth ${m.scrollWidth}, boxes ${JSON.stringify(m.boxes)}`);
      assert(m.scrollWidth <= m.innerWidth + 1, `${label}: the page scrolls sideways (${m.scrollWidth} > ${m.innerWidth})`);
      for (const [k, b] of Object.entries(m.boxes)) if (b) assert(b.l >= -1 && b.r <= m.innerWidth + 1, `${label}: ${k} sticks out of the viewport (${b.l}..${b.r} of ${m.innerWidth})`);
      assert.deepEqual(m.overlaps, [], `${label}: controls overlap`);
      await snapRow(`8-width-${label}`);
    }
    await page.emulateMedia({ colorScheme: "dark" });
    await snapRow("8-dark-narrow");
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.waitForTimeout(500);
    await snapRow("8-dark-wide");
    await page.emulateMedia({ colorScheme: "light" });
  });
  await check("8b. at 390 wide the row's own title and description keep a readable column next to the controls", async () => {
    await page.setViewportSize({ width: 390, height: 860 });
    await page.waitForTimeout(700);
    await openFrameAfterResize();
    const col = await f.evaluate(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!(n.textContent ?? "").startsWith("When an agent wants to send text it took from a web page. Member decides")) continue;
        const range = document.createRange(); range.selectNodeContents(n); const r = range.getBoundingClientRect();
        return { width: Math.round(r.width), height: Math.round(r.height), viewport: innerWidth };
      }
      return null;
    });
    assert(col, "the row description was not found");
    console.log(`       390px: description column ${col.width}px wide, ${col.height}px tall, in a ${col.viewport}px frame`);
    assert(col.width >= 120, `the description is squeezed into a ${col.width}px column (${col.height}px tall) beside the controls`);
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.waitForTimeout(500);
  });
  async function openFrameAfterResize() {
    // A resize may re-mount the shell's frame; find the live one again.
    f = page.frames().find((x) => !x.isDetached() && x.url().includes("/apps/dev.mini.portal/") && new URL(x.url()).searchParams.get("view") === "main") ?? f;
    u = ui(f);
    return f;
  }

  // ---------------------------------------------------------------------------------------------------------- 9
  await check("9. the host, signed in to the org, syncs the policy and its effective agent policy carries the published stain object", async () => {
    await page.setViewportSize({ width: 1280, height: 860 });
    const stain = { decision: "admin", routeTo: "admins", slaMinutes: 45 };
    await seedPublished(portal, { ...base, stain });
    const findStain = (v) => {
      if (v && typeof v === "object") { if ("stain" in v) return v.stain; for (const x of Object.values(v)) { const r = findStain(x); if (r !== undefined) return r; } }
      return undefined;
    };
    const effective = await until("the host to carry the published stain rule", async () => {
      await call("POST", "/api/v1/policy/refresh", {});
      const got = findStain(await call("GET", "/api/v1/policy"));
      return JSON.stringify(got) === JSON.stringify(stain) ? got : null;
    }, 20000);
    assert.deepEqual(effective, stain);
  });

  if (problems.length) { failed++; console.log(`  FAIL browser console problems:\n       ${[...new Set(problems)].join("\n       ")}`); }
  else { passed++; console.log("  ok   no console errors or uncaught page errors during the run"); }
} catch (e) {
  failed++; console.log(`  FAIL setup: ${String(e.stack ?? e).split("\n").slice(0, 8).join("\n       ")}`);
} finally {
  await cleanup();
}
for (const n of notLive) console.log(`  not live: ${n}`);
console.log(failed ? `\n${failed} FAILED, ${passed} passed of ${passed + failed}` : `\nall ${passed} checks passed`);
process.exit(failed ? 1 : 0);
