// Labs, live: the Settings › Labs page for every lab, and six app-owned labs end to end, in the real shell on the real host.
// Build the shell and pack the apps first, then run:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
//   node tools/e2e/labs-app-misc.e2e.mjs --binary target/debug/mini [--packages-dir packages/.local] [--only page,apps,portal]
//
//   page    every registry row shows its name, state, where and sentence; default-on labs are on in a fresh profile; a lab
//           whose app is missing says so and cannot be turned on; a core and an app switch persist over a reload; a refused
//           write leaves the switch where it was and says why; keyboard use; Settings search; a narrow window; dark.
//   apps    Co-pilot terminal, System Monitor as a pond, Capital in plain sentences, The day as a river: absent when off,
//           turned on in Settings › Labs, doing what the sentence says, still on after a reload, gone when turned off.
//   portal  Policy you can read and The org at a glance, on a host signed in to a throwaway Portal (`mini portal`) as the
//           admin of an organisation with one team.
// Screenshots go to MINI_SHOTS (default: .labs-live/shots).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { openFromAllApps, openLabsTab, startRealHost } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const binary = resolve(arg("--binary", process.env.MINI_E2E_BINARY ?? "target/debug/mini"));
const packages = resolve(arg("--packages-dir", join(root, "packages/.local")));
const only = new Set(arg("--only", "page,apps,portal").split(","));
const shots = resolve(process.env.MINI_SHOTS ?? join(root, ".labs-live/shots"));
mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The words of one element as the page holds them, with the spacing folded. */
const seen = async (locator) => ((await locator.textContent()) ?? "").replace(/\s+/g, " ").trim();

