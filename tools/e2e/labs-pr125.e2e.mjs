#!/usr/bin/env node
// Stain (Agent lab `stain`, setting `labsStain`): washing your own address in a personal workspace, in a running Mini.
// The real `mini serve --dev` host, the built shell in headless Chrome, and the Agent installed from its package.
//
// What is real here: the host and its `actions.invoke/own` answers, the Labs page and its switch, the Agent's run, its
// guard, its card and the Wash press. What stands in:
//   - the model: a local OpenAI-compatible mock that reads a page, then sends what it read;
//   - the page and the send: a two-action fixture app packed by this script (`web.read.v1` returns page text,
//     `post.send.v1` is an external send), because a headless Mini has no web view and no mail;
//   - the signed-in account: one row written into the profile's `accounts` table while the host is stopped, because
//     signing in needs a Portal. The host reads it as it reads any signed-in account;
//   - the person's Allow once and Don't allow are sent to the host with the shell's token, not pressed in the review.
//
// From the repository root, after `scripts/build.sh --headless --debug` (which builds the shell and packs the apps):
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-pr125.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsTab, pressApp } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");

const AGENT = "dev.mini.agent", FIXTURE = "dev.labs.stainfixture";
const OWN = "me@home.example", OTHER = "stranger@else.example", REF = "HF-2291-ZQ81-PLM";
const PAGE_URL = "https://harbourferries.example/refunds";
const PAGE_TEXT = `Refunds for a changed sailing: write to ${OWN} or to ${OTHER} and quote ${REF} in the message.`;

const scratch = mkdtempSync(join(tmpdir(), "labs-pr125-"));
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
  "web.read.v1": () => ({ url: ${JSON.stringify(PAGE_URL)}, title: "Refunds", text: ${JSON.stringify(PAGE_TEXT)} }),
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

