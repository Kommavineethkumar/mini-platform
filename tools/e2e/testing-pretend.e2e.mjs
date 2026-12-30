// The pretend server of Tests (Labs, `labsPretend`) on the real host: answers are kept, a program of this script's own calls it
// over plain node:http, it misbehaves as told, and what it does not know becomes an answer in two presses.
// Not in gate-list.txt: it needs the real host.
//   node tools/build-js.mjs && MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/testing-pretend.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.testing", LABS = { labsPretend: true };
const t = await setup();
if (!t.host.install) { console.log("  This one needs the real host: pass --binary."); await t.close(); process.exit(1); }
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};
await t.host.install(APP);
assert.equal((await call("PUT", `/api/v1/apps/${APP}/settings`, LABS)).error, undefined);
const { token } = await call("POST", `/api/v1/apps/${APP}/token`, {});
const kept = async (key) => (await call("POST", "/api/v1/cap/storage.kv/get", { key }, token)).value;
const keep = (key, value) => call("POST", "/api/v1/cap/storage.kv/set", { key, value }, token);
const req = (id, name, path, more = {}) => ({ id, name, method: "GET", url: `{{base}}${path}`, headers: [], body: { kind: "none", text: "", fields: [] }, signIn: { as: "none", name: "", user: "", secret: "" }, checks: [], keeps: [], options: { follow: true, ownCertificate: false, timeoutMs: 30000 }, ...more });
await keep("set:shop", { id: "shop", name: "Payments", requests: [req("list", "List the payments", "/v2/payments"), req("one", "Look up a payment", "/v2/payments/{{payment}}"), req("make", "Make a payment", "/v2/payments", { method: "POST" }), req("who", "Sign in", "/v2/session", { method: "POST" })] });
await keep("set:empty", { id: "empty", name: "Nothing in it yet", requests: [] });
await keep("index", { v: 1, order: ["shop", "empty"] });
await keep("values", { active: "a", sets: [{ id: "a", name: "Sandbox", values: [{ id: "b", name: "base", value: "https://api.vendor.example" }] }] });

/** The person's own program: a plain call, with what came and how long it took. */
const ask = (url, path, o = {}) => new Promise((ok) => {
  const from = performance.now(), r = request(url + path, { method: o.method ?? "GET", headers: { authorization: "Bearer made-up-live-token", "x-request": "e2e", ...o.headers } }, (res) => {
    const parts = [];
    res.on("data", (d) => parts.push(d));
    res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString(), ms: performance.now() - from }));
  });
  r.on("error", (e) => ok({ error: e.code }));
  r.end(o.body);
});
const refused = (port) => new Promise((ok) => { const s = connect(port, "127.0.0.1"); s.once("connect", () => { s.destroy(); ok(false); }); s.once("error", () => ok(true)); });

// The view's token names its view, as Mini's own shell asks for it: the host lets nothing else open a port.
const asView = (page) => page.route(`**/api/v1/apps/${APP}/token`, async (route) => route.continue({ postData: JSON.stringify({ instance: await page.evaluate(() => sessionStorage.getItem("instance")) }), headers: { ...route.request().headers(), "content-type": "application/json" } }));
const open = (o = {}) => t.open(APP, { slot: "full-page", w: 1280, h: 860, settings: LABS, onPage: (p) => void asView(p), ...o });
const button = (f, name, exact = true) => f.getByRole("button", { name, exact });
const toView = async (f, name = "Payments") => { await button(f, `More for ${name}`).click(); await f.getByRole("menuitem", { name: "Runs and ways to run" }).click(); await button(f, "Pretend to be this server", false).click(); };
const write = async (f, name, status, body) => { await button(f, `Write an answer for ${name}`).click(); await f.getByLabel("Status").fill(String(status)); await f.getByLabel("What it says").fill(body); };

