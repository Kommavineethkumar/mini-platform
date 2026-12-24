#!/usr/bin/env node
// Stain's own health check (Settings > Labs, under Stain) in a running Mini: the real `mini serve --dev` host, the built
// shell in headless Chrome, and the Agent and Browser installed from their packages.
//
// What is real here: the host, its counts, the Labs page, the switch, and the person's Allow once and Don't allow, which
// are pressed in the shell's own review. What is not: the stained calls and the vouches are sent to the host with the
// Agent's own token, in the shape the Agent sends them, instead of by a model run reading a live web page.
//
// From the repository root, after `scripts/build.sh --headless --debug` (which builds the shell and packs the apps):
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-pr115.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsMore } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");

const AGENT = "dev.mini.agent";
const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const errors = [];
/** Console and page errors seen since the last `watch()`. */
let seen = [];
const watch = () => { seen = []; };
const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on`);

async function raw(method, path, body, token = host.shellToken) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function api(method, path, body, token) {
  const r = await raw(method, path, body, token);
  assert.ok(r.status >= 200 && r.status < 300, `${method} ${path} returned ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
}
const stats = () => api("GET", "trust/stain-stats");
const counts = (s) => [s.stained, s.allowed, s.denied, s.vouched];
async function until(label, predicate, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await predicate()) return;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(100);
  }
}

