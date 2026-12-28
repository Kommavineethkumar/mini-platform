// One customer kept twice in an app made in Builder, made one by hand (docs/design/builder-app-records-table.md), for real: one
// `mini portal`, and Mini in Chromium as four people of one workspace. Asha shares the records, Ben may change them, Priya may only
// add her own, Lee may only look. A visit of the customer that goes follows it, and Undo brings both back, for everybody.
//   CHROME=/path/to/chromium node tools/e2e/made-app-join.e2e.mjs [--binary target/debug/mini] [--out DIR]
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : or; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = resolve(val("--out", join(tmpdir(), "mini-app-join")));
const tmp = mkdtempSync(join(tmpdir(), "mini-app-join-"));
mkdirSync(out, { recursive: true });

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v, e; try { v = await fn(); } catch (x) { e = x; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}${e ? `: ${e.message}` : ""}`); await new Promise((r) => setTimeout(r, 100)); } };
const must = (ok, message) => { if (!ok) throw new Error(message); };
const procs = [];
function mini(args, home) {
  mkdirSync(home, { recursive: true });
  const p = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.text = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { p.text += d; });
  procs.push(p);
  return p;
}
const end = (p) => new Promise((r) => { if (p.exitCode !== null || p.signalCode) return r(); p.once("exit", r); p.kill("SIGTERM"); setTimeout(() => p.kill("SIGKILL"), 5000).unref(); });
const json = async (method, url, token, body) => {
  const r = await fetch(url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${new URL(url).pathname}: ${r.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
};
let failed = 0;
const check = async (name, fn) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };

const APP = "acme.garden";
const TABLES = {
  customers: { one: "customer", title: "name", fields: { name: "text!", email: "email", phone: "text", city: "text", stage: "choice: New | Regular", notes: "long" } },
  visits: { one: "visit", title: "what", fields: { what: "text!", customer: "link:customers", day: "date" } },
};
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Garden care</title></head><body><main class="page"><h1>Garden care</h1>
<ul id="list" class="list"></ul><h2>Visits</h2><ul id="visits" class="list"></ul></main>
<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script>
<script>
const customers = mini.table("customers"), visits = mini.table("visits");
const row = (text) => { const li = document.createElement("li"); li.className = "item"; li.textContent = text; return li; };
function draw() {
  document.getElementById("list").replaceChildren(...customers.all().map((c) => row([c.name, c.city, c.phone].filter(Boolean).join(", "))));
  document.getElementById("visits").replaceChildren(...visits.all().map((v) => row(v.what + " for " + ((customers.get(v.customer) || {}).name || "nobody"))));
}
window.fill = () => {
  const a = customers.add({ name: "Birch Garden Ltd", email: "hello@birch.example", city: "Oslo", stage: "New", notes: "Likes to be called in the morning." });
  const b = customers.add({ name: "Birch Gardens", email: "Hello@birch.example", phone: "555 0101", city: "Bergen", stage: "Regular", notes: "The gate is on the left." });
  customers.add({ name: "Elm Street Bakery", email: "elm@bakery.example", city: "Oslo" });
  visits.add({ what: "Mow the lawn", customer: a.id, day: "2027-04-05" }); visits.add({ what: "Trim the hedge", customer: b.id, day: "2027-04-12" });
  window.old = a.id; return [a.id, b.id];
};
window.nameAt = (id) => (customers.get(id) || {}).name;
window.addOne = (name, email) => customers.add({ name, email }).id;
customers.onChange(draw); visits.onChange(draw); draw();
</script></body></html>`;

