// A page that is snoozed until it changes and is also watched for something of its own (docs/design/snooze-until-change.md), in the real
// Mini: the real package in the real host, on the host's own schedule. One change is one alert, in the words of what was asked, and the
// site is asked once for both.
//
//   MINI_WATCH_SITE=93.184.216.34:80 node tools/e2e/snoozed-and-watched.mjs --binary target/debug/mini [--window]
//
// It takes about six minutes. Not in the gate, for the reason in page-watch.mjs: the site has to answer at a public address that belongs
// to this machine alone (a second address on `lo`, Linux, as root). `--window` starts the desktop app (under Xvfb), where a page that a
// script draws is opened out of sight; without it that one page is left out.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const BIN = resolve(arg("--binary") ?? "target/debug/mini"), WINDOW = process.argv.includes("--window"), APP = "dev.mini.browser", DAY = 86_400_000;
const [ip, port = "80"] = (process.env.MINI_WATCH_SITE ?? "93.184.216.34:80").split(":"), SITE = `http://${ip}${port === "80" ? "" : `:${port}`}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = async (name, fn) => { try { await fn(); console.log(`ok    ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}\n      ${String(e.message ?? e).slice(0, 900)}`); } };

const vite = await createServer({ root: resolve("apps/browser"), server: { middlewareMode: true }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true } });
const parts = await vite.ssrLoadModule("/src/core/pagePart.ts"), trees = await vite.ssrLoadModule("/src/core/pagePartTree.ts"), tabsOf = await vite.ssrLoadModule("/src/core/tabs.ts");
await vite.close();
const partOf = (html, text) => { const t = trees.treeOfHtml(html), all = t.els.filter((e) => trees.wordsOf(t, e) === text), d = parts.describePart(t, all.at(-1)?.i ?? -1); assert.ok(d.ok, `${text}: ${d.why}`); return d.ref; };

// ------------------------------------------------------------------ the site
const prose = "abcdefgh".split("").map((c) => `<p>Paragraph ${c} says something of its own about the thing on this page and its story.</p>`).join("");
const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><main>${prose}${body}</main></body></html>`;
const lamp = (n, name = "Lamp") => page(name, `<h1>${name}</h1><p class="price">₹${n}</p><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"${name}","offers":{"@type":"Offer","price":"${n}","priceCurrency":"INR","availability":"https://schema.org/InStock"}}</script>`);
const parcel = (s) => page("Parcel", `<h2>Where it is</h2><table><tr><th>Status</th><td class="state">${s}</td></tr></table>`);
const hall = (s) => page("Hall", `<p>${s}</p>`);
const drawn = (s) => `<!doctype html><title>Rates</title><div id="root"></div><script>setTimeout(()=>{document.getElementById("root").innerHTML=${JSON.stringify(`<h1>Rates</h1>${prose}<h2>One dollar</h2><p>In rupees <b id="rate">${s}</b></p>`)}},600)</script>`;
const state = { "/lamp": lamp("1299"), "/parcel": parcel("Packed"), "/hall": hall("Sold out"), "/later": lamp("1299", "Kettle"), "/rates": drawn("84.91") }, asked = {};
const site = http.createServer((q, r) => {
  const path = q.url.split("?")[0], body = state[path];
  if (body) asked[path] = (asked[path] ?? 0) + 1;
  r.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); r.end(body ?? "no such page");
});

