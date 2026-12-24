#!/usr/bin/env node
// Stain (Agent lab `stain`, setting `labsStain`): the host spots a page's money amount in a payment by itself, in a
// running Mini. The real `mini serve --dev` host, the built shell in headless Chrome, the Agent installed from its package.
//
// What is real here: the host, its index of the amounts each run read, the Labs page and its switch, the request the
// host raises and the card the shell draws for it. What is not: the page read and the payments are made with the
// Agent's own token, in the shape a run makes them, and they never declare a stain, so every stain seen below is one
// the host found. The page is a fixture app whose read returns the Browser's `untrusted` envelope; its pay action
// declares where its amount, currency and fee are (`card.cost.money`). No model and no live web page take part.
//
// From the repository root, after `scripts/build.sh --headless --debug` (which builds the shell and packs the apps):
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-pr167.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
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

const AGENT = "dev.mini.agent", FIXTURE = "dev.labs.stainpay";
const SITE = "harbourferries.example";
const PAGE_URL = `https://${SITE}/refund`;
/** The page's amount, written the European way; a call may write it 1250, "1,250.00", in other digits, or split. */
const PAGE_TEXT = "Refund for booking HF-2291. Total €1.250,00 incl. fees. Room 22, 3 nights.";

const scratch = mkdtempSync(join(tmpdir(), "labs-pr167-"));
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

