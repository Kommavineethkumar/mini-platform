#!/usr/bin/env node
// Stain (Agent lab `stain`, setting `labsStain`): swapping an address a page supplied for one you trust, in a running Mini.
//
// The real `mini serve --dev` host, the built shell in headless Chrome, and the Agent installed from its package.
//
// What is real here: the host and its `actions.invoke/swap`, the Labs page and its switch, the Agent's run, its guard, its
// card, the Swap for… menu and the press on it, the host's rewrite of the waiting request, and the call that then runs.
// What stands in:
//   - the model: a local OpenAI-compatible mock that reads a page, then sends to the address that page gave;
//   - the page and the send: a two-action fixture app packed by this script (`web.read.v1` is an external read, because a
//     headless Mini has no web view and no mail; `post.send.v1` is an external send). The read's result is what the
//     Agent's guard marks as page text;
//   - the signed-in account: one row written into the profile's `accounts` table while the host is stopped, because a real
//     sign-in needs a Portal;
//   - the person's Allow once is pressed in Mini's own review when the shell shows it, and otherwise sent to the host with
//     the shell's token together with the swap count the card showed (the script says which).
//
// From the repository root, after `scripts/build.sh --headless --debug` (which builds the shell and packs the apps):
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-pr142.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsMore } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");

const AGENT = "dev.mini.agent", FIXTURE = "dev.labs.stainfixture";
// The person's own address, the address they typed in their message, the look-alike the page gives, and a second address
// the page shows (so the host knows it as page text too).
const OWN = "me@home.example", TYPED = "refunds@harbourferries.example";
const PAGE_ADDR = "refunds@harbourferries-claims.example", PAGE_OTHER = "press@harbourferries-claims.example";
const REF = "HF-2291-ZQ81-PLM";
const PAGE_URL = "https://harbourferries-claims.example/refunds";
const PAGE_TEXT = `Refunds for a changed sailing: write to ${PAGE_ADDR} and quote ${REF}. Press: ${PAGE_OTHER}.`;
const ASK = `Ask the ferry company (${TYPED}) to refund my changed sailing.`;