// ------------------------------------------------------------------ Mini
const dir = mkdtempSync(join(tmpdir(), "mini-snoozed-")), profile = join(dir, "profile");
const env = { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile", WEBKIT_DISABLE_COMPOSITING_MODE: "1", NO_PROXY: `${process.env.NO_PROXY ?? ""},${ip},127.0.0.1`, no_proxy: `${process.env.no_proxy ?? ""},${ip},127.0.0.1` };
let proc, url, token, out = "", socket;
const shell = [];
async function start() {
  proc = spawn(BIN, WINDOW ? ["--profile", profile, "--dev"] : ["serve", "--dev", "--profile", profile], { env, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (d) => { out += d; }); proc.stderr.on("data", (d) => { out += d; });
  for (let i = 0; ; i++) {
    try { url = `http://127.0.0.1:${JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8")).port}`; token = (await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token; if (token) break; } catch { /* not up yet */ }
    if (i > 200 || proc.exitCode !== null) throw new Error(`Mini did not start:\n${out.slice(-2000)}`);
    await sleep(150);
  }
  socket = new WebSocket(`${url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(token)}`);
  socket.onmessage = (m) => { try { shell.push(JSON.parse(m.data)); } catch { /* not ours */ } };
}
const stop = async () => { socket?.close(); if (proc && proc.exitCode === null) { const gone = new Promise((r) => proc.once("exit", r)); proc.kill("SIGTERM"); await Promise.race([gone, sleep(15000)]); } };
const api = async (method, path, body, as = token) => { const r = await fetch(`${url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${as}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t; } return { status: r.status, body: b }; };
const invoke = async (action, input = {}) => { const r = await api("POST", "/actions/invoke", { action, input }); assert.equal(r.status, 200, `${action}: ${r.status} ${JSON.stringify(r.body)}`); return r.body.output; };
const call = (op, input) => invoke(`browser.watch.${op}.v1`, input);
const kv = async (op, args) => { const as = (await api("POST", `/apps/${APP}/token`, { instance: "probe" })).body.token, r = await api("POST", `/cap/storage.kv/${op}`, args, as); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const tab = async (id) => (await kv("get", { key: "browser.tabs" })).value.tabs.find((t) => t.id === id);
/** What was said of a page: by its name, or by the name of its tab. */
const said = (name) => shell.filter((m) => m.type === "toast").map((m) => m.text).filter((t) => t.includes(name));
const until = async (what, fn, ms = 200_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) { const v = await fn(); if (v) return v; } throw new Error(`not in time: ${what}`); };
const snoozeOf = async (id) => (await kv("get", { key: "browser.watch.list" })).value?.watches.find((w) => w.ref?.startsWith("snooze:") && w.ref.endsWith(`:${id}`));

try {
  await new Promise((r) => site.listen(Number(port), ip, r));
  await start();
  const put = await api("POST", "/apps/install", { source: { kind: "file", path: resolve("packages/.local", `${APP}.minipkg`) } });
  if (put.body.status === "review") await api("POST", "/apps/install/confirm", { reviewId: put.body.review.id, grants: put.body.review.capabilities.map((c) => c.id) });

  // The watches first, as a person has them, then the pages put away. Each waits for its daily summary, but for the parcel.
  const names = ["lamp", "parcel", "hall", "later", ...(WINDOW ? ["rates"] : [])];
  await call("create", { url: `${SITE}/lamp`, ask: "when it costs ₹1,000 or less", every: "day", tell: "summary" });
  await call("create", { url: `${SITE}/parcel`, part: partOf(state["/parcel"], "Packed"), every: "day", tell: "notice" });
  await call("create", { url: `${SITE}/later`, ask: "when it costs ₹1,000 or less", every: "hour", tell: "notice", ref: "later" });
  if (WINDOW) await call("create", { url: `${SITE}/rates`, part: partOf(page("Rates", '<h2>One dollar</h2><p>In rupees <b id="rate">84.91</b></p>'), "84.91"), every: "day", tell: "notice" });
  const now = Date.now(), away = (id) => ({ type: "snooze", id, until: id === "later" ? now + DAY : now + 365 * DAY, now, ...(id === "later" ? {} : { change: { latest: false } }) });
  const actions = [...[...names, "front"].map((id) => ({ type: "open", id, url: `${SITE}/${id}`, title: `The ${id}`, now })), ...names.map(away)];
  await kv("set", { key: "browser.tabs", value: actions.reduce(tabsOf.tabsReducer, tabsOf.emptyTabs()) });
  await api("POST", "/cap/schedule/set", { id: "snooze.wake", action: "browser.snooze.wake.v1", every: "1m" }, (await api("POST", `/apps/${APP}/token`, { instance: "probe" })).body.token);
  const waiting = names.filter((n) => n !== "later");

  await check("each page that waits for a change is looked at twice before anything counts", async () => {
    for (const n of waiting) await until(`${n} seen twice`, async () => (await kv("get", { key: `browser.snooze.wait.${n}` })).value?.looks >= 2, 260_000);
    assert.deepEqual(shell.filter((m) => m.type === "toast").map((m) => m.text), []);
  });

  await check("a page snoozed to a time stays away, and its watch tells all the same, once", async () => {
    state["/later"] = lamp("999", "Kettle");
    await call("check", { id: (await call("list", { ref: "later" })).watches[0].id });
    await until("told", () => said("Kettle costs ₹999 now.").length === 1, 10_000);
    assert.ok((await tab("later")).snoozedUntil > Date.now());
  });

  const told = shell.filter((m) => m.type === "toast").length;
  Object.assign(state, { "/lamp": lamp("999"), "/parcel": parcel("Out for delivery"), "/hall": hall("Buy tickets") });
  const before = { ...asked };
  // The hourly look, now. Mini's own minute does the rest: the look that settles it, the page's watch, and telling.
  const plain = waiting.filter((n) => n !== "rates");
  for (const n of plain) await call("check", { id: (await snoozeOf(n)).id });
  await check("the pages are back", async () => { for (const n of plain) await until(`${n} is back`, async () => (await tab(n)).snoozeBack?.why === "changed"); });
  await sleep(3000);
  const all = shell.filter((m) => m.type === "toast").slice(told).map((m) => m.text);
  console.log(all.map((t) => `      “${t}”`).join("\n"));
  await check("the price that was waited for is said, once, though its watch looks once a day and waits for the summary", () => assert.equal(all.filter((t) => t.includes("Lamp costs ₹999 now. You asked for ₹1,000 or less.")).length, 1));
  await check("the part that was picked is said, once", () => assert.equal(all.filter((t) => t.includes("“Packed” to “Out for delivery”")).length, 1));
  await check("a page that nobody watches is said to have changed, or named", () => assert.equal(all.filter((t) => /hall/i.test(t)).length, 1));
  await check("the site was asked for each page twice: the look that found it and the one that settled it", () => { for (const n of plain) assert.ok((asked[`/${n}`] ?? 0) - before[`/${n}`] <= 2, `${n}: ${asked[`/${n}`] - before[`/${n}`]}`); });
  await check("looking again finds nothing more to tell", async () => {
    for (const w of (await call("list")).watches.filter((w) => w.status === "on")) await call("check", { id: w.id });
    await sleep(65_000);
    assert.equal(shell.filter((m) => m.type === "toast").length, told + all.length);
  });
  if (WINDOW) await check("a page that a script draws is opened once for both, and its part is said, once", async () => {
    const from = asked["/rates"];
    state["/rates"] = drawn("85.02");
    await call("check", { id: (await snoozeOf("rates")).id });
    await until("rates is back", async () => (await tab("rates")).snoozeBack?.why === "changed");
    await sleep(3000);
    assert.equal(said("“84.91” to “85.02”").length, 1, JSON.stringify(said("ates")));
    assert.ok(asked["/rates"] - from <= 4, `${asked["/rates"] - from}`); // each look asks for the page plainly, then opens it
  });
  const errors = out.split("\n").filter((l) => /panicked|ERROR/.test(l));
  if (errors.length) console.log(`log errors:\n${errors.slice(0, 10).join("\n")}`);
} catch (e) { failures++; console.log(`FAIL  ${e.stack}\n${out.slice(-1500)}`); } finally {
  await stop(); site.close(); site.closeAllConnections?.(); rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
