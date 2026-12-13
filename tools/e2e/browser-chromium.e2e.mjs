// End-to-end check of the Chromium engine runtime app (dev.mini.engine.chromium) against the real `mini` host.
//
// What it needs: the real binary and packages/.local/dev.mini.engine.chromium.minipkg. The Chrome for Testing engine itself
// (about 187 MB) is NOT needed for the default run: the app is exercised in its "not downloaded" state, a real download is
// started from Google and cancelled part-way (this needs network access), and the error states are driven.
// With MINI_E2E_CHROMIUM_FULL=1 the whole download, verify, unpack path runs to the end (several minutes) and the
// "downloaded" controls (default engine, check, open Browser, remove) are exercised too.
//
// The fake dev shell does not implement the `ui/engineAction` bridge (the real shell forwards it to the host,
// ui/shell/src/state/engineActions.ts). This script plays that part: it forwards the app's engine actions to the real host
// API with the shell token, exactly as the shell does. Everything below the bridge (progress, cancel, state) is the real host.
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

const ID = "dev.mini.engine.chromium";
const FULL = process.env.MINI_E2E_CHROMIUM_FULL === "1";
const t = await setup();
const host = t.host;

const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
};
const engineState = async () => (await api("GET", "/api/v1/engines")).json.engines.find((e) => e.id === ID);

/** Plays the shell's side of `ui/engineAction` for one page. `behaviour.failWith` makes the shell refuse every action. */
const behaviour = { failWith: null, actions: [], openViews: [] };
async function forward(r) {
  const base = `/api/v1/engines/${encodeURIComponent(r.engineId)}`;
  let res;
  if (r.action === "switch") res = await api("POST", "/api/v1/engines/switch", { to: r.engineId, migrate: r.copyCookies !== false });
  else if (r.action === "remove") res = await api("DELETE", `${base}/download`);
  else if (r.action === "cancel") {
    res = await api("POST", `${base}/cancel`);
    if (res.status === 404 || res.status === 405) res = await api("DELETE", `${base}/download`);
  } else res = await api("POST", `${base}/${r.action}`);
  if (res.status >= 400) throw new Error(res.json?.error?.message ?? `HTTP ${res.status}`);
  return res.json;
}
function playShell(page) {
  const seen = new Set();
  let stopped = false;
  (async () => {
    while (!stopped) {
      try {
        const msgs = await page.evaluate(() => window.__shell.messages.filter((m) => m.type === "ui/engineAction" || m.type === "openView"));
        for (const m of msgs) {
          if (seen.has(m.id)) continue;
          seen.add(m.id);
          if (m.type === "openView") { behaviour.openViews.push(m); continue; }
          behaviour.actions.push({ action: m.action, engineId: m.engineId });
          let reply;
          if (behaviour.failWith) reply = { ok: false, error: behaviour.failWith };
          else { try { reply = { ok: true, result: await forward(m) }; } catch (e) { reply = { ok: false, error: String(e.message ?? e) }; } }
          await page.evaluate((r) => window.__shell.send({ type: "ui/engineAction.result", ...r }), { re: m.id, ...reply }).catch(() => {});
        }
      } catch { /* page navigating or closed */ }
      await new Promise((r) => setTimeout(r, 120));
    }
  })();
  return () => { stopped = true; };
}

const stops = [];
let enginesFault = null; // null | "abort" | "500"
const openApp = async (opts = {}) => {
  const o = await t.open(ID, { w: 900, h: 760, ...opts, onPage: (p) => {
    p.route(/\/api\/v1\/engines(\?|$)/, (route) => enginesFault === "abort" ? route.abort() : enginesFault === "500" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "engine list exploded" } }) }) : route.continue());
    opts.onPage?.(p);
  } });
  stops.push(playShell(o.page));
  return o;
};
const until = async (fn, what, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 100)); }
};
const lastAction = async (want) => { await until(() => behaviour.actions.at(-1)?.action === want, `shell to receive "${want}"`); return behaviour.actions.at(-1); };
const card = (frame) => frame.locator('section[aria-label="Runtime controls"]');
const button = (frame, name) => frame.getByRole("button", { name });
const mb = (n) => `${Math.round(n / (1 << 20))} MB`;

