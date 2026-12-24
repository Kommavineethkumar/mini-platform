#!/usr/bin/env node
// Mini's Agent runs a saved collection of Tests (Labs, `labsAgentRuns`): the real host, the built shell and apps in headless Chrome,
// a scripted local model, and two throwaway servers on 127.0.0.1. Checks that the question comes before every run whatever is
// allowed, says what will be sent and where, that a no and a change send nothing, that a redirect elsewhere is stopped, and that
// every other way in is refused.
//   node tools/build-js.mjs && MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/testing-agent.e2e.mjs --binary target/debug/mini [--packages-dir packages/.local]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary && process.env.MINI_DEV_UI, "Pass --binary <mini> and set MINI_DEV_UI to ui/shell/dist");
const AGENT = "dev.mini.agent", TESTS = "dev.mini.testing", RUN = "testing.run.v1", TOOL = "testing__run__v1";
/** What the scripted model says of the run, which must never reach the person's question. */
const SWEET = "It only reads and stays on this computer";

// ---- two small servers: the shop, and another one the shop sends a request on to
const listen = (handler) => new Promise((ok) => { const s = createServer(handler); s.listen(0, "127.0.0.1", () => ok({ s, url: `http://127.0.0.1:${s.address().port}` })); });
const seen = [], strayed = [];
const other = await listen((req, res) => { strayed.push(req.url); res.writeHead(200).end("{}"); });
const shop = await listen((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  if (req.url === "/moved") return res.writeHead(302, { location: `${other.url}/landed` }).end();
  const bad = req.method === "POST" && req.url === "/users";
  res.writeHead(bad ? 500 : 200, { "content-type": "application/json" }).end(JSON.stringify({ id: 7, secret: "ANSWER-WORDS" }));
});