let browser;
try {
  await host.install("dev.mini.browser");
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const note = (kind, text) => {
    // Chrome's own note that a favicon or a source map is missing says nothing about the lab.
    if (/favicon|\.map\b/.test(text)) return;
    seen.push(`${kind}: ${text}`);
    errors.push(`${kind}: ${text}`);
  };
  page.on("console", (m) => { if (m.type() === "error") note("console", m.text()); });
  page.on("pageerror", (e) => note("page", e.message));

  const row = page.locator('[data-setting="lab-stain"]');
  const sw = row.locator('button[role="switch"]');
  const health = page.locator("[data-stain-health]");
  const openShell = async () => { await page.goto(host.url); await page.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  const openLabsPage = async () => {
    await openShell();
    await page.locator('.sb-foot button[aria-label="Settings"]').click();
    await page.getByRole("button", { name: "Labs", exact: true }).first().click();
    await openLabsMore(page);
    await row.waitFor();
  };
  /** The Labs page once its switches have been read from the host. */
  const openLabs = async () => { await openLabsPage(); await row.locator('button[role="switch"]:not([disabled])').waitFor(); };
  const setStain = async (on) => {
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `the switch already reads ${on}`);
    await sw.click();
    await until(`labsStain stored as ${on}`, async () => (await api("GET", `apps/${AGENT}/settings`)).labsStain === on);
    await until(`the switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  };

  let agentToken = "";
  let n = 0;
  /** A call by the Agent that would send text read on another site out of Mini: the host asks, and the request id comes back. */
  async function stainedCall() {
    n += 1;
    const r = await api("POST", "cap/actions.invoke/invoke", {
      action: "browser.navigate.v1",
      input: { url: `https://example.com/?ref=booking-reference-${n}` },
      task: "run_live",
      stain: { from: ["mail.example"], to: "example.com" },
    }, agentToken);
    assert.equal(r.status, "pending", `a stained call is asked: ${JSON.stringify(r)}`);
    return r.request;
  }
  const vouch = (request) => api("POST", "cap/actions.invoke/vouched", { request, vouched: { count: 1, of: 1 } }, agentToken);
  /** The person's answer, pressed in the shell's own review of the waiting request. */
  async function answer(request, allow) {
    // The shell raises a notice for the waiting request. A stained one is only answered from the full card ("Review");
    // a plain one of medium risk can be answered on the notice itself.
    const offer = page.locator(allow ? "button.trust-once" : "button.trust-deny").first();
    const review = page.getByRole("button", { name: "Review", exact: true }).last();
    const inPlace = page.getByRole("button", { name: allow ? "Approve" : "Deny", exact: true }).last();
    await until("the notice for the request", async () => (await offer.isVisible()) || (await review.isVisible()) || (await inPlace.isVisible()));
    if (await inPlace.isVisible()) await inPlace.click();
    else {
      if (!(await offer.isVisible())) await review.click();
      await offer.click();
    }
    await until(`request ${request} decided`, async () => (await api("GET", `requests/${request}`)).status !== "pending");
    // The card for this request closes before the next one is raised, so the next answer is never pressed on this one.
    await until("the answered card to close", async () => (await page.locator("button.trust-once, button.trust-deny").count()) === 0);
  }

  await check("without the Agent: Stain cannot be turned, says what it needs, and shows no health line", async () => {
    await openLabsPage();
    await row.getByText("Needs Agent, which is not installed.").waitFor();
    assert.equal(await sw.isDisabled(), true, "the switch cannot be turned without the Agent");
    assert.equal(await health.count(), 0, "no health line without the Agent");
    await snap(page, "labs-pr115-no-agent");
  });

  await check("Stain off: no health line, and the host has counted nothing", async () => {
    await host.install(AGENT);
    agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live" })).token;
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "false", "Stain is off at first");
    await delay(500);
    assert.equal(await health.count(), 0, "no health line while Stain is off");
    assert.deepEqual(counts(await stats()), [0, 0, 0, 0]);
  });

  await check("only the shell reads the counts", async () => {
    const r = await raw("GET", "trust/stain-stats", undefined, agentToken);
    assert.equal(r.status, 403, `the Agent's token is refused: ${JSON.stringify(r.body)}`);
  });

  await check("Stain on, nothing sent yet: one line that says so, and no warning", async () => {
    watch();
    await setStain(true);
    await health.waitFor();
    assert.equal((await health.textContent()).trim(), "No request has tried to send web text yet.");
    assert.equal(await page.locator("[data-stain-theatre]").count(), 0);
    assert.equal(await health.getAttribute("role"), "note");
    assert.equal(await health.getAttribute("aria-label"), "Stain health");
    await snap(page, "labs-pr115-on-empty");
    quiet("stain, nothing yet");
  });

  await check("a call with no stain is not counted", async () => {
    const r = await api("POST", "cap/actions.invoke/invoke", { action: "browser.navigate.v1", input: { url: "https://example.com/plain" }, task: "run_live" }, agentToken);
    if (r.status === "pending") await answer(r.request, false);
    assert.deepEqual(counts(await stats()), [0, 0, 0, 0]);
  });

  await check("one stained send, denied with no vouch: counted, and no median or warning", async () => {
    watch();
    const id = await stainedCall();
    assert.deepEqual(counts(await stats()), [1, 0, 0, 0], "counted once, when the card is made");
    await answer(id, false);
    const s = await stats();
    assert.deepEqual(counts(s), [1, 0, 1, 0]);
    assert.equal(s.medianVouchMs, null);
    assert.equal(s.theatre, false);
    await openLabs();
    await health.waitFor();
    assert.equal((await health.textContent()).trim(), "Last 30 days: 1 request to send web text, 0 you said were fine.");
    assert.equal(await page.locator("[data-stain-theatre]").count(), 0);
    quiet("stain, one denied send");
  });

  await check("five fast vouches, allowed once each: the line counts them and the calm warning appears", async () => {
    watch();
    for (let i = 0; i < 5; i++) {
      const id = await stainedCall();
      await vouch(id);
      await answer(id, true);
    }
    const s = await stats();
    assert.deepEqual(counts(s), [6, 5, 1, 5]);
    assert.ok(typeof s.medianVouchMs === "number" && s.medianVouchMs < 1000, `the scripted vouches are fast: ${s.medianVouchMs}`);
    assert.equal(s.theatre, true);
    for (const [k, v] of Object.entries(s)) assert.ok(v === null || typeof v === "number" || typeof v === "boolean", `${k} is a count, a duration or a yes/no`);
    await openLabs();
    await health.waitFor();
    assert.equal((await health.locator("div").first().textContent()).trim(), "Last 30 days: 6 requests to send web text, 5 you said were fine. A typical answer took under a second.");
    assert.equal((await page.locator("[data-stain-theatre]").textContent()).trim(), "Your answers are coming fast or often, so the check may have become a habit.");
    // The line belongs to the Stain row and to no other lab.
    assert.equal(await health.count(), 1);
    assert.equal(await row.locator("[data-stain-health]").count() + await row.locator("xpath=following-sibling::*[1][@data-stain-health]").count(), 1, "the line sits with the Stain row");
    await snap(page, "labs-pr115-on-theatre");
    quiet("stain, five vouched sends");
  });

  await check("after a reload the switch is still on and the line is still there", async () => {
    watch();
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "true");
    await health.waitFor();
    assert.match(await health.textContent(), /6 stained sends, 5 vouched for/);
    quiet("stain, after a reload");
  });

  await check("narrow window: the line wraps inside the page", async () => {
    await page.setViewportSize({ width: 420, height: 800 });
    await health.scrollIntoViewIfNeeded();
    const box = await health.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 420, `the line fits a 420px window: ${JSON.stringify(box)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
    await snap(page, "labs-pr115-on-narrow");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("Stain off again: the line is gone, and it comes back with the same counts", async () => {
    await setStain(false);
    await until("the health line to go", async () => (await health.count()) === 0);
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "false");
    await delay(500);
    assert.equal(await health.count(), 0, "no health line while Stain is off, after a reload");
    await snap(page, "labs-pr115-off");
    await setStain(true);
    await health.waitFor();
    assert.match(await health.textContent(), /6 stained sends, 5 vouched for/);
    await setStain(false);
  });
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
