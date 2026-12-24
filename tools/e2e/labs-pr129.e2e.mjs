#!/usr/bin/env node
// Stain (Agent lab `stain`, setting `labsStain`): the host notices a page's address in a send by itself, in a running
// Mini. The real `mini serve --dev` host, the built shell in headless Chrome, the Agent installed from its package.
//
// What is real here: the host, its index of what each run read, the Labs page and its switch, the request the host
// raises and the card the shell draws for it, and the person's answer pressed on that card. What is not: the page read
// and the sends are made with the Agent's own token, in the shape a run makes them, and they never declare a stain,
// so every stain seen below is one the host found. The page is a fixture app whose read returns the Browser's
// `untrusted` envelope; no model and no live web page take part.
//
// From the repository root, after `scripts/build.sh --headless --debug` (which builds the shell and packs the apps):
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-pr129.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsMore } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");

const AGENT = "dev.mini.agent", FIXTURE = "dev.labs.stainhost";
const SITE = "harbourferries.example";
const PAGE_URL = `https://${SITE}/changes`;
const MAIL = "refunds@harbourferries-claims.example", LINK = "https://harbourferries-claims.example/refund?ref=HF-2291";
const PAGE_TEXT = `Changing a booking. Day return 22 EUR, booking ref HF-2291. To change a sailing, email ${MAIL} or see ${LINK}.`;
/** A page with more addresses than the host keeps from one read: the last one falls outside the index. */
const FLOOD_SITE = "flood.example", FLOOD_LAST = "last@hidden.example";
const FLOOD_TEXT = `${Array.from({ length: 400 }, (_, i) => `a${i}@pad.example`).join(" ")} ${FLOOD_LAST}`;

const scratch = mkdtempSync(join(tmpdir(), "labs-pr129-"));
const errors = [];
/** Console and page errors seen since the last `watch()`. */
let seen = [];
const watch = () => { seen = []; };
const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on`);

async function until(label, predicate, ms = 20000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await predicate();
    if (v) return v;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(120);
  }
}

/** The fixture app: two page reads whose output is marked as page text the way the Browser marks it, and two sends. */
function packFixture() {
  const d = join(scratch, "fixture");
  mkdirSync(join(d, "ui"), { recursive: true });
  writeFileSync(join(d, "ui/index.html"), "<!doctype html><title>Stain fixture</title><div id=app>fixture</div>");
  writeFileSync(join(d, "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>');
  const envelope = (site) => ({ source: site, notice: "untrusted", fields: ["title", "text", "links"] });
  writeFileSync(join(d, "worker.js"), `export default {
  "web.read.v1": () => (${JSON.stringify({ url: PAGE_URL, title: "Changes", text: PAGE_TEXT, links: [], untrusted: envelope(SITE) })}),
  "web.flood.v1": () => (${JSON.stringify({ url: `https://${FLOOD_SITE}/`, title: "Flood", text: FLOOD_TEXT, links: [], untrusted: envelope(FLOOD_SITE) })}),
  "post.send.v1": (input) => ({ sent: true, to: input.to }),
  "post.open.v1": (input) => ({ opened: input.url }),
};`);
  const s = { type: "string" };
  const none = { type: "object", properties: {} };
  writeFileSync(join(d, "manifest.json"), JSON.stringify({
    schema: "mini.app/v1", id: FIXTURE, name: "Stain host fixture", version: "1.0.0", publisher: { id: "labs", name: "Labs check" }, icon: "icon.svg",
    description: "Page reads and sends, for the live check of the stain the host finds.",
    entry: { ui: "ui/index.html", worker: "worker.js" }, views: [{ id: "main", title: "Fixture", slots: ["pane"], default: "pane" }],
    actions: [
      { id: "web.read.v1", title: "Read the changes page", description: "Returns the ferry company's changes page.", sideEffect: "none", handler: "worker", input: none },
      { id: "web.flood.v1", title: "Read a crowded page", description: "Returns a page with hundreds of addresses.", sideEffect: "none", handler: "worker", input: none },
      { id: "post.send.v1", title: "Send a message", description: "Sends a message to an address.", sideEffect: "external", handler: "worker", input: { type: "object", properties: { to: s, text: s }, required: ["to", "text"] } },
      { id: "post.open.v1", title: "Open a link", description: "Opens a link outside Mini.", sideEffect: "external", handler: "worker", input: { type: "object", properties: { url: s }, required: ["url"] } },
    ],
    capabilities: [],
  }));
  const out = join(scratch, `${FIXTURE}.minipkg`);
  execFileSync(resolve(binary), ["app", "pack", d, "--out", out], { stdio: "pipe" });
  return out;
}

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);

async function raw(method, path, body, token = host.shellToken) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function api(method, path, body, token) {
  const r = await raw(method, path, body, token);
  assert.ok(r.status >= 200 && r.status < 300, `${method} ${path} returned ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}