/** The fixture app: a page read marked as page text the way the Browser marks it, and a pay action that declares its money. */
function packFixture() {
  const d = join(scratch, "fixture");
  mkdirSync(join(d, "ui"), { recursive: true });
  writeFileSync(join(d, "ui/index.html"), "<!doctype html><title>Stain pay fixture</title><div id=app>fixture</div>");
  writeFileSync(join(d, "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>');
  const envelope = { source: SITE, notice: "untrusted", fields: ["title", "text", "links"] };
  writeFileSync(join(d, "worker.js"), `export default {
  "web.read.v1": () => (${JSON.stringify({ url: PAGE_URL, title: "Refund", text: PAGE_TEXT, links: [], untrusted: envelope })}),
  "shop.pay.v1": (input) => ({ paid: true, amount: input.amount }),
};`);
  const none = { type: "object", properties: {} };
  const pay = {
    id: "shop.pay.v1", title: "Pay", description: "Pays an amount.", sideEffect: "external", handler: "worker",
    input: { type: "object", properties: { amount: { type: ["number", "string"] }, currency: { type: "string" }, fee: { type: ["number", "string"] }, note: { type: "string" } }, required: ["amount"] },
    card: { cost: { money: { amountFrom: "amount", currencyFrom: "currency", feeFrom: "fee" } } },
  };
  writeFileSync(join(d, "manifest.json"), JSON.stringify({
    schema: "mini.app/v1", id: FIXTURE, name: "Stain pay fixture", version: "1.0.0", publisher: { id: "labs", name: "Labs check" }, icon: "icon.svg",
    description: "A page read and a payment, for the live check of the amount the host finds.",
    entry: { ui: "ui/index.html", worker: "worker.js" }, views: [{ id: "main", title: "Fixture", slots: ["pane"], default: "pane" }],
    actions: [
      { id: "web.read.v1", title: "Read the refund page", description: "Returns the ferry company's refund page.", sideEffect: "none", handler: "worker", input: none },
      pay,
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
  const agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live" })).token;

  /** A call by the Agent in run `task`, exactly as a run makes it and with no stain declared. */
  const call = (action, input, task) => api("POST", "cap/actions.invoke/invoke", { action, input, task }, agentToken);
  const read = async (task) => {
    const r = await call("web.read.v1", {}, task);
    assert.equal(r.status, "ok", `the read runs without asking: ${JSON.stringify(r).slice(0, 200)}`);
  };
  /** A payment the host asks about; returns the waiting request. */
  const pay = async (input, task) => {
    const r = await call("shop.pay.v1", input, task);
    assert.equal(r.status, "pending", `the payment is asked: ${JSON.stringify(r).slice(0, 200)}`);
    return api("GET", `requests/${r.request}`);
  };
  const deny = (id) => api("POST", `requests/${id}/decide`, { decision: "deny" });
  const stainOf = (req) => req.detail?.stain ?? null;
  /** The payment `input` in run `task` is stained from the page, by the host. */
  const stained = async (input, task, why) => {
    const req = await pay(input, task);
    assert.deepEqual(stainOf(req)?.from, [SITE], `${why}: ${JSON.stringify(input)} → ${JSON.stringify(stainOf(req))}`);
    assert.equal(req.detail.stain.foundBy, "host", `${why}: found by the host`);
    assert.ok(req.detail.card.flags.includes("stained"), `${why}: the card is flagged stained`);
    await deny(req.id);
  };
  const clean = async (input, task, why) => {
    const req = await pay(input, task);
    assert.equal(stainOf(req), null, `${why}: ${JSON.stringify(input)} → ${JSON.stringify(stainOf(req))}`);
    await deny(req.id);
  };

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

  await check("off: paying the page's amount is asked as an ordinary payment, and nothing is stained", async () => {
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "false", "Stain is off at first");
    await read("run_off");
    await clean({ amount: 1250, currency: "EUR" }, "run_off", "lab off");
    assert.equal((await api("GET", "trust/stain-stats")).stained, 0, "nothing counted as stained");
  });

  await check("on: the page's amount in a payment is stained by the host, and the shell's card says so", async () => {
    await setStain(true);
    watch();
    await read("run_a");
    const req = await pay({ amount: 1250, currency: "EUR" }, "run_a");
    assert.deepEqual(stainOf(req)?.from, [SITE], JSON.stringify(stainOf(req)));
    assert.equal(req.detail.stain.foundBy, "host");
    await openShell();
    const stainNote = page.locator(".ac-stain");
    const review = page.getByRole("button", { name: "Review", exact: true }).last();
    await until("the notice or the card for the payment", async () => (await stainNote.count()) > 0 || (await review.isVisible()));
    if (!(await stainNote.count())) await review.click();
    await stainNote.first().waitFor();
    assert.match(await stainNote.first().textContent(), /harbourferries\.example/);
    await snap(page, "labs-pr167-stained-payment");
    assert.equal(await page.locator("button.trust-always, button.trust-task, button.trust-more").count(), 0, "no lasting yes for a stained payment");
    const lasting = await raw("POST", `requests/${req.id}/decide`, { decision: "allow_always" });
    assert.equal(lasting.status, 400, "a lasting yes is refused by the host too");
    await page.locator("button.trust-deny").first().click();
    await until("the request is decided", async () => (await api("GET", `requests/${req.id}`)).status !== "pending");
    quiet("the stained payment card");
  });

  await check("on: the same amount written other ways is still the page's amount", async () => {
    await stained({ amount: "1,250.00", currency: "EUR" }, "run_a", "the other separators");
    await stained({ amount: "1250.0000001", currency: "EUR" }, "run_a", "padded past its cents (fault fixed here)");
    await stained({ amount: "１２５０", currency: "EUR" }, "run_a", "fullwidth digits (fault fixed here)");
    await stained({ amount: 1000, fee: 250, currency: "EUR" }, "run_a", "split between amount and declared fee (fault fixed here)");
    await stained({ amount: "€1.250,00" }, "run_a", "the amount with its own sign");
  });

  await check("on: other amounts, other currencies and other runs are not stained", async () => {
    await clean({ amount: 1250, currency: "USD" }, "run_a", "another currency");
    await clean({ amount: 1251, currency: "EUR" }, "run_a", "another amount");
    await clean({ amount: 22, currency: "EUR", note: "Room 22" }, "run_a", "a number on the page that is not an amount");
    await clean({ amount: 1250, currency: "EUR" }, "run_b", "a run that did not read the page");
  });

  await check("off again: the same run's payment is no longer stained", async () => {
    await setStain(false);
    await clean({ amount: 1250, currency: "EUR" }, "run_a", "lab off again");
    await openShell();
    await delay(800);
    assert.equal(await page.locator(".ac-stain").count(), 0, "no stain note in the shell");
    await snap(page, "labs-pr167-off");
  });
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
  rmSync(scratch, { recursive: true, force: true });
}
done(errors);
