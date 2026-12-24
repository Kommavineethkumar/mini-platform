// The three Labs additions of Tests (dev.mini.testing), against two small servers of its own that answer almost alike: a
// collection run once for each row of a table, the same collection compared between the two servers, and one that runs by itself.
// Not in gate-list.txt: it needs the real host and the built shell's settings.
//   node tools/build-js.mjs && MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/testing-more.e2e.mjs --binary target/debug/mini [--only rows|compare|watch]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.testing", only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
let hits = 0;
/** `next` is the server the new build runs on: a price became text, a tea is gone, one page is not cached. */
const start = (next) => new Promise((ok) => {
  const seen = [], site = { broken: false, wait: 0 };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", () => setTimeout(() => {
      const url = new URL(req.url, "http://x"), q = (n) => url.searchParams.get(n) ?? "", say = (status, body, more = {}) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "max-age=60", ...more }); res.end(JSON.stringify(body)); };
      seen.push({ method: req.method, path: req.url, body: Buffer.concat(chunks).toString(), key: req.headers["x-api-key"] ?? "" });
      hits++;
      const stamp = { requestId: `r-${hits}-${Math.random().toString(36).slice(2, 8)}`, at: new Date().toISOString() };
      if (site.broken && url.pathname === "/teas") return say(500, { error: "The kettle is broken" });
      if (url.pathname === "/teas") {
        const teas = [{ id: 1, name: "Assam", price: next ? "12.50" : 12.5, inStock: true }, { id: 2, name: "Sencha", price: 6, inStock: true }, { id: 3, name: "Rooibos", price: 3.75, inStock: false }];
        return say(200, { count: next ? 2 : 3, teas: next ? [teas[1], teas[0]] : teas, ...stamp }, next ? { "cache-control": "no-store" } : {});
      }
      if (url.pathname === "/shop") return next ? say(200, { open: true, city: "Chennai", links: { self: `http://${req.headers.host}/shop` }, ...stamp }) : say(200, { ...stamp, links: { self: `http://${req.headers.host}/shop` }, city: "Chennai", open: true });
      if (url.pathname === "/me") return q("role") === "guest" ? say(403, { error: "Guests cannot see this" }) : say(200, { email: q("email"), role: q("role") });
      if (url.pathname === "/greeting") return q("email") ? say(200, { hello: q("email") }) : say(400, { error: "Who are you?" });
      if (url.pathname === "/orders" && req.method === "POST") return say(201, { id: hits, ok: true });
      say(404, { error: "Nothing here" });
    }, site.wait));
  });
  server.listen(0, "0.0.0.0", () => ok({ seen, site, close: () => server.close(), url: `http://127.0.0.1:${server.address().port}` }));
});
const A = await start(false), B = await start(true);

const t = await setup();
if (!t.host.install) { console.log("  This one needs the real host: pass --binary."); await t.close(); process.exit(1); }
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};
// Not one of the addresses the app lists, so Mini asks about it like any other on the own network.
const LAN = `http://127.0.0.2:${new URL(A.url).port}`;
const LABS = only ? { [{ rows: "labsRows", compare: "labsCompare", watch: "labsWatchTests" }[only]]: true } : { labsRows: true, labsCompare: true, labsWatchTests: true };
await t.host.install(APP);
const set = await call("PUT", `/api/v1/apps/${APP}/settings`, LABS);
assert.equal(set.error, undefined, JSON.stringify(set).slice(0, 300));
const { token } = await call("POST", `/api/v1/apps/${APP}/token`, {});
const keep = (key, value) => call("POST", "/api/v1/cap/storage.kv/set", { key, value }, token);
const kept = async (key) => (await call("POST", "/api/v1/cap/storage.kv/get", { key }, token)).value;
const req = (id, name, path, more = {}) => ({ id, name, method: "GET", url: `{{base}}${path}`, headers: [], body: { kind: "none", text: "", fields: [] }, signIn: { as: "none", name: "", user: "", secret: "" }, checks: [], keeps: [], options: { follow: true, ownCertificate: false, timeoutMs: 30000 }, ...more });
const status = (value) => ({ id: `k${value}`, on: "status", op: "is", value });
await keep("set:people", { id: "people", name: "People", requests: [req("me", "Open the account", "/me?email={{email}}&role={{role}}", { checks: [status("{{expected}}")] }), req("greet", "Greeting", "/greeting?email={{email}}")] });
await keep("set:shop", { id: "shop", name: "Tea shop", requests: [req("teas", "See the teas", "/teas", { checks: [status("200")] }), req("shop", "About the shop", "/shop"), req("order", "Order some tea", "/orders", { method: "POST", body: { kind: "json", text: '{"tea":"Sencha"}', fields: [] } })] });
await keep("set:reads", { id: "reads", name: "Health", requests: [req("teas2", "See the teas", "/teas", { checks: [status("200")] }), req("shop2", "About the shop", "/shop", { checks: [status("200")] })] });
await keep("index", { v: 1, order: ["people", "shop", "reads"] });
await keep("values", { active: "a", sets: [{ id: "a", name: "Test server", values: [{ id: "b1", name: "base", value: A.url }] }, { id: "b", name: "Live server", values: [{ id: "b2", name: "base", value: B.url }] }] });