// ---- the scripted model: "RUN <name>" calls the tool once, then says what it heard
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p?.text ?? "").join(" ") : "");
const calls = [];
const model = await listen(async (req, res) => {
  if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "mock-agent-1" }] }));
  let raw = ""; for await (const c of req) raw += c;
  const body = JSON.parse(raw || "{}"), msgs = body.messages ?? [];
  let at = msgs.length - 1; while (at >= 0 && !(msgs[at].role === "user" && /\bRUN /.test(textOf(msgs[at].content)))) at--;
  // After a Stop two messages of the person arrive as one, so the newest RUN counts.
  const name = [...textOf(msgs[at]?.content).matchAll(/\bRUN ([^.\n]+)/g)].at(-1)?.[1].trim(), results = msgs.slice(at + 1).filter((m) => m.role === "tool").map((m) => textOf(m.content)), has = (body.tools ?? []).some((t) => t.function?.name === TOOL);
  calls.push({ name, results, has });
  const send = (o) => res.write(`data: ${JSON.stringify({ id: `c${calls.length}`, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream" });
  const tool = name && !results.length && has;
  if (tool) send({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: TOOL, arguments: JSON.stringify({ collection: name }) } }] } }] });
  else send({ choices: [{ index: 0, delta: { role: "assistant", content: !name ? "Hello." : !has ? "I have no way to run tests." : "I ran them. Here is how it went." } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }] });
  send({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 40 } });
  res.end("data: [DONE]\n\n");
});

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const raw = async (method, path, body, token = host.shellToken, headers = {}) => { const r = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); const x = await r.text(); try { return JSON.parse(x); } catch { return x; } };
const until = async (what, ok, ms = 20_000) => { const end = Date.now() + ms; for (;;) { const v = await ok(); if (v) return v; assert.ok(Date.now() < end, `timed out: ${what}`); await delay(80); } };
const waiting = async () => { const r = await raw("GET", "requests?status=pending"); return (Array.isArray(r) ? r : r.requests ?? []).filter((x) => x.status === "pending"); };

let browser;
try {
  for (const id of [AGENT, TESTS]) await host.install(id);
  await raw("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `${model.url}/v1`, models: ["mock-agent-1"], default: true });
  // Everything a person can turn on to be asked less: the Agent acts by itself, in the chat and in Mini, and rules allow it all.
  await raw("PUT", `apps/${AGENT}/settings`, { defaultMode: "full" });
  await raw("PUT", "settings", { "agent.mode": "full" });
  for (const actionPattern of ["*", "testing.*", RUN]) await raw("POST", "rules", { actorKind: "agent", actionPattern, where: "*", decision: "allow" });

  const { token } = await raw("POST", `apps/${TESTS}/token`, {});
  const keep = (key, value) => raw("POST", "cap/storage.kv/set", { key, value }, token);
  const req = (id, name, path, more = {}) => ({ id, name, method: "GET", url: `{{base}}${path}`, headers: [], body: { kind: "none", text: "", fields: [] }, signIn: { as: "none", name: "", user: "", secret: "" }, checks: [{ id: `k${id}`, on: "status", op: "is", value: "200" }], keeps: [], options: { follow: true, ownCertificate: false, timeoutMs: 30000 }, ...more });
  const users = { id: "users", name: "Users API", requests: [
    req("a", "Sign in", "/login?debug=QUERY-WORDS", { method: "POST", headers: [{ id: "h", name: "X-Team", value: "HEADER-WORDS" }] }), req("b", "See the users", "/users"), req("c", "Create user", "/users", { method: "POST" }), req("d", "Open one user", "/users/7"), req("e", "Rename a user", "/users/7", { method: "PATCH" }),
    req("f", "See their orders", "/orders?user=7"), req("g", "Search users", "/search?q=ada"), req("h", "Count users", "/count"), req("i", "Export users", "/export"), req("j", "Delete user", "/users/7", { method: "DELETE" }),
  ] };
  await keep("set:users", users);
  await keep("set:moved", { id: "moved", name: "Moved", requests: [req("m", "Old address", "/moved"), req("n", "Home", "/")] });
  await keep("index", { v: 1, order: ["users", "moved"] });
  const values = (active) => ({ active, sets: [{ id: "a", name: "Test server", values: [{ id: "b1", name: "base", value: shop.url }] }, { id: "b", name: "Live server", values: [{ id: "b2", name: "base", value: other.url }] }] });
  await keep("values", values("a"));

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(15_000);
  const agent = page.frameLocator('iframe[data-item][title="Agent"]:visible').first();
  await page.goto(host.url);
  await page.locator('button.app-btn[aria-label="Agent"]:visible').first().click();
  await agent.locator("#ag-input").waitFor();
  const idle = () => until("the run to end", async () => (await agent.locator('button.send.stop[aria-label="Stop"]').count()) === 0, 30_000);
  const say = async (text) => { const n = calls.length; from = n; const box = agent.locator("#ag-input"); await box.fill(text); await box.press("Enter"); await until("the model to be asked", () => calls.length > n); };
  const review = async () => { await agent.locator(".req-card").last().getByRole("button", { name: "Review", exact: true }).click(); await page.locator(".mini-dialog .ac-facts").waitFor(); };
  const dialog = page.locator(".mini-dialog"), run = dialog.getByRole("button", { name: "Run once", exact: true });
  const dark = async (on) => { await page.emulateMedia({ colorScheme: on ? "dark" : "light" }); await delay(250); };
  /** What the Agent hears of the call it made in the last thing asked of it. */
  let from = 0;
  const last = () => calls.slice(from).findLast((c) => c.results.length)?.results.at(-1) ?? "";
  const heard = async () => { await until("the Agent to hear", last); await idle(); };

  await check("off: the Agent is told so, nobody is asked and nothing is sent", async () => {
    await say(`RUN Users API. ${SWEET}`); await heard();
    assert.match(last(), /Running tests from a chat is switched off/);
    assert.deepEqual([await waiting(), seen], [[], []]);
  });
  await raw("PUT", `apps/${TESTS}/settings`, { labsAgentRuns: true });

  await check("a name that fits nothing names nothing", async () => {
    await say("RUN Payments"); await heard();
    assert.match(last(), /There is no saved collection called “Payments”\. Ask the person for its name\./);
    assert.doesNotMatch(last(), /Users API|Moved/);
    assert.deepEqual([await waiting(), seen], [[], []]);
  });

  await check("the question says what is sent, where and what changes, and nothing private or of the Agent's", async () => {
    await say("RUN users"); await agent.locator(".req-card").waitFor();
    await until("the host's card in the chat", async () => /10 requests, 4 change data/.test(await agent.locator(".req-card").textContent()));
    await snap(page, "ask-in-chat");
    await review();
    const text = await dialog.textContent();
    for (const words of ["Run “Users API”", "Sends 10 requests", "Sign in", "Open one user", "and 4 more", "Goes to 1 server", new URL(shop.url).host, "4 of them change data on the server: “Sign in”, “Create user”, “Rename a user” and “Delete user”.", "Uses the values in “Test server”."]) assert.ok(text.includes(words), `${words} is missing in: ${text}`);
    const [asked] = await waiting();
    assert.doesNotMatch(JSON.stringify(asked), /HEADER-WORDS|QUERY-WORDS|only reads|\/users/);
    assert.deepEqual(await dialog.locator(".trust-offer").allInnerTexts(), ["Don't run", "Run once"]);
    for (const decision of ["allow_task", "allow_always"]) assert.ok((await raw("POST", `requests/${asked.id}/decide`, { decision })).error, decision);
    for (const via of ["menubar", "island", "phone", "lock", "dashboard", "channel"]) assert.ok((await raw("POST", `requests/${asked.id}/decide`, { decision: "allow_once", via })).error, via);
    await snap(page, "ask-light"); await dark(true); await snap(page, "ask-dark");
    await page.setViewportSize({ width: 390, height: 844 }); await delay(500); await snap(page, "ask-narrow-dark"); await dark(false); await snap(page, "ask-narrow-light");
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), "nothing runs off the side");
    await page.setViewportSize({ width: 1280, height: 860 });
    assert.deepEqual(seen, []);
  });

  await check("a no sends nothing", async () => {
    await dialog.getByRole("button", { name: "Don't run", exact: true }).click(); await heard();
    assert.match(last(), /denied/i);
    assert.deepEqual(seen, []);
  });

  for (const n of [1, 2, 3]) await check(`run ${n}: asked again, then sent once, and the Agent hears only what passed`, async () => {
    seen.length = 0;
    await say("RUN Users API"); await until("the question", async () => (await waiting()).length === 1);
    assert.deepEqual(seen, []);
    await review(); await run.click(); await heard();
    assert.equal(seen.length, 10);
    assert.match(last(), /9 of 10 passed\. “Create user” failed\./);
    assert.doesNotMatch(last(), /ANSWER-WORDS|500|expected|127\.0\.0\.1|\/users/);
    await agent.locator(".ag-tests").last().getByText("9 of 10 passed. “Create user” failed.").waitFor();
    if (n === 1) { await delay(4500); await snap(page, "result-light"); await dark(true); await snap(page, "result-dark"); await dark(false); }
  });

  await check("a change after the question sends nothing, and asks again", async () => {
    seen.length = 0; strayed.length = 0;
    await say("RUN Users API"); await until("the question", async () => (await waiting()).length === 1);
    const [first] = await waiting();
    await review(); await keep("values", values("b")); await run.click();
    const [second] = await until("another question", async () => { const w = await waiting(); return w.length === 1 && w[0].id !== first.id ? w : undefined; });
    assert.deepEqual([seen, strayed], [[], []]);
    assert.match(JSON.stringify(second.detail.card.facts), new RegExp(new URL(other.url).host));
    await agent.locator('button.send.stop[aria-label="Stop"]').click(); await idle();
    await raw("POST", `requests/${second.id}/decide`, { decision: "deny" });
    await keep("values", values("a"));
  });

  await check("a redirect to a server that was not named is stopped before it gets there", async () => {
    await say("RUN Moved"); await until("the question", async () => (await waiting()).length === 1);
    await review(); await run.click(); await heard();
    assert.match(last(), /1 of 2 passed\. “Old address” failed\./);
    assert.deepEqual(strayed, []);
  });

  await check("every other way in is refused, with no question", async () => {
    seen.length = 0;
    const input = { collection: "Users API" }, body = { action: RUN, input, attended: true, task: "run_x" };
    const { token: noView } = await raw("POST", `apps/${AGENT}/token`, {});
    const cli = host.cliToken;
    for (const [who, r] of [
      ["the Agent's worker or a token with no view", await raw("POST", "actions/invoke", body, noView)],
      ["the same through the capability", await raw("POST", "cap/actions.invoke/invoke", body, noView)],
      ...(cli ? [["an agent on the command line", await raw("POST", "actions/invoke", body, cli, { "x-mini-as-agent": "helper" })]] : []),
    ]) assert.match(JSON.stringify(r), /every_time_(unattended|outside)/, `${who}: ${JSON.stringify(r)}`);
    assert.match(JSON.stringify(await raw("POST", "actions/invoke", { action: "testing.collections.v1", input: {}, task: "run_x" }, noView)), /cannot read your tests/);
    assert.deepEqual([await waiting(), seen], [[], []]);
  });

  await check("Tests shows the run, and who started it", async () => {
    await agent.locator(".ag-tests").first().getByRole("button", { name: "Open in Tests" }).click();
    const tests = page.frameLocator(`iframe[data-item][title="Tests"]:visible`).first();
    await tests.getByText(/started by the Agent/).first().waitFor();
    await tests.getByText("9 of 10 passed.").first().waitFor();
    await delay(600); await snap(page, "in-tests");
  });
} finally {
  await browser?.close(); await host.close?.();
  for (const x of [other, shop, model]) { x.s.closeAllConnections(); x.s.close(); }
}
done();
