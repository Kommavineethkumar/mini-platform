// Data shared between apps (developer/shared-data.md) on the real host with the real Bills and Spending: nothing is read before the
// person says yes, a change in Bills reaches whoever watches, and Stop ends it at once.
//
//   node tools/e2e/shared-data.e2e.mjs --binary target/debug/mini     (Bills, Countdowns and Spending must be built and packed)
//   ... --shots DIR     also takes pictures of "Shared between apps" and of Spending, in light and dark
import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startRealHost } from "./lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const host = await startRealHost(resolve(arg("--binary") ?? join(ROOT, "target/debug/mini")));
const [BILLS, SPENDING] = ["dev.mini.bills", "dev.mini.spending"], SET = { app: BILLS, set: "upcoming" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f) => { for (let i = 0; i < 100; i++) { const v = await f(); if (v) return v; await wait(100); } throw new Error(`never came: ${what}`); };
try {
  const { url } = host;
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return JSON.parse(text);
  };
  for (const id of [BILLS, "dev.mini.countdowns", SPENDING]) await host.install(id);
  const { token } = await call("POST", `/api/v1/apps/${SPENDING}/token`, { instance: "e2e" });
  const cap = async (op, args, as = token) => {
    const r = await fetch(`${url}/api/v1/cap/shared.data/${op}`, { method: "POST", headers: { Authorization: `Bearer ${as}`, "content-type": "application/json" }, body: JSON.stringify(args) });
    return { status: r.status, ...(await r.json()) };
  };
  const invoke = (action, input) => call("POST", "/api/v1/actions/invoke", { action, input });
  const heard = [], ws = new WebSocket(`${url.replace("http", "ws")}/api/v1/events?token=${token}`);
  ws.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type === "app.event" && e.name === "shared.data") heard.push(e.data); };
  await new Promise((r) => { ws.onopen = r; });

  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  await invoke("bills.add.v1", { name: "Rent", amount: 900, howOften: "1 month", next: day(3), note: "ask Sam" });

  assert.deepEqual((await cap("list", {})).sets.map((s) => [s.set, s.allowed]).sort(), [["coming", false], ["upcoming", false]]);
  const bills = (await call("POST", `/api/v1/apps/${BILLS}/token`, { instance: "e2e" })).token;
  assert.equal((await cap("read", SET, bills)).status, 403, "an app that does not declare the capability is refused");
  assert.equal((await cap("read", { app: BILLS, set: "secrets" })).error.detail.reason, "not_offered");

  const watching = cap("watch", SET);
  const asked = await until("the question", async () => (await call("GET", "/api/v1/requests")).find?.((r) => r.capability === "shared.data.set" && r.status === "pending"));
  assert.match(asked.summary, /Spending wants to read “Bills to come” from Bills/);
  await call("POST", `/api/v1/requests/${asked.id}/decide`, { decision: "allow_always" });
  const w = await watching;
  assert.equal(w.status, 200, JSON.stringify(w));
  assert.deepEqual(w.data.rows, [{ name: "Rent", date: day(3), amount: 900, currency: w.data.rows[0].currency, estimated: false, waiting: false }]);

  await invoke("bills.add.v1", { name: "Music", amount: 5, howOften: "1 month", next: day(1) });
  await until("the change", () => heard.some((d) => d.watchId === w.watchId && d.changed && !("rows" in d)));
  assert.deepEqual((await cap("read", SET)).rows.map((r) => r.name), ["Music", "Rent"]);

  const shared = (await call("GET", "/api/v1/shared-data")).sets.find((s) => s.set === "upcoming");
  assert.equal(shared.readers.length, 1);
  assert.ok(shared.readers[0].live && shared.readers[0].lastReadAt);
  assert.equal((await fetch(`${url}/api/v1/shared-data`, { headers: { Authorization: `Bearer ${token}` } })).status, 403, "an app cannot see who reads what");

  if (arg("--shots")) await pictures(arg("--shots"), url);

  const at = Date.now();
  await call("POST", "/api/v1/shared-data/stop", { ...SET, reader: SPENDING });
  await until("the end", () => heard.some((d) => d.watchId === w.watchId && d.ended));
  assert.ok(Date.now() - at < 1500, "stopping works at once");
  assert.equal((await cap("read", SET)).error.detail.reason, "said_no", "and it is not asked again a moment later");
  ws.close();
  console.log("shared data: all good");
} finally { await host.close(); }

async function pictures(dir, url) {
  const { chromium } = (await import("node:module")).createRequire(import.meta.url)("playwright");
  const b = await chromium.launch();
  for (const colorScheme of ["light", "dark"]) {
    const p = await (await b.newContext({ colorScheme, viewport: { width: 1100, height: 760 } })).newPage();
    await p.goto(`${url}/?core=shared`);
    await wait(3000);
    await p.screenshot({ path: join(dir, `sd-start-${colorScheme}.png`) });
    await p.keyboard.press("ControlOrMeta+k");
    await wait(600);
    await p.keyboard.type("Shared between apps");
    await wait(1200);
    await p.keyboard.press("Enter");
    await wait(2000);
    await p.screenshot({ path: join(dir, `sd-page-${colorScheme}.png`) });
  }
  await b.close();
}
