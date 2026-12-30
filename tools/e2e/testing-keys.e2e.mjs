// Tests (dev.mini.testing) in Mini's own shell on the real host: a key saved in Vault goes out with a request, asked for each key
// and server, and is in nothing that comes back or is stored; an address on the person's own network is asked about once; a
// server's own certificate is offered where it is needed. Not in gate-list.txt: it needs the built shell, the packed apps, a real
// host and openssl:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/testing-keys.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTls } from "node:https";
import { dirname, join } from "node:path";
import { check, done, selfSigned, setup, snap } from "./lib.mjs";

const KEY = "sk_live_E2E_8f7e6d5c4b3a", PASS = "correct-horse-e2e", USER = "ada";
const seen = [];
/** Says back everything it was sent, as a debugging server does. */
const echo = (req, res) => {
  const url = new URL(req.url, "http://x");
  seen.push({ path: req.url, headers: req.headers });
  res.writeHead(200, { "content-type": "application/json", "x-echo": req.headers.authorization ?? req.headers["x-api-key"] ?? "none" });
  res.end(JSON.stringify({ path: url.pathname, address: req.url, authorization: req.headers.authorization ?? null, key: req.headers["x-api-key"] ?? null }, null, 2));
};
const listen = (s, at) => new Promise((ok) => s.listen(0, at, () => ok(s.address().port)));
const api = createServer(echo), port = await listen(api, "0.0.0.0");
const tls = createTls(selfSigned("127.0.0.1"), echo), tlsPort = await listen(tls, "127.0.0.1");
// Not one of the addresses the app lists, so it is asked about like any other on the own network.
const lan = "127.0.0.2";

const t = await setup(), APP = "dev.mini.testing";
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text();
  let v; try { v = JSON.parse(x); } catch { v = x; }
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${x.slice(0, 200)}`);
  return v;
};
await call("POST", "/api/v1/vault/items", { kind: "api_key", name: "Shop test key", provider: "shop", key: KEY });
await call("POST", "/api/v1/vault/items", { kind: "login", name: "Shop login", site: "127.0.0.1", username: USER, password: PASS });
await t.host.install("dev.mini.vault");

const written = [], answers = [];
const watch = (p) => {
  p.on("request", (r) => { if (/\/cap\/storage\.kv\//.test(r.url())) written.push(r.postData() ?? ""); });
  p.on("response", async (r) => { if (/\/cap\/net\.fetch\//.test(r.url())) answers.push(await r.text().catch(() => "")); });
};
const { page, frame } = await t.open(APP, { shell: "Tests", w: 1360, h: 820, onPage: watch });
await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
const button = (f, name, exact = true) => f.getByRole("button", { name, exact });
const field = () => frame.getByLabel("Address, or a curl command");
const pending = async () => (await call("GET", "/api/v1/requests?status=pending")).requests ?? (await call("GET", "/api/v1/requests?status=pending"));
const until = async (what, fn, ms = 12000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 150)); } };
const waiting = () => until("a question", async () => { const l = await pending(); return Array.isArray(l) && l.length ? l : null; });
/** The question comes as a notice with Review; the card is opened from it, as a person does. */
const card = async (name) => { const d = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Don't allow", exact: true }) }).last(); if (!(await d.count())) await page.getByText("Review", { exact: true }).last().click(); await d.waitFor(); if (name) await snap(page, name); };
const say = async (label) => { await card(); await page.getByRole("button", { name: label, exact: true }).last().click(); await until("the question is answered", async () => (await pending()).length === 0); };
/** The lasting yes to a saved key waits behind "More ways to allow". */
const sayAlways = async (name) => {
  await card();
  await page.getByRole("button", { name: "More ways to allow", exact: true }).last().click();
  await page.getByRole("button", { name: "Always allow", exact: true }).last().waitFor();
  if (name) await snap(page, name);
  await say("Always allow");
};
const signIn = async (way, key) => {
  if (!(await frame.getByLabel("Sign in with").count())) await button(frame, /^Sign-in/, false).click();
  await frame.getByLabel("Sign in with").selectOption(way);
  await button(frame, (await button(frame, "Use a key from Vault").count()) ? "Use a key from Vault" : "Change").click();
  if ((await until("the list or a question", async () => ((await pending()).length ? "ask" : (await frame.getByRole("dialog").getByRole("button", { name: new RegExp(`^${key}`) }).count()) ? "list" : null))) === "ask") { await card("keys-list-question"); await say("Allow once"); }
  await frame.getByRole("dialog").getByRole("button", { name: new RegExp(`^${key}`) }).click();
};
const send = () => button(frame, "Send").click();
const status = (s) => frame.locator(".ts-status", { hasText: String(s) }).waitFor();

await check("a key from Vault: the question names the app, the key and the server, and Allow once covers one send", async () => {
  await field().fill(`http://127.0.0.1:${port}/bearer`);
  await button(frame, "Send").click(); await status(200);
  await signIn("bearer", "Shop test key");
  await send();
  const [q] = await waiting();
  assert.equal(q.summary, `Tests wants to send your saved key “Shop test key” to http://127.0.0.1:${port}`);
  assert.ok(!JSON.stringify(q).includes(KEY));
  await card("keys-send-question");
  await say("Allow once");
  await until("the echo", async () => seen.at(-1).path === "/bearer" && seen.at(-1).headers.authorization === `Bearer ${KEY}`);
  await frame.getByText("Bearer ••••••").first().waitFor();
  await snap(page, "keys-answer");
  await send(); await waiting();
});

