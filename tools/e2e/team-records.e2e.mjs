// Records an app made in Builder shares with its workspace, for real (docs/design/builder-team-data.md): one `mini portal`, three
// `mini serve` hosts as three people in one workspace (Lee may only look), and a package made by Builder's own code, open in the real shell in
// Chromium on both. Then the Portal goes away and comes back, one person is taken out of the workspace, and sharing stops.
//   CHROME=/path/to/chromium node tools/e2e/team-records.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: a model writing the app (the page here is hand-written the way the prompts teach it).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : or; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = resolve(val("--out", join(tmpdir(), "mini-team-records")));
const tmp = mkdtempSync(join(tmpdir(), "mini-team-records-"));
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

const APP = "acme.deals";
const page = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main class="page"><h1>Deals</h1>
<form id="f" class="toolbar"><input id="name" class="field grow" aria-label="Deal" placeholder="Company"><button class="button primary">Add</button></form><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won","note":"text"}}}</script>
<script>
const deals = mini.table("deals"), list = document.getElementById("list");
function draw() {
  list.replaceChildren(...deals.all().map((d) => {
    const li = document.createElement("li"); li.className = "item"; li.dataset.name = d.name;
    const text = document.createElement("span"); text.className = "grow"; text.textContent = d.name + " · " + d.stage + (d.note ? " · " + d.note : "");
    const win = document.createElement("button"); win.className = "button"; win.textContent = "Won"; win.onclick = () => deals.update(d.id, { stage: "Won" });
    const note = document.createElement("button"); note.className = "button"; note.textContent = "Note"; note.onclick = () => deals.update(d.id, { note: "call back" });
    li.append(text, win, note); return li;
  }));
}
window.edit = (name, to) => deals.update(deals.all().find((d) => d.name === name).id, to);
window.people = () => mini.people().map((p) => p.name + (p.me ? "*" : "")).join(" ");
deals.onChange(draw); draw();
document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); const i = document.getElementById("name"); deals.add({ name: i.value }); i.value = ""; });
</script></body></html>`;

/** The package Builder itself makes. */
async function makePackage() {
  const vite = await import(createRequire(join(root, "apps/builder/package.json")).resolve("vite").replace(/index\.cjs$/, "dist/node/index.js"));
  const server = await vite.createServer({ configFile: false, root: join(root, "apps/builder"), logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const { installPackage } = await server.ssrLoadModule("/src/core/package.ts");
    const { withApp } = await server.ssrLoadModule("/src/core/app/history.ts");
    const { draftOf } = await server.ssrLoadModule("/src/core/blueprints.ts");
    const app = { html: page("Deals"), header: { name: "Deals", description: "The team's deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
    const draft = withApp({ ...draftOf("focus"), id: APP, name: "Deals", publisherId: "acme", publisherName: "Acme" }, app);
    const file = join(tmp, "deals.minipkg");
    writeFileSync(file, installPackage(draft));
    return file;
  } finally { await server.close(); }
}

const portal = { data: join(tmp, "portal"), port: await freePort() };
portal.url = `http://127.0.0.1:${portal.port}`;
const startPortal = async () => { portal.p = mini(["portal", "--data", portal.data, "--listen", `127.0.0.1:${portal.port}`], join(tmp, "portal-home")); await until("the portal", () => /Mini portal running at/.test(portal.p.text)); };
const pcall = (method, path, token, body) => json(method, `${portal.url}/portal/v1${path}`, token, body);

