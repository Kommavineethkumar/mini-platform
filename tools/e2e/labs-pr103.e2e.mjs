// Live check of four Labs switches in the real shell on the real host: One surface, Moldable by talking, The web rewritten
// for you, and Fork the moment. Each is checked off (nothing of it on screen or in storage), then turned on in Settings > Labs
// the way a person does it and used once, then turned off again.
//
// Build first: `pnpm build:ui`, then the apps and `node tools/pack-apps.mjs`. Then run:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
//     node tools/e2e/labs-pr103.e2e.mjs --binary target/release/mini --packages-dir /path/to/packages
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { check, done, shots, startRealHost, openLabsMore } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const host = await startRealHost(resolve(arg("--binary", "target/release/mini")), resolve(arg("--packages-dir", "packages/.local")));
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-proxy-server"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const snap = async (name) => { if (!process.env.MINI_NOSNAP) await page.screenshot({ path: join(shots, `${name}.png`) }); };
let fails = 0;
/** A check that leaves a picture of the window when it fails. */
const step = (name, fn) => check(name, async () => {
  try { await fn(); } catch (e) {
    await snap(`labs-pr103-fail-${++fails}`).catch(() => undefined);
    for (let i = 0; i < 2; i++) await page.keyboard.press("Escape").catch(() => undefined); // leave no palette or dialog open for the next check
    throw e;
  }
});
const stored = (re) => page.evaluate((src) => Object.keys(localStorage).filter((k) => new RegExp(src).test(k)), re.source);

/** An article served from the host's own origin, so the Browser's preview frame can read it the way the desktop app does. */
const ARTICLE = `<!doctype html><html><head><title>Acme Robotics</title></head><body><article><h1>Acme Robotics</h1>
<p>Alice Johnson founded Acme Robotics in Boston in 2015. The company began in a rented garage with two borrowed welding machines and a loan from a local bank. For the first three years it built small arms that sort parcels in warehouses.</p>
<p>Bob Smith joined Acme Robotics in 2016 as chief engineer. He redesigned the gripper so that it could lift soft fruit without bruising it. Farmers in the region bought forty units in the first season after the new gripper shipped.</p>
<p>The robots were not approved for outdoor use. Rain damaged the sensors during the early trials, and the team spent most of 2018 sealing the casing. A weatherproof model went on sale in 2019 and now makes up most of the orders.</p>
<p>Today the company employs about ninety people. It still assembles every machine in Boston, and it publishes its repair manuals so that owners can fix their own machines.</p></article></body></html>`;
const articleUrl = `${host.url}/labs-pr103-article.html`;
await page.route(articleUrl, (route) => route.fulfill({ contentType: "text/html", body: ARTICLE }));