try {
  let { page, frame } = await openApp();
  const pkg = await engineState();

  await check("initial state: not-downloaded card, size on the button, version, empty telemetry", async () => {
    assert.ok(pkg, "the engine is listed by the host");
    assert.equal(pkg.downloaded, false);
    assert.equal(pkg.available, true, `engine unavailable on this machine: ${pkg.reason}`);
    const size = mb(pkg.downloadBytes);
    await card(frame).getByRole("heading", { name: "Ready when you are" }).waitFor({ timeout: 15000 });
    await button(frame, `Download Chromium · ${size}`).waitFor({ timeout: 5000 });
    assert.match(await renderedText(frame.locator(".runtime-status")), new RegExp(`^Not downloaded \\(${size}\\)$`));
    assert.match(await renderedText(frame.locator(".runtime-pills .mini-chip").first()), /Not downloaded/);
    const facts = await renderedText(frame.locator(".runtime-facts"));
    assert.match(facts, new RegExp(pkg.version.replace(/\./g, "\\.")), "version fact");
    assert.match(facts, /Disk footprint\s+0 MB/);
    const profiles = await frame.locator(".runtime-profile").allInnerTexts();
    assert.equal(profiles.length, 2);
    assert.match(profiles[0], /Personal\s+0 running tabs/);
    assert.match(profiles[1], /Agent\s+0 running tabs/);
  });

  await check("states that need an engine are hidden: no remove, open-browser, default or check controls", async () => {
    for (const n of ["Open Browser", "Use as Default Browser Engine", "Warm / Check Engine", "Remove Runtime", "Cancel"]) assert.equal(await button(frame, n).count(), 0, n);
    assert.equal(await frame.getByText("Free disk space").count(), 0);
  });

  await check("the shell title/subtitle follow the engine state", async () => {
    await page.waitForFunction(() => document.getElementById("title")?.textContent === "Chromium", null, { timeout: 8000 });
    assert.match(await renderedText(page.locator("#sub")), /^Not downloaded \(\d+ MB\)$/);
  });

  await check("start download: busy UI with progress, a Cancel button, and real bytes arriving from Google", async () => {
    await button(frame, /Download Chromium/).click();
    await card(frame).getByRole("heading", { name: "Downloading" }).waitFor({ timeout: 10000 });
    await frame.locator("progress[aria-label='Chromium download progress']").waitFor({ timeout: 5000 });
    await button(frame, "Cancel").waitFor({ timeout: 5000 });
    assert.equal(await button(frame, /Download Chromium/).count(), 0, "download button replaced while active");
    assert.deepEqual(await lastAction("download"), { action: "download", engineId: ID });
    // Real bytes: the status sentence moves past "0 MB of" (polled from the host every 2 s).
    await frame.locator(".runtime-status").filter({ hasText: /^Downloading [1-9]\d* MB of/ }).waitFor({ timeout: 90000 });
    const e = await engineState();
    assert.equal(e.download.phase, "downloading");
    assert.ok(e.download.received > 0 && e.download.total === pkg.downloadBytes, JSON.stringify(e.download));
    assert.match(await renderedText(frame.locator(".runtime-progress-copy")), /\d+% · [1-9]\d* MB \/ \d+ MB/);
    assert.match(await renderedText(frame.locator(".runtime-pills .mini-chip").first()), /Downloading/);
    assert.match(await renderedText(page.locator("#sub")), /^Downloading /);
  });

  await check("progress survives closing and reopening the app (state lives in the host, not the page)", async () => {
    await page.close();
    ({ page, frame } = await openApp());
    await card(frame).getByRole("heading", { name: "Downloading" }).waitFor({ timeout: 15000 });
    await button(frame, "Cancel").waitFor({ timeout: 5000 });
    assert.match(await renderedText(frame.locator(".runtime-status")), /^Downloading \d+ MB of \d+ MB$/);
  });

  await check("cancel returns to the not-downloaded card and clears the host's download", async () => {
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
    await card(frame).getByRole("heading", { name: "Ready when you are" }).waitFor({ timeout: 5000 });
    assert.deepEqual(await lastAction("cancel"), { action: "cancel", engineId: ID });
    const e = await engineState();
    assert.ok(!e.download || e.download.phase === "cancelled", JSON.stringify(e.download));
    assert.equal(e.downloaded, false);
    assert.equal(await frame.locator(".runtime-note").first().isVisible(), true);
    await page.waitForTimeout(2500); // a stale poll must not bring the progress bar back
    assert.equal(await frame.locator("progress").count(), 0);
  });

  await check("retry after cancel starts a fresh download, which can be cancelled again", async () => {
    await button(frame, /Download Chromium/).click();
    await frame.locator("progress").waitFor({ timeout: 10000 });
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
    assert.equal(await frame.locator("progress").count(), 0);
  });

  const refusal = "This app cannot manage another engine.";
  const alertWith = (text) => frame.getByRole("alert").filter({ hasText: text });
  await check("a refused download keeps its note and a Try Again button across polls, with no progress bar", async () => {
    behaviour.failWith = refusal;
    await button(frame, /Download Chromium/).click();
    await alertWith(refusal).first().waitFor({ timeout: 10000 });
    await button(frame, /^Try Again · \d+ MB$/).waitFor({ timeout: 10000 });
    assert.equal(await frame.locator("progress").count(), 0, "no progress bar after a refusal");
    await page.waitForTimeout(5000); // at least two 2 s polls return the host's unchanged "not downloaded"
    await alertWith(refusal).first().waitFor({ timeout: 1000 });
    assert.equal(await button(frame, /^Try Again · \d+ MB$/).count(), 1, "Try Again survives the polls");
    assert.equal(await button(frame, /^Download Chromium/).count(), 0);
  });

  await check("a load failure shows the host's message next to the earlier action error, and clears on recovery", async () => {
    enginesFault = "500";
    await alertWith("Could not load the runtime: engine list exploded").waitFor({ timeout: 10000 });
    await alertWith(refusal).first().waitFor({ timeout: 1000 }); // the action error does not mask the load error, nor the reverse
    assert.equal(await button(frame, /Try Again/).count(), 1, "last known state stays usable");
    enginesFault = null;
    await alertWith("Could not load the runtime").waitFor({ state: "detached", timeout: 10000 });
    await alertWith(refusal).first().waitFor({ timeout: 1000 }); // the refusal is still true
  });

  await check("retrying after a refusal clears the old note and starts the download", async () => {
    behaviour.failWith = null;
    await button(frame, /^Try Again/).click();
    await frame.locator("progress").waitFor({ timeout: 10000 });
    assert.equal(await alertWith(refusal).count(), 0, "the old refusal is gone once the user retries");
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
    assert.equal(await alertWith(refusal).count(), 0);
  });

  await check("host unreachable at first load: error with Try Again, which loads the app once the host answers", async () => {
    await page.close();
    enginesFault = "500";
    ({ page, frame } = await openApp());
    await frame.getByRole("alert").filter({ hasText: /Could not load the runtime: engine list exploded/ }).waitFor({ timeout: 15000 });
    const retry = button(frame, "Try Again");
    await retry.waitFor({ timeout: 5000 });
    assert.equal(await card(frame).count(), 0, "no half-drawn controls");
    enginesFault = null;
    await retry.click();
    await card(frame).waitFor({ timeout: 10000 });
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 5000 });
  });

  await check("narrow pane and dark theme still show the primary action", async () => {
    await page.close();
    const o = await openApp({ w: 320, h: 600, theme: "dark" });
    await o.frame.getByRole("button", { name: /Download Chromium/ }).waitFor({ timeout: 15000 });
    const box = await o.frame.getByRole("button", { name: /Download Chromium/ }).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 330, JSON.stringify(box));
    const overflow = await o.frame.locator("html").evaluate((h) => h.scrollWidth > h.clientWidth + 1);
    assert.equal(overflow, false, "no horizontal scrolling");
    await o.page.close();
    ({ page, frame } = await openApp());
  });

  if (FULL) {
    await check("FULL: download, verify and unpack finish and the runtime shows as downloaded", async () => {
      await button(frame, /Download Chromium/).click();
      await card(frame).getByRole("heading", { name: "Your runtime" }).waitFor({ timeout: 900000 });
      assert.match(await renderedText(frame.locator(".runtime-pills .mini-chip").first()), /Ready|Running/);
      assert.equal((await engineState()).downloaded, true);
      assert.doesNotMatch(await renderedText(frame.locator(".runtime-facts")), /Disk footprint\s+0 MB/);
    });
    await check("FULL: warm/check starts the real engine", async () => {
      await button(frame, "Warm / Check Engine").click();
      await page.waitForTimeout(500);
      await frame.locator(".runtime-status").filter({ hasText: /^Downloaded$/ }).waitFor({ timeout: 120000 });
      assert.equal(await frame.getByRole("alert").count(), 0);
      const r = await api("POST", `/api/v1/engines/${ID}/check`);
      assert.equal(r.json.ok, true, JSON.stringify(r.json)); // the host really launched Chrome for Testing
      assert.match(String(r.json.product ?? ""), /Chrome/);
    });
    await check("FULL: Open Browser asks the shell to open dev.mini.browser", async () => {
      await button(frame, "Open Browser").click();
      await page.waitForTimeout(500);
      assert.deepEqual({ app: behaviour.openViews.at(-1).app, view: behaviour.openViews.at(-1).view }, { app: "dev.mini.browser", view: "main" });
    });
    await check("FULL: remove asks first, Keep leaves the runtime, Confirm frees the disk", async () => {
      await button(frame, "Remove Runtime").click();
      await frame.getByRole("alert").filter({ hasText: "Remove Chromium?" }).waitFor({ timeout: 5000 });
      await button(frame, "Keep Runtime").click();
      assert.equal(await button(frame, "Remove Runtime").count(), 1);
      assert.equal((await engineState()).downloaded, true);
      await button(frame, "Remove Runtime").click();
      await button(frame, "Confirm Remove").click();
      await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 30000 });
      assert.equal((await engineState()).downloaded, false);
    });
  }
} finally {
  for (const s of stops) s();
  await t.close();
}
// The aborted/500 responses injected above are logged by Chrome as failed loads; they are expected, anything else is not.
const expected = /(engines|Failed to load resource)|engine list exploded|net::ERR_FAILED|status of 500/;
done(t.errors.filter((e) => !expected.test(e)));