/** The package Builder itself makes. */
async function makePackage() {
  const vite = await import(createRequire(join(root, "apps/builder/package.json")).resolve("vite").replace(/index\.cjs$/, "dist/node/index.js"));
  const server = await vite.createServer({ configFile: false, root: join(root, "apps/builder"), logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const { installPackage } = await server.ssrLoadModule("/src/core/package.ts");
    const { withApp } = await server.ssrLoadModule("/src/core/app/history.ts");
    const { draftOf } = await server.ssrLoadModule("/src/core/blueprints.ts");
    const app = { html: PAGE, header: { name: "Garden care", description: "Customers and visits.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
    const file = join(tmp, "garden.minipkg");
    writeFileSync(file, installPackage(withApp({ ...draftOf("focus"), id: APP, name: "Garden care", publisherId: "acme", publisherName: "Acme" }, app)));
    return file;
  } finally { await server.close(); }
}

let browser;
try {
  const file = await makePackage();
  const data = join(tmp, "portal"), pp = await freePort(), portalUrl = `http://127.0.0.1:${pp}`;
  const portal = mini(["portal", "--data", data, "--listen", `127.0.0.1:${pp}`], join(tmp, "portal-home"));
  await until("the portal", () => /Mini portal running at/.test(portal.text));
  const pcall = (method, path, token, body) => json(method, `${portalUrl}/portal/v1${path}`, token, body);
  const pw = () => randomBytes(12).toString("base64url");
  const operator = (await pcall("POST", "/auth/register", null, { email: "op@e2e.test", name: "Operator", password: pw(), setupCode: /Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.text)?.[1] })).token;
  const org = (await pcall("POST", "/orgs", operator, { name: "Acme", slug: "acme" })).org.id;
  const ws = (await pcall("POST", `/orgs/${org}/workspaces`, operator, { name: "Sales" })).workspace.id;
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });

  async function person(name, role) {
    const email = `${name.toLowerCase()}@e2e.test`;
    const invite = { email, name, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email, role: "member", workspaceIds: [ws] })).token };
    const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
    const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
    await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
    const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
    const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
    const account = await call("POST", "/accounts", { portalUrl, ...invite });
    if (role) {
      const m = (await pcall("GET", `/orgs/${org}/members`, operator)).members.find((x) => (x.email ?? x.user?.email) === email);
      await pcall("POST", `/workspaces/${ws}/members`, operator, { userId: m.userId ?? m.user?.id ?? m.id, role });
    }
    await call("PUT", "/contexts/active", { account: account.id, org, workspace: `${account.id}/${ws}` });
    const r = await call("POST", "/apps/install", { source: { kind: "file", path: file } });
    if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    const view = await (await browser.newContext({ viewport: { width: 1180, height: 800 } })).newPage();
    const errors = [];
    view.on("pageerror", (e) => errors.push(e.message));
    const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`)).at(-1);
    await view.goto(`${url}/#/app/${APP}`);
    await until(`${name}'s app`, async () => {
      if (frame() && (await frame().locator("#list").count())) return true;
      const b = view.getByRole("button", { name: "Garden care", exact: true }).first();
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
      return false;
    }, 40000);
    const button = (label) => frame().getByRole("button", { name: label, exact: true });
    // The page's script runs once the records are read.
    await until(`${name}'s records`, () => frame().evaluate(() => typeof window.fill === "function"));
    const self = {
      name, view, errors, frame, button,
      press: (label) => button(label).click({ timeout: 10000 }),
      text: (sel) => frame().locator(`${sel} .item`).evaluateAll((xs) => xs.map((x) => x.textContent).sort()),
      sees: (sel, want, ms = 12000) => until(`${name} to see ${JSON.stringify(want)}`, async () => { self.last = await self.text(sel); return JSON.stringify(self.last) === JSON.stringify(want); }, ms).catch((e) => { throw new Error(`${e.message}; saw ${JSON.stringify(self.last)}`); }),
      sheet: () => frame().locator("dialog[open]").first().innerText(),
      says: (words, ms) => until(`${name}'s window to say "${words}"`, async () => { self.said = await self.sheet(); return self.said.includes(words); }, ms).catch((e) => { throw new Error(`${e.message}; it says "${self.said}"`); }),
      picture: (as) => view.screenshot({ path: join(out, `${as}.png`) }),
    };
    return self;
  }
  const [asha, ben, priya, lee] = await Promise.all([person("Asha"), person("Ben"), person("Priya"), person("Lee", "viewer")]);
  const BEFORE = ["Birch Garden Ltd, Oslo", "Birch Gardens, Bergen, 555 0101", "Elm Street Bakery, Oslo"];
  const VISITS = ["Mow the lawn for Birch Garden Ltd", "Trim the hedge for Birch Gardens"];
  let ids;

  await check("Asha finds one customer twice, chooses what stays, and Undo brings both back", async () => {
    ids = await asha.frame().evaluate(() => window.fill());
    await asha.sees("#list", BEFORE);
    await asha.press("Records"); await asha.picture("1-records");
    await asha.press("Find the same one twice"); await asha.says("The same customer twice"); await asha.picture("2-side-by-side");
    await asha.frame().getByRole("radio", { name: "City: Oslo" }).check();
    await asha.frame().getByRole("radio", { name: "Notes: Keep both" }).check();
    await asha.picture("3-chosen");
    await asha.view.emulateMedia({ colorScheme: "dark" }); await asha.view.waitForTimeout(400); await asha.picture("4-dark");
    await asha.view.setViewportSize({ width: 420, height: 800 }); await asha.view.waitForTimeout(400); await asha.picture("5-narrow-dark");
    await asha.view.setViewportSize({ width: 1180, height: 800 }); await asha.view.emulateMedia({ colorScheme: "light" });
    await asha.press("Join into one");
    await asha.sees("#list", ["Birch Gardens, Oslo, 555 0101", "Elm Street Bakery, Oslo"]);
    await asha.sees("#visits", ["Mow the lawn for Birch Gardens", "Trim the hedge for Birch Gardens"]);
    must((await asha.frame().evaluate((id) => window.nameAt(id), ids[0])) === "Birch Gardens", "the old id finds nothing");
    await asha.picture("6-joined");
    await asha.press("Undo");
    await asha.sees("#list", BEFORE); await asha.sees("#visits", VISITS);
    await asha.press("Back").catch(() => {}); await asha.press("Close").catch(() => {});
  });
  await check("shared: Ben may change every record and joins them, everybody sees it, and Undo brings both back for everybody", async () => {
    const bar = (p) => p.frame().locator("[data-mini-team-bar]");
    await bar(asha).getByRole("button", { name: "Share", exact: true }).click(); await bar(asha).getByRole("button", { name: /^Share with my/ }).click();
    for (const p of [ben, priya, lee]) { await bar(p).getByRole("button", { name: "Open the shared records" }).click({ timeout: 20000 }); await p.sees("#list", BEFORE); }
    await bar(asha).getByRole("button", { name: "Manage" }).click(); await bar(asha).getByRole("button", { name: "Who can do what…" }).click();
    await asha.view.getByRole("combobox", { name: "What Priya can do" }).or(asha.view.getByRole("button", { name: "What Priya can do" })).first().click();
    await asha.view.getByRole("option", { name: /^Can add/ }).click(); await asha.view.waitForTimeout(1500); await asha.picture("7-who-can");
    await asha.view.keyboard.press("Escape");
    // Priya is writing a comment on the one that goes: what she wrote goes along to the one that stays.
    await bar(priya).getByRole("button", { name: "Comment", exact: true }).click(); await bar(priya).getByRole("button", { name: /^Birch Garden Ltd/ }).click();
    await bar(priya).getByRole("textbox").fill("Is the gate still on the left?");
    await ben.press("Records"); await ben.press("Find the same one twice"); await ben.says("The same customer twice");
    await ben.press("Join into one");
    for (const p of [asha, ben, priya, lee]) { await p.sees("#list", ["Birch Gardens, Bergen, 555 0101", "Elm Street Bakery, Oslo"]); await p.sees("#visits", ["Mow the lawn for Birch Gardens", "Trim the hedge for Birch Gardens"]); }
    must((await priya.frame().evaluate((id) => window.nameAt(id), ids[0])) === "Birch Gardens", "the old id finds nothing for Priya");
    await ben.picture("8-shared-joined");
    await until("Priya's comment to be about the one that stayed", async () => /Comments on Birch Gardens/.test(await bar(priya).innerText()));
    must((await bar(priya).getByRole("textbox").inputValue()) === "Is the gate still on the left?", "what Priya was writing is gone");
    await priya.picture("8-comment-goes-along");
    await bar(priya).getByRole("textbox").press("Control+Enter");
    await until("Ben to see Priya's comment", async () => /1 comment/.test(await bar(ben).innerText().catch(() => "")) || /1 comment/.test(await ben.frame().locator("body").innerText()));
    // The words of welcome of a new app lie over the page.
    const met = priya.button("Got it"); if (await met.isVisible()) await met.click();
    await bar(priya).getByRole("button", { name: "Back", exact: true }).click(); await bar(priya).getByRole("button", { name: "Close", exact: true }).click();
    await ben.press("Undo");
    for (const p of [asha, ben, priya, lee]) { await p.sees("#list", BEFORE); await p.sees("#visits", VISITS); }
  });
  await check("someone who may change only their own is told why and has nothing to press; someone who may only look too", async () => {
    for (const p of [priya, lee]) {
      await p.press("Records");
      const find = p.button("Find the same one twice");
      if (await find.count()) {
        await find.click(); await p.says("The same customer twice"); await p.picture(`9-${p.name.toLowerCase()}`);
        const go = p.button("Join into one");
        must((await go.count()) === 0 || (await go.isDisabled()), `${p.name} can press it`);
        console.log(`     ${p.name} reads: ${(await p.frame().locator("dialog[open] [role=alert]").allInnerTexts()).filter(Boolean).join(" / ")}`);
      } else { console.log(`     ${p.name} is not offered it: ${(await p.sheet()).replace(/\s+/g, " ").slice(0, 200)}`); await p.picture(`9-${p.name.toLowerCase()}`); }
    }
    await asha.sees("#list", BEFORE);
  });
  await check("no page reported an error", async () => { const all = [asha, ben, priya, lee].flatMap((p) => p.errors); must(all.length === 0, all.join(" | ")); });
} catch (e) { failed++; console.log(`FAIL setup: ${e.stack}`); }
finally {
  await browser?.close().catch(() => {});
  await Promise.all(procs.map(end));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed. Pictures in ${out}` : `All passed. Pictures in ${out}`);
process.exit(failed ? 1 : 0);