async function boot() {
  await page.goto(host.url, { waitUntil: "networkidle" });
  const quick = page.getByRole("button", { name: "Quick start" }).first();
  if (await quick.count()) {
    await quick.click();
    await page.getByRole("button", { name: "Just look around" }).click({ timeout: 60000 });
  }
  await page.getByRole("toolbar", { name: "Favourites and apps" }).waitFor({ timeout: 30000 });
}
async function openLabs() {
  if (await page.locator('[data-setting="lab-tape"]').count()) return;
  await page.locator('.sb-foot button[aria-label="Settings"]').click();
  await page.getByText("Labs", { exact: true }).first().click();
  await openLabsMore(page);
  await page.waitForSelector('[data-setting="lab-tape"]', { timeout: 15000 });
}
const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role="switch"]`);
/** Turn a lab on or off in Settings > Labs and wait until the switch says so. */
async function setLab(id, on) {
  await openLabs();
  await page.waitForFunction(() => document.querySelector('[data-setting="lab-tape"] [role="switch"]')?.disabled === false, null, { timeout: 15000 });
  const sw = labSwitch(id);
  if (((await sw.getAttribute("aria-checked")) === "true") !== on) await sw.click();
  await page.waitForFunction(([sel, want]) => document.querySelector(sel)?.getAttribute("aria-checked") === want,
    [`[data-setting="lab-${id}"] [role="switch"]`, String(on)], { timeout: 10000 });
}
async function openApp(name) {
  const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
  if (await pinned.count()) await pinned.first().click({ timeout: 15000 });
  else {
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click({ timeout: 15000 });
  }
}
/** The app frame that holds `selector`. */
async function frameWith(selector, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    for (const f of page.frames()) {
      if (f === page.mainFrame() || f.isDetached()) continue;
      try { if (await f.locator(selector).count()) return f; } catch { /* navigating */ }
    }
    if (Date.now() > end) throw new Error(`no app frame has ${selector}`);
    await page.waitForTimeout(200);
  }
}
/** Close the palette or the Rewind dialog, whichever is open, and wait until it has gone. */
async function shut() {
  for (let i = 0; i < 5; i++) {
    if (!(await page.getByRole("option").count()) && !(await page.locator(".dt-dialog").count())) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  throw new Error("the palette or the Rewind dialog stayed open after Escape");
}
async function palette(text) {
  await shut();
  await page.locator(".search-pill").first().click();
  await page.waitForTimeout(400);
  await page.keyboard.type(text, { delay: 15 });
  await page.waitForTimeout(600);
  return (await page.getByRole("option").allInnerTexts()).map(flat);
}

try {
  // The binary carries its own copies of the starter apps, and Quick start installs those. Install this
  // checkout's packages first so the run exercises the apps as built here.
  for (const id of ["dev.mini.notes", "dev.mini.canvas", "dev.mini.browser", "dev.mini.moldable"]) await host.install(id);
  await boot();
  await page.getByRole("toolbar", { name: "Favourites and apps" }).waitFor({ timeout: 30000 });

  await step("Labs lists the four switches, all off", async () => {
    await openLabs();
    await page.waitForFunction(() => !document.querySelector('[data-setting="lab-surface"] [role="switch"]')?.disabled, null, { timeout: 15000 });
    for (const id of ["surface", "moldtalk", "rewrite", "fork"]) {
      assert.equal(await labSwitch(id).getAttribute("aria-checked"), "false", `${id} starts off`);
      assert.equal(await labSwitch(id).isDisabled(), false, `${id} can be turned on`);
    }
    await page.locator('[data-setting="lab-surface"]').scrollIntoViewIfNeeded();
    await snap("labs-pr103-switches");
  });

  // ── One surface ──────────────────────────────────────────────────────────────────────────────────────────────────────
  let notes;
  await step("One surface off: Notes shows no strip and nothing is stored", async () => {
    await openApp("Notes");
    notes = await frameWith('[data-mini-region="note-list"]');
    await notes.getByRole("button", { name: "New note" }).first().click();
    await notes.getByLabel("Note text").fill("Shared plan\n\nBuy oat milk");
    await page.waitForTimeout(1200);
    assert.equal(await notes.locator(".surface-strip").count(), 0);
    assert.deepEqual(await stored(/surface/i), []);
    await snap("labs-pr103-surface-off");
  });

  await step("One surface on: a note is put on a canvas as the same note, and both say where else it lives", async () => {
    await setLab("surface", true);
    await openApp("Notes");
    notes = await frameWith('[data-mini-region="note-list"]');
    await notes.getByText("Shared plan").first().click();
    // Notes keeps "Put on a canvas" and "Make a separate copy" in its toolbar's More → "Also on…" menu.
    await notes.getByRole("button", { name: "More", exact: true }).click({ timeout: 15000 });
    await notes.getByRole("menuitem", { name: "Also on…" }).click();
    await notes.getByRole("menuitem", { name: /^Put on a canvas/ }).click();
    await notes.locator(".surface-strip", { hasText: "Also on:" }).waitFor({ timeout: 20000 });
    assert.match(flat(await notes.locator(".surface-strip").first().textContent()), /Also on:.+Open on/);
    const canvas = await frameWith('.surface-strip:has-text("Open in Notes")');
    assert.match(flat(await canvas.locator(".surface-strip").first().textContent()), /Also on:\s*Notes\s*Open in Notes\s*Make a separate copy/);
    assert.deepEqual(await stored(/surface/i), ["mini.surface.v1"]);
    await snap("labs-pr103-surface-on");
  });

  await step("One surface: a separate copy breaks the link and keeps both", async () => {
    await openApp("Notes");
    notes = await frameWith(".surface-strip");
    await notes.getByRole("button", { name: "More", exact: true }).click();
    await notes.getByRole("menuitem", { name: "Also on…" }).click();
    await notes.getByRole("menuitem", { name: /^Make a separate copy/ }).click();
    await notes.locator(".surface-strip").waitFor({ state: "detached", timeout: 15000 });
    assert.equal(await notes.getByLabel("Note text").inputValue(), "Shared plan\n\nBuy oat milk");
    await notes.getByRole("button", { name: "More", exact: true }).click();
    await notes.getByRole("menuitem", { name: "Also on…" }).click();
    await notes.getByRole("menuitem", { name: /^Put on a canvas/ }).click();
    await notes.locator(".surface-strip", { hasText: "Also on:" }).waitFor({ timeout: 20000 });
  });

  await step("One surface turned off: the links are forgotten and the note stays as it is", async () => {
    await setLab("surface", false);
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => /surface/i.test(k)), null, { timeout: 5000 }).catch(() => undefined);
    assert.deepEqual(await stored(/surface/i), []);
    await openApp("Notes");
    notes = await frameWith('[data-mini-region="note-list"]');
    await page.waitForTimeout(800);
    assert.equal(await notes.locator(".surface-strip").count(), 0);
    assert.equal(await notes.getByLabel("Note text").inputValue(), "Shared plan\n\nBuy oat milk");
  });

  // ── Moldable by talking ──────────────────────────────────────────────────────────────────────────────────────────────
  const TALK = 'section[aria-label="Change this view by talking"]';
  const TASKS = `const tasks = [
  { title: "Ship notes", status: "open", due: "2020-01-01" },
  { title: "Fix login", status: "done", due: "2999-01-01" },
];
defineView({ title: "Tasks", priority: 4, when: (v) => Array.isArray(v), build: (v) => table(v) });
tasks`;
  let mold;
  const toTools = async () => {
    const back = mold.getByRole("button", { name: "Back", exact: true });
    if (await back.count()) await back.first().click();
    await mold.locator('[role="tab"]:has-text("Tools")').click();
    await mold.locator('aside[aria-label="Views"]').waitFor({ timeout: 15000 });
  };
  await step("Moldable by talking off: a saved view has no place to say a change", async () => {
    await openApp("Moldable");
    mold = await frameWith('textarea[aria-label="Script"]');
    await mold.fill('textarea[aria-label="Script"]', TASKS);
    await mold.click('button:has-text("Run and inspect")');
    await mold.waitForSelector('[role="tab"][aria-selected="true"]:has-text("Tasks")');
    await toTools();
    await page.waitForTimeout(800);
    await page.waitForTimeout(500);
    assert.equal(await mold.locator(TALK).count(), 0);
    await snap("labs-pr103-moldtalk-off");
  });

  await step("Moldable by talking on: a change is shown before and after, and is kept only when accepted", async () => {
    await setLab("moldtalk", true);
    await openApp("Moldable");
    mold = await frameWith('textarea[aria-label="Script"]');
    await toTools();
    await mold.locator(TALK).first().waitFor({ timeout: 15000 });
    const talk = mold.locator(TALK).first();
    await talk.locator("input").fill("asdf qwerty");
    await talk.getByRole("button", { name: "Propose" }).click();
    assert.match(flat(await talk.textContent()), /could not turn|did not understand|No change to propose/i);
    assert.equal(await talk.locator(".sf-hunk").count(), 0);

    await talk.locator('[aria-label="Suggestions"] button').first().click();
    await talk.locator(".sf-hunk").first().waitFor();
    assert.match(flat(await talk.locator(".sf-talk-status").textContent()), /Nothing has changed yet/);
    assert.equal(await mold.locator('section[aria-label="Changes made by talking"]').count(), 0);
    await snap("labs-pr103-moldtalk-proposal");
    await talk.locator('button[aria-label^="Accept:"]').first().click();
    await mold.locator('section[aria-label="Changes made by talking"] li').first().waitFor();
    assert.match(flat(await talk.locator(".sf-talk-status").textContent()), /^Accepted: /);
    await snap("labs-pr103-moldtalk-on");
  });

  await step("Moldable by talking turned off: the place to talk goes, the kept change keeps its Undo", async () => {
    await setLab("moldtalk", false);
    await openApp("Moldable");
    mold = await frameWith('textarea[aria-label="Script"]');
    await toTools();
    const kept = mold.locator('section[aria-label="Changes made by talking"]').first();
    await kept.waitFor({ timeout: 15000 });
    await mold.locator(TALK).first().waitFor({ state: "detached", timeout: 10000 });
    await kept.locator('button[aria-label^="Undo"]').first().click();
    await mold.waitForFunction(() => !document.querySelector('section[aria-label="Changes made by talking"] li'));
  });

  // ── The web, rewritten for you ───────────────────────────────────────────────────────────────────────────────────────
  // In a browser the Browser app shows pages in a preview frame it cannot read, so Reader (and with it
  // Rewrite) only opens in the desktop app. What can be seen here: the switch is taken and kept, and
  // the page still says plainly that it cannot be read, with no Rewrite control left over.
  const openPage = async () => {
    await openApp("Browser");
    await page.locator(".bb-text").first().click({ timeout: 20000 });
    const address = page.getByLabel("Address and search");
    await address.fill(articleUrl);
    await address.press("Enter");
    const web = await frameWith("iframe");
    await page.waitForTimeout(3000);
    return web;
  };
  await step("Rewritten for you: the switch is taken and kept across a reload", async () => {
    await setLab("rewrite", true);
    assert.equal(await page.getByText(/Unknown setting/).count(), 0);
    await page.reload({ waitUntil: "networkidle" });
    await openLabs();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-rewrite"] [role="switch"]')?.getAttribute("aria-checked") === "true", null, { timeout: 15000 });
    await snap("labs-pr103-rewrite-switch");
  });
  await step("Rewritten for you on, in a browser: Reader says it cannot read the page and shows no Rewrite control", async () => {
    const web = await openPage();
    await page.getByRole("button", { name: "More", exact: true }).first().click();
    await page.getByRole("menuitem", { name: /Reader mode/ }).first().click();
    await web.getByText(/can't be read in the browser preview/).first().waitFor({ timeout: 15000 });
    assert.equal(await web.locator(".rw-entry").count(), 0);
    await snap("labs-pr103-rewrite-preview");
    await setLab("rewrite", false);
  });

  // ── Fork the moment ──────────────────────────────────────────────────────────────────────────────────────────────────
  const rewind = async () => {
    const options = await palette("Rewind the desk");
    assert.ok(options.some((o) => o.startsWith("Rewind the desk")), `the palette offers Rewind the desk: ${options.join(" | ")}`);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".dt-dialog", { timeout: 10000 });
  };
  /** How many rooms are kept on this device (the write is debounced, so it is read after a short wait). */
  const rooms = async () => {
    await page.waitForTimeout(900);
    return page.evaluate(() => Object.keys(localStorage).filter((k) => /^mini\.rooms/.test(k)).reduce((n, k) => {
      try { return Math.max(n, JSON.parse(localStorage.getItem(k) ?? "null")?.rooms?.length ?? 0); } catch { return n; }
    }, 0));
  };

  await step("Fork the moment says it waits on Tape, and with Tape alone Rewind has no Open this moment as a new room", async () => {
    await setLab("fork", true);
    assert.match(flat(await page.locator('[data-setting="lab-fork"]').textContent()), /Needs Rewind the desk/);
    await setLab("fork", false);
    await setLab("tape", true);
    await openApp("Canvas");
    await page.waitForTimeout(6500); // the desk is noted once it has stood still for a few seconds
    await openApp("Notes");
    await page.waitForTimeout(6500);
    await rewind();
    assert.equal(await page.locator(".dt-fork").count(), 0);
    assert.equal(await page.locator(".fk-branch").count(), 0);
    await snap("labs-pr103-fork-off");
    await shut();
    const options = await palette("Open this moment as a new room");
    assert.ok(!options.some((o) => /^Open this moment as a new room/.test(o)), `no Fork command while off: ${options.join(" | ")}`);
    await shut();
  });

  await step("Fork the moment on: an earlier moment opens as a new room and the desk it left is kept to go back to", async () => {
    await setLab("fork", true);
    await openApp("Notes");
    const before = await rooms();
    await rewind();
    const fork = page.locator(".dt-fork button");
    await fork.waitFor();
    const slider = page.locator('.dt-dialog [role="slider"]');
    await slider.focus();
    await slider.press("End");
    await page.waitForFunction(() => document.querySelector(".dt-fork button")?.disabled === true, null, { timeout: 5000 }); // the live desk: nothing to fork from
    await slider.press("ArrowLeft");
    await page.waitForFunction(() => document.querySelector(".dt-fork button")?.disabled === false, null, { timeout: 5000 });
    await snap("labs-pr103-fork-rewind");
    await fork.click();
    await page.locator(".fk-branch").waitFor({ timeout: 15000 });
    const branch = flat(await page.locator(".fk-branch").textContent());
    assert.match(branch, /Nothing the Agent did was run again/);
    assert.match(branch, /Keep this copy/);
    assert.match(branch, /Close this copy/);
    assert.equal(await rooms(), before + 1);
    assert.equal(await page.locator(".dt-dialog").count(), 0);
    await snap("labs-pr103-fork-on");
  });

  await step("Fork the moment: closing the fork goes back to the desk it left, and off removes the control", async () => {
    const before = await rooms();
    await page.locator(".fk-branch").getByRole("button", { name: /Close/ }).first().click();
    await page.waitForFunction(() => !document.querySelector(".fk-branch"), null, { timeout: 10000 });
    assert.equal(await rooms(), before - 1);
    await setLab("fork", false);
    await rewind();
    assert.equal(await page.locator(".dt-fork").count(), 0);
    await shut();
    await setLab("tape", false);
  });

  await step("no page errors", async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  await host.close();
}
done();