const open = (o = {}) => t.open(APP, { slot: "full-page", w: 1280, h: 800, settings: LABS, ...o });
const button = (f, name, exact = true) => f.getByRole("button", { name, exact });
const ways = async (f, name) => { await button(f, `More for ${name}`).click(); await f.getByRole("menuitem", { name: "Runs and ways to run" }).click(); };
const PEOPLE = ["email\trole\texpected", "ada@example.com\tadmin\t200", "grace@example.com\tguest\t200", "alan@example.com\tuser\t200", "mary@example.com\tguest\t200", "tim@example.com\tuser\t200", "edsger@example.com\tadmin\t200", "barbara@example.com\tguest\t200", "ken@example.com\tuser\t200"].join("\n");

if (!only || only === "rows") {
  const { page, frame } = await open();
  await check("rows: with the switch off there is no other way to run", async () => {
    const off = await open({ settings: {}, w: 1000, h: 640 });
    await button(off.frame, "More for People").click();
    assert.equal(await off.frame.getByRole("menuitem", { name: /way/ }).count(), 0);
    await off.page.close();
  });
  await check("rows: cells from a spreadsheet are read, shown and used", async () => {
    await ways(frame, "People");
    await snap(page, "rows-before");
    await button(frame, "Once for each row").click();
    await snap(page, "rows-dialog-empty");
    await frame.getByLabel("Paste cells from a spreadsheet").fill("email,role");
    await frame.getByText("there is no row under it", { exact: false }).waitFor();
    await frame.getByLabel("Paste cells from a spreadsheet").fill(PEOPLE);
    await frame.getByText("8 rows", { exact: true }).waitFor();
    await snap(page, "rows-dialog-filled");
    await button(frame, "Use 8 rows").click();
    await frame.getByText("2 requests for each row, 16 in all.").waitFor();
    await snap(page, "rows-ready");
  });
  await check("rows: a grid of what happened, and what the failing rows share", async () => {
    A.site.wait = 500;
    await button(frame, "Run 8 rows").click();
    await frame.getByText(/^[1-7] of 8 rows done\./).waitFor(); await snap(page, "rows-running");
    await frame.getByRole("heading", { name: "5 of 8 rows passed." }).waitFor();
    A.site.wait = 0;
    await frame.locator(".ts-run-rest", { hasText: "Fails for every row where role is guest (3 of 8)." }).waitFor();
    await snap(page, "rows-done");
    assert.equal(A.seen.length, 16);
  });
  await check("rows: a failure opens like any other, with that row's values, and leads back", async () => {
    await button(frame, "Row 4, Open the account: Failed, 403. Open").click();
    await frame.getByText("With row 4").waitFor();
    await frame.getByText("Expected 200, got 403").first().waitFor();
    await snap(page, "rows-open-one");
    const n = A.seen.length;
    await button(frame, "Send").click();
    await frame.waitForTimeout(500);
    assert.equal(A.seen[n].path, "/me?email=mary%40example.com&role=guest");
    await button(frame, "All rows").click();
    await frame.getByRole("heading", { name: "5 of 8 rows passed." }).waitFor();
    await frame.getByRole("radio", { name: "Failed 3" }).click();
    assert.equal(await frame.locator(".ts-grid tbody tr").count(), 3);
    await frame.getByRole("radio", { name: "All 8" }).click();
  });
  await check("rows: dark, narrow, and still there when Tests is opened again, with no answer kept", async () => {
    const dark = await open({ theme: "dark" }); await ways(dark.frame, "People"); await dark.frame.getByText("role is guest (3 of 8)", { exact: false }).last().waitFor(); await snap(dark.page, "rows-done-dark"); await dark.page.close();
    const small = await open({ w: 360, h: 720 }); await ways(small.frame, "People"); await small.frame.getByRole("heading", { name: "5 of 8 rows passed." }).waitFor(); await snap(small.page, "rows-done-narrow");
    await button(small.frame, "Once for each row 8").click(); await snap(small.page, "rows-dialog-narrow"); await small.page.close();
    assert.doesNotMatch(JSON.stringify(await kept("table:people")), /Guests cannot|hello/);
  });
  await check("rows: two hundred rows, an empty value named, stopped part way, and passwords not kept", async () => {
    const many = ["email,role,expected,password", ...Array.from({ length: 200 }, (_, i) => `${i % 25 === 0 ? "" : `p${i}@example.com`},user,200,pw-${i}-secret`)].join("\n");
    await button(frame, "Once for each row 8").click();
    await frame.locator('input[type="file"]').setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(many) });
    await frame.getByText("from people.csv", { exact: false }).waitFor();
    await button(frame, "Use 200 rows").click();
    A.site.wait = 40; await button(frame, "Run 200 rows").click(); await frame.waitForTimeout(700); await button(frame, "Stop").click();
    await frame.getByRole("heading", { name: /^Stopped after \d+ of 200 rows\.$/ }).waitFor();
    const n = A.seen.length; await frame.waitForTimeout(400); assert.ok(A.seen.length <= n + 4, "nothing more is sent");
    await snap(page, "rows-stopped");
    A.site.wait = 0; await button(frame, "Run again").click();
    await frame.getByText("Fails for every row where email is empty (8 of 200).").first().waitFor({ timeout: 30000 });
    await snap(page, "rows-many");
    assert.doesNotMatch(JSON.stringify(await kept("table:people")), /-secret/);
  });
  await check("rows: the command bar runs the rows too", async () => {
    const out = await call("POST", "/api/v1/actions/invoke", { action: "testing.run.v1", input: { collection: "People" }, context: { workspace: t.host.workspaceId } });
    assert.match(out.output?.message ?? JSON.stringify(out), /^People: 192 of 200 rows passed\. Fails for every row where email is empty \(8 of 200\)\.$/);
  });
  await page.close();
}