let browser, operator;
const idOf = async (org, email) => { const m = (await pcall("GET", `/orgs/${org}/members`, operator)).members.find((x) => (x.email ?? x.user?.email) === email); return m.userId ?? m.user?.id ?? m.id; };
async function person(name, invite, org, ws, file, role) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
  await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
  const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  const account = await call("POST", "/accounts", { portalUrl: portal.url, ...invite });
  if (role) await pcall("POST", `/workspaces/${ws}/members`, operator, { userId: await idOf(org, invite.email), role });
  await call("PUT", "/contexts/active", { account: account.id, org, workspace: `${account.id}/${ws}` });
  const r = await call("POST", "/apps/install", { source: { kind: "file", path: file } });
  if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  const context = await browser.newContext({ viewport: { width: 1180, height: 760 } });
  const view = await context.newPage();
  const errors = [];
  view.on("pageerror", (e) => errors.push(e.message));
  const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`)).at(-1);
  const open = async () => {
    await view.goto("about:blank"); await view.goto(`${url}/#/app/${APP}`);
    await until(`${name}'s app`, async () => {
      if (frame() && (await frame().locator("#list").count())) return true;
      const b = view.getByRole("button", { name: "Deals", exact: true }).first();
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
      return false;
    }, 30000);
  };
  await open();
  const self = {
    name, view, errors, call, url, people: () => frame().evaluate(() => window.people()), open, account,
    list: () => frame().locator("#list .item").evaluateAll((xs) => xs.map((x) => x.querySelector("span").textContent)),
    bar: () => frame().locator("[data-mini-team-bar]").textContent().catch(() => ""),
    press: (label) => frame().locator("[data-mini-team-bar]").getByRole("button", { name: label, exact: true }).click({ timeout: 8000 }),
    add: async (what) => { await frame().locator("#name").fill(what); await frame().locator("#f button").click(); },
    edit: (deal, change) => frame().locator("body").evaluate((_, [name, to]) => window.edit(name, to), [deal, change]),
    on: (deal, label) => frame().locator(`[data-name="${deal}"]`).getByRole("button", { name: label, exact: true }).click(),
    sees: (want, ms) => until(`${name} to see ${JSON.stringify(want)}`, async () => { self.last = await self.list(); return JSON.stringify(self.last) === JSON.stringify(want); }, ms).catch((e) => { throw new Error(`${e.message}; saw ${JSON.stringify(self.last)}`); }),
    says: (text, ms) => until(`${name}'s line to say "${text}"`, async () => { self.lastBar = await self.bar(); return self.lastBar.includes(text); }, ms).catch((e) => { throw new Error(`${e.message}; it says "${self.lastBar}"`); }),
    picture: (file) => view.screenshot({ path: join(out, `${file}.png`) }),
  };
  return self;
}

