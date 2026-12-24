// Tests (dev.mini.testing) against a small web API of its own: paste curl, send, turn what came into checks, hand an id to the
// next request, run the set with one failure, and what is on disk afterwards. Works on the dev host and on the real one (--binary).
// Needs `pnpm --filter @mini-app/testing build && node tools/pack-apps.mjs --apps testing` first.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const SECRET = "tok_e2e_9f8e7d6c5b4a3210";
const orders = new Map();
let nextId = 9007199254740993n; // More than a JavaScript number holds: a kept id must not lose its last digits.
const seen = [];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC", "base64");
const api = createServer((req, res) => {
  const chunks = [];
  req.on("data", (d) => chunks.push(d));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString(), url = new URL(req.url, "http://x"), path = url.pathname;
    seen.push({ method: req.method, path: req.url, auth: req.headers.authorization ?? "", body });
    const say = (status, value, more = {}) => { res.writeHead(status, { "content-type": "application/json", ...more }); res.end(typeof value === "string" ? value : JSON.stringify(value)); };
    if (path === "/orders" && req.method === "POST") { const id = String(nextId++); orders.set(id, JSON.parse(body)); return say(201, `{"id": ${id}, "status": "new", "items": ${JSON.stringify(JSON.parse(body).items ?? [])}, "customer": {"name": "Ada Lovelace", "since": 1843, "vip": true, "note": null}}`, { location: `/orders/${id}`, "set-cookie": "sid=never-shown" }); }
    if (path.startsWith("/orders/")) { const o = orders.get(path.slice(8)); return o ? say(200, `{"id": ${path.slice(8)}, "status": "new"}`) : say(404, { error: "No such order" }); }
    if (path === "/broken") return say(500, { error: "The till is on fire" });
    if (path === "/slow") return setTimeout(() => say(200, { slow: true }), 2600);
    if (path === "/old") { res.writeHead(302, { location: "/orders-page" }); return res.end(); }
    if (path === "/orders-page") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<!doctype html><h1>Orders</h1><script>document.title='ran'</script>"); }
    if (path === "/picture") { res.writeHead(200, { "content-type": "image/png" }); return res.end(PNG); }
    if (path === "/big") return say(200, { rows: Array.from({ length: 20_000 }, (_, i) => ({ id: i, name: `Row ${i}`, price: i / 10 })) });
    if (path === "/echo") return say(200, { method: req.method, auth: req.headers.authorization ? "sent" : "none", key: url.searchParams.get("k") });
    say(404, { error: "Nothing here" });
  });
});
await new Promise((ok) => api.listen(0, "127.0.0.1", ok));
const BASE = `http://127.0.0.1:${api.address().port}`;