if (!only || only === "compare") {
  const { page, frame } = await open();
  const differs = (name) => frame.locator(".ts-cmp", { has: frame.getByRole("button", { name: new RegExp(`^${name}:`) }) });
  A.seen.length = 0; B.seen.length = 0;
  await check("compare: what changes data is listed, and left out unless there is a yes", async () => {
    await ways(frame, "Tea shop"); await button(frame, "Compare two servers").click();
    await frame.getByRole("heading", { name: "What differs?" }).waitFor(); await snap(page, "compare-ready");
    await button(frame, "Compare").click();
    await frame.getByRole("dialog").getByText("twice to Test server and once to Live server", { exact: false }).waitFor(); await snap(page, "compare-ask");
    assert.equal(A.seen.length + B.seen.length, 0);
    A.site.wait = 300; await button(frame, "Leave it out").click(); await frame.getByText(/^[1-5] of 6 sent\.$/).waitFor(); await snap(page, "compare-going"); A.site.wait = 0;
    await frame.getByRole("heading", { name: "1 of 2 answers differs." }).waitFor();
    assert.deepEqual([A.seen.length, B.seen.length, [...A.seen, ...B.seen].every((x) => x.method === "GET")], [4, 2, true]);
  });
  await check("compare: each difference is a sentence, order and ids say nothing, and what always changes is left out", async () => {
    const teas = differs("See the teas");
    for (const w of ["Header cache-control was max-age=60, now no-store", "count was 3, now 2", "teas[id 1].price was 12.5, now 12.50 as text", "teas no longer has id 3", "teas has its entries in another order"]) await teas.locator(".ts-diff", { hasText: w }).waitFor();
    assert.equal(await teas.locator(".ts-diff").count(), 5);
    await teas.getByText("Changes on every call, so not compared: requestId, at.").waitFor();
    await differs("About the shop").getByText("The same", { exact: true }).waitFor();
    await snap(page, "compare-done");
  });
  await check("compare: one press ignores a difference from now on, and it is kept with the request", async () => {
    await button(frame, "Ignore teas[].price from now on").click();
    await differs("See the teas").getByText("You ignore: teas[].price").waitFor();
    assert.equal(await differs("See the teas").locator(".ts-diff").count(), 4);
    await snap(page, "compare-ignored"); await frame.waitForTimeout(700);
    assert.deepEqual((await kept("set:shop")).requests[0].ignore, ["$.teas[].price"]);
    await button(frame, "Compare teas[].price again").click();
    assert.equal(await differs("See the teas").locator(".ts-diff").count(), 5);
  });
  await check("compare: after a yes the request that changes data goes to both", async () => {
    await button(frame, "Compare again").click(); await button(frame, "Send to both servers").click();
    await frame.getByRole("heading", { name: "1 of 3 answers differs." }).waitFor();
    assert.deepEqual([A, B].map((s) => s.seen.filter((x) => x.method === "POST").length), [2, 1]);
  });
  await check("compare: the same address for both is said before anything is sent, and one set of values is not enough", async () => {
    const n = A.seen.length; await keep("set:reads", { id: "reads", name: "Health", requests: [req("teas2", "See the teas", "/teas", { url: `${A.url}/teas` })] });
    const f = await open({ w: 1000, h: 640 }); await ways(f.frame, "Health"); await button(f.frame, "Compare two servers").click();
    await f.frame.getByText("Both sets lead to the same addresses", { exact: false }).waitFor(); await snap(f.page, "compare-same-address");
    assert.equal(await button(f.frame, "Compare").isDisabled(), true); assert.equal(A.seen.length, n); await f.page.close();
    const v = await kept("values"); await keep("values", { ...v, sets: v.sets.slice(0, 1) });
    const g = await open({ w: 1000, h: 640 }); await ways(g.frame, "Tea shop"); await button(g.frame, "Compare two servers").click();
    await g.frame.getByText("Two servers need two sets of values").waitFor(); await snap(g.page, "compare-no-sets"); await g.page.close();
    await keep("values", v);
  });
  await check("compare: dark and narrow", async () => {
    for (const [name, o] of [["dark", { theme: "dark" }], ["narrow", { w: 360, h: 760 }]]) {
      const f = await open(o); await ways(f.frame, "Tea shop"); await button(f.frame, "Compare two servers").click(); await button(f.frame, "Compare").click(); await button(f.frame, "Leave it out").click();
      await f.frame.getByRole("heading", { name: "1 of 2 answers differs." }).waitFor(); await snap(f.page, `compare-done-${name}`); await f.page.close();
    }
  });
  await page.close();
}

