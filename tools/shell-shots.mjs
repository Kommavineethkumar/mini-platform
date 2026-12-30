// Screenshots of the real shell served by the real binary, with a seeded portal behind it.
//
//   node tools/shell-shots.mjs [path/to/mini]      (default target/debug/mini)
//   env: SHOTS=/tmp/mini-shell-shots  THEME=light|dark  LOOK=classic|liquid  CHROME=<path> (default: see tools/chrome-path.mjs)
//
// Everything is set up through the public host API (connect account, install, switch context);
// the browser only renders and is clicked like a person would. Fails on console errors.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { chromePath } from "./chrome-path.mjs";

/** The words a person sees in a place on the page. */
const words = (place, options) => place.innerText(options);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// fflate is a devDependency of @mini/sdk: resolve it from there (as tools/pack-apps.mjs does).
const { zipSync } = createRequire(join(root, "sdk/js/package.json"))("fflate");
const BIN = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
const SHOTS = process.env.SHOTS ?? "/tmp/mini-shell-shots";
const CHROME = chromePath();
mkdirSync(SHOTS, { recursive: true });

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Presenting and Do Not Disturb live in the top band's Controls menu. While one is on, the Controls button carries a dot and its name
// says which ("Controls: Presenting on"); that name is what these read. They open the menu, so a script never clicks a button that is
// not on screen.
const controlsSay = async (page) => (await page.locator('[data-testid="topbar-controls"]').getAttribute("aria-label")) ?? "";
const controlsRow = async (page, name) => {
  await page.click('[data-testid="topbar-controls"]');
  await page.getByRole("menu", { name: "Controls" }).getByRole("menuitem", { name }).click();
};
const setPresentingUi = async (page, on) => {
  if ((await controlsSay(page)).includes("Presenting") !== on) await controlsRow(page, /^Presenting/);
};
const setDndUi = async (page, on, durationLabel = "Until I turn it off") => {
  if ((await controlsSay(page)).includes("Do Not Disturb") === on) return;
  await controlsRow(page, /^Do Not Disturb/);
  if (on) await page.getByRole("menuitem", { name: durationLabel }).click();
};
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

  // HEADED=1 opens a real window instead: some managed Chrome installs quit a headless browser about 30 s in.
  browser = await chromium.launch({ executablePath: CHROME, headless: !process.env.HEADED, args: ["--no-sandbox"] });
  const errors = [];
  const theme = process.env.THEME ?? "light";
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: theme });
  // The address goes with the text: "Failed to load resource" names no request, and one refusal below is expected.
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text() + (m.location()?.url ? " @ " + m.location().url : "")); });
  if (process.env.LOG4XX) page.on("response", (r) => { if (r.status() >= 400) console.log("      HTTP", r.status(), r.request().method(), r.url(), (r.request().postData() ?? "").slice(0, 200)); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  // A page that goes away mid-run otherwise surfaces only as "Target page, context or browser has been closed"
  // on whichever step happened to be waiting; say which of the three it was, and when.
  const t0 = Date.now();
  const gone = (what) => console.log(`      !! ${what} at +${((Date.now() - t0) / 1000).toFixed(1)}s`);
  page.on("crash", () => gone("renderer crashed"));
  page.on("close", () => gone("page closed"));
  browser.on("disconnected", () => gone("browser disconnected"));
  const snap = async (name) => { await sleep(500); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); console.log(`      shot ${name}.png`); };
  // A gallery card with one place to go names it on its button; with more, Add opens a menu of them. The places it offers, with the menu
  // left open, and one of them pressed.
  const cardPlaces = async (key) => {
    const card = page.locator(`.wg-card[data-widget="${key}"]`), menu = card.locator('button[aria-haspopup="menu"][aria-label^="Add "]');
    if (!(await menu.count())) return card.getByRole("button", { name: /^(Add to |Keep on )/ });
    await menu.click();
    return page.getByRole("menuitem");
  };
  const addWidgetTo = async (key, place) => { await (await cardPlaces(key)).filter({ hasText: place }).click(); };
  const openCore = async (viewId, params) => { await api("POST", "/api/v1/views/open", { appId: "core", viewId, params }); await sleep(700); };

  // LOOK=liquid runs the same pass under Liquid Glass. A browser has no native glass layer, so the page is told
  // what the desktop host would say (`__MINI_SHELL__.glass`), on every load, before the saved look is read.
  const look = process.env.LOOK ?? "classic";
  if (look === "liquid") {
    await api("PUT", "/api/v1/settings", { "appearance.look": "liquid" });
    await page.addInitScript(() => {
      const say = () => window.__MINI_SHELL__?.glass?.({ supported: true, enabled: true, increaseContrast: false });
      const t = setInterval(() => { if (say()) clearInterval(t); }, 50);
      setTimeout(() => clearInterval(t), 10000);
    });
  }

  await page.goto(H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 10000 });
  check(true, "shell loads from the binary");
  if (look === "liquid") {
    const on = await page.waitForFunction(() => window.__MINI_SHELL__?.glass?.({ supported: true, enabled: true, increaseContrast: false }) === true, null, { timeout: 5000 }).then(() => true, () => false);
    check(on, "the shell accepts the host's glass state (Liquid Glass look)");
    const material = await page.waitForFunction(() => document.documentElement.dataset.material === "liquid", null, { timeout: 5000 }).then(() => true, () => false);
    check(material, "the page root is marked data-material=liquid");
  }
  await snap("01-local-home");

  await page.click('button.app-btn[aria-label="Notes"]');
  await page.waitForTimeout(1200);
  const frames = page.frames().filter((f) => f.url().includes("/apps/dev.mini.notes/"));
  check(frames.length > 0, "Notes opens in a sandboxed iframe");
  if (frames[0]) {
    const txt = await words(frames[0].locator("body")).catch(() => "");
    check(txt.includes("Launch checklist"), "Notes shows the notes created through the worker", txt.slice(0, 200));
  }
  await snap("02-notes");

  await page.click('button.app-btn[aria-label="Terminal"]').catch(() => {});
  await page.waitForTimeout(1500);
  await snap("03-terminal");

  // ---- AK17: the top-bar action strip follows the focused app
  {
    const strip = page.locator('[data-testid="topbar-actions"]');
    const labels = () => strip.locator("button.tb-act:not(.tb-more)").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
    await page.click('button.app-btn[aria-label="Terminal"]');
    await page.waitForSelector('[data-testid="topbar-actions"][data-app="dev.mini.terminal"]', { timeout: 8000 }).catch(() => {});
    // One action: the Terminal's own tab row has the button for a new tab, so the strip does not draw a second one.
    check(JSON.stringify(await labels()) === JSON.stringify(["Clear"]), "focusing Terminal shows its default action: Clear", await labels());
    await snap("30-topbar-strip-terminal");
    await page.click('button.app-btn[aria-label="Notes"]');
    await page.waitForSelector('[data-testid="topbar-actions"][data-app="dev.mini.notes"]', { timeout: 8000 }).catch(() => {});
    check(JSON.stringify(await labels()) === JSON.stringify(["New note", "Search"]), "focusing Notes swaps the strip for New note, Search", await labels());
    await snap("31-topbar-strip-notes");
    // Pressing New note runs the app's own UI handler in its open view.
    const nf = page.frames().find((f) => f.url().includes("/apps/dev.mini.notes/"));
    await strip.locator('button[data-tbact="new"]').click();
    await page.waitForTimeout(700);
    check(nf ? await nf.evaluate(() => !!document.querySelector("textarea") && document.activeElement?.tagName === "TEXTAREA").catch(() => false) : false, "pressing New note opens an empty note in the Notes view");
    // Keyboard: the strip is one tab stop, arrows move along it.
    await strip.locator('button[data-tbact="new"]').focus();
    await page.keyboard.press("ArrowRight");
    check(await strip.locator('button[data-tbact="search"]').evaluate((b) => document.activeElement === b), "arrow keys move along the strip");
    // A reload restores the session and, a moment later, puts focus in the pane in front. A click that lands while the
    // restored frame is still loading can leave Chrome sending keys to that frame, so wait for the restore to settle.
    const reloadShell = async () => {
      await page.reload();
      await page.waitForSelector("aside.sidebar", { timeout: 10000 });
      await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME", null, { timeout: 4000 }).catch(() => {});
    };
    // The strip redraws once the stored setting arrives: give it a moment to show what is expected.
    const labelsAre = async (want) => {
      for (let i = 0; i < 20 && JSON.stringify(await labels()) !== JSON.stringify(want); i++) await page.waitForTimeout(100);
      return JSON.stringify(await labels()) === JSON.stringify(want);
    };
    // Hide an action and reorder: stored per app, so it survives a reload and a reinstall.
    const key = "topbar.actions.dev.mini.notes";
    await api("PUT", "/api/v1/settings", { [key]: { show: { search: false } } });
    await reloadShell();
    await page.click('button.app-btn[aria-label="Notes"]');
    await page.waitForSelector('[data-testid="topbar-actions"][data-app="dev.mini.notes"]', { timeout: 8000 }).catch(() => {});
    check(await labelsAre(["New note"]), "a hidden action stays hidden after a restart of the shell", await labels());
    // Notes is open while it is removed here, behind the shell's back. A call its page makes before the shell takes the pane
    // away is refused ("This app is not installed."; a read of its settings finds none), which is the host doing its job: drop those
    // two answers, and only here.
    const beforeRemoval = errors.length;
    const un = await api("DELETE", "/api/v1/apps/dev.mini.notes");
    const re = await install("dev.mini.notes");
    check(un.status < 300 && re.body?.status === "installed", "Notes can be uninstalled and installed again", { un: un.status, re: re.body });
    await reloadShell();
    for (let i = errors.length - 1; i >= beforeRemoval; i--) if (/status of 403 .*\/api\/v1\/actions\/invoke|status of 404 .*\/api\/v1\/apps\/dev\.mini\.notes\/settings$/.test(errors[i])) errors.splice(i, 1);
    await page.click('button.app-btn[aria-label="Notes"]');
    await page.waitForSelector('[data-testid="topbar-actions"][data-app="dev.mini.notes"]', { timeout: 8000 }).catch(() => {});
    check(await labelsAre(["New note"]), "and it is still hidden after a reinstall", await labels());
    await api("PUT", "/api/v1/settings", { [key]: null });
    await reloadShell();
    await page.click('button.app-btn[aria-label="Notes"]');
    await page.waitForSelector('[data-testid="topbar-actions"][data-app="dev.mini.notes"]', { timeout: 8000 }).catch(() => {});
    check(await labelsAre(["New note", "Search"]), "Reset brings the declared actions back", await labels());
  }

  await page.click("button.search-pill");
  await page.waitForSelector(".palette input", { timeout: 5000 });
  await page.keyboard.type("note");
  await page.waitForTimeout(500);
  check((await page.locator(".palette input").first().inputValue().catch(() => "")) === "note", "text typed after opening the palette lands in its search field");
  await snap("04-palette");
  await page.keyboard.press("Escape");
  check((await page.locator(".palette input").first().inputValue().catch(() => null)) === "", "Escape clears what was typed");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".palette", { state: "detached", timeout: 5000 }).catch(() => {});
  check(await page.locator(".palette").count() === 0, "and a second one closes the palette");

  await openCore("library");
  await snap("05-library");

  // ---- the "All apps" launcher: the sidebar shows pins, the launcher reaches every installed app
  {
    const installed = (await api("GET", "/api/v1/apps")).body.filter((a) => a.enabled && a.manifest?.entry?.ui).length;
    const allApps = page.locator("button.sb-allapps");
    check(await allApps.count() === 1, "the sidebar has an All apps button below the pinned apps");
    // The sidebar shows one row of four until the person arranges it (docs/dev/SIMPLE_FIRST.md).
    check(((await allApps.getAttribute("aria-label")) ?? "").includes(`${installed - 4} not pinned`), "the button counts the apps that do not fit the one row", await allApps.getAttribute("aria-label"));
    await snap("05a-sidebar-one-row");
    await allApps.click();
    await page.waitForSelector('[role="dialog"][aria-label="All apps"]');
    // Pinned, Recent and All apps together hold every app, and each app is drawn once: All apps leaves out what is above it.
    const listed = await page.locator(".lc-panel .lc-row").evaluateAll((els) => els.map((el) => el.getAttribute("data-app")));
    check(listed.length === installed && new Set(listed).size === installed, `the launcher lists every installed app once (${installed})`, listed);
    const pinnedRows = page.locator('.lc-panel section[aria-labelledby="lc-pinned"] .lc-row');
    const onSidebar = await page.locator("aside.sidebar button.app-btn").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    const pinnedNames = await pinnedRows.locator(".lc-n").allInnerTexts();
    check(pinnedNames.length === 4 && pinnedNames.every((n) => onSidebar.includes(n)), "the launcher groups the pinned apps, the ones on the sidebar", { pinnedNames, onSidebar });
    // While every app comes from the same place the rows draw no badge for it, and each app's title still names the place.
    // The badges themselves are checked further down, where apps from two places are installed.
    const places = await page.locator(".lc-panel .lc-row .lc-open").evaluateAll((els) => els.map((el) => (el.getAttribute("title") ?? "").split("\n")[1]));
    check(places.length === installed && places.every((p) => p === "Personal") && await page.locator(".lc-panel .lc-badge").count() === 0, "with every app personal, each says so in its title and no row repeats it as a badge", places);
    // Unpin two apps from the launcher: they leave the sidebar and are counted on the All apps button.
    for (const n of ["Editor", "Terminal"]) await pinnedRows.filter({ hasText: n }).locator('.lc-pin[aria-pressed="true"]').click();
    await page.waitForTimeout(200);
    check(await page.locator('.lc-panel .lc-pin[aria-pressed="false"]').count() === 3, "the unpinned apps show an unpinned toggle, beside Portal, which was not pinned");
    await snap("17-launcher");
    // Search is fuzzy and covers every app.
    await page.fill('.lc-panel input[aria-label="Search apps"]', "trml");
    await page.waitForTimeout(150);
    check((await words(page.locator(".lc-panel .lc-n").first())) === "Terminal", "searching \"trml\" ranks Terminal first (fuzzy)", await page.locator(".lc-panel .lc-n").allInnerTexts());
    await page.fill('.lc-panel input[aria-label="Search apps"]', "");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".lc-panel", { state: "detached" });
    check(true, "Escape closes the launcher");
    check(await page.locator('button.app-btn[aria-label="Editor"]').count() === 0 && await page.locator('button.app-btn[aria-label="Terminal"]').count() === 0, "unpinned apps are gone from the sidebar");
    check(/3 not pinned/.test((await allApps.getAttribute("aria-label")) ?? ""), "the All apps button counts the apps the sidebar does not show", await allApps.getAttribute("aria-label"));
    await snap("17a-sidebar-two-unpinned");
    // An unpinned app can still be opened from the launcher, and the shortcut opens it.
    await page.keyboard.press("ControlOrMeta+Shift+A");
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
    check((await words(page.locator('.palette [role="option"] .a').first())) === "Editor", "and its fuzzy search finds an unpinned app");
    await page.keyboard.press("Escape");
    // Pin two of the three, Portal in the place Editor had: the rest of the run opens Portal and Terminal from the sidebar.
    await page.keyboard.press("ControlOrMeta+Shift+A");
    await page.waitForSelector(".lc-panel");
    // A row shows its pin once the pointer is on it, in the place of its number key.
    for (const n of ["Terminal", "Portal"]) {
      const row = page.locator(".lc-panel .lc-row", { has: page.locator(".lc-n", { hasText: n }) });
      await row.hover();
      await row.locator('.lc-pin[aria-pressed="false"]').click();
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector(".lc-panel", { state: "detached" });
    check(await page.locator('button.app-btn[aria-label="Terminal"]').count() === 1 && await page.locator('button.app-btn[aria-label="Portal"]').count() === 1, "pinning puts an app in the sidebar, whether it was there before or not");
  }
  await openCore("library");

  // Install an app that needs a permission review, through the Library UI (the review comes from the host as
  // {id, appId, name, …}; the shell must confirm with that id).
  check(!(await api("GET", "/api/v1/apps")).body.some((a) => a.id === "dev.mini.agent"), "Agent is not installed yet");
  const searchLibrary = page.getByRole("searchbox", { name: "Search library" }).or(page.locator('input[aria-label="Search library"]'));
  await searchLibrary.fill("Agent");
  await page.waitForTimeout(500);
  // Other packages mention agents too: each card's Install button is named after its app ("Install Agent").
  await page.getByRole("button", { name: "Install Agent", exact: true }).click();
  // With one workspace, the person's own, nothing asks who it is for: the review is the first and only dialog.
  const review = page.getByRole("dialog", { name: "Install Agent?" });
  await review.waitFor({ timeout: 8000 });
  const reviewText = await words(review).catch(() => "");
  // The access it asks for is drawn as "What it can touch"; the count it states is held against what the host grants below.
  // Those marked Automatic are every app's own (its storage, its place in the sidebar): shown, and not kept as grants.
  const automatic = (reviewText.match(/\. Automatic\. Why:/g) ?? []).length;
  const areasSaid = Number(reviewText.match(/(\d+) areas/)?.[1] ?? 0);
  check(/Install Agent\?/.test(reviewText) && /What it can touch/.test(reviewText) && /Run programs on this computer/.test(reviewText) && areasSaid > 1, "the install review names the app and lists what it can reach", { areasSaid, text: reviewText.slice(0, 300) });
  await snap("05b-install-review");
  await review.getByRole("button", { name: "Install", exact: true }).click();
  let agentInstalled = false;
  for (let i = 0; i < 30 && !agentInstalled; i++) { await sleep(300); agentInstalled = (await api("GET", "/api/v1/apps")).body.some((a) => a.id === "dev.mini.agent"); }
  check(agentInstalled, "confirming the review in the Library installs the app");
  const agentGrants = (await api("GET", "/api/v1/grants?app=dev.mini.agent")).body ?? [];
  const granted = new Set(agentGrants.map((g) => g.capability));
  check(granted.size > 1 && granted.size === areasSaid - automatic, "the permissions shown were granted, and no others", { areasSaid, automatic, granted: [...granted] });
  await searchLibrary.fill("");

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
  // Now apps come from two places, the person's own and the organisation's: every row says which (pinned tiles are icon and name only).
  {
    const from = new Map((await api("GET", "/api/v1/apps")).body.map((a) => [a.id, a.scope?.kind === "user" ? "Personal" : "Organisation"]));
    await page.click('button.sb-allapps[aria-label^="All apps"]'); // over the Browser the sidebar's New tab has the same class
    await page.waitForSelector(".lc-panel");
    const rows = await page.locator('.lc-panel .lc-grid:not([data-group="pinned"]) .lc-row').evaluateAll((els) => els.map((el) => ({ app: el.dataset.app, says: [...el.querySelectorAll(".lc-badge")].filter((b) => b.getClientRects().length > 0).map((b) => b.textContent.trim()).join(" · ") })));
    check(new Set(rows.map((x) => from.get(x.app))).size === 2 && rows.every((x) => x.says && x.says.startsWith("Personal") === (from.get(x.app) === "Personal")), "each app shows whether it is personal or from an organisation", { rows, from: [...from] });
    await snap("07a-launcher-two-places");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".lc-panel", { state: "detached" });
  }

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
    // Its "System use" widget lands on the sidebar's widget shelf on install, drawn by the shell through the host. (It used to be a
    // status at the sidebar footer.) At rest it is one row that says how Mini is doing; opened, it has the figures behind that.
    const sys = page.locator('aside.sidebar .sw[data-widget="dev.mini.sysmon/summary"]');
    const sysSays = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('aside.sidebar .sw[data-widget="dev.mini.sysmon/summary"]')?.innerText ?? ""), re.source, { timeout: 15000 }).catch(() => {});
    await sysSays(/Running smoothly|Busy/);
    const own = await words(sys).catch(() => "");
    check(/System use/.test(own) && /Running smoothly|Busy/.test(own), "System Monitor's widget is on the sidebar's widget shelf and says how Mini is doing", own.slice(0, 400));
    await sys.locator('.sw-title[aria-expanded="false"]').click({ timeout: 5000 }).catch(() => {});
    await sysSays(/[\d.]+ (MB|GB) memory/);
    const rows = await words(sys).catch(() => "");
    check(/\d+(\.\d+)?\s*%/.test(rows) && /[\d.]+ (MB|GB) memory/.test(rows), "opened, it shows processor and memory use", rows.slice(0, 400));
    await snap("12f-sidebar-system-monitor");
    await openCore("settings", { section: "diagnostics" });
    await page.getByText(/Diagnostics/).first().waitFor({ timeout: 8000 });
    // The System Monitor page inside Settings is the app's own view in a `settings-page` slot: it must finish its handshake and draw.
    const sysFrameText = async () => (await page.frames().find((f) => f.url().includes("/apps/dev.mini.sysmon/") && f !== page.mainFrame())?.evaluate(() => document.body.innerText).catch(() => "")) ?? "";
    for (let i = 0; i < 40 && !/Processor/i.test(await sysFrameText()); i++) await sleep(250);
    const diag = await words(page.locator("main, .settings, body").first());
    check(/log/i.test(diag), "Settings → Diagnostics shows the log actions", diag.slice(0, 300));
    check(!/invalid init|did not answer/i.test(diag), "the System Monitor settings page loads without a handshake error", diag.slice(0, 300));
    check(/Processor/i.test(await sysFrameText()), "the System Monitor settings page draws its charts inside Settings", (await sysFrameText()).slice(0, 200));
    await snap("12g-settings-diagnostics");
    // The surface picker: where this app's places are switched on and off (Library page of the app).
    await openCore("library", { appId: "dev.mini.sysmon" });
    await page.waitForSelector('[data-testid="surface-picker"]', { timeout: 8000 }).catch(() => {});
    await page.locator('[data-testid="surface-picker"]').scrollIntoViewIfNeeded().catch(() => {});
    await sleep(300);
    const picker = await words(page.locator('[data-testid="surface-picker"]')).catch(() => "");
    check(/Diagnostics/.test(picker) && /Settings/.test(picker), "the surface picker lists System Monitor's Settings page", picker.slice(0, 300));
    await snap("12h-surface-picker");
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
    // A closing menu leaves a short fading picture of itself (data-exit: inert, hidden from assistive tech, no pointer events). That is
    // no menu any more, so it is not counted; that the pictures go too is checked at the end of this part.
    const MENU = '[role="menu"]:not([data-exit])';
    const menus = () => page.locator(MENU).count();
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

    // A Browser pane keeps its pane menu on the band's More button; other panes have a "View options" button in their header.
    const band = page.locator('[data-testid="band-more"]');
    const onBand = (await band.count()) > 0 && await band.first().isVisible();
    const opts = onBand ? band.first() : page.locator('button[aria-label="View options"]').first();
    const optsMenu = `[role="menu"][aria-label="${onBand ? "More" : "View options"}"]`;
    await opts.click();
    await page.waitForSelector(optsMenu);
    await page.mouse.click(700, 600);
    await page.waitForTimeout(150);
    check(await menus() === 0, "the pane's ... menu closes on an outside click (it did not before)");
    await opts.click();
    await page.waitForSelector(optsMenu);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    check(await menus() === 0, "the pane's ... menu closes on Escape");

    await page.click("button.ctx-btn");
    await page.waitForSelector('[role="menu"]');
    await page.evaluate(() => document.querySelector("button.acct-btn").click()); // another menu opens (programmatically: the backdrop blocks the pointer)
    await page.waitForTimeout(200);
    const labels = await page.locator(MENU).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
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
    await page.keyboard.press("ControlOrMeta+k");
    await page.waitForSelector(".palette");
    check(await menus() === 0, "opening the palette closes the menu");
    await page.waitForSelector(".palette input:focus", { timeout: 5000 }).catch(() => {}); // Escape is heard by the focus scope: wait for focus to be inside it
    // Escape is heard only once focus is inside the palette; under load that can take a moment, so press it again until the palette is gone.
    for (let i = 0; i < 6 && (await page.locator(".palette").count()) > 0; i++) { await page.keyboard.press("Escape"); await sleep(400); }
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
    await page.waitForTimeout(600);
    check(await page.locator('[role="menu"]').count() === 0, "and no picture of a closed menu stays behind");
  }


  // First-time sign-up from Settings > Accounts > Join an organisation > Create an account (the demo portal is self-serve).
  await openCore("settings", { section: "accounts" });
  // Exact: the row's "?" help button is labelled "About Join an organisation" and comes first on the page.
  await page.getByRole("button", { name: "Join an organisation", exact: true }).first().click();
  await page.getByRole("tab", { name: "Create an account" }).click({ timeout: 8000 });
  await page.getByLabel("Portal address").fill(P);
  await page.getByLabel("Your name").fill("Nia New");
  await page.getByLabel("Email").fill("nia.new@acme.test");
  await page.getByLabel("Choose a password").fill("a-long-password");
  await snap("15-create-account");
  await page.getByRole("button", { name: "Create account" }).click();
  let created = false;
  for (let i = 0; i < 30 && !created; i++) { await sleep(300); created = ((await api("GET", "/api/v1/accounts")).body ?? []).some((a) => a.user?.email === "nia.new@acme.test"); }
  check(created, "Create an account signs up on the portal and connects it");

  // Updates and listings (AK5, AK6, AK23): an older third-party app installed from the portal (its data is kept), so the same portal
  // offers the newer one. The fixture is com.example.stopwatch, not a dev.mini.* app: Mini's namespace is refused from every source but
  // the bundled catalogue, and an update must come from the source the install came from (the "source changed" 409), so both
  // versions are published to one portal and neither rule is loosened.
  {
    const FIXTURE = "com.example.stopwatch";
    const NAME = "Stopwatch";
    // Its pictures are borrowed from the source of Notes, so the run needs only the binary, not packages packed beside it.
    const notesFile = (path) => new Uint8Array(readFileSync(join(root, "apps/notes", path)));
    const fixture = (version) => zipSync({
      "manifest.json": new TextEncoder().encode(JSON.stringify({
        schema: "mini.app/v1", id: FIXTURE, name: NAME, version, publisher: { id: "example", name: "Example Co" },
        description: "A tiny stopwatch, used to check how updates look.", icon: "icon.svg", category: "productivity",
        entry: { ui: "ui/index.html" }, views: [{ id: "main", title: NAME, slots: ["pane", "full-page"], default: "pane" }],
        roles: ["desktop", "server"], minHost: "0.1.0",
      })),
      "ui/index.html": new TextEncoder().encode('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stopwatch</title></head><body><p>Stopwatch</p></body></html>'),
      "icon.svg": notesFile("icon.svg"),
      "listing/listing.json": new TextEncoder().encode(JSON.stringify({
        summary: "A tiny stopwatch.", keywords: ["time"],
        screenshots: [{ file: "screenshots/home.png", alt: "The stopwatch app.", surface: "view" }],
      })),
      "listing/screenshots/home.png": notesFile("listing/screenshots/home.png"),
    });
    const login = await (await fetch(P + "/portal/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "admin@acme.test", password: pw("admin") }) })).json();
    const publish = async (version) => {
      const form = new FormData();
      form.append("file", new Blob([fixture(version)]), `${FIXTURE}-${version}.minipkg`);
      form.append("scopeKind", "org"); form.append("scopeId", org.id); form.append("availability", "available");
      const r = await fetch(P + "/portal/v1/packages", { method: "POST", headers: { authorization: "Bearer " + login.token }, body: form });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const old = await publish("0.9.0");
    check(old.status === 200, "publish the older Stopwatch (0.9.0) to the portal", old);
    const r = await install(FIXTURE, accountId);
    check(r.body?.status === "installed", "install the older Stopwatch from the portal", r.body);
    const newer = await publish("1.0.0");
    check(newer.status === 200, "publish the newer Stopwatch (1.0.0) to the same portal", newer);
    const current = "1.0.0";
    let upd = await api("GET", "/api/v1/updates?context=current");
    for (let i = 0; i < 20 && !upd.body?.updates?.some((u) => u.appId === FIXTURE); i++) { await sleep(500); upd = await api("GET", "/api/v1/updates?context=current"); }
    check(upd.body?.updates?.some((u) => u.appId === FIXTURE && u.version === current), "the host lists the newer Stopwatch as an update", upd.body);

    // The sidebar shows the first few apps; pin the fixture so its entry is there (the pin is removed again at the end of this section).
    const installed = ((await api("GET", "/api/v1/apps")).body ?? []).map((a) => a.id);
    const pinsBefore = (await api("GET", "/api/v1/settings")).body?.["sidebar.pinnedApps"];
    await api("PUT", "/api/v1/settings", { "sidebar.pinnedApps": [FIXTURE, ...installed.filter((i) => i !== FIXTURE)] });
    await page.reload();
    await page.waitForSelector("aside.sidebar");
    await sleep(1500);
    const icon = page.locator(`.app-wrap .upd-btn[data-app="${FIXTURE}"]`);
    await icon.waitFor({ timeout: 10000 }).catch(() => {});
    check((await icon.count()) === 1, "the sidebar entry of an app with an update has the update icon");
    check((await icon.getAttribute("aria-label"))?.startsWith("Update available - click to update"), "the update icon is named with the tip", await icon.getAttribute("aria-label"));
    await icon.focus();
    check((await page.locator('[role="tooltip"]').textContent()) === "Update available - click to update", "keyboard focus shows the tip");
    await snap("20-update-icon-sidebar");
    await page.keyboard.press("Tab");

    await page.click('button.sb-allapps[aria-label^="All apps"]');
    await page.waitForSelector(".lc-panel");
    check((await page.locator(`.lc-row[data-app="${FIXTURE}"] .upd-btn`).count()) >= 1, "the launcher tile has the update icon");
    await snap("21-update-icon-launcher");
    await page.keyboard.press("Escape");

    await openCore("library");
    await page.waitForSelector(".lib-card");
    // The chips say what the apps are for; the kinds other than apps wait behind "More kinds". Both rows keep their order, and a chip
    // stands only for what the catalogue has.
    const chipTexts = async () => (await page.locator(".kind-chip:not(.lib-more-kinds)").allTextContents()).map((t) => t.trim());
    const inOrder = (all, texts) => texts.length > 1 && texts.every((t, i) => /[^\d]\s*[1-9]\d*$/.test(t) && all.indexOf(t.replace(/\s*\d+$/, "")) > (i === 0 ? -1 : all.indexOf(texts[i - 1].replace(/\s*\d+$/, ""))));
    const PURPOSES = ["All", "Home and life", "Money", "Work", "Building", "Agent and Mini"], KINDS = ["Add-ons", "Services", "Packs", "Themes", "Extensions"];
    const forChips = await chipTexts();
    check(/^All\s*\d/.test(forChips[0] ?? "") && inOrder(PURPOSES, forChips), "the Library chips say what apps are for, in order and only where there are some", forChips);
    await page.locator(".lib-more-kinds").click();
    const withKinds = await chipTexts();
    check(withKinds.length > forChips.length && inOrder([...PURPOSES, ...KINDS], withKinds), "More kinds adds the kinds it has, in order", withKinds);
    await page.locator(".lib-more-kinds").click();
    // The card offers one update control: the "Update" button (review flow); the one-click icon stays on the launcher tile.
    const updCard = page.locator(".lib-card", { has: page.locator(`button[aria-label="Update ${NAME}"]`) });
    await updCard.first().waitFor({ timeout: 10000 }).catch(() => {});
    check((await updCard.count()) === 1 && (await updCard.locator(".upd-btn").count()) === 0, "the Library card offers the update, once", await updCard.count());
    check(new RegExp(`1 update ready:\\s*${NAME}`).test(await words(page.locator(".lib-ready")).catch(() => "")), "and the line above the cards names it", await words(page.locator(".lib-ready"), { timeout: 1000 }).catch(() => "none"));
    await snap("22-library-kinds-and-update-card");

    await openCore("library", { appId: FIXTURE });
    await page.waitForSelector('[data-testid="screenshots"] img', { timeout: 8000 });
    const loaded = await page.evaluate(() => [...document.querySelectorAll('[data-testid="screenshots"] img')].every((i) => i.complete && i.naturalWidth > 0));
    check(loaded, "the app's page shows its screenshots, served by the host");
    check((await page.locator('[data-testid="update-history"]').count()) === 1, "the app's page has an update history");
    await snap("23-library-app-page-screenshots");
    await page.click('[data-testid="screenshots"] .shot');
    await page.waitForSelector(".lightbox");
    await snap("24-screenshot-lightbox");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".lightbox", { state: "detached", timeout: 5000 }).catch(() => {}); // it fades out
    check((await page.locator(".lightbox").count()) === 0, "Escape closes the lightbox");

    await page.locator(`.app-wrap .upd-btn[data-app="${FIXTURE}"]`).click();
    let now = "";
    for (let i = 0; i < 30 && now !== current; i++) { await sleep(300); now = (await api("GET", `/api/v1/apps/${FIXTURE}`)).body?.version; }
    check(now === current, "one click on the update icon installs the update", now);
    await sleep(800);
    check((await page.locator(`.upd-btn[data-app="${FIXTURE}"]`).count()) === 0, "the icon goes away once the app is up to date");
    check(Array.isArray(pinsBefore) && pinsBefore.length === 4, "the pins chosen in the launcher are kept in the settings", pinsBefore);
    await api("PUT", "/api/v1/settings", { "sidebar.pinnedApps": pinsBefore });
  }

  // ---- AK8 / AK19: the Widget Gallery, the sidebar widget block, and a pinned action on the Dashboard
  {
    const cat = (await api("GET", "/api/v1/catalog?context=current")).body ?? [];
    const only = cat.find((e) => !e.installed && (e.widgets ?? []).length > 0 && e.packageId !== "dev.mini.dashboard");
    check(!!only, "the catalogue has an app with widgets that is not installed", cat.map((e) => [e.packageId, e.installed, (e.widgets ?? []).length]));
    // Three installed apps with widgets: Notes, Terminal and the Dashboard (earlier sections may have removed or never added some).
    // Give Notes something to show.
    for (const text of ["Launch checklist\n- portal seeded", "Ideas\nTemplates per project", "Groceries\noat milk, coffee"]) await api("POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text } });
    const have0 = new Set(((await api("GET", "/api/v1/apps")).body ?? []).map((a) => a.id));
    for (const id of ["dev.mini.notes", "dev.mini.terminal", "dev.mini.dashboard"]) if (!have0.has(id)) await install(id);
    await page.reload();
    await page.waitForSelector("aside.sidebar");
    await sleep(800);
    await openCore("widgets");
    await page.waitForSelector(".wg-card", { timeout: 8000 }).catch(() => {});
    const keys = await page.locator(".wg-card").evaluateAll((cs) => cs.map((c) => c.getAttribute("data-widget")));
    const have = (k) => keys.includes(k);
    check(have("dev.mini.notes/recent") && have("dev.mini.terminal/sessions") && have("dev.mini.dashboard/activity"), "the gallery lists the widgets of three installed apps", keys);
    check(!!only && keys.some((k) => k.startsWith(only.packageId + "/")), "and a widget of an app that is not installed, with its preview", { only: only?.packageId, keys });
    const prevText = await words(page.locator('.wg-card[data-widget^="' + (only?.packageId ?? "none") + '/"] .wg-pv').first()).catch(() => "");
    check(prevText.trim().length > 0 && !/No preview/.test(prevText), "the preview of the uninstalled app's widget is drawn", prevText);
    check((await page.locator('.wg-card iframe').count()) === 0, "the gallery opens no iframe");
    await snap("34-widget-gallery");
    // Add Recent notes and Terminals to the sidebar.
    await addWidgetTo("dev.mini.notes/recent", "Add to sidebar");
    await addWidgetTo("dev.mini.terminal/sessions", "Add to sidebar");
    await page.waitForSelector('.sb-widgets .sw[data-widget="dev.mini.notes/recent"]', { timeout: 8000 }).catch(() => {});
    // A sidebar widget is one row until it is opened; its rows are inside.
    const notesRow = page.locator('.sb-widgets .sw[data-widget="dev.mini.notes/recent"] .sw-title');
    if ((await notesRow.getAttribute("aria-expanded").catch(() => null)) === "false") await notesRow.click();
    await page.waitForFunction(() => /Launch checklist|Ideas|Groceries/.test(document.querySelector('.sw[data-widget="dev.mini.notes/recent"]')?.textContent ?? ""), null, { timeout: 12000 }).catch(() => {});
    const sw = await words(page.locator(".sb-widgets")).catch(() => "");
    check(/Launch checklist|Ideas|Groceries/.test(sw), "a widget in the sidebar shows real data from its app", sw.slice(0, 300));
    // System Monitor's System use is there from the start; these two join it.
    check((await page.locator(".sb-widgets .sw").count()) === 3 && (await page.locator(".sb-widgets iframe").count()) === 0, "the two added widgets join System use in the sidebar, no iframe among them");
    await snap("35-sidebar-widgets");
    // The host knows what is on screen, and what each costs.
    const usage = (await api("GET", "/api/v1/widgets/usage")).body;
    check((usage?.widgets ?? []).some((w) => w.appId === "dev.mini.notes" && w.widget === "recent" && w.runs >= 1), "Diagnostics has a row for the running widget with its measured cost", usage?.widgets);
    // A widget goes onto the Dashboard from the gallery; a pinned action is a tile of its own.
    await openCore("widgets");
    await page.waitForSelector(".wg-card", { timeout: 8000 });
    await addWidgetTo("dev.mini.terminal/sessions", "Add to Dashboard");
    const nl = (await api("POST", "/api/v1/actions/invoke", { action: "notes.list.v1", input: {} })).body?.output;
    const target = (nl?.notes ?? nl ?? [])[0];
    const pin = await api("POST", "/api/v1/actions/invoke", { action: "dashboard.tile.add.v1", input: { kind: "action", app: "dev.mini.notes", action: "notes.create.v1", label: "Quick note", input: { text: "Pinned from the Dashboard" } } });
    const pin2 = await api("POST", "/api/v1/actions/invoke", { action: "dashboard.tile.add.v1", input: { kind: "action", app: "dev.mini.notes", action: "notes.delete.v1", label: "Delete first note", input: { id: target?.id ?? "none" } } });
    check(pin.body?.status === "ok" && pin2.body?.status === "ok", "tiles are queued for the Dashboard", [pin.body, pin2.body]);
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.dashboard", viewId: "main" });
    let df2;
    for (let i = 0; i < 40 && !df2; i++) { await sleep(250); df2 = page.frames().find((f) => f.url().includes("/apps/dev.mini.dashboard/")); }
    if (df2) {
      await df2.locator('button[aria-label="Refresh all widgets"]').click().catch(() => {});
      await df2.waitForSelector('.act-tile', { timeout: 10000 }).catch(() => {});
      const t = await words(df2.locator("body")).catch(() => "");
      check(/Quick note/.test(t) && /Delete first note/.test(t) && /Terminals/.test(t), "the Dashboard shows the queued action tiles and the widget", t.slice(-600));
      const count = async () => { const r = (await api("POST", "/api/v1/actions/invoke", { action: "notes.list.v1", input: {} })).body?.output; return (r?.notes ?? r ?? []).length; };
      const before = await count();
      await df2.locator('section[data-kind="action"]', { hasText: "Quick note" }).getByRole("button", { name: "Quick note", exact: true }).click();
      await sleep(1200);
      check((await count()) === before + 1, "pressing a pinned action runs it", { before, after: await count() });
      await df2.locator('section[data-kind="action"]', { hasText: "Delete first note" }).getByRole("button", { name: "Delete first note", exact: true }).click();
      await sleep(600);
      check(await df2.getByRole("dialog").count() > 0, "a destructive pinned action asks before it runs");
      await snap("36-dashboard-action-tile");
      await df2.getByRole("button", { name: "Cancel" }).click();
      await sleep(400);
      check((await count()) === before + 1, "cancelling deletes nothing");
    }
    // A widget whose app is switched off keeps its place and says so.
    await api("POST", "/api/v1/apps/dev.mini.terminal/disable");
    await sleep(1500);
    const off = await words(page.locator('.sw[data-widget="dev.mini.terminal/sessions"]')).catch(() => "");
    check(/Terminal is off/.test(off), "a sidebar widget of a switched-off app stays and says so", off);
    await api("POST", "/api/v1/apps/dev.mini.terminal/enable");
    await sleep(800);
  }

  // ---- AK8: a widget that declares the top bar is added from the gallery and drawn compactly next to the action strip
  {
    await openCore("widgets");
    await page.waitForSelector('.wg-card[data-widget="dev.mini.sysmon/summary"]', { timeout: 8000 }).catch(() => {});
    check((await (await cardPlaces("dev.mini.notes/recent")).filter({ hasText: "Add to top bar" }).count()) === 0, "the gallery does not offer Add to top bar for a widget that does not declare the top bar");
    await page.keyboard.press("Escape");
    const add = (await cardPlaces("dev.mini.sysmon/summary")).filter({ hasText: "Add to top bar" });
    check((await add.count()) === 1, "and does for one that declares it");
    await add.click();
    const chip = page.locator('[data-testid="topbar-widgets"] button[data-tbwg]');
    await page.waitForFunction(() => /CPU \d/.test(document.querySelector('[data-testid="topbar-widgets"]')?.textContent ?? ""), null, { timeout: 15000 }).catch(() => {});
    const chipText = (await words(chip.first()).catch(() => "")).trim();
    check(/^CPU \d/.test(chipText) && chipText.length <= 24, "the top bar shows the System use widget as a short glance next to the strip", chipText);
    check((await page.locator('[data-testid="topbar-widgets"] iframe').count()) === 0, "the top bar widget opens no frame");
    await page.click('button.app-btn[aria-label="Notes"]');
    await page.waitForSelector('[data-testid="topbar-actions"][data-app="dev.mini.notes"]', { timeout: 8000 }).catch(() => {});
    check((await page.locator('[data-testid="topbar-actions"]').count()) === 1 && (await chip.count()) === 1, "the action strip and the widget chip sit together in the top band");
    await snap("37-topbar-strip-and-widget");
    // Keyboard: the chip is reachable, and the context-menu key offers Remove.
    await chip.first().focus();
    await page.keyboard.press("Shift+F10");
    check((await page.getByRole("menuitem", { name: "Remove from top bar" }).count()) === 1, "the keyboard opens the chip's menu with Remove from top bar");
    await page.keyboard.press("Escape");
    // Presenting: still only the glance (a widget with no privacy is private; the chip never shows more than a glance anyway).
    await setPresentingUi(page, true);
    await sleep(500);
    check(/^CPU \d/.test((await words(chip.first()).catch(() => "")).trim()) && !/memory|MB/.test(await words(page.locator('[data-testid="topbar-widgets"]'))), "while presenting the chip is still the glance and nothing more");
    await setPresentingUi(page, false);
    await sleep(400);
  }

  // ---- AK9: the Dashboard in Presenting mode (a widget with no `privacy` counts as private)
  {
    // A pinned note in the current workspace, so the Notes widgets have something private to show.
    await api("POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text: "Launch checklist for presenting\n- private details", pinned: true } });
    // Installing it again would replace the page that is open, so only when it is not there.
    if (!(await api("GET", "/api/v1/apps")).body.some((a) => a.id === "dev.mini.dashboard")) await install("dev.mini.dashboard");
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.dashboard", viewId: "main" });
    let dp;
    for (let i = 0; i < 40 && !dp; i++) { await sleep(250); dp = page.frames().filter((f) => f.url().includes("/apps/dev.mini.dashboard/")).pop(); }
    check(!!dp, "the Dashboard is open for the Presenting check");
    if (dp) {
      const body = () => words(dp.locator("body")).catch(() => "");
      const notes = /Launch checklist|Ideas|Groceries/;
      await dp.locator('button[aria-label="Refresh all widgets"]').click().catch(() => {});
      for (let i = 0; i < 12 && !notes.test(await body()); i++) await sleep(250);
      if (!notes.test(await body())) {
        // Nothing from Notes on this dashboard yet: add its Recent notes widget through the Dashboard's own gallery.
        // The Dashboard may still be settling after the install: press Edit until the editing toolbar is there.
        for (let i = 0; i < 6 && (await dp.getByRole("button", { name: "Add widget" }).count()) === 0; i++) { await dp.getByRole("button", { name: "Edit", exact: true }).click().catch(() => {}); await sleep(600); }
        await dp.getByRole("button", { name: "Add widget" }).click();
        await dp.getByRole("option", { name: /Recent notes|Pinned notes/ }).first().click();
        await dp.getByRole("button", { name: "Add to dashboard" }).click();
        await dp.getByRole("button", { name: "Done", exact: true }).click();
        for (let i = 0; i < 40 && !notes.test(await body()); i++) await sleep(250);
      }
      check(notes.test(await body()), "the Dashboard shows a Notes widget to the person", (await body()).slice(0, 300));
      await snap("32-dashboard-full");
      await setPresentingUi(page, true);
      await sleep(900);
      const shown = await body();
      check(!notes.test(shown), "Presenting mode: no note text is left in the Dashboard", shown.slice(0, 300));
      check(await dp.locator(".wv-rd-bar").count() > 0, "the redacted widget shows bars, not text");
      check(await dp.locator(".wv-rd button, .wv-rd a").count() === 0, "a redacted widget has no buttons or links");
      check((await controlsSay(page)) === "Controls: Presenting on" && await page.locator(".tb-ctl-dot").count() === 1, "the top band's Controls say Presenting is on, with a dot", await controlsSay(page));
      await dp.locator(".wv-rd").first().scrollIntoViewIfNeeded().catch(() => {});
      await snap("33-dashboard-presenting");
      await setPresentingUi(page, false);
      await sleep(900);
      check(notes.test(await body()), "switching Presenting off shows the notes again");
    }
  }

  // ---- AK10: widget suggestions (an app asks over the bridge, Mini counts usage), the Suggested shelf, "Build one", and Presenting
  {
    const NOTE = /Launch checklist for presenting/;
    // An app suggests one of its widgets: a real bridge message from the Notes frame (the same one `mini.widgets.suggest` posts).
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.notes", viewId: "main" });
    let nf;
    for (let i = 0; i < 40 && !nf; i++) { await sleep(250); nf = page.frames().filter((f) => f.url().includes("/apps/dev.mini.notes/")).pop(); }
    check(!!nf, "Notes is open to make a suggestion");
    const answer = nf ? await nf.evaluate(() => new Promise((res) => {
      window.addEventListener("message", (e) => { if (e.data?.type === "widgets.suggest.result" && e.data.re === "sg1") res(e.data); });
      window.parent.postMessage({ mini: 1, type: "widgets.suggest", id: "sg1", widget: "pinned", reason: "Your pinned notes at a glance", level: "glance" }, "*");
      setTimeout(() => res(null), 4000);
    })) : null;
    check(answer?.accepted === true, "an app's widgets.suggest is accepted and answered", answer);
    // Mini's own suggestions: counts only. The Dashboard opened often, and a read-only action pressed repeatedly.
    // Portal is opened as often: the Dashboard is everyone's first page, so its own opens suggest nothing.
    for (let i = 0; i < 9; i++) for (const app of ["dev.mini.dashboard", "dev.mini.portal"]) await api("POST", "/api/v1/usage/record", { app });
    for (let i = 0; i < 6; i++) await api("POST", "/api/v1/usage/record", { app: "dev.mini.browser", action: "browser.read.v1" });
    const u = (await api("GET", "/api/v1/usage")).body;
    check(u?.enabled === true && u?.proactive === true && (u?.apps ?? []).some((a) => a.app === "dev.mini.dashboard" && a.opens >= 9), "the host holds only counts for usage suggestions", u);
    check(!/title|url|text|content/i.test(JSON.stringify(u?.apps ?? [])), "and no content in them");

    // The Dashboard's own shelf (a frame): it asks the shell for the cards when it is on screen.
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.dashboard", viewId: "main" });
    let dsh;
    for (let i = 0; i < 40 && !dsh; i++) { await sleep(250); dsh = page.frames().filter((f) => f.url().includes("/apps/dev.mini.dashboard/")).pop(); }
    check(!!dsh, "the Dashboard is open for the Suggested shelf");
    if (dsh) {
      // While "What do you want to do?" is on the page, one press shows the suggestions; they do not stand under it by themselves.
      const showThem = dsh.getByRole("button", { name: /^Show \d+ suggestions?$/ });
      await showThem.waitFor({ timeout: 20000 }).catch(() => {});
      check((await showThem.count()) === 1 && (await dsh.locator('[data-testid="suggested-shelf"]').count()) === 0, "on a new Dashboard the suggestions wait behind one button");
      await showThem.click({ timeout: 2000 }).catch(() => {});
      await dsh.waitForSelector('[data-testid="suggested-shelf"]', { timeout: 20000 }).catch(() => {});
      const dtxt = await words(dsh.locator('[data-testid="suggested-shelf"]')).catch(() => "");
      check(/Suggested/.test(dtxt) && /Build a widget for this\?/.test(dtxt), "the Dashboard has a Suggested shelf", dtxt.slice(0, 300));
      check(/You use "[^"]+" often/.test(dtxt) && /Browser/.test(dtxt), "with Mini's own suggestion from usage (counts only)", dtxt.slice(0, 500));
      check(!/Add the Pinned notes widget/.test(dtxt), "and no suggestion for a widget the Dashboard already has", dtxt.slice(0, 300));
      check(!NOTE.test(dtxt), "a suggestion shows no note text");
      await dsh.locator('[data-testid="suggested-shelf"]').scrollIntoViewIfNeeded().catch(() => {});
      await snap("38-dashboard-suggested");
    }

    // The Widget Gallery's shelf.
    await openCore("widgets");
    await page.waitForSelector('[data-testid="suggested-shelf"]', { timeout: 15000 }).catch(() => {});
    const cards = await page.locator('[data-testid="suggested-shelf"] [data-suggestion]').evaluateAll((cs) => cs.map((c) => c.getAttribute("data-suggestion")));
    check(cards.includes("app:dev.mini.notes/pinned") && cards.some((c) => c.startsWith("usage:add:dev.mini.portal/")) && cards.some((c) => c.startsWith("usage:build:dev.mini.browser/browser.read.v1")), "the Widget Gallery has the same Suggested shelf", cards);
    check(!cards.some((c) => c.includes("dev.mini.dashboard")), "and none for the Dashboard, however often it is opened", cards);
    check((await page.locator('[data-testid="suggested-shelf"] iframe').count()) === 0, "the shelf opens no frame");
    await snap("39-gallery-suggested");
    // Nothing is added by looking: the Notes widget is not on the sidebar yet.
    check((await page.locator('.sw[data-widget="dev.mini.notes/pinned"]').count()) === 0, "nothing was added without a click");
    // Build one: the Builder is not built yet, so the closest real path opens with the app and the action filled in.
    await page.locator('[data-suggestion^="usage:build:dev.mini.browser"] button', { hasText: "Build one" }).click();
    await page.waitForSelector('[data-testid="builder-prefill"]', { timeout: 8000 }).catch(() => {});
    const bt = await words(page.locator('[data-testid="builder-prefill"]')).catch(() => "");
    check(/Browser/.test(bt) && /browser\.read\.v1/.test(bt) && /mini app new browser-read-widget --kind app --surfaces widget/.test(bt), "Build one opens the Builder path with the app and the action prefilled", bt);
    await snap("40-build-one");
    await page.keyboard.press("Escape");
    await sleep(300);
    // Not now takes a card away for good (for now); Don't suggest this stops that app.
    await page.locator('[data-suggestion^="usage:add:dev.mini.portal"] button', { hasText: "Not now" }).click();
    await sleep(500);
    check((await page.locator('[data-suggestion^="usage:add:dev.mini.portal"]').count()) === 0, "Not now takes the card off the shelf");

    // Presenting: the shelf goes away, and so do the words in the sidebar rows.
    const side = () => words(page.locator("aside.sidebar"));
    // The day's notes stand folded into one card ("Notes, 5 items"): open it, so there are words to hide.
    const day = page.locator('aside.sidebar button.th-card[aria-label^="Notes,"]');
    if ((await day.getAttribute("aria-expanded", { timeout: 5000 }).catch(() => null)) === "false") await day.click();
    await page.waitForFunction((src) => new RegExp(src).test(document.querySelector("aside.sidebar")?.innerText ?? ""), NOTE.source, { timeout: 5000 }).catch(() => {});
    check(NOTE.test(await side()), "the sidebar names the pinned note while nobody else is watching", (await side()).slice(0, 400));
    await setPresentingUi(page, true);
    await sleep(900);
    check((await page.locator('[data-testid="suggested-shelf"]').count()) === 0, "no suggestion shows while Presenting");
    const sp = await side();
    check(!NOTE.test(sp), "Presenting: the sidebar names no pinned note", sp.slice(0, 400));
    const red = await page.locator('aside.sidebar [data-redacted="true"]').count();
    check(red >= 1 && /Private item/.test(sp), "a private row shows a neutral placeholder instead", { red, sp: sp.slice(0, 300) });
    await snap("41-sidebar-presenting");
    await setPresentingUi(page, false);
    await sleep(900);
    check(NOTE.test(await side()), "switching Presenting off shows the pinned note again", (await side()).slice(0, 300));
    check((await page.locator('[data-testid="suggested-shelf"]').count()) === 1, "and the shelf comes back");
    // Add is the only thing that adds.
    await page.locator('[data-suggestion="app:dev.mini.notes/pinned"] button', { hasText: "Add" }).first().click();
    await page.waitForFunction(() => !document.querySelector('[data-suggestion="app:dev.mini.notes/pinned"]'), null, { timeout: 12000 }).catch(() => {});
    check((await page.locator('[data-suggestion="app:dev.mini.notes/pinned"]').count()) === 0, "Add places the widget and the card goes");
  }

  // ---- AK18: a proactive alert in the top band. Terminal declares "session ended" alerts; its view reports the event, the host decides.
  {
    const island = page.locator("button.island");
    const label = async () => (await island.getAttribute("aria-label").catch(() => "")) ?? "";
    const tok = (await api("POST", "/api/v1/apps/dev.mini.terminal/token", { instance: "shots" })).body?.token;
    const sendEnded = async (data) => (await api("POST", "/api/v1/app-events", { name: "session.ended", data }, tok)).status;
    const overview = async () => (await api("GET", "/api/v1/proactive")).body;
    const terminalRow = async () => (await overview())?.apps?.find((a) => a.appId === "dev.mini.terminal");
    const row0 = await terminalRow();
    const declared = ((await api("GET", "/api/v1/apps")).body.find((a) => a.id === "dev.mini.terminal")?.manifest?.topbar?.activities ?? []).map((a) => a.id);
    const listedAlerts = (row0?.activities ?? []).map((a) => a.id);
    check(row0?.consent === true && declared.includes("session-failed") && declared.includes("session-ended") && JSON.stringify(listedAlerts) === JSON.stringify(declared), "the host lists every alert Terminal declares and Mini's own app needs no consent line", { listedAlerts, declared, consent: row0?.consent });

    check(await sendEnded({ title: "zsh · work", exit: 1, ran: 95 }) === 200, "Terminal reports a shell that ended with an error");
    await page.waitForFunction(() => /ended/.test(document.querySelector("button.island")?.getAttribute("aria-label") ?? ""), null, { timeout: 8000 }).catch(() => {});
    check(/zsh · work ended/.test(await label()), "the island shows the alert the manifest describes", await label());
    await island.click();
    await page.waitForSelector(".island-card", { timeout: 5000 }).catch(() => {});
    const card = page.locator(".island-card");
    const cardText = await words(card).catch(() => "");
    check(/zsh · work ended/.test(cardText) && /Exit code 1/.test(cardText) && /Ran for/.test(cardText), "the card shows the title, subtitle and rows", cardText.slice(0, 300));
    const tab = card.locator("button", { hasText: "New tab" });
    check((await tab.count()) === 1 && (await tab.isDisabled()) === false, "its New tab button is active for the person alone");
    await snap("50-proactive-activity");

    // Presenting: the same card says only that there is one, and its button is off. The band keeps its short glance text.
    await api("PUT", "/api/v1/settings", { "privacy.presenting": true });
    await page.waitForFunction(() => /Details hidden/.test(document.querySelector(".island-card")?.innerText ?? ""), null, { timeout: 8000 }).catch(() => {});
    const hiddenText = await words(card).catch(() => "");
    check(/Details hidden/.test(hiddenText) && !/zsh|work|Exit code|Ran for/.test(hiddenText), "Presenting: the card says Details hidden and holds no title, subtitle or rows", hiddenText.slice(0, 300));
    check(await tab.isDisabled().catch(() => false), "Presenting: the button on a hidden card is off");
    check(!/zsh/.test(await label()), "Presenting: the island's own label holds no private words", await label());
    await snap("51-proactive-redacted");
    await api("PUT", "/api/v1/settings", { "privacy.presenting": false });
    await page.waitForFunction(() => /zsh · work ended/.test(document.querySelector(".island-card")?.innerText ?? ""), null, { timeout: 8000 }).catch(() => {});
    check(/zsh · work ended/.test(await words(card).catch(() => "")), "Presenting off: the card is whole again");
    await page.keyboard.press("Escape");
    await sleep(300);

    // Do Not Disturb, from the Controls menu: while on, a high alert is held back and counted; off again, nothing is stuck.
    const saysDnd = (on) => page.waitForFunction((on) => /Do Not Disturb/.test(document.querySelector('[data-testid="topbar-controls"]')?.getAttribute("aria-label") ?? "") === on, on, { timeout: 5000 }).catch(() => {});
    check((await controlsSay(page)) === "Controls" && (await page.locator(".tb-ctl-dot").count()) === 0 && (await overview())?.dnd === false, "nothing in the top band's Controls is on, Do Not Disturb included", await controlsSay(page));
    await setDndUi(page, true);
    await saysDnd(true);
    check((await controlsSay(page)) === "Controls: Do Not Disturb on" && (await page.locator(".tb-ctl-dot").count()) === 1, "Do Not Disturb turns on and the top band says so", await controlsSay(page));
    const before = (await terminalRow())?.dropped?.dnd ?? 0;
    await sendEnded({ title: "zsh · other", exit: 2, ran: 120 });
    await sleep(600);
    const after = await terminalRow();
    check(after?.dropped?.dnd === before + 1, "while Do Not Disturb is on a high alert is held back and counted", after?.dropped);
    check((await overview())?.dnd === true, "the host reports Do Not Disturb on");
    await snap("52-proactive-dnd");
    await setDndUi(page, false);
    await saysDnd(false);
    await page.waitForSelector(".tb-ctl-dot", { state: "detached", timeout: 5000 }).catch(() => {});
    check((await overview())?.dnd === false && (await controlsSay(page)) === "Controls" && (await page.locator(".tb-ctl-dot").count()) === 0, "turning it off from Controls clears it", await controlsSay(page));

    // Mute from Settings > Notifications: the person's choice is written as a setting the host reads at every event.
    await api("PUT", "/api/v1/settings", { "topbar.alerts": { "dev.mini.terminal": { muted: true } } });
    const mutedBefore = (await terminalRow())?.dropped?.muted ?? 0;
    await sendEnded({ title: "zsh · third", exit: 3, ran: 130 });
    await sleep(500);
    check(((await terminalRow())?.dropped?.muted ?? 0) === mutedBefore + 1, "a muted app starts nothing and the host counts it");
    await api("PUT", "/api/v1/settings", { "topbar.alerts": null });
    await openCore("settings", { section: "notifications" });
    const alertsCard = page.locator('[data-testid="topbar-alerts"]');
    await alertsCard.waitFor({ timeout: 8000 }).catch(() => {});
    const alertsText = await words(alertsCard).catch(() => "");
    check(/What each app may show/.test(alertsText) && /Terminal/.test(alertsText) && (await page.locator('[data-setting="dnd"]').count()) === 1, "Settings > Notifications has Do Not Disturb, and each app with a switch for its top bar alerts", alertsText.slice(0, 300));
    await snap("53-proactive-settings");
  }

  // Expected and not the product's fault: a Notes read that was in flight when the workspace was switched is refused by design
  // (storage.kv guarded reads answer 400 "workspace changed"), and a headed Chrome reports an app frame that focuses its own
  // field before the person has clicked in it.
  const expected = /favicon|ERR_CONNECTION_REFUSED|net::ERR_|status of 400 .*\/cap\/storage\.kv\/(get|list)Guarded|focus-without-user-activation/;
  const real = errors.filter((e) => !expected.test(e));
  check(real.length === 0, "no console errors in the shell or apps", [...new Set(real)]);

  // AK9: a widget on the sidebar is also what the lock screen may show (reduced: bars for private details).
  if ((await page.locator(".sb-widgets .sw").count()) === 0) {
    await api("PUT", "/api/v1/settings", { "sidebar.widgets": { items: [{ id: "lock-demo", app: "dev.mini.notes", widget: "recent", size: "s" }] } });
    await page.waitForSelector(".sb-widgets .sw", { timeout: 8000 }).catch(() => {});
  }
  const hadWidgets = (await page.locator(".sb-widgets .sw").count()) > 0;
  await sleep(1500);
  // Last, because only a passphrase or the recovery key opens Mini again: Lock now covers the shell with the lock screen.
  const locked = await api("POST", "/api/v1/data-protection/lock", { reason: "manual" });
  check(locked.status === 200 && locked.body?.state === "locked", "Lock now locks Mini", locked.body);
  await page.waitForSelector('[data-testid="lock-screen"]', { timeout: 15000 }).catch(() => {});
  check(await page.locator('[data-testid="lock-screen"]').count() === 1, "the lock screen covers the shell");
  await page.waitForTimeout(400);
  check(await page.locator('[data-testid="topbar-actions"]').count() === 0, "the action strip is hidden while Mini is locked");
  check(await page.locator('[data-testid="topbar-widgets"]').count() === 0, "the top bar widgets are hidden while Mini is locked");
  if (hadWidgets) {
    check(await page.locator('[data-testid="lock-widgets"]').count() === 1, "the lock screen shows the widgets, reduced");
    check(await page.locator('[data-testid="lock-widgets"] button, [data-testid="lock-widgets"] a').count() === 0, "widget actions are inactive on the lock screen");
    check(!/Launch checklist|Ideas|Groceries|private details/.test(await words(page.locator('[data-testid="lock-widgets"]'))), "no private text in the lock screen's widgets");
  }
  // Everything but the lock screen is inert under it: what a person (or a screen share) can see and reach is the lock screen alone.
  const lockedText = await page.evaluate(() => [...document.body.children].filter((e) => !e.hasAttribute("inert")).map((e) => e.innerText ?? "").join("\n"));
  check(!/Launch checklist|Ideas|Groceries|private details/.test(lockedText), "a locked shell shows no note text", lockedText.slice(0, 200));
  // AK9 gap: the sidebar rows under the lock screen are placeholders too, so even the inert page holds no pinned note's words.
  const sbLocked = await page.evaluate(() => document.querySelector("aside.sidebar")?.innerText ?? "");
  check(!/Launch checklist|private details/.test(sbLocked), "locked: the sidebar rows hold no pinned note's words", sbLocked.slice(0, 300));
  await snap("16-locked");
} catch (e) {
  // Stopped on an error: keep what was on screen, so the step that broke can be seen rather than guessed at.
  const pg = browser?.contexts()[0]?.pages()[0];
  if (pg && !pg.isClosed()) {
    await pg.screenshot({ path: join(SHOTS, "zz-stopped.png") }).catch(() => {});
    const seen = await pg.evaluate(() => [...document.querySelectorAll('[role="dialog"], [role="menu"], .mini-toast, main')].map((el) => `<${el.getAttribute("role") ?? el.tagName.toLowerCase()}> ${(el.innerText ?? "").slice(0, 500)}`).join("\n---\n")).catch(() => "");
    console.log(`      stopped on an error; shot zz-stopped.png\n${seen}`);
  }
  throw e;
} finally {
  await browser?.close();
  for (const p of procs) p.kill();
  if (process.env.KEEP !== "1") rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : `\nall checks passed; screenshots in ${SHOTS}`);
process.exit(failures ? 1 : 0);