/** A shortcut as the kit writes it off a Mac (platform.ts): Ctrl, then Alt, then Shift, then the key. */
const keysHere = (s) => {
  const parts = s.replace("Mod", "Ctrl").replace("ArrowUp", "↑").replace("ArrowDown", "↓").split("+"), key = parts.pop();
  return [...["Ctrl", "Alt", "Shift"].filter((m) => parts.includes(m)), key].join("+");
};
/** The registry as the shell declares it: read from the source so a lab added later is checked without editing this file. */
const TOLD = readFileSync(join(root, "ui/shell/src/state/labsTold.ts"), "utf8");
const LABS = readFileSync(join(root, "ui/shell/src/state/labs.ts"), "utf8").split(/\n {2}\{\n(?=(?: {4}\/\/[^\n]*\n)* {4}id: ")/).slice(1).map((entry) => {
  // What it does and where to look are in the lab's own entry, or by its id in labsTold.ts.
  const id = /^ {4}id: "([^"]+)"/m.exec(entry)?.[1], row = entry + (new RegExp(`\\n {2}"?${id}"?: \\{(\\n[^]*?)\\n {2}\\},`).exec(TOLD)?.[1] ?? "");
  // A line that names keys is a getter (`get where() { return `Command bar (${formatShortcut("Mod+K")})`; }`): said here as the
  // kit says it off a Mac, where this check runs.
  const said = (field) => {
    const body = new RegExp("\\n {4}get " + field + "\\(\\) \\{ return (`[^\\n]*`); \\},").exec(row)?.[1];
    return body && new Function("formatShortcut", "keyWord", "isApplePlatform", "hyperKeys", "osOf", "platformKind", "dockName", "keyClick", `return ${body};`)(
      keysHere, (k) => k, () => false, () => "Ctrl+Alt+Shift+Super", () => "linux", () => "linux", () => "the app launcher", (s) => `${s.replace("Mod", "Ctrl")}-click`);
  };
  const text = (field) => said(field) ?? JSON.parse(new RegExp(`(?:^|\\n)    ${field}:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(row)?.[1] ?? assert.fail(`labs.ts: no ${field} in the row starting ${row.slice(0, 40)}`));
  return { id: text("id"), name: text("name"), sentence: text("sentence"), where: text("where"), defaultOn: /\n {4}defaultOn: true,/.test(row), comesWith: /\n {4}comesWith: "([^"]+)"/.exec(row)?.[1], kind: /switch: \{ kind: "(core|app)"/.exec(row)?.[1] };
});
const lab = (id) => LABS.find((l) => l.id === id) ?? assert.fail(`no lab "${id}" in ui/shell/src/state/labs.ts`);

let failed = 0;
const problems = [];
async function check(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${String(e.stack ?? e).split("\n").slice(0, 5).join("\n       ")}`); }
}
const until = async (what, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(150); }
};
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/** One host with its own browser page, and the few moves every phase makes in Mini's shell. */
async function session(browser, host, { quickStart = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(10000);
  // A 404 for a missing app's settings is the page asking for something that is not there: a finding, not noise.
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 200)} (${m.location().url.replace(host.url, "").slice(0, 120)})`); });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 200)}`));
  const call = async (method, path, body) => {
    const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
    return json;
  };
  const install = async (...ids) => {
    for (const id of ids) {
      // Quick start and earlier phases may already have brought the app in; a second install is a 409.
      if (JSON.stringify(await call("GET", "/api/v1/apps")).includes(`"${id}"`)) continue;
      const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(packages, `${id}.minipkg`) } });
      if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
      else assert.equal(r.status, "installed", `${id}: ${JSON.stringify(r).slice(0, 200)}`);
    }
  };
  const home = async () => { await page.goto(host.url); await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 }); };
  await page.goto(host.url);
  if (quickStart) {
    await page.getByRole("button", { name: "Quick start" }).click();
    await page.getByRole("button", { name: "Just look around" }).click({ timeout: 90000 });
  }
  const row = (id) => page.locator(`[data-setting="lab-${id}"]`);
  const sw = (id) => row(id).getByRole("switch");
  /** Settings › Labs, loaded: every switch that can be read has been. */
  const openLabs = async ({ reload = true } = {}) => {
    if (reload) await home();
    await openLabsTab(page);
    await row("stain").waitFor();
  };
  /** Turn a lab on or off the way a person does, and wait for the switch to say so. */
  const flip = async (id, on) => {
    await openLabs();
    if ((await sw(id).getAttribute("aria-checked")) !== String(on)) await sw(id).click();
    await page.waitForFunction(([i, v]) => document.querySelector(`[data-setting="lab-${i}"] [role=switch]`)?.getAttribute("aria-checked") === v, [id, String(on)]);
  };
  /** The app's view in Mini's shell, opened from the sidebar (or All apps), as lib.mjs's openInShell does. */
  const openApp = async (app, name, view = "main", { reload = true } = {}) => {
    if (reload) await home();
    const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
    if (await pinned.count()) await pinned.first().click();
    else await openFromAllApps(page, app);
    return until(`the ${view} view of ${app}`, async () => {
      const f = page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${app}/`) && new URL(x.url()).searchParams.get("view") === view);
      if (!f) return null;
      await f.waitForSelector("#app > *", { timeout: 15000 });
      return f;
    }, 30000);
  };
  const snap = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); };
  return { page, call, install, home, row, sw, openLabs, flip, openApp, snap };
}

const launch = () => chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });

// ------------------------------------------------------------------------------------------------ the Labs page
async function labsPage(s) {
  const { page, row, sw, openLabs, snap } = s;
  const state = (id) => seen(row(id).locator(".su"));
  /** A core lab that starts off: its switch is a key in Mini's own settings, not in an app's. */
  const core = (LABS.find((l) => l.kind === "core" && !l.defaultOn) ?? assert.fail("no core lab that starts off")).id;
  await openLabs();

  await check(`all ${LABS.length} labs have a row with their name, state, where and sentence`, async () => {
    assert(LABS.length >= 80, `only ${LABS.length} labs were read from labs.ts: the registry's shape changed, update the pattern in this file`);
    assert.equal(await page.locator('[data-setting^="lab-"]').count(), LABS.length);
    for (const l of LABS) {
      assert.equal((await row(l.id).locator(".ti").evaluate((el) => el.firstChild?.textContent ?? "")).trim(), l.name, l.id);
      assert((await state(l.id)).includes(`Where: ${l.where}.`), `${l.id}: where`);
      assert.equal(await sw(l.id).getAttribute("aria-label"), l.name, `${l.id}: the switch's name`);
    }
    // The sentence is one press away on every row; three are opened here, and the unit test opens all of them.
    for (const id of ["stain", "pond", LABS.at(-1).id]) {
      const about = row(id).getByRole("button", { name: `About ${lab(id).name}` });
      await about.click();
      await until(`${id}: its sentence to open`, async () => (await about.getAttribute("aria-expanded")) === "true");
      assert.equal((await seen(page.locator(`[data-setting="lab-${id}"] [role=tooltip]`))), lab(id).sentence);
      await about.click();
    }
  });

  await check("a fresh profile: the default-on labs are on and every other lab is off", async () => {
    for (const l of LABS) {
      // A tool that comes with another lab follows that one.
      const missing = await sw(l.id).isDisabled(), brings = l.comesWith && lab(l.comesWith), on = l.defaultOn || !!brings?.defaultOn;
      assert.equal(await sw(l.id).getAttribute("aria-checked"), String(on && !missing), l.id);
      if (!missing) assert((await state(l.id)).startsWith(l.defaultOn ? "On by default." : on ? `On with ${brings.name}.` : "Where:"), `${l.id}: ${await state(l.id)}`);
    }
    assert(LABS.some((l) => l.defaultOn), "no default-on lab in the registry");
  });

  await check("a lab whose app is not installed says which app it needs, cannot be turned on, and asks the host nothing", async () => {
    // The app is named once, over the switches it would bring; the switches under it cannot be pressed.
    for (const [group, name, ids] of [["portal", "Portal", ["policyread", "floor"]], ["capital", "Capital", ["capitalwords"]], ["schedule", "Schedule", ["river"]]]) {
      assert.match(await seen(page.locator(`[data-setting="labs-in-${group}-app"]`)), new RegExp(`^${name} is not installed`), group);
      for (const id of ids) assert(await sw(id).isDisabled(), `${id} can be pressed`);
    }
    for (const id of ["copilot", "pond"]) assert(!(await sw(id).isDisabled()), `${id} cannot be pressed though its app is installed`);
    assert.deepEqual(problems.filter((p) => /404/.test(p)), [], "the page asked for settings of apps that are not installed");
  });

  await check("a core lab turned on from the keyboard keeps focus, says so, and is still on after a reload", async () => {
    await sw(core).focus();
    await page.keyboard.press("Space");
    await page.waitForFunction((id) => document.querySelector(`[data-setting="lab-${id}"] [role=switch]`)?.getAttribute("aria-checked") === "true", core);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), lab(core).name, "focus left the switch");
    await page.getByText(`${lab(core).name} is on.`, { exact: false }).first().waitFor();
    await openLabs();
    assert.equal(await sw(core).getAttribute("aria-checked"), "true");
    assert((await state(core)).startsWith("Where:"));
    await sw(core).click();
    await page.waitForFunction((id) => document.querySelector(`[data-setting="lab-${id}"] [role=switch]`)?.getAttribute("aria-checked") === "false", core);
  });

  await check("an app lab turned on is still on after a reload, and off again after the next", async () => {
    await sw("pond").click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-pond"] [role=switch]')?.getAttribute("aria-checked") === "true");
    await openLabs();
    assert.equal(await sw("pond").getAttribute("aria-checked"), "true");
    await sw("pond").click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-pond"] [role=switch]')?.getAttribute("aria-checked") === "false");
    await openLabs();
    assert.equal(await sw("pond").getAttribute("aria-checked"), "false");
  });

  await check("a default-on lab can be turned off, and stays off after a reload", async () => {
    await sw("kin").click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-kin"] [role=switch]')?.getAttribute("aria-checked") === "false");
    await openLabs();
    assert.equal(await sw("kin").getAttribute("aria-checked"), "false");
    assert((await state("kin")).startsWith("Off."));
    await sw("kin").click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-kin"] [role=switch]')?.getAttribute("aria-checked") === "true");
  });

  await check("a write the host refuses leaves the switch off and says why on the row, for an app lab and a core lab", async () => {
    const refuse = (r) => (r.request().method() === "GET" ? r.continue() : r.abort());
    await page.route("**/api/v1/apps/dev.mini.terminal/settings", refuse);
    const sent = [];
    const note = (r) => { if (r.method() !== "GET") sent.push(`${r.method()} ${new URL(r.url()).pathname}`); };
    page.on("request", note);
    await page.route(/\/api\/v1\/settings(\?|$)/, refuse);
    const before = problems.length;
    for (const id of ["copilot", core]) {
      await sw(id).scrollIntoViewIfNeeded();
      await sw(id).click();
      const alert = row(id).getByRole("alert");
      await alert.waitFor().catch((e) => { throw new Error(`${id}: no refusal on the row; the page sent ${sent.join(", ") || "nothing"}`, { cause: e }); });
      assert((await seen(alert)).startsWith(`${lab(id).name} is still off.`), await seen(alert));
      assert.equal(await sw(id).getAttribute("aria-checked"), "false", id);
      assert(!(await sw(id).isDisabled()), `${id} was left disabled`);
    }
    await snap("labs-refused-write");
    await page.unroute("**/api/v1/apps/dev.mini.terminal/settings");
    await page.unroute(/\/api\/v1\/settings(\?|$)/);
    page.off("request", note);
    problems.length = before; // the two refused requests are this check's own doing
    await sw("copilot").click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-copilot"] [role=switch]')?.getAttribute("aria-checked") === "true");
    assert.equal(await row("copilot").getByRole("alert").count(), 0, "the refusal is still shown after the write went through");
    await sw("copilot").click();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-copilot"] [role=switch]')?.getAttribute("aria-checked") === "false");
  });

  await check("Tab goes from a row's About button to its switch, then to the next row", async () => {
    // The rows as the page draws them: an app's labs stand in named parts, so the order is not the registry's.
    const [first, second] = await page.locator('details[open] [data-setting^="lab-"]').evaluateAll((rows) => rows.slice(0, 2).map((r) => r.getAttribute("data-setting").slice("lab-".length)));
    await row(first).getByRole("button", { name: `About ${lab(first).name}` }).focus();
    const seen = [];
    for (let i = 0; i < 3; i++) { await page.keyboard.press("Tab"); seen.push(await page.evaluate(() => `${document.activeElement?.getAttribute("role") ?? document.activeElement?.tagName.toLowerCase()}:${document.activeElement?.getAttribute("aria-label")}`)); }
    assert.deepEqual(seen, [`switch:${lab(first).name}`, `button:About ${lab(second).name}`, `switch:${lab(second).name}`]);
  });

  await check("Settings search finds a lab by its name and lands on its row", async () => {
    for (const id of ["pond", "river", "policyread"]) {
      const search = page.getByRole("combobox", { name: "Search settings" });
      await search.fill(lab(id).name);
      const hit = page.locator("#set-found").getByRole("row").or(page.getByRole("option")).filter({ hasText: lab(id).name }).first();
      await hit.waitFor();
      await hit.click();
      await row(id).waitFor();
      await page.waitForFunction((i) => { const r = document.querySelector(`[data-setting="lab-${i}"]`)?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; }, id);
    }
  });

  await check("a narrow window: no sideways scroll, and every switch stays inside its row", async () => {
    await page.setViewportSize({ width: 380, height: 800 });
    await page.waitForTimeout(300);
    if (!(await row("stain").isVisible())) await openLabs();
    const bad = await page.evaluate(() => {
      const out = [];
      if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${innerWidth}`);
      for (const r of document.querySelectorAll('[data-setting^="lab-"]')) {
        const box = r.getBoundingClientRect(), s = r.querySelector("[role=switch]").getBoundingClientRect();
        if (s.right > box.right + 1 || s.left < box.left - 1 || box.right > innerWidth + 1 || r.scrollWidth > r.clientWidth + 1) out.push(r.dataset.setting);
      }
      return out;
    });
    assert.deepEqual(bad, []);
    await snap("labs-narrow");
    await page.setViewportSize({ width: 1280, height: 860 });
  });

  await check("light and dark: the row text keeps its contrast against the page", async () => {
    const contrast = () => page.evaluate(() => {
      const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const solid = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(.*,\s*0\)|transparent/.test(c)) return c; } return "rgb(255,255,255)"; };
      const ratio = (el) => { const a = lum(getComputedStyle(el).color), b = lum(solid(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
      const r = document.querySelector('[data-setting="lab-stain"]');
      return { title: ratio(r.querySelector(".ti")), sub: ratio(r.querySelector(".su")) };
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(300);
    const light = await contrast();
    await snap("labs-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    const dark = await contrast();
    await snap("labs-dark");
    await page.emulateMedia({ colorScheme: null });
    for (const [mode, c] of [["light", light], ["dark", dark]]) assert(c.title >= 4.5 && c.sub >= 4.5, `${mode}: title ${c.title.toFixed(2)}, state line ${c.sub.toFixed(2)} (4.5 needed)`);
  });
}

// ------------------------------------------------------------------------------------------------ four app labs
async function appLabs(s) {
  const { page, call, install, flip, openApp, snap } = s;
  await install("dev.mini.capital", "dev.mini.schedule");

  await check("System Monitor as a pond: off shows the usual figures; on shows the pond, its List and its Numbers; off again removes it", async () => {
    let f = await openApp("dev.mini.sysmon", "System Monitor", "diagnostics");
    await f.getByText("Memory right now").waitFor();
    assert.equal(await f.locator(".pond, [role=tablist]").count(), 0, "the pond is there with the lab off");
    await flip("pond", true);
    f = await openApp("dev.mini.sysmon", "System Monitor", "diagnostics");
    await f.locator(".pond .creature").first().waitFor({ timeout: 20000 });
    const names = await f.getByRole("tab").allInnerTexts();
    assert.deepEqual(names.map((n) => n.trim()), ["Picture", "List", "Numbers"]);
    const first = f.locator(".pond .creature").first();
    assert.match((await first.getAttribute("aria-label")) ?? "", /^.+\. .+/, "a creature has no name and sentence");
    await snap("pond-on");
    // Reduced motion: with the system asking for it, nothing in the pond animates and the ripples are gone.
    const moving = () => f.locator(".pond").first().evaluate((pond) => {
      const out = { motion: document.documentElement.getAttribute("data-motion"), animated: 0, rings: 0 };
      for (const el of pond.querySelectorAll("*")) {
        const cs = getComputedStyle(el);
        if (cs.animationName !== "none" && cs.display !== "none") out.animated++;
        if (el.matches(".ring") && cs.display !== "none") out.rings++;
      }
      return out;
    });
    const full = await moving();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(300);
    const still = await moving();
    await page.emulateMedia({ reducedMotion: null });
    console.log(`     pond motion: usual ${JSON.stringify(full)}, reduced ${JSON.stringify(still)}`);
    assert.notEqual(still.motion, "full", "Mini's own motion setting is Full, which overrides the system's request");
    assert.deepEqual([still.animated, still.rings], [0, 0], "the pond still moves under reduced motion");
    await first.press("Enter");
    const detail = f.locator("#pond-detail");
    await detail.waitFor();
    for (const k of ["Memory", "Processor now", "Processes"]) await detail.getByText(k, { exact: true }).first().waitFor();
    await f.getByRole("tab", { name: "List" }).click();
    assert((await f.locator(".pond-list li").count()) >= 1, "List is empty");
    assert((await seen(f.locator(".pond-list-s").first())).length > 10, "List has no sentence");
    await f.getByRole("tab", { name: "Numbers" }).click();
    await f.getByText("Memory right now").waitFor();
    await snap("pond-numbers");
    await flip("pond", false);
    f = await openApp("dev.mini.sysmon", "System Monitor", "diagnostics");
    await f.getByText("Memory right now").waitFor();
    assert.equal(await f.locator(".pond, [role=tablist]").count(), 0, "the pond stayed after the lab was turned off");
  });

  await check("Co-pilot terminal: off suggests nothing; on shows a grey suggestion with its reason, Right arrow takes it, and nothing runs until Enter", async () => {
    const type = async (f, text) => { await f.locator(".xterm").first().click(); await page.keyboard.type(text, { delay: 40 }); };
    let f = await openApp("dev.mini.terminal", "Terminal");
    await f.locator(".xterm").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500); // the shell's first prompt
    await type(f, "git st");
    await page.waitForTimeout(800);
    assert.equal(await f.locator(".copilot, .copilot-ghost, .copilot-why").count(), 0, "a suggestion is shown with the lab off");
    await page.keyboard.press("Control+U");
    await flip("copilot", true);
    f = await openApp("dev.mini.terminal", "Terminal");
    await f.locator(".xterm").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    await type(f, "git st");
    const ghost = f.locator(".copilot-ghost");
    await ghost.waitFor({ timeout: 8000 });
    assert.equal((await seen(ghost)), "atus", "the suggestion does not complete the typed words");
    assert((await seen(f.locator(".copilot-why"))).length > 8, "no reason beside the suggestion");
    await snap("copilot-on");
    await page.keyboard.press("ArrowRight");
    await ghost.waitFor({ state: "detached", timeout: 5000 }).catch(async () => assert.equal((await seen(ghost)), "", "the suggestion stayed after Right arrow"));
    await page.keyboard.press("Control+U");
    // From this session's own history: a command that was run is offered again, and said to be from history.
    await type(f, "echo labsverifyriver");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    await type(f, "echo labsv");
    await ghost.waitFor({ timeout: 8000 });
    assert.equal(await seen(ghost), "erifyriver", "the command just run is not suggested from history");
    assert.match(await seen(f.locator(".copilot-why")), /history/i, "the suggestion does not say it comes from history");
    await snap("copilot-history");
    await page.keyboard.press("Control+U");
    // A command that would change something is not suggested without a warning in words.
    await type(f, "rm -r");
    await page.waitForTimeout(800);
    if (await f.locator(".copilot-ghost").count()) await f.locator(".copilot-danger, .copilot-why").filter({ hasText: /check|careful|delete|remove|cannot be undone/i }).first().waitFor({ timeout: 3000 });
    await snap("copilot-danger");
    await page.keyboard.press("Control+U");
    await flip("copilot", false);
    f = await openApp("dev.mini.terminal", "Terminal");
    await f.locator(".xterm").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    await type(f, "git st");
    await page.waitForTimeout(800);
    assert.equal(await f.locator(".copilot-ghost, .copilot-why").count(), 0, "a suggestion is shown after the lab was turned off");
    await page.keyboard.press("Control+U");
  });

  await check("Capital in plain sentences: off shows figures only; on puts sentences above them whose numbers match and open what they rest on", async () => {
    let f = await openApp("dev.mini.capital", "Capital");
    await f.locator("#intention").fill("Write the labs plan");
    await f.getByRole("button", { name: "Plan hour" }).click();
    await f.getByRole("button", { name: "Close out" }).first().click();
    await f.getByLabel("What happened").fill("Wrote the labs plan");
    await f.getByRole("button", { name: "Save close-out" }).click();
    await f.locator(".close-form").waitFor({ state: "detached" }); // kept: the Closed hours figure below counts it
    await f.getByRole("button", { name: "7-day patterns" }).click();
    const closed = f.locator("dl[aria-label='This week'] .kpi").filter({ has: f.locator("dt", { hasText: /^Closed hours$/ }) }).locator("dd.kpi-v");
    await closed.waitFor();
    assert.equal(await f.locator(".cw").count(), 0, "sentences are shown with the lab off");
    const closedHours = await seen(closed);
    await flip("capitalwords", true);
    f = await openApp("dev.mini.capital", "Capital");
    await f.getByRole("button", { name: "7-day patterns" }).click();
    await f.getByRole("heading", { name: "In plain sentences" }).waitFor();
    const sentence = f.locator(".cw-s[data-sentence=closed]");
    await sentence.waitFor();
    const n = sentence.locator(".cw-text .cw-n").first();
    assert.equal((await seen(n)), closedHours, "the sentence's number is not the Closed hours figure");
    // Above the figures, not after them.
    assert(await f.evaluate(() => !!(document.querySelector(".cw").compareDocumentPosition(document.querySelector("dl[aria-label='This week']")) & Node.DOCUMENT_POSITION_FOLLOWING)), "the sentences are not above the figures");
    await n.click();
    const why = sentence.locator("details.cw-why");
    assert(await why.evaluate((d) => d.open), "pressing a number did not open what it rests on");
    await why.locator(".cw-table").waitFor();
    const text = (await f.locator(".cw-text").allInnerTexts()).join(" ");
    assert(!/\b(should|try to|consider|only|just|too)\b|!/i.test(text), `advice or judgement in: ${text}`);
    await snap("capitalwords-on");
    await flip("capitalwords", false);
    f = await openApp("dev.mini.capital", "Capital");
    await f.getByRole("button", { name: "7-day patterns" }).click();
    await f.locator("dl[aria-label='This week']").waitFor();
    assert.equal(await f.locator(".cw").count(), 0, "the sentences stayed after the lab was turned off");
  });

  await check("The day as a river: off has no River view; on shows events as stones and free time in words, plans a task as a block on this device with an undo; off returns to Day", async () => {
    const pad = (n) => String(n).padStart(2, "0");
    // Due tomorrow, and planned there: late in the evening today has too little open water left to plan into.
    const d = new Date(Date.now() + 86400000), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const made = await call("POST", "/api/v1/actions/invoke", { action: "teamboard.task.create.v1", input: { title: "River labs task", due: today }, waitMs: 30000 });
    assert.equal(made.status, "ok", `Team board did not take the task: ${JSON.stringify(made).slice(0, 300)}`);
    let f = await openApp("dev.mini.schedule", "Schedule");
    const views = f.getByRole("radiogroup", { name: "View" }).or(f.getByRole("group", { name: "View" })).or(f.getByRole("tablist", { name: "View" })).first();
    await views.waitFor();
    assert.equal(await views.getByText("At a glance", { exact: true }).count(), 0, "River is offered with the lab off");
    await f.getByRole("button", { name: "New event" }).click();
    await f.getByLabel("Title").fill("Design review");
    await f.getByRole("button", { name: "Create event" }).click();
    await f.getByText("Design review").first().waitFor();
    await flip("river", true);
    f = await openApp("dev.mini.schedule", "Schedule");
    await f.getByText("At a glance", { exact: true }).first().click();
    const river = f.locator("section.river-view");
    await river.waitFor();
    assert.equal(await river.getAttribute("aria-label"), "The day at a glance");
    // The event may be on a later day than today when it is late: walk to the day that has the stone.
    for (let i = 0; i < 3 && !(await river.locator(".river-stone").count()); i++) await f.getByRole("button", { name: /^Next/ }).first().click().then(() => page.waitForTimeout(500));
    await river.locator(".river-stone", { hasText: "Design review" }).first().waitFor();
    await snap("river-on");
    // Late in the evening today has no open water left, so the words are read where there is some: today, else tomorrow.
    const freeWords = () => river.locator(".river-free:not(.river-overlaps) .river-free-say").allTextContents();
    const said = /free (before|after|until|between)|free, nothing planned|free$/i;
    const freeToday = await freeWords();
    await f.getByRole("button", { name: /^Next/ }).first().click();
    await page.waitForTimeout(500);
    const free = freeToday.length ? freeToday : await freeWords();
    assert(free.some((t) => said.test(t.trim())), `free time is not said in words: ${free.join(" | ")}`);
    await river.locator(".river-free-say", { hasText: /free, nothing planned|free (before|after)/ }).first().waitFor();
    const pick = river.locator(".river-task-pick").first();
    if (await pick.count()) {
      await pick.click();
      assert.equal(await pick.getAttribute("aria-pressed"), "true");
      await river.locator(".river-plan-here").first().click();
      const done = river.locator(".river-planned");
      await done.waitFor();
      assert.match(await seen(done), /Planned “River labs task” .*only on this device\./s);
      const stones = await river.locator(".river-stone").count();
      await river.locator(".river-stone", { hasText: "River labs task" }).first().waitFor();
      // A personal workspace has no Only me room: the block is an ordinary event on a schedule that never leaves this device,
      // and the hint must not call it Only me.
      assert.match(await seen(river.locator(".river-hint")), /a block on this schedule, which stays on this device; nobody is invited or told/);
      await snap("river-planned");
      await done.getByRole("button", { name: "Undo" }).click();
      await page.waitForFunction(() => true);
      await until("the planned block to go on Undo", async () => (await river.locator(".river-stone").count()) === stones - 1);
    } else {
      assert.fail(`no Team board task was offered in the River: ${await seen(river.locator(".river-side"))}`);
    }
    await flip("river", false);
    f = await openApp("dev.mini.schedule", "Schedule");
    await f.getByRole("button", { name: "New event" }).waitFor();
    assert.equal(await f.locator(".river-view").count(), 0, "the River stayed after the lab was turned off");
    assert.equal(await f.getByText("At a glance", { exact: true }).count(), 0, "River is still offered after the lab was turned off");
  });
}

// ------------------------------------------------------------------------------------------------ the two Portal labs
/** A throwaway Portal with one admin, her organisation and a team; returns what a host needs to sign in to it. */
async function startPortal(dir) {
  const port = await freePort(), url = `http://127.0.0.1:${port}`, home = join(dir, "portal-home");
  mkdirSync(home, { recursive: true });
  let log = "";
  const proc = spawn(binary, ["portal", "--data", join(dir, "portal-data"), "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), MINI_PORTAL_RATE_LIMIT: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (x) => { log += x; }); proc.stderr.on("data", (x) => { log += x; });
  const close = () => new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) return r(); proc.once("exit", r); proc.kill("SIGTERM"); setTimeout(r, 4000); });
  try {
    await until("the Portal to start", async () => { assert(proc.exitCode === null, "the Portal exited early"); return /Mini portal running at/.test(log); }, 60000);
    const pcall = async (method, path, token, body) => {
      const r = await fetch(`${url}/portal/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      assert(r.ok, `portal ${method} ${path}: ${r.status}`);
      return JSON.parse(text);
    };
    const run = Date.now().toString(36), password = randomBytes(12).toString("base64url"), email = `alice-${run}@labs-e2e.test`;
    const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
    const reg = await pcall("POST", "/auth/register", null, { email, name: "Alice", password, ...(code ? { setupCode: code } : {}) });
    const org = (await pcall("POST", "/orgs", reg.token, { name: `Acme ${run}`, slug: `acme-${run}` })).org.id;
    const ws = (await pcall("POST", `/orgs/${org}/workspaces`, reg.token, { name: "Platform" })).workspace.id;
    return { url, email, password, org, ws, orgName: `Acme ${run}`, close };
  } catch (e) { await close(); throw e; }
}

async function portalLabs(browser) {
  const dir = mkdtempSync(join(tmpdir(), "mini-labs-portal-"));
  let portal, host;
  try {
    portal = await startPortal(dir);
    host = await startRealHost(binary, packages);
    const s = await session(browser, host);
    const { page, call, install, flip, openApp, snap } = s;
    const acct = await call("POST", "/api/v1/accounts", { portalUrl: portal.url, email: portal.email, password: portal.password, name: "Alice" });
    const wsId = `${acct.id}/${portal.ws}`;
    await until("the account to be online with its team", async () => {
      const a = (await call("GET", "/api/v1/contexts")).accounts.find((x) => x.id === acct.id);
      return a?.status === "online" && a.orgs.some((o) => o.id === portal.org && o.workspaces.some((w) => w.id === wsId));
    }, 30000);
    await call("PUT", "/api/v1/contexts/active", { account: acct.id, org: portal.org, workspace: wsId });
    await install("dev.mini.portal");
    const section = async (f, name) => {
      // The admin pages stand folded under Admin until it is pressed.
      const admin = f.getByRole("navigation").getByRole("button", { name: "Admin", exact: true });
      if ((await admin.count()) && (await admin.getAttribute("aria-expanded")) === "false") { await admin.click(); await page.waitForTimeout(400); }
      await f.getByRole("navigation").getByText(name, { exact: true }).first().click();
      await page.waitForTimeout(600);
    };

    await check("Policy you can read: off shows no sentences; on, Home says what the organisation sets and the admin's editor rewrites as fields change, sending nothing", async () => {
      let f = await openApp("dev.mini.portal", "Portal");
      await f.getByRole("navigation").waitFor({ timeout: 20000 });
      await section(f, "Home");
      assert.equal(await f.getByRole("heading", { name: "What your organisation sets" }).count(), 0, "the sentences are on Home with the lab off");
      await section(f, "Policies");
      assert.equal(await f.locator('section[aria-label="What members will read"]').count(), 0, "the editor's sentences are shown with the lab off");
      await flip("policyread", true);
      f = await openApp("dev.mini.portal", "Portal");
      await f.getByRole("navigation").waitFor({ timeout: 20000 });
      await section(f, "Home");
      await f.getByRole("heading", { name: "What your organisation sets" }).waitFor();
      await f.getByText("has not set anything away from Mini's defaults", { exact: false }).first().waitFor();
      await snap("policyread-home");
      await section(f, "Policies");
      const reads = f.locator('section[aria-label="What members will read"]');
      await reads.waitFor();
      const before = await seen(reads);
      const writes = [];
      const noteWrite = (r) => { if (r.method() !== "GET" && /\/polic/.test(r.url())) writes.push(`${r.method()} ${r.url()}`); };
      page.on("request", noteWrite);
      // Change the first field the editor offers; the sentences must follow without anything being saved or published.
      const field = f.locator("main select:visible, main [role=switch]:visible, main input[type=checkbox]:visible").first();
      const tag = await field.evaluate((e) => e.tagName.toLowerCase());
      if (tag === "select") await field.selectOption({ index: (await field.evaluate((e) => e.selectedIndex)) === 0 ? 1 : 0 });
      else await field.click();
      await until("the sentences to follow the edit", async () => (await seen(reads)) !== before);
      assert.match(await seen(reads.getByRole("status")), /\b(tighter|looser|changed)\b/);
      await snap("policyread-editor");
      page.off("request", noteWrite);
      assert.deepEqual(writes, [], "editing sent something");
      await flip("policyread", false);
      f = await openApp("dev.mini.portal", "Portal");
      await f.getByRole("navigation").waitFor({ timeout: 20000 });
      await section(f, "Home");
      await page.waitForTimeout(1000);
      assert.equal(await f.getByRole("heading", { name: "What your organisation sets" }).count(), 0, "the sentences stayed on Home after the lab was turned off");
    });

    await check("The org at a glance: off shows Numbers only; on shows the floor plan with the team as a room that opens Workspaces, and a List that says the same", async () => {
      let f = await openApp("dev.mini.portal", "Portal");
      await f.getByRole("navigation").waitFor({ timeout: 20000 });
      await section(f, "Overview");
      assert.equal(await f.locator("section.floor, .floor-summary").count(), 0, "the floor plan is shown with the lab off");
      assert.equal(await f.getByText("Floor plan", { exact: true }).count(), 0, "Floor plan is offered with the lab off");
      await flip("floor", true);
      f = await openApp("dev.mini.portal", "Portal");
      await f.getByRole("navigation").waitFor({ timeout: 20000 });
      await section(f, "Overview");
      const plan = f.locator("section.floor");
      await plan.waitFor();
      assert.equal(await plan.getAttribute("aria-label"), `Floor plan of ${portal.orgName}`);
      const room = plan.locator('ul[aria-label="Teams"]').getByRole("button", { name: /Platform/ }).first();
      await room.waitFor();
      assert.match((await room.getAttribute("aria-label")) ?? "", /Opens Workspaces\.$/);
      assert((await seen(f.locator(".floor-summary"))).length > 10, "no summary in words");
      await snap("floor-plan");
      await f.getByText("List", { exact: true }).first().click();
      await f.locator('ul[aria-label="Teams"]').getByText("Platform", { exact: false }).first().waitFor();
      assert.equal(await f.locator("section.floor").count(), 0, "List still shows the plan");
      await snap("floor-list");
      await f.getByText("Floor plan", { exact: true }).first().click();
      await plan.locator('ul[aria-label="Teams"]').getByRole("button", { name: /Platform/ }).first().click();
      await f.getByRole("heading", { name: /Workspaces/ }).first().waitFor();
      await flip("floor", false);
      f = await openApp("dev.mini.portal", "Portal");
      await f.getByRole("navigation").waitFor({ timeout: 20000 });
      await section(f, "Overview");
      await page.waitForTimeout(1000);
      assert.equal(await f.locator("section.floor, .floor-summary").count(), 0, "the floor plan stayed after the lab was turned off");
    });

    await check("The day as a river in a shared workspace: a planned task becomes an Only me block, said so, and Undo takes it back", async () => {
      await install("dev.mini.schedule", "dev.mini.teamboard");
      const pad = (n) => String(n).padStart(2, "0");
      const d = new Date(Date.now() + 86400000), due = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const made = await call("POST", "/api/v1/actions/invoke", { action: "teamboard.task.create.v1", input: { title: "Shared river task", due }, waitMs: 30000 });
      assert.equal(made.status, "ok", `Team board did not take the task: ${JSON.stringify(made).slice(0, 300)}`);
      await flip("river", true);
      const f = await openApp("dev.mini.schedule", "Schedule");
      await f.getByText("At a glance", { exact: true }).first().click();
      const river = f.locator("section.river-view");
      await river.waitFor();
      await f.getByRole("button", { name: /^Next/ }).first().click();
      const pick = river.locator(".river-task-pick").first();
      await pick.waitFor({ timeout: 15000 }).catch(async () => assert.fail(`no task offered: ${await seen(river.locator(".river-side"))}`));
      assert.match(await seen(river.locator(".river-hint")), /It becomes an Only me block on this device; nobody is invited or told/);
      await pick.click();
      await river.locator(".river-plan-here").first().click();
      const done = river.locator(".river-planned");
      await done.waitFor();
      assert.match(await seen(done), /Planned “Shared river task” .*only on this device\./s);
      const stone = river.locator(".river-stone", { hasText: "Shared river task" }).first();
      await stone.waitFor();
      assert.match(await seen(stone), /Only me/, "the planned block is not marked Only me");
      await snap("river-shared-planned");
      const stones = await river.locator(".river-stone").count();
      await done.getByRole("button", { name: "Undo" }).click();
      await until("the Only me block to go on Undo", async () => (await river.locator(".river-stone").count()) === stones - 1);
      await flip("river", false);
    });
    await page.close();
  } finally {
    await host?.close();
    await portal?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------------------------------------ run
const browser = await launch();
try {
  if (only.has("page") || only.has("apps")) {
    const host = await startRealHost(binary, packages);
    try {
      const s = await session(browser, host);
      if (only.has("page")) { console.log("Settings › Advanced › Labs"); await labsPage(s); }
      if (only.has("apps")) { console.log("App labs"); await appLabs(s); }
      await s.page.close();
    } finally { await host.close(); }
  }
  if (only.has("portal")) { console.log("Portal labs"); await portalLabs(browser); }
} finally {
  await browser.close();
}
if (problems.length) { console.log(`browser console problems:\n  ${[...new Set(problems)].join("\n  ")}`); failed++; }
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