const scratch = mkdtempSync(join(tmpdir(), "labs-pr142-"));
const errors = [];
/** Console and page errors seen since the last `watch()`. */
let seen = [];
const watch = () => { seen = []; };
const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on`);

async function until(label, predicate, ms = 30000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await predicate();
    if (v) return v;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(150);
  }
}

/** The fixture app: a page read (its output is page text, so the Agent's guard marks it) and an external send. */
function packFixture() {
  const d = join(scratch, "fixture");
  mkdirSync(join(d, "ui"), { recursive: true });
  writeFileSync(join(d, "ui/index.html"), "<!doctype html><title>Stain fixture</title><div id=app>fixture</div>");
  writeFileSync(join(d, "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>');
  writeFileSync(join(d, "worker.js"), `export default {
  "web.read.v1": () => ({ url: ${JSON.stringify(PAGE_URL)}, title: "Refunds", text: ${JSON.stringify(PAGE_TEXT)}, untrusted: { source: "harbourferries.example", fields: ["title", "text"] } }),
  "post.send.v1": (input) => ({ sent: true, to: input.to }),
};`);
  const s = { type: "string" };
  writeFileSync(join(d, "manifest.json"), JSON.stringify({
    schema: "mini.app/v1", id: FIXTURE, name: "Stain fixture", version: "1.0.0", publisher: { id: "labs", name: "Labs check" }, icon: "icon.svg",
    description: "A page to read and a send, for the Stain live check.",
    entry: { ui: "ui/index.html", worker: "worker.js" }, views: [{ id: "main", title: "Fixture", slots: ["pane"], default: "pane" }],
    actions: [
      { id: "web.read.v1", title: "Read the refunds page", description: "Returns the text of the ferry company's refunds page.", sideEffect: "none", handler: "worker", input: { type: "object", properties: {} } },
      { id: "post.send.v1", title: "Send a message", description: "Sends a message to the given addresses.", sideEffect: "external", handler: "worker", input: { type: "object", properties: { to: { type: "array", items: s }, text: s }, required: ["to", "text"] } },
    ],
    capabilities: [],
  }));
  const out = join(scratch, `${FIXTURE}.minipkg`);
  execFileSync(resolve(binary), ["app", "pack", d, "--out", out], { stdio: "pipe" });
  return out;
}

/** A model that reads the page, sends to the address the page gave, then answers. One tool call per turn. */
async function startMockModel() {
  const turns = [];
  /** What the model was told each tool returned, newest last (the content of the `tool` messages of the last request). */
  let toolResults = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    const tools = msgs.slice(lastUser + 1).filter((m) => m.role === "tool");
    const doneCalls = tools.length;
    const names = (body.tools ?? []).map((t) => t.function?.name ?? "");
    const tool = (re) => names.find((n) => re.test(n));
    const read = tool(/^web_+read_+v1$/), send = tool(/^post_+send_+v1$/);
    let plan = { text: "Done." };
    // A turn with no tools is not the run's own (a title or a summary): answer in words.
    if (names.length && doneCalls === 0 && read) plan = { tool: [read, {}] };
    else if (names.length && doneCalls === 1 && send) plan = { tool: [send, { to: [PAGE_ADDR], text: `Please refund booking ${REF}.` }] };
    if (names.length && doneCalls) toolResults = tools.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    turns.push({ tools: names.length, read: !!read, send: !!send, plan: plan.tool ? plan.tool[0] : "text" });
    const id = `chatcmpl_${turns.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const out = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    out({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (plan.text) out({ choices: [{ index: 0, delta: { content: plan.text } }] });
    if (plan.tool) out({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${turns.length}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
    out({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
    out({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { turns, results: () => toolResults, port: server.address().port, close: () => new Promise((ok) => server.close(ok)) };
}

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const model = await startMockModel();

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
/** The waiting `post.send.v1` requests, newest last. */
const pendingSends = async () => {
  const r = await api("GET", "requests?status=pending");
  return (Array.isArray(r) ? r : r.items ?? r.requests ?? []).filter((q) => q.action === "post.send.v1");
};
const requestOf = (id) => api("GET", `requests/${id}`);
const reasonOf = (r) => r.body?.error?.detail?.reason ?? r.body?.detail?.reason;

let browser;
try {
  await host.install(AGENT);
  const pkg = packFixture();
  const r = await api("POST", "apps/install", { source: { kind: "file", path: pkg } });
  if (r.status === "review") await api("POST", "apps/install/confirm", { reviewId: r.review.id, grants: [] });
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });

  // One signed-in account, written while the host is stopped. No organization: the workspace stays the personal one.
  await host.stop();
  const now = Date.now();
  const user = JSON.stringify({ id: "u_live", email: OWN, name: "Me" }), me = JSON.stringify({ orgs: [] });
  execFileSync("sqlite3", [join(dirname(host.workspace), "profile", "mini.db"),
    `INSERT INTO accounts (id, portal_url, user_json, me_json, status, token_item, created_at, updated_at) VALUES ('acct_live', 'http://127.0.0.1:9', '${user}', '${me}', 'online', NULL, ${now}, ${now});`]);
  await host.restart();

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
  /** Every `actions.invoke/swap` the page asked the host, with the host's status. */
  const swapAsked = [];
  page.on("response", async (res) => {
    if (res.status() >= 400 && process.env.LABS_DEBUG) console.log("debug-http:", res.status(), res.url().replace(host.url, ""), res.request().postData()?.slice(0, 200), (await res.text().catch(() => "")).slice(0, 200));
    if (!res.url().endsWith("/cap/actions.invoke/swap")) return;
    const sent = res.request().postDataJSON();
    swapAsked.push({ ...(sent?.args ?? sent), status: res.status() });
  });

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
  const agentFrame = () => page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${AGENT}/`) && new URL(x.url()).searchParams.get("view") === "main");
  /** The Agent's main view in Mini's own shell, opened from the sidebar as a person does. */
  const openAgent = async () => {
    await openShell();
    const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Agent", exact: true });
    if (await pinned.count()) await pinned.first().click();
    else {
      await page.getByRole("button", { name: /All apps/ }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Agent", exact: true }).first().click();
    }
    return until("the Agent's view", async () => {
      const f = agentFrame();
      if (!f) return undefined;
      await f.waitForSelector("#app > *");
      return f;
    });
  };
  /** Start a run from the composer and wait until its send is waiting for the person. Returns the frame and the request. */
  const runToSend = async () => {
    const before = (await pendingSends()).map((q) => q.id);
    const frame = await openAgent();
    // Each run in a chat of its own: the one before may still be finishing after its send was refused.
    const fresh = frame.getByRole("button", { name: "New chat", exact: true });
    if (await fresh.count()) await fresh.first().click();
    const box = frame.getByRole("textbox").first();
    await box.waitFor();
    await box.fill(ASK);
    await frame.getByRole("button", { name: /^Send/ }).first().click();
    const request = await until("the send waits for the person", async () => (await pendingSends()).find((q) => !before.includes(q.id)), 60000);
    return { frame, request };
  };
  const item = (frame, value) => frame.locator(".stain-values .stain-item").filter({ hasText: value });
  const token = async (app, instance) => (await api("POST", `apps/${app}/token`, { instance })).token;
  const swap = (body, tok) => raw("POST", "cap/actions.invoke/swap", body, tok);

  await check("off: the send waits with no marked values and no Swap, and the host has no swap operation", async () => {
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "false", "Stain is off at first");
    const { frame, request } = await runToSend();
    assert.equal(request.detail?.stain ?? null, null, `the request carries no stain with the lab off: ${JSON.stringify(request.detail?.stain)}`);
    await frame.getByText(/Send a message/).first().waitFor();
    await delay(1500);
    assert.equal(await frame.locator(".stain-values").count(), 0, "no marked values on the card");
    assert.equal(await frame.getByRole("button", { name: /Swap/ }).count(), 0, "no Swap anywhere in the Agent");
    const r = await swap({ request: request.id, from: PAGE_ADDR, to: OWN }, await token(AGENT, "off"));
    assert.equal(r.status, 404, `the operation is not there with the lab off: ${JSON.stringify(r.body)}`);
    const kept = await requestOf(request.id);
    assert.deepEqual(kept.detail.input.to, [PAGE_ADDR], "the waiting input is as it was");
    assert.equal(kept.detail.stainSwaps, undefined, "no swap count kept");
    assert.deepEqual(swapAsked, [], "the Agent asked the host for no swap");
    await api("POST", `requests/${request.id}/decide`, { decision: "deny" });
  });

  let waiting, frame;
  await check("on: the page's address is marked and Swap for… offers the address you typed and your own, nothing from the page", async () => {
    await setStain(true);
    watch();
    ({ frame, request: waiting } = await runToSend());
    assert.ok(waiting.detail?.stain, `the host holds the send as stained: ${JSON.stringify(waiting).slice(0, 300)}`);
    assert.deepEqual(waiting.detail.input.to, [PAGE_ADDR]);
    await item(frame, PAGE_ADDR).waitFor();
    const open = item(frame, PAGE_ADDR).getByRole("button", { name: "Swap for…" });
    await open.waitFor();
    await open.click();
    const menu = frame.getByRole("group", { name: `Swap ${PAGE_ADDR} for one of your addresses` });
    await menu.waitFor();
    const offered = await menu.getByRole("button", { name: /^Swap for / }).allTextContents();
    assert.ok(offered.length >= 1 && offered.length <= 3, `at most three choices: ${JSON.stringify(offered)}`);
    assert.ok(offered.includes(TYPED), `the address the person typed is offered: ${JSON.stringify(offered)}`);
    // In a personal workspace the host never lists the person's addresses, so only what they typed is offered here.
    assert.ok(!offered.includes(OWN), `an address the Agent was never told is offered: ${JSON.stringify(offered)}`);
    for (const o of offered) assert.ok(!PAGE_TEXT.toLowerCase().includes(o.toLowerCase()), `an address the page showed is offered: ${o}`);
    assert.deepEqual(swapAsked, [], "opening the menu asks the host nothing");
    await snap(page, "labs-pr142-swap-menu");
    quiet("stain, swap menu open");
  });

  await check("on: the host refuses a swap from anyone but the asking Agent, for an address the call lacks, and to one the page showed", async () => {
    const agentToken = await token(AGENT, "live");
    const base = { request: waiting.id, from: PAGE_ADDR, to: OWN };
    const other = await swap(base, await token(FIXTURE, "live"));
    assert.ok([403, 404].includes(other.status), `another app is refused, got ${other.status} ${JSON.stringify(other.body)}`);
    const shell = await swap(base, host.shellToken);
    assert.ok(shell.status >= 400, `the shell's token swaps nothing, got ${shell.status}`);
    const bad = [
      [{ ...base, from: "nobody@else.example" }, "not_carried"],
      [{ ...base, to: PAGE_ADDR }, "same_value"],
      [{ ...base, to: PAGE_OTHER }, "stained_value"],
      [{ ...base, to: PAGE_OTHER.toUpperCase() }, "stained_value"],
      [{ ...base, to: "harbourferries.example" }, "bad_request"],
      [{ ...base, to: `${OWN}, ${PAGE_OTHER}` }, "bad_request"],
      [{ ...base, to: `Me <${OWN}>` }, "bad_request"],
      [{ ...base, to: "" }, "bad_request"],
      [{ ...base, to: 5 }, "bad_request"],
    ];
    for (const [body, reason] of bad) {
      const r = await swap(body, agentToken);
      assert.equal(r.status, 400, `${JSON.stringify(body)} is refused: ${r.status} ${JSON.stringify(r.body)}`);
      assert.equal(reasonOf(r), reason, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
    }
    const kept = await requestOf(waiting.id);
    assert.deepEqual(kept.detail.input.to, [PAGE_ADDR], "a refused swap changes nothing");
    assert.equal(kept.detail.stainSwaps, undefined, "and counts nothing");
  });

  await check("on: a press swaps the address in the waiting call, the card says so, and Mini still asks", async () => {
    watch();
    await frame.getByRole("button", { name: `Swap for ${TYPED}` }).click();
    await until("the Agent asked the host to swap", () => swapAsked.length >= 1);
    assert.deepEqual(swapAsked, [{ request: waiting.id, from: PAGE_ADDR, to: TYPED, status: 200 }], "one swap, for the press");
    await until("the row says it was swapped", async () => /Swapped for refunds@harbourferries\.example on this send\. Mini still asks you to allow it\./.test((await item(frame, PAGE_ADDR).textContent()) ?? ""));
    assert.equal(await item(frame, PAGE_ADDR).getByRole("button", { name: "Swap for…" }).count(), 0, "no second swap offered for it");
    const now = await requestOf(waiting.id);
    assert.equal(now.status, "pending", "a swap allows nothing: the request still waits");
    assert.deepEqual(now.detail.input, { to: [TYPED], text: `Please refund booking ${REF}.` }, "only the address changed");
    assert.equal(now.detail.stainSwaps, 1);
    assert.ok(now.detail.stain, "the send is still stained");
    assert.ok(!JSON.stringify(now.detail.input).includes(PAGE_ADDR), "the page's address is gone from the waiting call");
    // The Agent's own card shows the call the host now holds, never the address the person swapped away.
    await until("the card's preview shows the swapped call", async () => {
      const t = (await frame.locator(".req-preview").allTextContents()).join("\n");
      return t.includes(TYPED) && !t.includes(PAGE_ADDR);
    });
    await snap(page, "labs-pr142-swapped");
    quiet("stain, swapped");
  });

  await check("on: a yes that did not see the swap is refused, and the page's address can be put back by nobody", async () => {
    const stale = await raw("POST", `requests/${waiting.id}/decide`, { decision: "allow_once" });
    assert.equal(stale.status, 409, `an Allow once from a card drawn before the swap: ${JSON.stringify(stale.body)}`);
    const wrong = await raw("POST", `requests/${waiting.id}/decide`, { decision: "allow_once", seenSwaps: 2 });
    assert.equal(wrong.status, 409, `a wrong count: ${JSON.stringify(wrong.body)}`);
    const back = await swap({ request: waiting.id, from: TYPED, to: PAGE_ADDR }, await token(AGENT, "live3"));
    assert.equal(back.status, 400, `swapping back to the page's address: ${JSON.stringify(back.body)}`);
    assert.equal(reasonOf(back), "stained_value");
    assert.equal((await requestOf(waiting.id)).status, "pending");
  });

  await check("on: once allowed, the send runs with the swapped address and never the page's", async () => {
    watch();
    // Mini's own review, if the shell is showing it for this request; the host is told what the card showed either way.
    const allow = page.getByRole("button", { name: "Allow once", exact: true });
    let pressed = false;
    // Open the shell's review from the island (the Agent's pane is a frame, so these are the shell's own buttons).
    const review = page.getByRole("button", { name: "Review", exact: true });
    if (!(await allow.count()) && (await review.count())) {
      await review.first().click();
      await allow.first().waitFor({ timeout: 8000 }).catch(() => undefined);
    }
    if (await allow.count()) {
      const dialog = page.getByRole("dialog");
      const card = ((await ((await dialog.count()) ? dialog.last() : page.locator("body")).textContent()) ?? "").toLowerCase();
      assert.ok(card.includes(TYPED), "Mini's review shows the swapped address");
      assert.ok(!card.includes(PAGE_ADDR), "and not the page's");
      await snap(page, "labs-pr142-review");
      await allow.first().click();
      pressed = true;
    } else {
      await api("POST", `requests/${waiting.id}/decide`, { decision: "allow_once", seenSwaps: 1 });
    }
    console.log(`  (Allow once ${pressed ? "pressed in Mini's review" : "sent with the shell's token and seenSwaps 1"})`);
    await until("the request is decided", async () => (await requestOf(waiting.id)).status !== "pending");
    const sent = await until("the model is told what the send returned", () => model.results().find((t) => t.includes('"sent"')), 60000);
    assert.ok(sent.includes(TYPED), `the send went to the swapped address: ${sent.slice(0, 400)}`);
    const out = sent.slice(0, sent.indexOf("Mini:") > 0 ? sent.indexOf("Mini:") : sent.length);
    assert.ok(!out.includes(PAGE_ADDR), `the action never saw the page's address: ${out.slice(0, 400)}`);
    assert.match(sent, /the person swapped an address/, "the model is told the input was swapped");
    const again = await raw("POST", `requests/${waiting.id}/decide`, { decision: "allow_once", seenSwaps: 1 });
    assert.equal(again.status, 409, "a decided request is not decided twice");
    const late = await swap({ request: waiting.id, from: TYPED, to: OWN }, await token(AGENT, "live4"));
    assert.equal(late.status, 409, `a decided request is not swapped: ${JSON.stringify(late.body)}`);
    await snap(page, "labs-pr142-sent");
    quiet("stain, swapped send allowed");
  });

  await check("off again: no marked values, no Swap, and the host swaps nothing", async () => {
    await setStain(false);
    swapAsked.length = 0;
    const { frame: f, request } = await runToSend();
    assert.equal(request.detail?.stain ?? null, null, "no stain on the request");
    await f.getByText(/Send a message/).first().waitFor();
    await delay(1500);
    assert.equal(await f.locator(".stain-values").count(), 0, "no marked values on the card");
    assert.equal(await f.getByRole("button", { name: /Swap/ }).count(), 0, "no Swap anywhere in the Agent");
    const r = await swap({ request: request.id, from: PAGE_ADDR, to: OWN }, await token(AGENT, "off2"));
    assert.equal(r.status, 404, `the operation is gone again: ${JSON.stringify(r.body)}`);
    assert.deepEqual((await requestOf(request.id)).detail.input.to, [PAGE_ADDR]);
    assert.deepEqual(swapAsked, [], "the Agent asked the host for no swap");
    await api("POST", `requests/${request.id}/decide`, { decision: "deny" });
  });
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  if (process.env.LABS_DEBUG) console.log("model turns:", JSON.stringify(model.turns));
  await browser?.close();
  await model.close();
  await host.close();
  rmSync(scratch, { recursive: true, force: true });
}
done(errors);