await check("Don't allow: nothing is sent, and it says so", async () => {
  const before = seen.length;
  await say("Don't allow");
  await frame.getByRole("heading", { name: "Not sent, because you did not allow it" }).waitFor();
  assert.equal(seen.length, before);
  await snap(page, "keys-denied");
});

await check("Always allow, then bearer, header and query for the same key and server without a question", async () => {
  await send(); await waiting(); await sayAlways("keys-more-ways");
  await until("sent", async () => seen.at(-1).headers.authorization === `Bearer ${KEY}`);
  await signIn("header", "Shop test key");
  await send(); await until("header", async () => seen.at(-1).headers["x-api-key"] === KEY);
  await signIn("query", "Shop test key");
  await send(); await until("query", async () => seen.at(-1).path === `/bearer?api_key=${KEY}`);
  await frame.getByText("/bearer?api_key=••••••").first().waitFor();
  assert.equal((await pending()).length, 0);
});

await check("another key is another question: a saved login as user name and password", async () => {
  await signIn("basic", "Shop login");
  await send();
  const [q] = await waiting();
  assert.equal(q.summary, `Tests wants to send your saved password “Shop login” to http://127.0.0.1:${port}`);
  await card("keys-login-question");
  await sayAlways();
  await until("basic", async () => seen.at(-1).headers.authorization === `Basic ${Buffer.from(`${USER}:${PASS}`).toString("base64")}`);
});

await check("an address on the own network is asked about once", async () => {
  await button(frame, "New request").click();
  await field().fill(`http://${lan}:${port}/hello`);
  await send();
  const [q] = await waiting();
  assert.equal(q.summary, `Tests wants to reach ${lan}:${port} on your own network`);
  await card("keys-network-question");
  await say("Always allow");
  await status(200);
  await send(); await until("sent again", async () => seen.filter((s) => s.path === "/hello").length === 2);
  assert.equal((await pending()).length, 0);
});

await check("a certificate the server made itself: refused, offered, accepted", async () => {
  await button(frame, "New request").click();
  await field().fill(`https://127.0.0.1:${tlsPort}/safe`);
  await send();
  await frame.getByRole("heading", { name: `127.0.0.1:${tlsPort} made its own certificate` }).waitFor();
  await snap(page, "keys-certificate");
  await button(frame, "Accept this server's own certificate").click();
  await status(200);
  assert.equal(seen.at(-1).path, "/safe");
});

await check("a saved key is not sent over plain http to someone else, and a locked Vault says how to go on", async () => {
  await field().fill("http://93.184.216.34/orders");
  await signIn("bearer", "Shop test key");
  await send();
  await frame.getByRole("heading", { name: "A saved key is only sent over https" }).waitFor();
  await snap(page, "keys-http");
  await field().fill(`http://127.0.0.1:${port}/bearer`);
  await call("POST", "/api/v1/vault/lock");
  await send();
  await frame.getByRole("heading", { name: "Vault is locked" }).waitFor();
  await snap(page, "keys-locked");
  await call("POST", "/api/v1/vault/unlock", {});
});

await check("the key is nowhere: not in an answer, not in storage, not in the page, not on disk, not in Activity", async () => {
  await page.waitForTimeout(900);
  const secrets = [KEY, PASS, encodeURIComponent(PASS), Buffer.from(`${USER}:${PASS}`).toString("base64"), Buffer.from(KEY).toString("base64")];
  const none = (text, where) => { for (const s of secrets) assert.ok(!text.includes(s), `a secret is in ${where}`); };
  assert.ok(written.length > 3 && answers.length > 5);
  none(written.join("\n"), "what the app stored");
  none(answers.join("\n"), "an answer the app got");
  none(await frame.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll("input")].map((i) => i.value).join("\n")), "the page");
  none(JSON.stringify(await call("GET", "/api/v1/activity?limit=200")), "Activity");
  none(JSON.stringify(await call("GET", "/api/v1/requests")), "the requests");
  none(t.host.log(), "the log");
  const files = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n), s = statSync(p); return s.isDirectory() ? files(p) : s.isFile() && s.size < 64e6 ? [p] : []; });
  for (const f of files(join(dirname(t.host.workspace), "profile"))) none(readFileSync(f).toString("latin1"), f);
});

await check("the lasting yeses are in What you've allowed, in words", async () => {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.getByPlaceholder("Search settings").fill("trust ledger"); await page.getByRole("button", { name: /What you've allowed/ }).first().click();
  await page.getByText(/Let Tests send your saved “/).first().waitFor();
  await snap(page, "keys-ledger");
});

await t.close();
api.close(); tls.close();
done(t.errors.filter((e) => !/Failed to load resource|invalid source: '(?:https|wss):\/\/::1'|Permissions policy/.test(e)));