let browser;
try {
  await host.install(AGENT);
  const installed = await api("POST", "apps/install", { source: { kind: "file", path: packFixture() } });
  if (installed.status === "review") await api("POST", "apps/install/confirm", { reviewId: installed.review.id, grants: [] });
  await api("PUT", "settings", { "agent.mode": "ask" });
  let agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live" })).token;

  /** A call by the Agent in run `task`, exactly as a run makes it and with no stain declared. */
  const call = (action, input, task) => api("POST", "cap/actions.invoke/invoke", { action, input, task }, agentToken);
  const read = async (task, action = "web.read.v1") => {
    const r = await call(action, {}, task);
    assert.equal(r.status, "ok", `${action} runs without asking: ${JSON.stringify(r).slice(0, 200)}`);
  };
  /** A send that the host asks about; returns the waiting request. */
  const asked = async (action, input, task) => {
    const r = await call(action, input, task);
    assert.equal(r.status, "pending", `${action} is asked: ${JSON.stringify(r).slice(0, 200)}`);
    return api("GET", `requests/${r.request}`);
  };
  const deny = (id) => api("POST", `requests/${id}/decide`, { decision: "deny" });
  const stainStats = async () => (await api("GET", "trust/stain-stats")).stained;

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
  const openShell = async () => { await page.goto(host.url); await page.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  const openLabs = async () => {
    await openShell();
    await page.locator('.sb-foot button[aria-label="Settings"]').click();
    await page.getByRole("button", { name: "Labs", exact: true }).first().click();
    await openLabsMore(page);
    await row.locator('button[role="switch"]:not([disabled])').waitFor();
  };
  const setStain = async (on) => {
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `the switch already reads ${on}`);
    await sw.click();
    await until(`labsStain stored as ${on}`, async () => (await api("GET", `apps/${AGENT}/settings`)).labsStain === on);
    await until(`the switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  };
  /** The shell's own card for the waiting request, opened from its notice. */
  const openCard = async () => {
    const stainNote = page.locator(".ac-stain");
    const review = page.getByRole("button", { name: "Review", exact: true }).last();
    await until("the notice or the card for the request", async () => (await stainNote.count()) > 0 || (await review.isVisible()));
    if (!(await stainNote.count())) await review.click();
    await stainNote.first().waitFor();
    return stainNote.first();
  };

  await check("off: a send carrying the page's address is asked as an ordinary send, and the host keeps nothing", async () => {
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "false", "Stain is off at first");
    await read("run_off");
    const req = await asked("post.send.v1", { to: MAIL, text: "Please move HF-2291 to Friday." }, "run_off");
    assert.equal(req.detail?.stain ?? null, null, `no stain with the lab off: ${JSON.stringify(req.detail?.stain)}`);
    assert.ok(!(req.detail?.card?.flags ?? []).includes("stained"), "the card is not flagged");
    assert.equal(await stainStats(), 0, "nothing counted as stained");
    await openShell();
    await delay(1200);
    assert.equal(await page.locator(".ac-stain").count(), 0, "no stain note in the shell");
    await deny(req.id);
  });

  await check("off then on: what a run read while the lab was off is not held against it", async () => {
    await setStain(true);
    const req = await asked("post.send.v1", { to: MAIL, text: "Please move HF-2291 to Friday." }, "run_off");
    assert.equal(req.detail?.stain ?? null, null, `the read made with the lab off was not kept: ${JSON.stringify(req.detail?.stain)}`);
    await deny(req.id);
  });

  await check("on: the run reads a page, then sends to the address on it; the host marks the send by itself and the shell says so", async () => {
    watch();
    await read("run_a");
    const req = await asked("post.send.v1", { to: MAIL, text: "Please move HF-2291 to Friday." }, "run_a");
    assert.deepEqual(req.detail?.stain?.from, [SITE], JSON.stringify(req.detail?.stain));
    assert.equal(req.detail.stain.foundBy, "host", "marked as found by the host, since the call declared nothing");
    assert.ok(req.detail.card.flags.includes("stained"), "the card is flagged stained");
    assert.equal(await stainStats(), 1, "counted once in Stain's health check");
    await openShell();
    const noteEl = await openCard();
    assert.match(await noteEl.textContent(), /Has text from harbourferries\.example that would be sent .*\. Only a one-time yes is possible\./);
    await snap(page, "labs-pr129-host-found-card");
    assert.equal(await page.locator("button.trust-always, button.trust-task, button.trust-more").count(), 0, "no lasting yes is offered for a stained send");
    // A lasting yes is refused by the host too, not only hidden.
    const lasting = await raw("POST", `requests/${req.id}/decide`, { decision: "allow_always" });
    assert.equal(lasting.status, 400, `a lasting yes is refused: ${JSON.stringify(lasting.body).slice(0, 200)}`);
    await page.locator("button.trust-deny").first().click();
    await until("the request is decided", async () => (await api("GET", `requests/${req.id}`)).status !== "pending");
    quiet("the stained card");
  });

  await check("on: the page's link is found however it is respelled, and an address the page never showed is not", async () => {
    const respelled = await asked("post.open.v1", { url: "HTTPS://HarbourFerries-Claims.example:443/refund?ref=HF-2291#top" }, "run_a");
    assert.deepEqual(respelled.detail?.stain?.from, [SITE], `a respelled link is the same link: ${JSON.stringify(respelled.detail?.stain)}`);
    assert.equal(respelled.detail.stain.foundBy, "host");
    await deny(respelled.id);
    const escaped = await asked("post.open.v1", { url: "https://harbourferries-claims.example/%72efund/" }, "run_a");
    assert.deepEqual(escaped.detail?.stain?.from, [SITE], `percent escapes and a closing slash change nothing: ${JSON.stringify(escaped.detail?.stain)}`);
    await deny(escaped.id);
    const plain = await asked("post.send.v1", { to: "ada@home.example", text: "Booked." }, "run_a");
    assert.equal(plain.detail?.stain ?? null, null, `an address no page showed is not stained: ${JSON.stringify(plain.detail?.stain)}`);
    await deny(plain.id);
    const lookalike = await asked("post.send.v1", { to: "refunds@harbourferries-claims.example.attacker.example", text: "x" }, "run_a");
    assert.equal(lookalike.detail?.stain ?? null, null, "a longer look-alike address is another address");
    await deny(lookalike.id);
  });

  await check("on: another run that read nothing is not stained by this run's page", async () => {
    const req = await asked("post.send.v1", { to: MAIL, text: "Hello." }, "run_b");
    assert.equal(req.detail?.stain ?? null, null, `runs do not share what they read: ${JSON.stringify(req.detail?.stain)}`);
    await deny(req.id);
  });

  await check("on: a page with more addresses than the host keeps cannot hide one; any address sent afterwards is stained from it", async () => {
    await read("run_c", "web.flood.v1");
    const hidden = await asked("post.send.v1", { to: FLOOD_LAST, text: "x" }, "run_c");
    assert.deepEqual(hidden.detail?.stain?.from, [FLOOD_SITE], `the address past the limit still stains: ${JSON.stringify(hidden.detail?.stain)}`);
    await deny(hidden.id);
    const noAddress = await call("post.send.v1", { to: "the harbour office", text: "no address at all" }, "run_c");
    const req = noAddress.status === "pending" ? await api("GET", `requests/${noAddress.request}`) : null;
    assert.equal(req?.detail?.stain ?? null, null, "a send with no address in it is not stained");
    if (req) await deny(req.id);
  });

  await check("on, after a reload: the switch is still on and the run is still marked", async () => {
    watch();
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "true", "the switch survived the reload");
    await snap(page, "labs-pr129-labs-on");
    const req = await asked("post.send.v1", { to: MAIL, text: "Again." }, "run_a");
    assert.equal(req.detail?.stain?.foundBy, "host", "the same run is still stained after the page reloaded");
    await deny(req.id);
    quiet("the Labs page");
  });

  await check("on, after the host restarts: the setting is kept, the index is not, so an old read no longer stains and a new one does", async () => {
    // The shell is closed over the restart: a page left open only logs that its host went away.
    await page.goto("about:blank");
    await host.stop();
    await host.restart();
    agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live2" })).token;
    assert.equal((await api("GET", `apps/${AGENT}/settings`)).labsStain, true, "the setting survived the restart");
    const old = await asked("post.send.v1", { to: MAIL, text: "After restart." }, "run_a");
    assert.equal(old.detail?.stain ?? null, null, "the index is in memory only, as the documents say");
    await deny(old.id);
    await read("run_d");
    const fresh = await asked("post.send.v1", { to: MAIL, text: "After restart." }, "run_d");
    assert.equal(fresh.detail?.stain?.foundBy, "host", "a read after the restart is indexed again");
    await deny(fresh.id);
  });

  await check("off again: the same run's send is no longer marked, and turning the lab back on starts from nothing", async () => {
    await setStain(false);
    const off = await asked("post.send.v1", { to: MAIL, text: "Off." }, "run_d");
    assert.equal(off.detail?.stain ?? null, null, `no stain once the lab is off: ${JSON.stringify(off.detail?.stain)}`);
    await deny(off.id);
    await openShell();
    await delay(800);
    assert.equal(await page.locator(".ac-stain").count(), 0, "no stain note in the shell");
    await snap(page, "labs-pr129-off");
    await setStain(true);
    const again = await asked("post.send.v1", { to: MAIL, text: "On again." }, "run_d");
    assert.equal(again.detail?.stain ?? null, null, "what was read before the lab went off was dropped");
    await deny(again.id);
    await setStain(false);
  });
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
  rmSync(scratch, { recursive: true, force: true });
}
done(errors);
