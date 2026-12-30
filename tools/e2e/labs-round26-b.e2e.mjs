// Labs live walk, round twenty-six (b): the cue sheet (core, labs.cuesheet), against the real host and the built shell. It is
// switched from Settings › Labs as a person would. (The extension-shaped hole, once checked here too, is retired.)
// Not in gate-list.txt. Needs the built shell, the packed apps, and a Chromium for the engine:
//
//   pnpm build:ui && pnpm build:apps
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_SHOTS=$PWD/.labs-live/shots node tools/e2e/labs-round26-b.e2e.mjs --binary target/debug/mini

import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

process.env.CHROME ||= chromePath();

const { check, done, snap, startRealHost, openLabsTab, pressApp } = await import("./lib.mjs");

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const only = (process.env.LABS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wants = (id) => !only.length || only.includes(id);

const NOTES = "dev.mini.notes";
const BROWSER = "dev.mini.browser";
const ENGINE = "dev.mini.engine.chromium";
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ||= process.env.CHROME;

// ---------------------------------------------------------------- the host

const packages = resolve(arg("--packages-dir", "packages/.local"));
const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), packages);

const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const install = async (id) => {
  const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packages, `${id}.minipkg`) } });
  if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
};

const errors = [];
let browser;
try {
  for (const id of [NOTES, ENGINE, BROWSER]) await install(id);
  await api("PUT", "/api/v1/settings", { "browser.engine": ENGINE });

  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|focus-without-user-activation/.test(m.text())) errors.push(m.text().slice(0, 200)); });

  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async () => {
    await page.waitForSelector("aside.sidebar");
    await settle(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await settle(); }
  };
  const openApp = async (name) => { await pressApp(page, name); await settle(1500); };
  const openLabs = async () => {
    await openLabsTab(page);
    await page.waitForSelector('[data-setting="lab-cuesheet"] [role=switch]');
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  const setLab = async (id, on) => {
    await openLabs();
    await labSwitch(id).scrollIntoViewIfNeeded();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]`);
    await settle(500);
  };
  const sidebarLayout = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: /^Layout: / }).click();
    await page.locator("button.mi", { hasText: name }).first().click();
    await settle(900);
  };
  const toastText = async () => (await page.locator(".toasts").allTextContents()).join(" | ");
  const stored = (prefix) => page.evaluate((p) => Object.keys(localStorage).filter((k) => k.startsWith(p)).map((k) => [k, localStorage.getItem(k)]), prefix);
  const paletteFinds = async (query, title) => {
    await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
    const palette = page.locator(".palette");
    await palette.waitFor();
    await palette.locator("input").first().fill(query);
    await settle(700);
    const n = await palette.getByText(title, { exact: true }).count();
    for (let i = 0; i < 3 && await palette.count(); i++) { await page.keyboard.press("Escape"); await settle(300); }
    assert.equal(await palette.count(), 0, "the palette closed");
    return n;
  };

  await page.goto(host.url);
  await boot();

  // ================================================================ the cue sheet
  if (wants("cuesheet")) {
    const group = page.locator(".cs-group");
    const chip = page.locator("[data-cuesheet-chip]");
    const panel = page.locator("section.cs-panel[role=dialog]");
    const inPanel = (name) => panel.getByRole("button", { name, exact: true });

    await check("meeting plan, off: in a Room there is no group, no palette entry and nothing kept", async () => {
      await openApp("Notes");
      await sidebarLayout(/^Rooms/);
      await page.locator("aside.sidebar button.rm-save, aside.sidebar button.rm-add").first().click();
      await page.locator("input.rm-rename").waitFor();
      await page.locator("input.rm-rename").fill("Planning");
      await page.keyboard.press("Enter");
      await settle(900);
      assert.equal(await page.locator('section.rm-here[aria-label="In Planning"]').count(), 1, "in the room");
      assert.equal(await group.count(), 0, "no meeting plan group with the lab off");
      assert.equal(await paletteFinds("meeting plan", "Open the meeting plan"), 0, "no palette entry with the lab off");
      assert.deepEqual(await stored("mini.cuesheet"), []);
      await snap(page, "r26b-cuesheet-off");
    });

    await check("meeting plan, on: the group appears in the Room and the sheet opens empty with one way in", async () => {
      await setLab("cuesheet", true);
      await openApp("Notes");
      await group.waitFor();
      assert.equal(await group.getAttribute("role"), "group");
      assert.equal(await group.getAttribute("aria-label"), "Meeting plan");
      assert.deepEqual(await stored("mini.cuesheet"), [], "nothing is written until a step is made");
      await chip.focus();
      await page.keyboard.press("Enter");
      await panel.waitFor();
      assert.match(await panel.getAttribute("aria-label"), /^Meeting plan for Planning$/);
      assert.match(await panel.textContent(), /Add a step from this desk/);
      await snap(page, "r26b-cuesheet-empty");
    });

    await check("meeting plan: two cues from two desks; Next step sets each desk and says so; the scrub replays without moving the desk", async () => {
      await panel.locator(".cs-start").click();
      await settle(600);
      assert.equal(await panel.locator("ol.cs-cues li").count(), 1, "one step from the desk");
      // A second desk: the Browser beside nothing else, then a second cue from it.
      await page.keyboard.press("Escape");
      await openApp("Browser");
      await chip.click();
      await panel.waitFor();
      await inPanel("Add a step from this desk").click();
      await settle(600);
      assert.equal(await panel.locator("ol.cs-cues li").count(), 2, "two cues");
      const desk = () => page.evaluate(() => [...document.querySelectorAll("iframe[title]")].filter((f) => { const r = f.getBoundingClientRect(); return r.width > 50 && r.height > 50 && r.right > 0 && r.left < innerWidth && f.checkVisibility({ visibilityProperty: true, opacityProperty: true }); }).map((f) => f.title).sort().join(","));
      const before = await desk();
      await inPanel("Start at step 1").click();
      await settle(1200);
      assert.match(await toastText(), /Step 1: /);
      const first = await desk();
      await inPanel("Next step").click();
      await settle(1200);
      assert.match(await toastText(), /Step 2: /);
      const second = await desk();
      assert.equal(first, "Notes", `cue 1 put the first desk back (${first})`);
      assert.equal(second, "Browser", `cue 2 set the second desk (${second})`);
      assert.equal(await panel.locator('ol.cs-cues [aria-current="step"]').count(), 1, "one live cue is marked");
      // Scrub back to the first stop: a replay, and the live desk stays.
      const range = panel.locator("#cs-scrub");
      await range.focus();
      await page.keyboard.press("ArrowLeft");
      await settle(500);
      assert.match(await panel.locator("#cs-scrub-v").textContent(), /Your desk did not move\./);
      assert.equal(await panel.locator("[data-replay]").count(), 1, "the replay is shown");
      assert.equal(await desk(), second, "the live desk did not move while scrubbing");
      assert.doesNotMatch(await panel.textContent(), /undefined/);
      await snap(page, "r26b-cuesheet-scrub");
      await inPanel("Back to live").click();
      await settle(300);
      assert.equal(await panel.locator("[data-replay]").count(), 0);
      void before;
    });

    await check("meeting plan: a minute is kept; with no Agent installed, drafting says so under that step and keeps nothing", async () => {
      const write = panel.getByPlaceholder("Write a minute…").or(panel.locator("input[aria-label^='Write a minute for']")).first();
      await write.fill("Agreed to ship on Friday.");
      await page.keyboard.press("Enter");
      await settle(400);
      assert.match(await panel.locator("ol.cs-min").textContent(), /Agreed to ship on Friday\./);
      await inPanel("Draft minutes with the Agent").click();
      await settle(500);
      assert.match(await panel.textContent(), /The Agent app is not installed, so there is nobody to draft minutes\./);
      assert.equal(await panel.locator("ol.cs-drafts li").count(), 0, "no drafts");
      // The note belongs to the cue it was asked for: the other cue does not carry it.
      await panel.locator("ol.cs-cues li").first().locator("button").first().click();
      await settle(300);
      assert.doesNotMatch(await panel.textContent(), /The Agent app is not installed/);
    });

    await check("meeting plan: kept on this device across a reload; narrow, the sheet stays inside the window", async () => {
      await page.reload();
      await boot();
      await group.waitFor();
      await chip.click();
      await panel.waitFor();
      assert.equal(await panel.locator("ol.cs-cues li").count(), 2, "the steps came back");
      assert.match(await panel.textContent(), /Agreed to ship on Friday\./);
      assert.equal(await panel.locator('ol.cs-cues [aria-current="step"]').count(), 1, "the live cue came back");
      await page.setViewportSize({ width: 720, height: 700 });
      await settle(600);
      if (await panel.count()) {
        const box = await panel.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= 720 + 1, `the sheet is inside a 720px window (${JSON.stringify(box)})`);
        await snap(page, "r26b-cuesheet-narrow");
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await settle(600);
    });

    await check("meeting plan: Close ends the meeting and offers the desk from before; Escape closes the sheet and returns focus", async () => {
      if (!(await panel.count())) { await chip.click(); await panel.waitFor(); }
      await inPanel("Close").click();
      await settle(700);
      assert.match(await toastText(), /Meeting plan closed\. The minutes stay here/);
      assert.equal(await inPanel("Put my desk back").count(), 1, "Put my desk back is offered");
      await inPanel("Put my desk back").click();
      await settle(900);
      assert.equal(await inPanel("Put my desk back").count(), 0, "offered once");
      await panel.locator("button").first().focus();
      await page.keyboard.press("Escape");
      await settle(300);
      assert.equal(await panel.count(), 0, "Escape closed the sheet");
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-cuesheet-chip") ?? false), true, "focus went back to the chip");
    });

    await check("meeting plan, turned off with the sheet open: it goes, the palette forgets it, and what was kept stays kept", async () => {
      await chip.click();
      await panel.waitFor();
      const kept = await stored("mini.cuesheet");
      assert.equal(kept.length, 1, "one book is kept");
      await setLab("cuesheet", false);
      assert.equal(await panel.count(), 0, "the sheet closed");
      await openApp("Notes");
      assert.equal(await group.count(), 0, "the group is gone");
      assert.equal(await paletteFinds("meeting plan", "Open the meeting plan"), 0);
      assert.deepEqual(await stored("mini.cuesheet"), kept, "turning it off changes nothing that was kept");
      await page.reload();
      await boot();
      assert.equal(await group.count(), 0, "still gone after a reload");
      assert.deepEqual(await stored("mini.cuesheet"), kept);
      await snap(page, "r26b-cuesheet-off-again");
    });
  }
} finally {
  await browser?.close().catch(() => undefined);
  await host.close();
}

done(errors);
