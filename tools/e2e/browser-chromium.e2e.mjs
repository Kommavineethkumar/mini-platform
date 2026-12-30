// End-to-end check of the Chromium engine runtime app (dev.mini.engine.chromium) against the real `mini` host.
//
// What it needs: the real binary and packages/.local/dev.mini.engine.chromium.minipkg. The Chrome for Testing engine itself
// (about 200 MB) is NOT needed for the default run: the app is exercised in its "not downloaded" state, a real download is
// started from Google and cancelled part-way, and the error states are driven. The host downloads through paced-proxy.mjs, so
// the download is still running when a step looks at it, however fast the line is. Only the one step that waits for real bytes
// needs network access; where the host says that it can't reach Google, the script says that this step was not checked.
// With MINI_E2E_CHROMIUM_FULL=1 the whole download, verify, unpack path runs to the end (several minutes on a slow line) and
// the "downloaded" controls (check, open Browser, remove) are exercised too.
//
// The fake dev shell does not implement the `ui/engineAction` bridge (the real shell forwards it to the host,
// ui/shell/src/state/engineActions.ts). This script plays that part: it forwards the app's engine actions to the real host
// API with the shell token, exactly as the shell does. Everything below the bridge (progress, cancel, state) is the real host.
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";
import { startPacedProxy } from "./paced-proxy.mjs";
import { renderedText } from "./rendered-text.mjs";

const ID = "dev.mini.engine.chromium";
const UNREACHABLE = "Mini could not reach the download server. Check your connection, then try again.";
const FULL = process.env.MINI_E2E_CHROMIUM_FULL === "1";
// 2 MB a second: a minute and a half for the whole engine, far longer than the steps that look at it running.
const line = await startPacedProxy({ bytesPerSecond: 2 << 20, mode: "hold" });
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
const card = (frame) => frame.locator('section[aria-label="Chromium"]');
const title = (frame, name) => card(frame).getByRole("heading", { name, exact: true });
const dot = (frame) => card(frame).locator(".runtime-dot").getAttribute("title");
/** The page asks the host again when it comes back on screen, not on a clock: hide it and show it, and wait for its answer. */
const lookAgain = async (page) => {
  await Promise.all([
    page.waitForResponse((r) => /\/api\/v1\/engines(\?|$)/.test(r.url())),
    page.evaluate(() => { window.__shell.send({ type: "visibility", visible: false }); window.__shell.send({ type: "visibility", visible: true }); }),
  ]);
};
const button = (frame, name) => frame.getByRole("button", { name });
const mb = (n) => `${Math.round(n / (1 << 20))} MB`;