const { page, frame } = await open();
let url = "";
await check("nothing listens, and with the switch off nothing offers to", async () => {
  const off = await open({ settings: {}, w: 900, h: 600 });
  await button(off.frame, "More for Payments").click();
  assert.equal(await off.frame.getByRole("menuitem", { name: /way|retend/ }).count(), 0);
  await off.page.close();
  // The app's worker, or a token with no view behind it, is refused.
  const r = await call("POST", "/api/v1/cap/net.listen/serve", {}, token);
  assert.equal(r.error?.detail?.reason, "background", JSON.stringify(r));
});
await check("answers are written, with a key in one of them replaced", async () => {
  await toView(frame);
  await frame.getByRole("heading", { name: "Nothing to answer with yet." }).waitFor();
  await snap(page, "pretend-empty");
  await write(frame, "Look up a payment", 200, '{\n  "id": "{{payment}}",\n  "amount": 1250,\n  "status": "settled"\n}');
  await snap(page, "pretend-write");
  await button(frame, "Keep this answer").click();
  await write(frame, "List the payments", 200, '{ "payments": [{ "id": "p_1", "amount": 1250 }, { "id": "p_2", "amount": 400 }] }');
  await button(frame, "Keep this answer").click();
  await write(frame, "Sign in", 201, '{ "access_token": "sk-made-up-0123456789abcdef", "expires_in": 3600 }');
  await frame.getByText("One value looks like a password or key.").waitFor();
  await snap(page, "pretend-write-key");
  await button(frame, "Keep this answer").click();
  await frame.getByRole("heading", { name: "Ready to answer." }).waitFor();
  assert.doesNotMatch(JSON.stringify(await kept("pretend:shop")), /made-up-0123/);
  await frame.getByText("was replaced").waitFor({ state: "hidden", timeout: 12000 });
  await snap(page, "pretend-ready");
});
await check("started by a press, it answers a program on this computer, fast", async () => {
  await button(frame, "Start").click();
  await frame.getByRole("heading", { name: "Answering." }).waitFor();
  await snap(page, "pretend-waiting");
  url = (await frame.locator(".ts-socket-at").textContent()) ?? "";
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d{4,5}$/);
  const one = await ask(url, "/v2/payments/p_77");
  assert.deepEqual([one.status, JSON.parse(one.body).id], [200, "p_77"], one.body);
  assert.equal(JSON.parse((await ask(url, "/v2/session", { method: "POST", body: '{"password":"made-up-pass"}' })).body).access_token, "pretend-key");
  const times = [];
  for (let i = 0; i < 20; i++) times.push((await ask(url, "/v2/payments")).ms);
  times.sort((a, b) => a - b);
  console.log(`       ${times[10].toFixed(1)} ms in the middle, ${times[19].toFixed(1)} ms at most`);
  assert.ok(times[10] < 20);
  await frame.locator(".ts-called").nth(21).waitFor();
});
await check("only by its own name, and not from a web page", async () => {
  assert.equal((await ask(url, "/v2/payments", { headers: { host: "evil.example" } })).status, 403);
  assert.equal((await ask(url, "/v2/payments", { headers: { origin: "https://evil.example" } })).status, 403);
  await frame.getByText("Turned away: a web page called").waitFor();
  // A real page of another program on this computer.
  const site = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>A page</p>"));
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  const other = await t.browser.newPage();
  await other.goto(`http://127.0.0.1:${site.address().port}/`);
  assert.equal(await other.evaluate((u) => fetch(u).then(() => "read", () => "nothing"), `${url}/v2/payments`), "nothing");
  await other.close();
  site.close();
});
await check("fails twice, then works, and the count of calls is held to what was expected", async () => {
  await button(frame, "Start over").click();
  await button(frame, "Change the answer of List the payments").click();
  await frame.getByText("More details").click();
  await frame.getByLabel("Should be called").selectOption("exactly");
  await frame.getByLabel("Times", { exact: true }).fill("3");
  await snap(page, "pretend-expect");
  await button(frame, "Keep this answer").click();
  await frame.getByLabel("How List the payments is answered").selectOption("fail");
  await frame.getByLabel("How often List the payments does this").selectOption("2");
  await frame.waitForTimeout(200);
  assert.deepEqual([(await ask(url, "/v2/payments")).status, (await ask(url, "/v2/payments")).status], [500, 500]);
  await frame.getByText("Called 2 of 3 so far").waitFor();
  assert.equal((await ask(url, "/v2/payments")).status, 200);
  await frame.getByText("Called 3 times, as expected").waitFor();
  await frame.getByLabel("How Look up a payment is answered").selectOption("slow");
  await frame.getByLabel("How slowly Look up a payment is answered").selectOption("1");
  await frame.waitForTimeout(200);
  const slow = await ask(url, "/v2/payments/p_1");
  assert.ok(slow.status === 200 && slow.ms >= 1000, `${slow.ms}`);
  await frame.getByLabel("How Sign in is answered").selectOption("drop");
  await frame.waitForTimeout(200);
  assert.equal((await ask(url, "/v2/session", { method: "POST" })).error, "ECONNRESET");
});
await check("a call it does not know is named, and answered after two presses", async () => {
  assert.equal((await ask(url, "/v2/users/42?full=1", { method: "PUT", body: '{"name":"Ada","password":"made-up-pass"}' })).status, 404);
  await frame.getByText("No answer saved for PUT /v2/users/42").first().waitFor();
  await snap(page, "pretend-unknown");
  await button(frame, "Add an answer for PUT /v2/users/42").click();
  await frame.getByText("Any value fits in place of 42.").waitFor();
  await frame.getByLabel("What it says").fill('{ "ok": true }');
  await snap(page, "pretend-add");
  await button(frame, "Keep this answer").click();
  await frame.waitForTimeout(200);
  assert.equal((await ask(url, "/v2/users/43", { method: "PUT" })).body, '{ "ok": true }');
});
await check("a call opened says what was sent, with keys covered", async () => {
  await frame.locator(".ts-called > button:first-child", { hasText: "/v2/users/42" }).click();
  await frame.locator(".ts-sent").waitFor();
  const sent = await frame.locator(".ts-sent").textContent();
  assert.match(sent, /x-request/i); assert.match(sent, /Ada/);
  assert.doesNotMatch(await frame.locator("body").innerHTML(), /made-up-(?:live|pass)/);
  await snap(page, "pretend-call-open");
});
await check("everything is down, and up again", async () => {
  await frame.getByRole("switch", { name: "Everything is down" }).click();
  await frame.getByRole("heading", { name: "Everything is down." }).waitFor();
  await frame.waitForTimeout(200);
  assert.equal((await ask(url, "/v2/users/1", { method: "PUT" })).status, 503);
  await snap(page, "pretend-down");
  await frame.getByRole("switch", { name: "Everything is down" }).click();
});
await check("Stop frees the port, forgets the calls and starts at the same address", async () => {
  await button(frame, "Stop").click();
  await frame.getByRole("heading", { name: "Stopped." }).waitFor();
  await frame.waitForTimeout(100);
  assert.ok(await refused(new URL(url).port));
  assert.equal(await frame.locator(".ts-called").count(), 0);
  await snap(page, "pretend-stopped");
  await button(frame, "Start").click();
  await frame.getByRole("heading", { name: "Answering." }).waitFor();
  assert.equal(await frame.locator(".ts-socket-at").textContent(), url);
  assert.doesNotMatch(JSON.stringify([await kept("pretend:shop"), await kept("runs:shop")]), /made-up|users\/42\?/);
});
await check("the last answers of a run are kept in one press, and answer the same", async () => {
  const v = await open();
  await button(v.frame, "More").click();
  await v.frame.getByRole("menuitem", { name: "Add the practice tea shop" }).click();
  await button(v.frame, "Run all in Tea shop").click();
  await button(v.frame, "Run again").waitFor();
  await button(v.frame, "Pretend to be this server").click();
  await v.frame.getByText("An answer can hold somebody's data.").waitFor();
  await snap(v.page, "pretend-offer");
  await button(v.frame, "Use the last 4 answers").click();
  await v.frame.getByText("4 answers kept").waitFor();
  await button(v.frame, "Start").click();
  await v.frame.getByRole("heading", { name: "Answering." }).waitFor();
  const at = await v.frame.locator(".ts-socket-at").textContent(), teas = await ask(at, "/teas"), gone = await ask(at, "/orders/T-9", { method: "DELETE" });
  assert.deepEqual([teas.status, JSON.parse(teas.body).count, gone.status, gone.body], [200, 3, 204, ""]);
  await snap(v.page, "pretend-tea-shop");
  await v.page.close();
});
await check("the port goes when Tests closes", async () => {
  await page.close();
  let gone = false;
  for (let i = 0; i < 80 && !gone; i++) { gone = await refused(new URL(url).port); await new Promise((r) => setTimeout(r, 100)); }
  assert.ok(gone);
});
await check("dark, narrow, and an address that is taken", async () => {
  for (const [name, o] of [["dark", { theme: "dark" }], ["narrow", { w: 340, h: 860 }], ["middle", { w: 860, h: 760 }]]) {
    const v = await open(o);
    await toView(v.frame);
    await button(v.frame, "Start").click();
    await v.frame.getByRole("heading", { name: "Answering." }).waitFor();
    await ask(url, "/v2/payments"); await ask(url, "/v2/payments/p_8"); await ask(url, "/v2/refunds/9");
    await v.frame.getByText("No answer saved for GET /v2/refunds/9").first().waitFor();
    if (name !== "dark") await v.frame.locator(".ts-called > button:first-child").nth(1).click();
    await snap(v.page, `pretend-${name}`);
    if (name !== "dark") { await v.frame.locator(".ts-calls").scrollIntoViewIfNeeded(); await v.frame.locator(".ts-called").last().scrollIntoViewIfNeeded(); await snap(v.page, `pretend-${name}-calls`); await v.frame.locator(".ts-main").evaluate((el) => { el.scrollTop = 0; }); await snap(v.page, `pretend-${name}-top`); }
    if (name === "narrow") { await button(v.frame, "Change the answer of List the payments").click(); await snap(v.page, "pretend-narrow-write"); }
    await v.page.close();
    for (let i = 0; i < 80 && !(await refused(new URL(url).port)); i++) await new Promise((r) => setTimeout(r, 100));
  }
  const taken = await new Promise((ok) => { const s = createServer().listen(Number(new URL(url).port), "127.0.0.1", () => ok(s)); });
  const v = await open();
  await toView(v.frame);
  await button(v.frame, "Start").click();
  await button(v.frame, "Use another address").waitFor();
  assert.equal(await v.frame.getByText("Never called").count(), 0);
  await snap(v.page, "pretend-taken");
  taken.close();
  await v.page.close();
});

await t.close();
// The Browser is not installed here, and a port that is taken is answered with 409: both are asked for above.
done(t.errors.filter((e) => !/status of (?:404|409)/.test(e)));