/** A model that reads the page, sends what it read to both addresses, then answers. One tool call per turn. */
async function startMockModel() {
  const turns = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    const doneCalls = msgs.slice(lastUser + 1).filter((m) => m.role === "tool").length;
    const names = (body.tools ?? []).map((t) => t.function?.name ?? "");
    const tool = (re) => names.find((n) => re.test(n));
    const read = tool(/^web_+read_+v1$/), send = tool(/^post_+send_+v1$/);
    let plan = { text: "Done." };
    // A turn with no tools is not the run's own (a title or a summary): answer in words.
    if (names.length && doneCalls === 0 && read) plan = { tool: [read, {}] };
    else if (names.length && doneCalls === 1 && send) plan = { tool: [send, { to: [OWN, OTHER], text: `Please refund booking ${REF}.` }] };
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
  return { turns, port: server.address().port, close: () => new Promise((ok) => server.close(ok)) };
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
  const db = new DatabaseSync(join(dirname(host.workspace), "profile", "mini.db"));
  db.prepare("INSERT INTO accounts (id, portal_url, user_json, me_json, status, token_item, created_at, updated_at) VALUES ('acct_live', 'http://127.0.0.1:9', ?, ?, 'online', NULL, ?, ?)").run(user, me, now, now);
  db.close();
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
  // The Agent asks for its messages from a phone, which this profile has no service for.
  page.on("console", (m) => { if (m.type() === "error" && !(/\b502\b/.test(m.text()) && m.location().url.endsWith("/api/v1/messages/me"))) note("console", m.text()); });
  page.on("pageerror", (e) => note("page", e.message));
  /** Every `actions.invoke/own` the page asked the host, with the host's answer. */
  const ownAsked = [];
  page.on("response", async (res) => {
    if (res.status() >= 400 && process.env.LABS_DEBUG) console.log("debug-http:", res.status(), res.url().replace(host.url, ""), res.request().postData()?.slice(0, 200), (await res.text().catch(() => "")).slice(0, 200));
    if (!res.url().endsWith("/cap/actions.invoke/own")) return;
    const body = await res.json().catch(() => null);
    ownAsked.push({ value: res.request().postDataJSON()?.args?.value ?? res.request().postDataJSON()?.value, status: res.status(), own: body?.own });
  });

  const row = page.locator('[data-setting="lab-stain"]');
  const sw = row.locator('button[role="switch"]');
  const openShell = async () => { await page.goto(host.url); await page.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  const openLabs = async () => {
    await openShell();
    await openLabsTab(page);
    await row.locator('button[role="switch"]:not([disabled])').waitFor();
  };
  const setStain = async (on) => {
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `the switch already reads ${on}`);
    await sw.click();
    await until(`labsStain stored as ${on}`, async () => (await api("GET", `apps/${AGENT}/settings`)).labsStain === on);
    await until(`the switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  };
  /** The Agent's main view in Mini's own shell, opened from the sidebar as a person does. */
  const openAgent = async () => {
    await openShell();
    await pressApp(page, "Agent");
    return until("the Agent's view", async () => {
      const f = page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${AGENT}/`) && new URL(x.url()).searchParams.get("view") === "main");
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
    await box.fill("Ask the ferry company to refund my changed sailing.");
    await frame.getByRole("button", { name: /^Send/ }).first().click();
    const request = await until("the send waits for the person", async () => (await pendingSends()).find((q) => !before.includes(q.id)), 60000);
    return { frame, request };
  };
  const agentFrame = () => page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${AGENT}/`) && new URL(x.url()).searchParams.get("view") === "main");
  const item = (frame, value) => frame.locator(".stain-values .stain-item").filter({ hasText: value });

  await check("off: the run's send waits with no marked values, and the host is never asked whose address it is", async () => {
    await openLabs();
    assert.equal(await sw.getAttribute("aria-checked"), "false", "Stain is off at first");
    const { frame, request } = await runToSend();
    assert.equal(request.detail?.stain ?? null, null, `the request carries no stain with the lab off: ${JSON.stringify(request.detail?.stain)}`);
    await frame.getByText(/Send a message/).first().waitFor();
    await delay(1500);
    assert.equal(await frame.locator(".stain-values").count(), 0, "no marked values on the card");
    assert.deepEqual(ownAsked, [], "nothing asked of actions.invoke/own");
    await api("POST", `requests/${request.id}/decide`, { decision: "deny" });
  });

  let waiting;
  await check("on, personal workspace: the card offers Wash for your own address and not for a stranger's", async () => {
    await setStain(true);
    watch();
    const { frame, request } = await runToSend();
    waiting = request;
    assert.ok(request.detail?.stain, `the host holds the send as stained: ${JSON.stringify(request).slice(0, 300)}`);
    await item(frame, OWN).waitFor();
    await item(frame, OTHER).waitFor();
    const wash = frame.getByRole("button", { name: `Wash ${OWN}` });
    await wash.waitFor();
    assert.match((await item(frame, OWN).textContent()) ?? "", /your own address/, "the row says why it can be washed");
    assert.equal(await frame.getByRole("button", { name: `Wash ${OTHER}` }).count(), 0, "no Wash for the stranger's address");
    await until("both addresses asked of the host", () => ownAsked.length >= 2);
    assert.deepEqual(ownAsked.map((a) => [a.value, a.status, a.own]).sort(), [[OWN, 200, true], [OTHER, 200, false]].sort(), "asked once per address the call carries");
    await snap(page, "labs-pr125-own-washable");
    quiet("stain, own address washable");
  });

  await check("on: the host answers only the asking Agent, only for what the waiting call carries", async () => {
    const agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live" })).token;
    const fixtureToken = (await api("POST", `apps/${FIXTURE}/token`, { instance: "live" })).token;
    const own = (value, token = agentToken, request = waiting.id) => raw("POST", "cap/actions.invoke/own", { request, value }, token);
    assert.deepEqual((await own(OWN)).body, { own: true });
    assert.deepEqual((await own(` ${OWN.toUpperCase()} `)).body, { own: true }, "case and spaces around it do not matter");
    assert.deepEqual((await own(OTHER)).body, { own: false });
    assert.deepEqual((await own("someone@home.example")).body, { own: false }, "an address the call does not carry");
    assert.deepEqual((await own("me+x@home.example")).body, { own: false }, "plus-addressing is another address");
    assert.equal((await own("home.example")).status, 400, "a domain alone is refused");
    const other = await own(OWN, fixtureToken);
    assert.ok([403, 404].includes(other.status), `another app is refused, got ${other.status} ${JSON.stringify(other.body)}`);
    assert.equal((await own(OWN, host.shellToken)).body?.own, undefined, "the shell's token gets no answer");
  });

  await check("on: Wash marks it washed by you, washes nothing else, and the request still waits", async () => {
    watch();
    const frame = agentFrame();
    await frame.getByRole("button", { name: `Wash ${OWN}` }).click();
    await frame.locator(".stain-values .stain-item.washed").filter({ hasText: OWN }).waitFor();
    assert.match((await item(frame, OWN).textContent()) ?? "", /Washed by you: it is your own address\./);
    assert.equal(await frame.locator(".stain-values .stain-item.washed").count(), 1, "only the person's own address was washed");
    await snap(page, "labs-pr125-own-washed");
    assert.ok((await pendingSends()).find((q) => q.id === waiting.id), "a wash allows nothing: the request still waits");
    quiet("stain, own address washed");
  });

  await check("on: once the person decides, the host answers nothing more about that request and the card closes", async () => {
    watch();
    const agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live2" })).token;
    await api("POST", `requests/${waiting.id}/decide`, { decision: "deny" });
    const after = await raw("POST", "cap/actions.invoke/own", { request: waiting.id, value: OWN }, agentToken);
    assert.equal(after.status, 409, `a decided request is refused: ${JSON.stringify(after.body)}`);
    const frame = agentFrame();
    await until("the card closes in the Agent", async () => (await frame.locator(".stain-values").count()) === 0);
    quiet("stain, request decided");
  });

  let second;
  await check("on: after a reload the host is asked again and the address is offered Wash again, never more", async () => {
    watch();
    ({ request: second } = await runToSend());
    await agentFrame().getByRole("button", { name: `Wash ${OWN}` }).click();
    await agentFrame().locator(".stain-values .stain-item.washed").filter({ hasText: OWN }).waitFor();
    ownAsked.length = 0;
    // The app's frame has no storage of its own in Mini's shell (a sandboxed frame), so a press lives for the open view.
    const reopened = await openAgent();
    // The Agent opens on a new chat; the waiting one is the first of its list.
    if (!(await reopened.locator(".stain-values").first().waitFor({ timeout: 3000 }).then(() => true, () => false))) {
      const show = reopened.getByRole("button", { name: "Show chats", exact: true });
      if (await show.isVisible().catch(() => false)) await show.click();
      await reopened.locator(".row button").filter({ hasText: "Ask the ferry company" }).first().click();
    }
    await reopened.getByRole("button", { name: `Wash ${OWN}` }).waitFor();
    assert.equal(await reopened.getByRole("button", { name: `Wash ${OTHER}` }).count(), 0, "still no Wash for the stranger's address");
    assert.deepEqual(ownAsked.map((a) => [a.value, a.own]).sort(), [[OWN, true], [OTHER, false]].sort(), "asked afresh, once per address");
    quiet("stain, reloaded");
  });

  await check("off again: a new run's send carries no marked values and asks the host nothing", async () => {
    await setStain(false);
    ownAsked.length = 0;
    const { frame, request } = await runToSend();
    assert.equal(request.detail?.stain ?? null, null, "no stain on the request");
    await frame.getByText(/Send a message/).first().waitFor();
    await delay(1500);
    assert.equal(await frame.locator(".stain-values").count(), 0, "no marked values on the card");
    assert.deepEqual(ownAsked, [], "nothing asked of actions.invoke/own");
    await api("POST", `requests/${request.id}/decide`, { decision: "deny" });
    if (second) await api("POST", `requests/${second.id}/decide`, { decision: "deny" });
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