// A port that was just given back: nobody listens on it.
const closed = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const t = await setup(), APP = "dev.mini.testing";
const button = (f, name, exact = true) => f.getByRole("button", { name, exact });
const type = async (f, label, text) => { await f.getByLabel(label).fill(text); };
const send = async (f) => { await button(f, "Send").click(); };
const paste = (f, text) => f.getByLabel("Address, or a curl command").evaluate((el, t) => { el.focus(); const d = new DataTransfer(); d.setData("text", t); el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, text);
/** The one-press action on a row of the answer: it stands on the row under the pointer. */
const press = async (f, name) => { const row = f.getByRole("treeitem", { name: new RegExp(`^${name}: `) }); await row.hover(); await row.getByRole("button", { name: "Check or keep" }).click(); };
const addRequest = (f) => button(f, "New request").click();
/** Every write the app asked for, as it was sent to the host: nothing it stores goes another way. */
const written = [];
const watch = (p) => p.on("request", (r) => { if (/\/cap\/storage\.kv\/(?:set|setMany|setGuarded|compareExchange\w*)$/.test(r.url())) written.push(r.postData() ?? ""); });

let page, frame;
await check("first open: one box, and nothing else to do", async () => {
  ({ page, frame } = await t.open(APP, { slot: "full-page", w: 1280, h: 800, onPage: watch }));
  await frame.getByRole("heading", { name: "What would you like to test?" }).waitFor();
  assert.equal(await frame.locator(".btn.primary").count(), 1);
  await snap(page, "tests-empty-light");
});

await check("a pasted curl command becomes the request, and is not sent", async () => {
  await paste(frame, `curl '${BASE}/orders' \\\n  -H 'accept: application/json' \\\n  -H 'content-type: application/json' \\\n  -H 'authorization: Bearer ${SECRET}' \\\n  --data-raw '{"items":["tea","cups"]}' --compressed`);
  assert.equal(await frame.getByLabel("Method").inputValue(), "POST");
  assert.equal(await frame.getByLabel("Address, or a curl command").inputValue(), `${BASE}/orders`);
  assert.equal(seen.length, 0);
  await type(frame, "Request name", "Create order");
  await button(frame, "Body JSON", false).click();
  await snap(page, "tests-request-filled");
});

await check("sent, the answer is in words, and a press makes a check", async () => {
  await send(frame);
  await frame.getByText("Created", { exact: false }).first().waitFor();
  assert.equal(seen[0].auth, `Bearer ${SECRET}`);
  await button(frame, "Body JSON", false).click();
  await snap(page, "tests-answer-first");
  await frame.locator(".ts-status").click();
  await frame.getByRole("button", { name: /^Status is 201/ }).waitFor();
  await press(frame, "name");
  await snap(page, "tests-press-a-value");
  await frame.getByRole("menuitem", { name: "is exactly this" }).click();
  await frame.getByRole("button", { name: /^customer\.name is “Ada Lovelace”\. Holds/ }).waitFor();
  await press(frame, "items");
  await frame.getByRole("menuitem", { name: "has at least 2 entries" }).click();
});

await check("an id is kept whole for the next request", async () => {
  await press(frame, "id");
  await frame.getByRole("menuitem", { name: "Keep this value…" }).click();
  await frame.getByRole("dialog").getByLabel("Name").fill("order_id");
  await button(frame, "Keep value").click();
  await snap(page, "tests-checks-light");
  await addRequest(frame);
  await type(frame, "Address, or a curl command", `${BASE}/orders/{{order_id}}`);
  await type(frame, "Request name", "Read the order");
  await send(frame);
  await frame.locator(".ts-status", { hasText: "200" }).waitFor();
  assert.equal(seen.at(-1).path, "/orders/9007199254740993");
});

await check("a missing value is named before anything is sent", async () => {
  const before = seen.length;
  await addRequest(frame);
  await type(frame, "Address, or a curl command", `${BASE}/echo?k={{kind}}`);
  await frame.getByLabel("Address, or a curl command").press("Enter");
  await frame.getByText("kind has no value yet.", { exact: false }).waitFor();
  assert.equal(seen.length, before);
  await snap(page, "tests-missing-value");
  await frame.getByRole("group", { name: "Values this request needs" }).getByLabel("kind").fill("green tea");
  await button(frame, "Save the value and send").click();
  await frame.locator(".ts-status", { hasText: "200" }).waitFor();
  assert.equal(seen.at(-1).path, "/echo?k=green%20tea");
  await type(frame, "Request name", "Echo");
});

await check("a failing request says what was expected and what came", async () => {
  await addRequest(frame);
  await type(frame, "Address, or a curl command", `${BASE}/broken`);
  await type(frame, "Request name", "Open the till");
  await button(frame, "Add").click();
  await frame.getByRole("menuitem", { name: "Status is 200" }).click();
  await send(frame);
  await frame.getByText("Expected 200, got 500").first().waitFor();
  await snap(page, "tests-failed-light");
});

await check("run all: progress, one sentence, a report, and a second run", async () => {
  await addRequest(frame);
  await type(frame, "Address, or a curl command", `${BASE}/slow`);
  await type(frame, "Request name", "Slow report");
  await frame.getByLabel("Request name").press("Enter");
  await button(frame, "Run all in My requests").click();
  await frame.getByText(/^4 of 5 done, 1 failed/).waitFor();
  await snap(page, "tests-running");
  await frame.getByRole("heading", { name: "4 of 5 passed." }).waitFor();
  await frame.getByText("Open the till failed: expected 200, got 500.", { exact: true }).waitFor();
  await snap(page, "tests-run-light");
  await frame.evaluate(() => { window.__copied = ""; navigator.clipboard.writeText = async (x) => { window.__copied = x; }; });
  await button(frame, "Copy report").click();
  await frame.waitForFunction(() => window.__copied);
  const report = await frame.evaluate(() => window.__copied);
  assert.match(report, /My requests: 4 of 5 passed\. Open the till failed/);
  assert.match(report, /Status is 200: expected 200, got 500/);
  assert.ok(!report.includes(SECRET));
  await button(frame, "Run again").click();
  await frame.getByRole("heading", { name: /^4 of 5 passed/ }).waitFor({ timeout: 15000 });
  await snap(page, "tests-run-again");
});

await check("nothing secret was written, and no answer either", async () => {
  await page.waitForTimeout(800);
  const all = written.join("\n");
  assert.ok(written.length > 5);
  assert.ok(all.includes("/orders"), "the requests are there");
  assert.ok(!all.includes(SECRET), "the token is not");
  assert.ok(!all.includes("1843"), "of the answer, only what a check names");
  assert.ok(!/never-shown|on fire/.test(all), "no answers");
});

await check("closed and opened again: all there, the key asked for again", async () => {
  await page.reload();
  frame = await (await page.waitForSelector("#frame")).contentFrame();
  await frame.getByRole("button", { name: /Create order/ }).first().click();
  await frame.getByText("customer.name", { exact: false }).first().waitFor();
  await send(frame);
  await frame.getByText(/This request needs the token again/).waitFor();
  await snap(page, "tests-opened-again");
  await button(frame, "Open Sign-in").click();
  await snap(page, "tests-sign-in");
});

await check("a redirect, a page as text, a picture, a large answer and no answer", async () => {
  const go = async (path, name) => { await addRequest(frame); await type(frame, "Address, or a curl command", path.startsWith("http") ? path : `${BASE}${path}`); await type(frame, "Request name", name); await send(frame); };
  await go("/old", "Old address");
  await frame.getByText("<h1>Orders</h1>", { exact: false }).waitFor();
  if (!t.host.binary) { await button(frame, "1 redirect").click(); await snap(page, "tests-redirect"); await page.keyboard.press("Escape"); }
  await go("/picture", "Picture");
  await frame.getByAltText("What the server sent").waitFor();
  const at = Date.now();
  await go("/big", "Big answer");
  await frame.getByText("20,000 items", { exact: false }).first().waitFor();
  assert.ok(Date.now() - at < 6000, `a large answer took ${Date.now() - at} ms`);
  await go(`http://127.0.0.1:${closed}/nothing`, "Nobody home");
  await frame.getByRole("heading", { name: `Nothing answered at 127.0.0.1:${closed}` }).waitFor();
  await snap(page, "tests-no-answer");
  await page.close();
});

await check("the tea shop, dark and wide, without a server", async () => {
  const v = await t.open(APP, { theme: "dark", slot: "full-page", w: 1280, h: 800, params: { new: true } });
  await v.frame.getByRole("button", { name: "More", exact: true }).click();
  await v.frame.getByRole("menuitem", { name: "Add the practice tea shop" }).click();
  await v.frame.getByRole("button", { name: /Look up the order/ }).first().click();
  await send(v.frame);
  await v.frame.getByText("Send that first, then this").click();
  await v.frame.getByText("Expected “ready”, got “brewing”").first().waitFor();
  await snap(v.page, "tests-failed-dark");
  await v.frame.getByRole("button", { name: "Run all in Tea shop" }).click();
  await v.frame.getByRole("heading", { name: /^3 of 4 passed\./ }).waitFor();
  await snap(v.page, "tests-run-dark");
  await v.frame.getByRole("button", { name: "More", exact: true }).click();
  await v.frame.getByRole("menuitem", { name: "Values…" }).click();
  await v.frame.getByRole("button", { name: "Add a second set" }).click();
  await snap(v.page, "tests-values-dark");
  await v.page.close();
});

await check("narrow: the list and the request take turns", async () => {
  const v = await t.open(APP, { w: 340, h: 700 });
  await v.frame.getByRole("heading", { name: "Tests" }).waitFor();
  await snap(v.page, "tests-narrow-list");
  await v.frame.getByRole("button", { name: /See the teas/ }).first().click();
  await send(v.frame);
  await v.frame.locator(".ts-status").waitFor();
  await snap(v.page, "tests-narrow-request");
  assert.ok(await v.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing sticks out sideways");
  await v.frame.getByRole("button", { name: "All tests" }).click();
  await v.frame.getByRole("button", { name: "Run all in Tea shop" }).click();
  await v.frame.getByRole("heading", { name: /^3 of 4 passed/ }).waitFor();
  await snap(v.page, "tests-narrow-run");
  await v.page.close();
});

await t.close();
api.close();
// A server that is not there is a failed call to the host, which the browser notes by itself.
// A real host writes the app's `::1` into its content policy without brackets, which the browser notes and leaves out.
// The Browser says no when it is asked for page checks with its Labs switch off.
// Chrome refuses a focus asked for before the first press, now and then, and says so.
done(t.errors.filter((e) => !/focus-without-user-activation|status of (?:409|502)|invalid source: '(?:https|wss):\/\/::1'/.test(e)));
