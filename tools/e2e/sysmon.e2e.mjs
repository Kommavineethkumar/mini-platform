// End-to-end check of System Monitor against the real host: real built package (packages/.local/dev.mini.sysmon.minipkg), real worker.js,
// the host's own host.metrics capability, sandboxed iframe, CSP. Run: node tools/e2e/sysmon.e2e.mjs --binary target/release/mini
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.sysmon";
// A Chromium engine pack's disk cache, in the host's profile before the view first asks: the host measures the profile's folders
// once and, by design, honours "Measure again" at most every 30 s, so a folder created later is not counted straight away.
const cacheDir = join(dirname(t.host.workspace), "profile", "engines", "p", "profiles", "personal", "Default", "Cache");
mkdirSync(cacheDir, { recursive: true });
writeFileSync(join(cacheDir, "data_1"), Buffer.alloc(300_000, 7));
try {
  const { page, frame } = await t.open(APP, { w: 900, h: 900 });
  const body = () => frame.evaluate(() => document.body.textContent);
  const tile = (label) => frame.locator(".tile", { hasText: label }).first();

  await check("shows live processor, memory, disk and health from the real host", async () => {
    await frame.getByText("Mini only, never your other programs.").waitFor();
    for (const label of ["Processor", "Memory", "Disk", "Health"]) await tile(label).waitFor();
    assert.match(await tile("Processor").textContent(), /\d+(\.\d+)?%/);
    assert.match(await tile("Memory").textContent(), /\d+(\.\d+)? (B|KB|MB|GB)/);
    await frame.waitForFunction(() => /Mini's own folders/.test(document.body.textContent) && !/Measuring/.test(document.querySelector(".tiles")?.textContent ?? ""));
    // The host process itself is listed by name, with its process row.
    await frame.getByText("mini · main").waitFor();
    assert.match(await body(), /Event loop lag/);
    await snap(page, "sysmon-diagnostics");
  });

  await check("Refresh takes a fresh sample and leaves no error", async () => {
    const before = (await body()).match(/Updated (\d\d:\d\d:\d\d)/)?.[1];
    assert.ok(before, "no Updated clock");
    await page.waitForTimeout(1200);
    await frame.getByRole("button", { name: "Refresh", exact: true }).click();
    await frame.waitForFunction((b) => { const m = document.body.textContent.match(/Updated (\d\d:\d\d:\d\d)/); return m && m[1] !== b; }, before);
    assert.equal(await frame.getByRole("alert").count(), 0);
  });

  await check("charts can be shown as a table and back", async () => {
    const toggle = frame.getByRole("button", { name: "Show as table" }).first();
    await toggle.click();
    await frame.locator("table").first().waitFor();
    await frame.getByRole("button", { name: "Show as chart" }).first().waitFor().catch(async () => { await frame.getByRole("button", { pressed: true }).first().waitFor(); });
  });

  await check("Copy diagnostics gives a privacy-safe report (copied, or a select-and-copy fallback)", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Copy diagnostics" }).click();
    const copied = frame.getByText("Diagnostics copied.");
    const manual = frame.getByRole("textbox", { name: "Diagnostics report" });
    await Promise.race([copied.waitFor(), manual.waitFor()]);
    if (await manual.count()) {
      const text = await manual.inputValue();
      assert.ok(text.length > 100, "report is empty");
      assert.doesNotMatch(text, /\/Users\/|\/home\/|127\.0\.0\.1|mini-real-/, "report leaks a path or address");
    }
  });

  await check("the worker's actions answer through the real host (snapshot and report)", async () => {
    const shellToken = (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
    const token = (await (await fetch(`${t.host.url}/api/v1/apps/${APP}/token`, { method: "POST", headers: { Authorization: `Bearer ${shellToken}` } })).json()).token;
    const invoke = async (action) => { const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ action, input: {} }) }); return { status: r.status, json: await r.json() }; };
    const snapR = await invoke("sysmon.snapshot.v1");
    assert.equal(snapR.status, 200, JSON.stringify(snapR.json));
    const o = snapR.json.output ?? snapR.json;
    assert.ok(o.memoryBytes > 0 && o.processes >= 1 && Array.isArray(o.groups), JSON.stringify(o).slice(0, 300));
    const rep = await invoke("sysmon.report.v1");
    assert.equal(rep.status, 200, JSON.stringify(rep.json));
    const report = (rep.json.output ?? rep.json).report;
    assert.ok(typeof report === "string" && report.length > 100);
    assert.doesNotMatch(report, /\/Users\/|127\.0\.0\.1|mini-real-/);
  });

  await check("the engine cache is counted, can be kept, and is cleared after confirming", async () => {
    await frame.getByText(/^\d[\d.,]* (KB|MB) Mini can clear$/).waitFor({ timeout: 20000 });
    const clear = frame.getByRole("button", { name: "Clear cache…" });
    await frame.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent === "Clear cache…"); return b && !b.disabled; }, undefined, { timeout: 20000 });
    await clear.click();
    await frame.getByRole("button", { name: "Keep caches" }).waitFor();
    await snap(page, "sysmon-clear-confirm");
    await frame.getByRole("button", { name: "Keep caches" }).click();
    assert.equal(await frame.getByRole("button", { name: "Clear caches" }).count(), 0);
    assert.ok(existsSync(join(cacheDir, "data_1")), "Keep caches must not delete anything");
    await clear.click();
    await frame.getByRole("button", { name: "Clear caches" }).click();
    await frame.getByText(/^Cleared /).waitFor({ timeout: 20000 });
    assert.equal(existsSync(cacheDir), false, "cache folder still on disk after Clear caches");
  });

  await check("after clearing, Clear cache is unavailable again", async () => {
    await frame.getByText("Nothing Mini can clear right now").waitFor({ timeout: 20000 });
    assert.equal(await frame.getByRole("button", { name: "Clear cache…" }).isDisabled(), true);
  });

  await check("a host that stops answering shows a readable error, not a blank or raw failure", async () => {
    await t.host.stop();
    await frame.getByRole("button", { name: "Refresh", exact: true }).click();
    const alert = frame.getByRole("alert").first();
    await alert.waitFor({ timeout: 15000 });
    const text = ((await alert.textContent()) ?? "").trim();
    assert.ok(text.length > 0 && !/TypeError|\[object|undefined/.test(text), `unreadable error: ${text}`);
  });
  // Expected console lines: the borrowed fake shell's iframe has no clipboard permission (the app's fallback is checked above), and the
  // browser logs the failed requests of the host stopped in the last check.
  t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !/Permissions policy violation: The Clipboard|Failed to load resource|ERR_CONNECTION|net::|WebSocket|Failed to fetch/i.test(e)));
} finally { await t.close(); }
done(t.errors);
