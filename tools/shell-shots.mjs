// Screenshots of the real shell served by the real binary, with a seeded portal behind it.
//
//   node tools/shell-shots.mjs [path/to/mini]      (default target/debug/mini)
//   env: SHOTS=/tmp/mini-shell-shots  CHROME=/usr/bin/google-chrome  THEME=light|dark
//
// Everything is set up through the public host API (connect account, install, switch context);
// the browser only renders and is clicked like a person would. Fails on console errors.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// fflate is a devDependency of @mini/sdk: resolve it from there (as tools/pack-apps.mjs does).
const { zipSync, unzipSync } = createRequire(join(root, "sdk/js/package.json"))("fflate");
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
  if (process.env.LOG4XX) page.on("response", (r) => { if (r.status() >= 400) console.log("      HTTP", r.status(), r.request().method(), r.url()); });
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

  // ---- the "All apps" launcher: the sidebar shows pins, the launcher reaches every installed app
  {
    const installed = (await api("GET", "/api/v1/apps")).body.filter((a) => a.enabled && a.manifest?.entry?.ui).length;
    const allApps = page.locator("button.sb-allapps");
    check(await allApps.count() === 1, "the sidebar has an All apps button below the pinned apps");
    check(/not pinned/.test((await allApps.getAttribute("aria-label")) ?? "") === false, "with every app pinned the button carries no count");
    await snap("05a-sidebar-all-pinned");
    await allApps.click();
    await page.waitForSelector('[role="dialog"][aria-label="All apps"]');
    const rows = () => page.locator(".lc-panel .lc-body .lc-row").count();
    const names = () => page.locator('.lc-panel section[aria-labelledby="lc-all"] .lc-n').allInnerTexts();
    const listed = await names();
    check(listed.length === installed, `the launcher lists every installed app (${installed})`, listed);
    check(await page.locator('.lc-panel section[aria-labelledby="lc-pinned"] .lc-row').count() > 0, "the launcher groups the pinned apps");
    check(await page.locator(".lc-panel .lc-badge").first().isVisible(), "each app shows whether it is personal or from an organisation");
    // Unpin two apps from the launcher: they leave the sidebar and are counted on the All apps button.
    for (const n of ["Editor", "Portal"]) await page.locator(`.lc-panel section[aria-labelledby="lc-all"] .lc-row`, { hasText: n }).locator(".lc-pin").click();
    await page.waitForTimeout(200);
    check(await page.locator('.lc-panel .lc-pin[aria-pressed="false"]').count() >= 2, "unpinned apps show an unpinned toggle");
    await snap("17-launcher");
    // Search is fuzzy and covers every app.
    await page.fill('.lc-panel input[aria-label="Search apps"]', "trml");
    await page.waitForTimeout(150);
    check((await page.locator(".lc-panel .lc-n").first().innerText()) === "Terminal", "searching \"trml\" ranks Terminal first (fuzzy)", await page.locator(".lc-panel .lc-n").allInnerTexts());
    await page.fill('.lc-panel input[aria-label="Search apps"]', "");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".lc-panel", { state: "detached" });
    check(true, "Escape closes the launcher");
    check(await page.locator('button.app-btn[aria-label="Editor"]').count() === 0 && await page.locator('button.app-btn[aria-label="Portal"]').count() === 0, "unpinned apps are gone from the sidebar");
    check(/2 not pinned/.test((await allApps.getAttribute("aria-label")) ?? ""), "the All apps button counts the apps the sidebar does not show", await allApps.getAttribute("aria-label"));
    await snap("17a-sidebar-two-unpinned");
    // An unpinned app can still be opened from the launcher, and the shortcut opens it.
    await page.keyboard.press("Control+Shift+A");
    await page.waitForSelector('[role="dialog"][aria-label="All apps"]');
    check(true, "Ctrl+Shift+A (Cmd+Shift+A on a Mac) opens the launcher");
    await page.locator(".lc-panel .lc-open", { hasText: "Portal" }).first().click();
    await page.waitForSelector(".lc-panel", { state: "detached" });
    await page.waitForTimeout(1200);
    check(page.frames().some((f) => f.url().includes("/apps/dev.mini.portal/")), "an unpinned app opens from the launcher");
    check(await page.locator('.lc-panel').count() === 0, "choosing an app closes the launcher");
    // The palette's "Open app…" lists every installed app too.
    await page.click("button.search-pill");
    await page.keyboard.type("open app");
    await page.waitForTimeout(300);
    await page.locator('.palette [role="option"]', { hasText: "Open app…" }).click();
    await page.waitForTimeout(300);
    const palApps = await page.locator('.palette [role="option"]').count();
    check(palApps === installed, `"Open app…" in the palette lists all ${installed} installed apps`, palApps);
    await snap("17b-palette-open-app");
    await page.keyboard.type("edit");
    await page.waitForTimeout(200);
    check((await page.locator('.palette [role="option"] .a').first().innerText()) === "Editor", "and its fuzzy search finds an unpinned app");
    await page.keyboard.press("Escape");
    // Pin one back so the rest of the run looks as before.
    await page.keyboard.press("Control+Shift+A");
    await page.waitForSelector(".lc-panel");
    for (const n of ["Editor", "Portal"]) await page.locator(`.lc-panel section[aria-labelledby="lc-all"] .lc-row`, { hasText: n }).locator(".lc-pin").click();
    await page.keyboard.press("Escape");
    await page.waitForSelector(".lc-panel", { state: "detached" });
    check(await page.locator('button.app-btn[aria-label="Portal"]').count() === 1, "pinning again puts the app back in the sidebar");
  }
  await openCore("library");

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

  // ---- System Monitor: its rows (with the small history chart) in the sidebar, and Settings → Diagnostics
  {
    const r = await install("dev.mini.sysmon");
    check(r.body?.status === "installed", "install dev.mini.sysmon", r.body);
    // Open its status view (the sidebar panel) and its Diagnostics page; the app publishes its sidebar rows while a view is open.
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.sysmon", viewId: "diagnostics" });
    await page.waitForTimeout(4500);
    const rows = await page.locator("aside.sidebar").innerText();
    check(/System Monitor/i.test(rows) && /(MB|GB|%)/.test(rows), "System Monitor shows its rows in the sidebar", rows.slice(0, 400));
    await snap("12f-sidebar-system-monitor");
    await openCore("settings", { section: "diagnostics" });
    await page.getByText(/Diagnostics/).first().waitFor({ timeout: 8000 });
    const diag = await page.locator("main, .settings, body").first().innerText();
    check(/log/i.test(diag), "Settings → Diagnostics shows the log actions", diag.slice(0, 300));
    await snap("12g-settings-diagnostics");
  }

  await page.click('button.app-btn[aria-label="Portal"]').catch(() => {});
  await page.waitForTimeout(2500);
  await snap("13-portal-app");

  await page.click('button.app-btn[aria-label="Browser"]').catch(() => {});
  await page.waitForTimeout(1500);
  await snap("14-browser");

  // ---- menus: drawn above the app, dismissed every way a person would, one at a time
  {
    await page.click('button.app-btn[aria-label="Browser"]').catch(() => {});
    await page.waitForTimeout(800);
    const menus = () => page.locator('[role="menu"]').count();
    const top = (x, y) => page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return { inMenu: !!el?.closest('[role="menu"]'), tag: el?.tagName, cls: String(el?.className ?? "").slice(0, 60) }; }, [x, y]);
    const focusIs = (sel) => page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, sel);

    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    check(await page.evaluate(() => !!document.querySelector('#mini-overlay-root [role="menu"]') && !document.querySelector("aside.sidebar [role=menu]")), "menus are drawn in the overlay root, outside the sidebar's stacking context");
    const box = await page.locator('[role="menu"]').boundingBox();
    const over = await top(box.x + box.width - 14, box.y + 30);
    check(box.x + box.width > 270 && over.inMenu, "the workspace menu is above the app where it overhangs the panes", { box, over });
    await snap("18-sidebar-menu-over-app");
    await page.mouse.click(900, 500); // a press on the app's frame
    await page.waitForTimeout(150);
    check(await menus() === 0, "a press on an app frame closes the menu");
    check(await focusIs("button.ctx-btn"), "focus returns to the button that opened the menu");

    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    check(await menus() === 0 && await focusIs("button.ctx-btn"), "Escape closes the menu and returns focus");

    const opts = page.locator('button[aria-label="View options"]').first();
    await opts.click();
    await page.waitForSelector('[role="menu"][aria-label="View options"]');
    await page.mouse.click(700, 600);
    await page.waitForTimeout(150);
    check(await menus() === 0, "the pane's ... menu closes on an outside click (it did not before)");
    await opts.click();
    await page.waitForSelector('[role="menu"][aria-label="View options"]');
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    check(await menus() === 0, "the pane's ... menu closes on Escape");

    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    await page.evaluate(() => document.querySelector("button.acct-btn").click()); // another menu opens (programmatically: the backdrop blocks the pointer)
    await page.waitForTimeout(200);
    const labels = await page.locator('[role="menu"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    check(labels.length === 1 && /Account/.test(labels[0]), "opening another menu closes the first", labels);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.waitForTimeout(100);
    check(await menus() === 0, "the window losing focus closes the menu");

    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    await page.evaluate(() => window.__MINI_SHELL__.nativeClick());
    await page.waitForTimeout(100);
    check(await menus() === 0, "the desktop's native-click report closes the menu");

    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".palette");
    check(await menus() === 0, "opening the palette closes the menu");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".palette", { state: "detached" });

    // Native pages are pictures while a pop-up is open; the menu must be above them. Feed the shell a picture, as the desktop does.
    await page.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 64; c.height = 64;
      const g = c.getContext("2d"); g.fillStyle = "#6b7bd6"; g.fillRect(0, 0, 64, 64);
      window.__MINI_SHELL__.occlusion({ seq: 7, pages: [{ id: "page", x: 252, y: 48, w: 1170, h: 840, png: c.toDataURL("image/png").split(",")[1] }] });
    });
    await page.waitForSelector("img[data-occlusion]");
    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    const b2 = await page.locator('[role="menu"]').boundingBox();
    const over2 = await top(b2.x + b2.width - 14, b2.y + 30);
    check(over2.inMenu, "the sidebar menu is above the pictures that stand in for native pages", { b2, over2 });
    await snap("19-menu-over-native-page");
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.__MINI_SHELL__.occlusion({ seq: 7, pages: [], done: true }));
  }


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

  // Updates and listings (AK5, AK6, AK23): an older Notes installed from a file (its data is kept), so the bundled catalogue offers the newer one.
  {
    const src = unzipSync(new Uint8Array(readFileSync(join(root, "packages/dev.mini.notes.minipkg"))));
    const man = JSON.parse(new TextDecoder().decode(src["manifest.json"]));
    const current = man.version;
    src["manifest.json"] = new TextEncoder().encode(JSON.stringify({ ...man, version: "0.9.0" }));
    const old = join(tmp, "notes-old.minipkg");
    writeFileSync(old, zipSync(src));
    await api("DELETE", "/api/v1/apps/dev.mini.notes");
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: old }, scope: { kind: "user" } });
    if (r.body?.status === "review") r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.body.review.id, grants: r.body.review.capabilities.map((c) => c.id) });
    check(r.body?.status === "installed", "install an older Notes from a file", r.body);
    const upd = await api("GET", "/api/v1/updates?context=current");
    check(upd.body?.updates?.some((u) => u.appId === "dev.mini.notes" && u.version === current), "the host lists the newer Notes as an update", upd.body);

    await page.reload();
    await page.waitForSelector("aside.sidebar");
    await sleep(1500);
    const icon = page.locator('.app-wrap .upd-btn[data-app="dev.mini.notes"]');
    check((await icon.count()) === 1, "the sidebar entry of an app with an update has the update icon");
    check((await icon.getAttribute("aria-label"))?.startsWith("Update available - click to update"), "the update icon is named with the tip", await icon.getAttribute("aria-label"));
    await icon.focus();
    check((await page.locator('[role="tooltip"]').textContent()) === "Update available - click to update", "keyboard focus shows the tip");
    await snap("20-update-icon-sidebar");
    await page.keyboard.press("Tab");

    await page.click('button.sb-allapps, button[aria-label^="All apps"]');
    await page.waitForSelector(".lc-panel");
    check((await page.locator('.lc-row[data-app="dev.mini.notes"] .upd-btn').count()) >= 1, "the launcher tile has the update icon");
    await snap("21-update-icon-launcher");
    await page.keyboard.press("Escape");

    await openCore("library");
    await page.waitForSelector(".kind-chips");
    check((await page.locator(".kind-chip").allTextContents()).map((t) => t.replace(/\s*\d+$/, "")).join(",") === "All,Apps,Add-ons,Services,Packs,Extensions", "the Library has the kind chips");
    check((await page.locator('.upd-btn[data-app="dev.mini.notes"]').count()) >= 1, "the Library card has the update icon");
    await snap("22-library-kinds-and-update-card");

    await openCore("library", { appId: "dev.mini.notes" });
    await page.waitForSelector('[data-testid="screenshots"] img', { timeout: 8000 });
    const loaded = await page.evaluate(() => [...document.querySelectorAll('[data-testid="screenshots"] img')].every((i) => i.complete && i.naturalWidth > 0));
    check(loaded, "the app's page shows its screenshots, served by the host");
    check((await page.locator('[data-testid="update-history"]').count()) === 1, "the app's page has an update history");
    await snap("23-library-app-page-screenshots");
    await page.click('[data-testid="screenshots"] .shot');
    await page.waitForSelector(".lightbox");
    await snap("24-screenshot-lightbox");
    await page.keyboard.press("Escape");
    check((await page.locator(".lightbox").count()) === 0, "Escape closes the lightbox");

    await page.locator('.app-wrap .upd-btn[data-app="dev.mini.notes"]').click();
    let now = "";
    for (let i = 0; i < 30 && now !== current; i++) { await sleep(300); now = (await api("GET", "/api/v1/apps/dev.mini.notes")).body?.version; }
    check(now === current, "one click on the update icon installs the update", now);
    await sleep(800);
    check((await page.locator('.upd-btn[data-app="dev.mini.notes"]').count()) === 0, "the icon goes away once the app is up to date");
  }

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