try {
  const file = await makePackage();
  await startPortal();
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.p.text)?.[1];
  const pw = () => randomBytes(12).toString("base64url");
  operator = (await pcall("POST", "/auth/register", null, { email: "op@e2e.test", name: "Operator", password: pw(), setupCode: code })).token;
  const org = (await pcall("POST", "/orgs", operator, { name: "Acme", slug: "acme" })).org.id;
  const ws = (await pcall("POST", `/orgs/${org}/workspaces`, operator, { name: "Sales" })).workspace.id;
  const invited = async (name) => { const email = `${name.toLowerCase()}@e2e.test`; return { email, name, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email, role: "member", workspaceIds: [ws] })).token }; };
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const invites = await Promise.all([invited("Sam"), invited("Kim"), invited("Lee")]);
  const [sam, kim, lee] = await Promise.all(["Sam", "Kim", "Lee"].map((name, i) => person(name, invites[i], org, ws, file, name === "Lee" ? "viewer" : "")));
  /** What the Agent and other apps get: the app's own action, run by the host with no page involved. */
  const action = (p, verb, input = {}) => p.call("POST", "/actions/invoke", { action: `${APP}.deals.${verb}.v1`, input }).then((r) => r.output ?? r.result ?? r);

  await check("records are private first: the Portal holds nothing", async () => {
    await sam.says("Only you can see these records");
    await sam.add("Acme"); await kim.add("Kim's own");
    await sam.sees(["Acme · New"]); await kim.sees(["Kim's own · New"]);
    await sam.picture("1-private");
  });
  await check("the connection goes while Sam shares: nothing of Sam's leaves, then or when others share later", async () => {
    const posts = /\/api\/v1\/collab\/workspace\/.*\/ops/;
    await sam.view.route(posts, (r) => r.abort());
    await sam.press("Share"); await sam.press("Share with my 1 record"); await sam.says("You are offline");
    await sam.view.unroute(posts); await sam.press("Cancel");
    await kim.press("Share"); await kim.press("Share without them"); await kim.says("Shared with Sales");
    await sam.says("Kim shares this app's records with Sales."); await sam.press("Open the shared records"); await sam.says("Shared with Sales");
    await new Promise((r) => setTimeout(r, 1500));
    await kim.sees([]); await sam.sees([]);
    await kim.press("Manage"); await kim.press("Stop sharing for everyone"); await kim.press("Stop sharing");
    await kim.sees(["Kim's own · New"]); await sam.sees(["Acme · New"]);
    await sam.says("Kim stopped sharing these records"); await sam.press("Got it");
  });
  await check("Sam shares, Kim is asked, joins and sees the same records", async () => {
    await sam.press("Share"); await sam.says("Share this app's records with Sales?"); await sam.picture("2-share");
    await sam.press("Share with my 1 record"); await sam.says("Shared with Sales");
    await kim.says("Sam shares this app's records with Sales."); await kim.picture("3-asked");
    await kim.press("Open the shared records"); await kim.sees(["Acme · New"]);
    await until("each to know who uses it", async () => (await sam.people()) === "Kim Sam*" && (await kim.people()) === "Kim* Sam", 8000);
  });
  await check("a change by one shows for the other", async () => {
    await kim.on("Acme", "Won"); await sam.sees(["Acme · Won"], 8000);
    await sam.add("Beta"); await kim.sees(["Acme · Won", "Beta · New"], 8000);
    await kim.picture("4-together");
    await kim.view.setViewportSize({ width: 420, height: 760 }); await kim.view.emulateMedia({ colorScheme: "dark" }); await kim.press("Manage");
    await kim.picture("4-narrow-dark"); await kim.press("Close");
    await kim.view.setViewportSize({ width: 1180, height: 760 }); await kim.view.emulateMedia({ colorScheme: "light" });
  });
  await check("the app's actions look up the shared records, not Kim's own, and change neither", async () => {
    const found = await until("the shared copy", async () => { const r = await action(kim, "list"); return r.total === 2 && r; }, 8000);
    must(JSON.stringify(found.items.map((d) => `${d.name} ${d.stage}`)) === JSON.stringify(["Acme Won", "Beta New"]), `it answered ${JSON.stringify(found)}`);
    must(/shared with the workspace/.test(found.note), "it does not say they are shared");
    const said = await action(kim, "add", { name: "From the Agent" }).then((r) => JSON.stringify(r), (e) => e.message);
    must(/Open Deals to add or change them\. The Agent does it with acme\.deals\.deals\.change-shared\.v1/.test(said), `adding answered ${said}`);
    await kim.sees(["Acme · Won", "Beta · New"]);
  });
  await check("Mini's Agent changes a shared deal: asked about it even in Full mode, sent as Kim, and seen by Sam", async () => {
    const agent = await kim.call("POST", "/agents", { name: "Helper", kind: "mcp" });
    await kim.call("PUT", "/settings", { "agent.mode": "full" });
    const ask = (verb, input) => json("POST", `${kim.url}/api/v1/actions/invoke`, agent.token, { action: `${APP}.deals.${verb}.v1`, input });
    // As an agent does over MCP: it asks, the person decides, and the same call runs once that is a yes.
    const settled = async (verb, input, decision) => {
      const r = await ask(verb, input);
      must(r.status === "pending", `it ran without asking: ${JSON.stringify(r)}`);
      await kim.call("POST", `/requests/${r.request}/decide`, { decision });
      if (decision === "allow_once") { const done = await ask(verb, input); must(done.status === "ok", `after a yes it answered ${JSON.stringify(done)}`); }
    };
    await settled("change-shared", { id: "Beta", stage: "Won" }, "deny");
    await settled("remove-shared", { id: "Beta" }, "deny");
    await sam.sees(["Acme · Won", "Beta · New"]);
    await settled("change-shared", { name: "From the Agent" }, "allow_once");
    await sam.sees(["Acme · Won", "Beta · New", "From the Agent · New"], 15000);
    const made = (await action(kim, "list")).items.find((d) => d.name === "From the Agent");
    must(made?.addedBy === "Kim", `it says it was added by ${made?.addedBy}`);
    // With the app closed, Mini opens it out of sight to answer.
    const shown = () => kim.view.frames().filter((f) => f.url().includes(`/apps/${APP}/`)).length;
    await kim.view.getByRole("button", { name: /^Search, open or ask/ }).first().focus();
    await kim.view.keyboard.press("ControlOrMeta+w");
    await until("the app to close", () => shown() === 0, 8000);
    await settled("remove-shared", { id: made.id }, "allow_once");
    must(shown() === 1, "nothing was opened out of sight");
    await sam.sees(["Acme · Won", "Beta · New"], 30000);
    await kim.open(); await kim.sees(["Acme · Won", "Beta · New"], 15000);
  });
  await check("someone who may only look: Lee sees the deals, and neither Lee's app nor Lee's Agent can change one", async () => {
    await lee.says("Sam shares this app's records with Sales."); await lee.press("Open the shared records");
    await lee.sees(["Acme · Won", "Beta · New"]); await lee.says("You can look but not change them.");
    for (const [verb, input] of [["change-shared", { id: "Beta", stage: "Won" }], ["change-shared", { name: "Lee's" }], ["remove-shared", { id: "Beta" }]]) {
      const said = await action(lee, verb, input).then((r) => JSON.stringify(r), (e) => e.message);
      must(/look at these records but not change them/.test(said), `${verb} answered ${said}`);
    }
    // Others cannot choose Lee, who may only look. Lee's own page still knows who Lee is, to say what is Lee's.
    must((await lee.people()) === "Kim Sam Lee*", `Lee is told ${await lee.people()}`);
    await sam.sees(["Acme · Won", "Beta · New"]);
  });
  await check("Kim has the app open twice: going back to Kim's own in one counts for both, and so does coming back", async () => {
    const second = await kim.view.context().newPage();
    await second.goto(`${kim.url}/#/app/${APP}`);
    const other = () => second.frames().filter((f) => f !== second.mainFrame() && f.url().includes(`/apps/${APP}/`)).at(-1);
    const line = () => other()?.locator("[data-mini-team-bar]").textContent().catch(() => "");
    await until("the second one to show the shared records", async () => (await line())?.includes("Shared with Sales"), 20000);
    await kim.press("Manage"); await kim.press("Use only my own records"); await kim.sees(["Kim's own · New"]);
    await until("the second one to follow", async () => (await line())?.includes("Only you can see these records"), 8000);
    await new Promise((r) => setTimeout(r, 1500));
    await kim.sees(["Kim's own · New"]);
    must((await action(kim, "list")).items[0]?.name === "Kim's own", "its actions answer from the shared records");
    await other().locator("[data-mini-team-bar]").getByRole("button", { name: "Open the shared records" }).click();
    await kim.sees(["Acme · Won", "Beta · New"], 8000);
    must(/shared with the workspace/.test((await action(kim, "list")).note ?? ""), "its actions answer from Kim's own records");
    await second.close();
  });
  await check("both change the same record at once: two different fields are both kept", async () => {
    await Promise.all([sam.on("Beta", "Won"), kim.on("Beta", "Note")]);
    for (const p of [sam, kim]) await p.sees(["Acme · Won", "Beta · Won · call back"], 8000);
  });
  await check("the Portal goes away: Kim still sees everything and keeps working; it arrives when the Portal is back", async () => {
    await end(portal.p);
    await kim.add("Written offline"); await kim.sees(["Acme · Won", "Beta · Won · call back", "Written offline · New"]);
    await kim.says("You are offline", 60000); await kim.picture("5-offline");
    await kim.open(); await kim.sees(["Acme · Won", "Beta · Won · call back", "Written offline · New"], 30000);
    await startPortal();
    await sam.sees(["Acme · Won", "Beta · Won · call back", "Written offline · New"], 90000);
  });
  await check("both change the same deal while Kim is offline: what only one touched is joined, the rest is asked, and a change can be taken back", async () => {
    const posts = /\/api\/v1\/collab\/workspace\/.*/;
    await kim.view.route(posts, (r) => r.abort());
    await kim.edit("Acme", { stage: "New", note: "Kim's words" }); await kim.edit("Beta", { note: "not this" }); await kim.edit("Written offline", { stage: "Won" });
    await kim.says("3 changes wait", 60000); await kim.press("3 waiting"); await kim.says("You changed Acme"); await kim.picture("6-waiting");
    await kim.press("Take back: You changed Beta"); await kim.says("You changed Written offline"); await kim.press("Close");
    must((await kim.list()).includes("Beta · Won · call back"), "Beta did not go back to what it was");
    await sam.edit("Acme", { note: "Sam's words" }); await sam.sees(["Acme · Won · Sam's words", "Beta · Won · call back", "Written offline · New"]);
    await kim.view.unroute(posts);
    await kim.says("You and Sam both changed Acme.", 90000);
    await sam.sees(["Acme · New · Sam's words", "Beta · Won · call back", "Written offline · Won"], 8000);
    await kim.press("Choose"); await kim.picture("6-choose"); await kim.press("Use mine: Note of Acme");
    for (const p of [sam, kim]) await p.sees(["Acme · New · Kim's words", "Beta · Won · call back", "Written offline · Won"], 8000);
  });
  await check("Kim is taken out of the workspace: Mini moves Kim to Personal, where the app and its actions show nothing of it", async () => {
    await pcall("DELETE", `/workspaces/${ws}/members/${await idOf(org, "kim@e2e.test")}`, operator);
    // Kim's own records in Sales are kept under Sales, as every app's are, so they are not shown in Personal either.
    await kim.view.getByText("Personal", { exact: true }).first().waitFor({ timeout: 60000 });
    await kim.sees([]);
    must((await kim.bar()) === "", `the line still says "${await kim.bar()}"`);
    const left = await action(kim, "list");
    must(left.total === 0 && !left.note, `its actions still answer ${JSON.stringify(left)}`);
    await kim.picture("7-removed");
  });
  await check("Sam stops sharing and keeps a copy; the Portal answers that it is off", async () => {
    await sam.press("Manage"); await sam.picture("7-manage"); await sam.press("Stop sharing for everyone"); await sam.says("Stop sharing for everyone?"); await sam.picture("8-stop");
    await sam.press("Stop and keep a copy for me"); await sam.says("Only you can see these records");
    // Acme was Sam's own and is there twice: the copy is what the team made of it, not what Sam started with.
    await sam.sees(["Acme · New · Kim's words", "Beta · Won · call back", "Written offline · Won"]);
  });
  await check("no page reported an error", async () => { must(!sam.errors.length && !kim.errors.length && !lee.errors.length, [...sam.errors, ...kim.errors, ...lee.errors].join(" | ")); });
} catch (e) { failed++; console.log(`FAIL setup: ${e.stack}`); }
finally {
  await browser?.close().catch(() => {});
  await Promise.all(procs.map(end));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed. Pictures in ${out}` : `All passed. Pictures in ${out}`);
process.exit(failed ? 1 : 0);
