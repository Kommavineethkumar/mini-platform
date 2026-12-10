// node tools/e2e/feature-preferences.e2e.mjs --binary target/debug/mini
// Uses Mini's embedded shell and an empty profile. No app packages are required.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { startRealHost } from "./lib.mjs";
import { openFeature, PREFERENCE_SECTIONS } from "./labs-settings.mjs";

const { values } = parseArgs({ options: { binary: { type: "string" } } });
const binary = values.binary ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Supply --binary or MINI_E2E_BINARY.");
const home = mkdtempSync(join(tmpdir(), "mini-feature-preferences-"));
process.env.MINI_HOME = home;
process.env.MINI_KEYSTORE = "keyfile";
delete process.env.MINI_DEV_UI;

let host, browser;
try {
  host = await startRealHost(resolve(binary));
  browser = await chromium.launch({ executablePath: chromePath() });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  const row = (id) => page.locator(`[data-setting="lab-${id}"]`);
  const toggle = (id) => row(id).getByRole("switch");
  const expectState = (id, checked) => row(id).locator(`[role=switch][aria-checked="${checked}"]:not([disabled])`).waitFor();
  const flip = async (id, on) => {
    await expectState(id, !on);
    await toggle(id).press("Space");
    await expectState(id, on);
  };
  const expectSaved = async (value) => {
    const response = await fetch(`${host.url}/api/v1/settings`, { headers: { authorization: `Bearer ${host.shellToken}` } });
    assert.ok(response.ok, `Read settings returned ${response.status}`);
    const settings = await response.json();
    assert.equal(settings["agent.mode"] ?? settings.agent?.mode ?? "ask", "ask", "Agent approval mode changed");
    for (const id of PREFERENCE_SECTIONS.keys()) {
      assert.equal(settings[`labs.${id}`] ?? settings.labs?.[id], value, `Saved labs.${id}`);
    }
  };

  await page.goto(host.url);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await openFeature(page, "tidesnooze");
  await expectState("tidesnooze", false);
  const names = new Map();
  for (const id of PREFERENCE_SECTIONS.keys()) assert.equal(await row(id).count(), 0, `${id} still appears in Labs`);
  for (const id of PREFERENCE_SECTIONS.keys()) {
    await openFeature(page, id);
    const name = await toggle(id).getAttribute("aria-label");
    assert.ok(name, `Missing switch label for ${id}`);
    names.set(id, name);
    await flip(id, false);
  }
  await expectSaved(false);
  console.log("PASS  All nine preferences are outside Labs, default on, and save opt-outs under their existing keys.");

  await page.reload();
  await openFeature(page, "tidesnooze");
  // A preference can be a prerequisite without reappearing as a second switch in Labs.
  const dependency = row("tidesnooze").getByRole("button", { name: "Open Tide in Settings" });
  await dependency.click();
  await expectState("tide", false);
  const search = page.getByRole("combobox", { name: "Search settings" });
  for (const [id, section] of PREFERENCE_SECTIONS) {
    await page.keyboard.press("ControlOrMeta+f");
    assert.ok(await search.evaluate((el) => el === document.activeElement), "Settings search did not receive focus");
    await search.fill(names.get(id));
    await search.press("Enter");
    await page.locator(`[data-setting="lab-${id}"].set-flash`).waitFor();
    assert.equal(await page.locator('.set-layout nav button[aria-current="page"]').innerText(), section, id);
    await flip(id, true);
  }
  await expectSaved(true);
  await openFeature(page, "tidesnooze");
  assert.equal(await dependency.count(), 0, "The notice still asks for Tide after it was enabled");
  await expectState("tidesnooze", false);
  await page.locator(".set-layout nav").getByRole("button", { name: "Agent and access" }).click();
  await page.getByRole("radiogroup", { name: "Default agent mode" }).getByRole("radio", { name: /^Ask\b/, checked: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS  Reload preserved all opt-outs. Keyboard search found each preference.");
  console.log("PASS  Tide's link works, request snoozing stays off, and the agent still asks for approval.");
} finally {
  await browser?.close();
  await host?.close();
  rmSync(home, { recursive: true, force: true });
}