if (!only || only === "watch") {
  // In Mini's own shell: the notice and the question are drawn by it.
  await keep("set:reads", { id: "reads", name: "Health", requests: [req("teas2", "See the teas", "/teas", { checks: [status("200")] }), req("shop2", "About the shop", "/shop", { checks: [status("200")] })] });
  await keep("set:lan", { id: "lan", name: "Home server", requests: [req("home", "Is it up", "/shop", { url: `${LAN}/shop`, checks: [status("200")] })] });
  await keep("index", { v: 1, order: ["reads", "shop", "lan"] });
  await keep("values", { active: "a", sets: [{ id: "a", name: "Test server", values: [{ id: "b1", name: "base", value: A.url }] }, { id: "b", name: "Live server", values: [{ id: "b2", name: "base", value: B.url }] }] });
  A.site.broken = false;
  const { page, frame: first } = await t.open(APP, { shell: "Tests", w: 1360, h: 820 });
  let frame = first;
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 150)); } };
  const pending = async () => { const r = await call("GET", "/api/v1/requests?status=pending"); return r.requests ?? r; };
  const say = async (label, name) => { await until("a question", async () => (await pending()).length > 0); const d = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Don't allow", exact: true }) }).last(); if (!(await d.count())) await page.getByText("Review", { exact: true }).last().click(); await d.waitFor(); if (name) await snap(page, name); await page.getByRole("button", { name: label, exact: true }).last().click(); };
  const times = async () => (await call("POST", "/api/v1/cap/schedule/list", {}, token)).schedules.map((x) => [x.id, x.spec.minutes]);
  /** Its time has come: the same run the minute tick starts. */
  const due = async (id) => { const r = await call("POST", "/api/v1/cap/schedule/run", { id: `watch:${id}`, wait: true }, token); assert.ok(r.finished && (r.schedule?.lastStatus ?? "ok") === "ok", JSON.stringify(r)); };

  await check("watch: one that changes data cannot be turned on, and a copy without it can", async () => {
    await ways(frame, "Tea shop"); await button(frame, "Run by itself").click();
    await frame.getByText("Order some tea changes data on the server (POST).").waitFor(); await snap(page, "watch-blocked");
    const n = A.seen.length; await button(frame, "Make a copy without it").click();
    await frame.getByText("Tea shop, only reading").first().waitFor(); assert.equal(A.seen.length, n);
  });
  await check("watch: turned on after one try, with its next time", async () => {
    await ways(frame, "Health"); await button(frame, "Run by itself").click(); await snap(page, "watch-dialog");
    await frame.getByLabel("How often").selectOption("15");
    await button(frame, "Try it and turn on").click();
    await frame.getByText(/^By itself: Passed .* Next about /).waitFor(); await snap(page, "watch-on");
    assert.deepEqual(await times(), [["watch:reads", 15]]);
  });
  await check("watch: nothing is said while it passes, one notice when it starts failing, none while it still does", async () => {
    await due("reads"); await due("reads"); await page.waitForTimeout(500);
    assert.equal(await page.getByText(/Health (?:started failing|works again)/).count(), 0);
    A.site.broken = true; await due("reads");
    await page.getByText("Health started failing. See the teas: expected 200, got 500.").first().waitFor(); await snap(page, "watch-notice-failing");
    await page.getByRole("button", { name: "Open", exact: true }).last().click(); await page.waitForTimeout(1200);
    // The shell opens the result in a view of its own; the first one stays behind it.
    frame = page.frames().filter((f) => f.url().includes(`/apps/${APP}/`)).at(-1);
    await frame.getByRole("heading", { name: "1 of 2 passed." }).waitFor(); await page.waitForTimeout(900); await snap(page, "watch-opened");
    await page.getByText("Health started failing.", { exact: false }).first().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
    const before = await page.getByText("Health started failing.", { exact: false }).count(); await due("reads"); await page.waitForTimeout(600);
    assert.ok((await page.getByText("Health started failing.", { exact: false }).count()) <= before);
    A.site.broken = false; await due("reads");
    await page.getByText("Health works again. All 2 requests passed.").first().waitFor(); await snap(page, "watch-notice-again");
    assert.deepEqual((await kept("runs:reads")).runs.map((r) => r.passed), [2, 1, 2], "only the changes are past runs");
  });
  await check("watch: a server on the own network is asked about while the person is there, and once for good is enough", async () => {
    await ways(frame, "Home server"); await button(frame, "Run by itself").click(); await button(frame, "Try it and turn on").click();
    await say("Allow once", "watch-question"); await say("Allow once");
    await frame.getByText("Mini asks you each time before it reaches", { exact: false }).waitFor(); await snap(page, "watch-asked");
    assert.equal((await times()).length, 1);
    await button(frame, "Try again").click(); await say("Always allow");
    await until("turned on", async () => (await times()).length === 2);
    await due("lan"); assert.equal((await pending()).length, 0);
  });
  await check("watch: turned off, its time is gone; with the Labs switch off nothing is sent", async () => {
    await button(frame, "Run by itself Every hour").click(); await snap(page, "watch-dialog-on"); await button(frame, "Turn off").click();
    await until("one time left", async () => (await times()).length === 1);
    await call("PUT", `/api/v1/apps/${APP}/settings`, { labsWatchTests: false });
    const n = A.seen.length; await due("reads"); assert.deepEqual([A.seen.length, await times()], [n, []]);
    await call("PUT", `/api/v1/apps/${APP}/settings`, { labsWatchTests: true });
    await until("set again", async () => (await times()).length === 1);
  });
  await check("watch: nobody but the schedule can start it", async () => {
    const out = await call("POST", "/api/v1/actions/invoke", { action: "testing.watch.run.v1", input: { collection: "reads" }, context: { workspace: t.host.workspaceId } });
    assert.match(JSON.stringify(out), /Only Mini's own schedule/);
  });
  await page.close();
  await check("watch: dark and narrow", async () => {
    for (const [name, o] of [["dark", { theme: "dark" }], ["narrow", { w: 360, h: 760 }]]) {
      const f = await open(o); await ways(f.frame, "Health"); await f.frame.getByText(/^By itself:/).waitFor(); await snap(f.page, `watch-on-${name}`);
      await button(f.frame, "Run by itself Every 15 minutes").click(); await snap(f.page, `watch-dialog-${name}`); await f.page.close();
    }
  });
}

await t.close();
A.close(); B.close();
done(t.errors.filter((e) => !/Failed to load resource|Permissions policy|preload/.test(e)));