try {
  let { page, frame } = await openApp();
  const pkg = await engineState();

  await check("initial state: not-downloaded card, size on the button, version, nothing running", async () => {
    assert.ok(pkg, "the engine is listed by the host");
    assert.equal(pkg.downloaded, false);
    assert.equal(pkg.available, true, `engine unavailable on this machine: ${pkg.reason}`);
    await title(frame, "Ready when you are").waitFor({ timeout: 15000 });
    await button(frame, `Download Chromium · ${mb(pkg.downloadBytes)}`).waitFor({ timeout: 5000 });
    assert.equal(await renderedText(frame.locator(".runtime-status")), "Not downloaded");
    assert.equal(await dot(frame), "Not downloaded");
    // The facts are folded under Details, and nothing takes disk space yet, so there is no such fact.
    const facts = frame.locator(".runtime-facts");
    assert.equal(await facts.isVisible(), false, "Details starts closed");
    await button(frame, /^Details$/).click();
    await facts.waitFor({ timeout: 5000 });
    assert.match(await renderedText(facts), new RegExp(`Version\\s+${pkg.version.replace(/\./g, "\\.")}\\s`), "version fact");
    assert.equal(pkg.diskBytes, 0);
    assert.doesNotMatch(await renderedText(facts), /Space used/);
    await frame.getByText("No Chromium tabs are open.").waitFor({ timeout: 5000 });
    assert.equal(await frame.locator(".runtime-profile").count(), 0);
    await button(frame, /^Details$/).click();
    await facts.waitFor({ state: "hidden", timeout: 5000 });
  });

  await check("states that need an engine are hidden: no remove, open-browser, new-tabs or check controls", async () => {
    // Removing and checking are rows of the More menu, which is not there without an engine to act on.
    for (const n of ["Open browser", "Use for new tabs", "More", "Remove", "Cancel"]) assert.equal(await button(frame, n).count(), 0, n);
    assert.equal(await frame.getByText("Space used").count(), 0);
  });

  await check("the shell title/subtitle follow the engine state", async () => {
    await page.waitForFunction(() => document.getElementById("title")?.textContent === "Chromium", null, { timeout: 8000 });
    assert.equal(await renderedText(page.locator("#sub")), "Not downloaded");
  });

  await check("start download: busy UI with progress and a Cancel button", async () => {
    await button(frame, /Download Chromium/).click();
    await title(frame, "Downloading").waitFor({ timeout: 10000 });
    await frame.locator("progress[aria-label='Chromium download progress']").waitFor({ timeout: 5000 });
    await button(frame, "Cancel").waitFor({ timeout: 5000 });
    assert.equal(await button(frame, /Download Chromium/).count(), 0, "download button replaced while active");
    assert.deepEqual(await lastAction("download"), { action: "download", engineId: ID });
    assert.equal(await dot(frame), "Downloading");
    assert.match(await renderedText(page.locator("#sub")), /^\d+% · Downloading \d+ MB of \d+ MB$/);
    const e = await engineState();
    assert.equal(e.download.phase, "downloading");
    assert.equal(e.download.total, pkg.downloadBytes);
  });

  const hostDownloads = () => until(async () => (await engineState()).download?.phase === "downloading", "the host to start the download");
  line.set("open");
  let first; // the host's download once bytes are here, once it has ended, or as it is after 90 s
  for (const end = Date.now() + 90000; ; await new Promise((r) => setTimeout(r, 100))) {
    first = (await engineState()).download;
    if (first?.phase !== "downloading" || first.received > 1 << 20 || Date.now() > end) break;
  }
  // Only a computer without a way to Google gets here: the proxy itself was turned away (paced-proxy.mjs). Anything else (a missing
  // file, a wrong size, a bad certificate) fails the check below.
  if (first?.phase === "error" && line.turnedAway()) {
    assert.equal(first.error, UNREACHABLE);
    console.log(`  not checked: this computer can't reach the download, so no real bytes from Google were seen\n       ${line.turnedAway()}`);
    // The next steps look at a download that is running, so start one that waits for its server.
    line.set("hold");
    await button(frame, /^Try again · \d+ MB$/).click();
    await hostDownloads();
  } else await check("real bytes arrive from Google, and the page counts them", async () => {
    assert.equal(first?.phase, "downloading", JSON.stringify(first));
    assert.ok(first.received > 0 && first.total === pkg.downloadBytes, JSON.stringify(first));
    await frame.locator(".runtime-progress-copy").filter({ hasText: /\d+% · [1-9]\d* MB \/ \d+ MB/ }).waitFor({ timeout: 5000 });
    assert.match(await renderedText(page.locator("#sub")), /^\d+% · Downloading [1-9]\d* MB of \d+ MB$/);
  });

  await check("progress survives closing and reopening the app (state lives in the host, not the page)", async () => {
    const before = (await engineState()).download;
    assert.equal(before?.phase, "downloading");
    await page.close();
    ({ page, frame } = await openApp());
    await title(frame, "Downloading").waitFor({ timeout: 15000 });
    await button(frame, "Cancel").waitFor({ timeout: 5000 });
    const copy = await renderedText(frame.locator(".runtime-progress-copy"));
    const shown = copy.match(/^\d+% · (\d+) MB \/ (\d+) MB/);
    assert.ok(shown, copy);
    assert.ok(Number(shown[1]) >= Math.round(before.received / (1 << 20)), `${shown[0]} after ${before.received} bytes`);
    assert.equal(`${shown[2]} MB`, mb(pkg.downloadBytes));
  });

  await check("cancel returns to the not-downloaded card and clears the host's download", async () => {
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
    await title(frame, "Ready when you are").waitFor({ timeout: 5000 });
    assert.deepEqual(await lastAction("cancel"), { action: "cancel", engineId: ID });
    const e = await engineState();
    assert.ok(!e.download || e.download.phase === "cancelled", JSON.stringify(e.download));
    assert.equal(e.downloaded, false);
    assert.equal(await renderedText(frame.locator(".runtime-status")), "Not downloaded");
    await page.waitForTimeout(2500); // neither a late progress event nor a fresh look at the host may bring the progress bar back
    await lookAgain(page);
    await page.waitForTimeout(300);
    assert.equal(await frame.locator("progress").count(), 0);
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 1000 });
  });

  // From here on no step needs bytes, only a download that is under way or one that fails.
  line.set("hold");
  await check("retry after cancel starts a fresh download, which can be cancelled again", async () => {
    await button(frame, /Download Chromium/).click();
    await frame.locator("progress").waitFor({ timeout: 10000 });
    await hostDownloads();
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
    assert.equal(await frame.locator("progress").count(), 0);
  });

  await check("a download server that can't be reached is said on the page, with Try again and no progress bar", async () => {
    line.set("refuse");
    await button(frame, /^Download Chromium/).click();
    await title(frame, "Couldn't download Chromium").waitFor({ timeout: 15000 });
    await frame.getByRole("alert").filter({ hasText: UNREACHABLE }).waitFor({ timeout: 5000 });
    assert.equal(await frame.locator("progress").count(), 0);
    assert.equal(await renderedText(page.locator("#sub")), "Download failed");
    line.set("hold");
    await button(frame, /^Try again · \d+ MB$/).click();
    await title(frame, "Downloading").waitFor({ timeout: 10000 });
    await hostDownloads();
    assert.equal(await frame.getByRole("alert").count(), 0, "the old failure is gone once the user retries");
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
  });

  const refusal = "This app cannot manage another engine.";
  const alertWith = (text) => frame.getByRole("alert").filter({ hasText: text });
  await check("a refused download keeps its note and a Try again button when the page reads the engine again, with no progress bar", async () => {
    behaviour.failWith = refusal;
    await button(frame, /Download Chromium/).click();
    await alertWith(refusal).waitFor({ timeout: 10000 });
    await button(frame, /^Try again · \d+ MB$/).waitFor({ timeout: 10000 });
    assert.equal(await frame.locator("progress").count(), 0, "no progress bar after a refusal");
    for (let i = 0; i < 2; i++) { await lookAgain(page); await page.waitForTimeout(300); } // the host's answer is an unchanged "not downloaded"
    await alertWith(refusal).waitFor({ timeout: 1000 });
    assert.equal(await button(frame, /^Try again · \d+ MB$/).count(), 1, "Try again survives another look at the host");
    assert.equal(await button(frame, /^Download Chromium/).count(), 0);
  });

  await check("a load failure is one press away from the earlier action error, with the host's message, and clears on recovery", async () => {
    const exploded = "Could not load Chromium: engine list exploded";
    enginesFault = "500";
    await lookAgain(page);
    // One note at a time: the refusal stays first, and a button says that there is another.
    await button(frame, "1 more").click({ timeout: 10000 });
    await alertWith(exploded).waitFor({ timeout: 5000 });
    await alertWith(refusal).waitFor({ timeout: 1000 }); // the action error does not mask the load error, nor the reverse
    assert.equal(await button(frame, /^Try again · \d+ MB$/).count(), 1, "last known state stays usable");
    enginesFault = null;
    await lookAgain(page);
    await alertWith(exploded).waitFor({ state: "detached", timeout: 10000 });
    await alertWith(refusal).waitFor({ timeout: 1000 }); // the refusal is still true
    assert.equal(await button(frame, /^(1 more|Show less)$/).count(), 0);
  });

  await check("retrying after a refusal clears the old note and starts the download", async () => {
    behaviour.failWith = null;
    await button(frame, /^Try again/).click();
    await frame.locator("progress").waitFor({ timeout: 10000 });
    assert.equal(await alertWith(refusal).count(), 0, "the old refusal is gone once the user retries");
    await hostDownloads();
    await button(frame, "Cancel").click();
    await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 15000 });
    assert.equal(await alertWith(refusal).count(), 0);
  });

  await check("host unreachable at first load: error with Try again, which loads the app once the host answers", async () => {
    await page.close();
    enginesFault = "500";
    ({ page, frame } = await openApp());
    await frame.getByRole("alert").filter({ hasText: "Could not load Chromium: engine list exploded" }).waitFor({ timeout: 15000 });
    const retry = button(frame, "Try again");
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
      line.set("open", Infinity);
      await button(frame, /Download Chromium/).click();
      await title(frame, "Chromium is ready").waitFor({ timeout: 900000 });
      assert.match(await dot(frame), /^(Ready|Running)$/);
      assert.equal(await renderedText(frame.locator(".runtime-status")), "Downloaded");
      assert.equal((await engineState()).downloaded, true);
      await button(frame, /^Details$/).click();
      assert.match(await renderedText(frame.locator(".runtime-facts")), /Space used\s+[1-9]/);
    });
    // The rare actions are rows of the More menu.
    const menuRow = async (name) => { await button(frame, "More").click(); await frame.getByRole("menuitem", { name }).click(); };
    await check("FULL: check starts the real engine", async () => {
      await menuRow("Check that it starts");
      await frame.getByRole("status").filter({ hasText: "Chromium started fine." }).waitFor({ timeout: 120000 });
      assert.equal(await frame.getByRole("alert").count(), 0);
      const r = await api("POST", `/api/v1/engines/${ID}/check`);
      assert.equal(r.json.ok, true, JSON.stringify(r.json)); // the host really launched Chrome for Testing
      assert.match(String(r.json.product ?? ""), /Chrome/);
    });
    await check("FULL: Open Browser asks the shell to open dev.mini.browser", async () => {
      await button(frame, "Open browser").click();
      await page.waitForTimeout(500);
      assert.deepEqual({ app: behaviour.openViews.at(-1).app, view: behaviour.openViews.at(-1).view }, { app: "dev.mini.browser", view: "main" });
    });
    await check("FULL: remove asks first, Keep leaves the engine, Remove frees the disk", async () => {
      await menuRow("Remove Chromium…");
      await frame.getByRole("alert").filter({ hasText: "Remove Chromium?" }).waitFor({ timeout: 5000 });
      await button(frame, "Keep").click();
      await button(frame, "Open browser").waitFor({ timeout: 5000 });
      assert.equal(await frame.getByRole("alert").count(), 0);
      assert.equal((await engineState()).downloaded, true);
      await menuRow("Remove Chromium…");
      await button(frame, "Remove").click();
      await button(frame, /^Download Chromium · \d+ MB$/).waitFor({ timeout: 30000 });
      assert.equal((await engineState()).downloaded, false);
    });
  }
} finally {
  for (const s of stops) s();
  await line.close(); // a download still waiting for it would keep the host from quitting
  await t.close();
}
// The aborted/500 responses injected above are logged by Chrome as failed loads; they are expected, anything else is not.
const expected = /(engines|Failed to load resource)|engine list exploded|net::ERR_FAILED|status of 500/;
done(t.errors.filter((e) => !expected.test(e)));
