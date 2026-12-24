// Giving an app made in Builder to other people, for real (docs/design/builder-share.md): one `mini portal`, a workspace admin (Asha)
// and two members (Ravi, Priya) in one workspace, the organization's owner (Olga), and someone with no account (Lee), each with their own `mini serve` and Mini's real
// window in Chromium. Asha builds an app and shares it with one person, who adds it from the inbox; then a newer version, its records,
// stopping, an owner who turns "Members share their own apps" off and on in Settings, a member who then has to ask, and the app as a file for someone outside.
//   CHROME=/path/to/chromium node tools/e2e/builder-share.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: a model writing the app (a stand-in on this computer answers with a fixed page).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : or; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = resolve(val("--out", join(tmpdir(), "mini-builder-share")));
const tmp = mkdtempSync(join(tmpdir(), "mini-builder-share-"));
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = netServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v, e; try { v = await fn(); } catch (x) { e = x; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}${e ? `: ${e.message.split("\n")[0]}` : ""}`); await sleep(100); } };
const must = (ok, message) => { if (!ok) throw new Error(message); };
const procs = [];
function mini(args, home) {
  mkdirSync(home, { recursive: true });
  const p = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "" }, stdio: ["ignore", "pipe", "pipe"] });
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
const check = async (name, fn) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); for (const p of people) await p.picture(`failed-${failed}-${p.name}`).catch(() => {}); } };

// The stand-in model: the first ask of an app is planned, then written; anything else is "nothing to change". Asked to
// draw an icon or a picture (docs/design/builder-drawing.md), it has none, so the app keeps the plain icon it is given.
const page = (name, heading) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title></head><body><main class="page"><h1>${heading}</h1>
<form id="add" class="toolbar"><input id="who" class="field grow" aria-label="Name" placeholder="Name"><button class="button primary">Add</button></form><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>{"orders":{"one":"order","title":"who","fields":{"who":"text!","paid":"yesno"}}}</script>
<script>
const orders = mini.table("orders"), list = document.getElementById("list");
function draw() { list.replaceChildren(...orders.all().map((o) => { const li = document.createElement("li"); li.className = "item"; li.textContent = o.who; return li; })); }
orders.onChange(draw); draw();
document.getElementById("add").addEventListener("submit", (e) => { e.preventDefault(); const who = document.getElementById("who"); if (who.value.trim()) orders.add({ who: who.value.trim() }); who.value = ""; });
</script></body></html>`;
const answer = (name, heading) => `@@SAY ${name} is ready.\n@@APP\n${JSON.stringify({ name, description: `${name} for the team.`, icon: "list", permissions: ["storage.kv"] })}\n@@END\n${page(name, heading)}\n`;
const plan = (name) => `APP: ${name} - a list the team keeps together.\nFOR: A small team.\nDATA: a table of orders: who, paid.\nVIEWS: One view: the list.\nSCREEN: The list, and a field to add to it.\nFEATURES:\n- Add → puts it in the list.\nMINI: Permissions: "storage.kv".\nDONE WHEN: Adding a name shows it in the list.\n`;
let next = [];
const llm = createServer((q, s) => {
  if (q.method === "GET") { s.writeHead(200, { "content-type": "application/json" }); return s.end(JSON.stringify({ data: [{ id: "stand-in" }] })); }
  let b = "";
  q.on("data", (d) => { b += d; });
  q.on("end", () => {
    const body = JSON.parse(b), text = /You draw (app icons|the pictures)/.test(b) ? "@@OK" : next.shift() ?? "@@OK";
    if (!body.stream) { s.writeHead(200, { "content-type": "application/json" }); return s.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); }
    s.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o) => s.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: "stand-in", choices: [o] })}\n\n`);
    send({ index: 0, delta: { content: text } }); send({ index: 0, delta: {}, finish_reason: "stop" });
    return s.end("data: [DONE]\n\n");
  });
});
const llmPort = await freePort();
await new Promise((r) => llm.listen(llmPort, "127.0.0.1", r));

const BUILDER = "dev.mini.builder";
let browser;
const people = [];
async function person(name, portalUrl, invite, at) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
  await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
  const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  if (invite) {
    const account = await call("POST", "/accounts", { portalUrl, ...invite });
    await at.joined?.();
    await call("PUT", "/contexts/active", { account: account.id, org: at.org, workspace: `${account.id}/${at.ws}` });
    const r = await call("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: BUILDER }, scope: { kind: "user" } });
    if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.map((c) => c.id) });
    await call("POST", "/models/providers", { id: "standin", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${llmPort}/v1`, models: ["stand-in"], default: true, contextWindow: 200000 });
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, acceptDownloads: true });
  const view = await context.newPage();
  view.setDefaultTimeout(8000);
  const errors = [];
  view.on("pageerror", (e) => errors.push(e.message));
  await view.goto(`${url}/`);
  const frame = (id) => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${id}/`)).at(-1);
  const box = () => view.getByRole("dialog").last();
  const self = {
    name, view, call, errors, frame, box,
    press: (label) => box().getByRole("button", { name: label, exact: true }).click(),
    choose: (label) => box().locator("label").filter({ hasText: label }).first().click(),
    says: (text, ms) => until(`${name}'s window to say "${text}"`, async () => { self.last = (await box().innerText()).replace(/\s+/g, " "); return self.last.includes(text); }, ms).catch((e) => { throw new Error(`${e.message}; it says "${self.last}"`); }),
    apps: async () => { const r = await call("GET", "/apps"); return r.apps ?? r; },
    has: async (id) => (await self.apps()).find((a) => a.id === id)?.version,
    offered: async (id) => JSON.stringify(await call("GET", "/catalog")).includes(`"${id}"`),
    unread: async () => Number(/(\d+) unread/.exec(await view.locator('[aria-label^="Inbox"]').first().getAttribute("aria-label"))?.[1] ?? 0),
    openInbox: async () => { await view.locator('[aria-label^="Inbox"]').first().click(); return view.locator('[role="dialog"][aria-label="Inbox"]'); },
    library: async () => { await call("POST", "/views/open", { appId: "core", viewId: "library" }); await view.getByRole("heading", { name: "Library" }).first().waitFor(); },
    build: async (ask, replies, version) => {
      next = replies;
      if (!frame(BUILDER)) { await view.getByRole("button", { name: "Builder", exact: true }).first().click(); await until("Builder", () => frame(BUILDER)); }
      else await view.getByRole("button", { name: "Builder", exact: true }).first().click();
      const f = frame(BUILDER);
      await f.locator("textarea").first().fill(ask);
      await f.locator("textarea").first().press("Enter");
      await until(`version ${version}`, async () => (await f.locator("header").first().innerText()).includes(`Version ${version}`), 30000);
    },
    share: async () => { if (await view.getByRole("heading", { name: "Settings", exact: true }).first().isVisible()) await view.getByRole("button", { name: "Builder", exact: true }).first().click(); await frame(BUILDER).getByRole("button", { name: "Share", exact: true }).click(); await view.getByRole("dialog").first().waitFor({ timeout: 20000 }); await until("what is shared now", async () => /Who gets it|You are not in a team/.test(await box().innerText())); },
    picture: async (file) => { await sleep(300); await view.screenshot({ path: join(out, `${file}.png`) }); },
  };
  people.push(self);
  return self;
}

try {
  const portalPort = await freePort(), portalUrl = `http://127.0.0.1:${portalPort}`;
  const portal = mini(["portal", "--data", join(tmp, "portal"), "--listen", `127.0.0.1:${portalPort}`], join(tmp, "portal-home"));
  await until("the portal", () => /Mini portal running at/.test(portal.text));
  const pcall = (method, path, token, body) => json(method, `${portalUrl}/portal/v1${path}`, token, body);
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.text)?.[1];
  const pw = () => randomBytes(12).toString("base64url");
  const operatorPassword = pw();
  const operator = (await pcall("POST", "/auth/register", null, { email: "op@e2e.test", name: "Operator", password: operatorPassword, setupCode: code })).token;
  const org = (await pcall("POST", "/orgs", operator, { name: "Acme", slug: "acme" })).org.id;
  const ws = (await pcall("POST", `/orgs/${org}/workspaces`, operator, { name: "Sales" })).workspace.id;
  const invited = async (name) => { const email = `${name.toLowerCase()}@e2e.test`; return { email, name, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email, role: "member", workspaceIds: [ws] })).token }; };
  const admin = async () => { const m = (await pcall("GET", `/orgs/${org}/members`, operator)).members.find((x) => (x.email ?? x.user?.email) === "asha@e2e.test"); await pcall("POST", `/workspaces/${ws}/members`, operator, { userId: m.userId ?? m.user?.id, role: "admin" }); };
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const invites = await Promise.all(["Asha", "Ravi", "Priya"].map(invited));
  const [asha, ravi, priya, lee] = await Promise.all([
    person("Asha", portalUrl, invites[0], { org, ws, joined: admin }), person("Ravi", portalUrl, invites[1], { org, ws }), person("Priya", portalUrl, invites[2], { org, ws }), person("Lee"),
  ]);
  let id, file, olga;

  await check("Asha builds an app, and Share says who would get it and what goes with it before anything is sent", async () => {
    await asha.build("Lunch orders for the team", [plan("Team lunch"), answer("Team lunch", "Team lunch")], 1);
    await asha.share();
    await asha.says("Everyone in Sales");
    await asha.says("This does not share your records");
    const listed = await pcall("GET", `/orgs/${org}/listings`, operator);
    must(listed.listings.length === 0, "something was listed before Share was pressed");
    await asha.picture("1-sender-share");
  });

  await check("shared with Ravi only: Ravi is told, and Priya neither hears of it nor finds it", async () => {
    await asha.choose("Only people I choose");
    await asha.choose("Ravi");
    await asha.press("Share");
    await asha.says("Shared with Ravi");
    await asha.press("Done");
    await until("Ravi's inbox", async () => (await ravi.unread()) === 1);
    id = (await pcall("GET", `/orgs/${org}/listings`, operator)).listings[0].packageId;
    must(await ravi.offered(id), "Ravi's catalogue does not have it");
    must(!(await priya.offered(id)), "Priya's catalogue has it");
    must((await priya.unread()) === 0, "Priya was told");
  });

  await check("Ravi adds it from the inbox with one press, for themselves only, and opens it", async () => {
    const inbox = await ravi.openInbox();
    must((await inbox.innerText()).includes("Asha shared an app with you"), "the inbox does not say who shared it");
    await ravi.picture("2-receiver-inbox");
    await inbox.getByRole("button", { name: /See the app/ }).click();
    await ravi.says("Add Team lunch?");
    await ravi.says("Shared by Asha");
    must(!(await ravi.has(id)), "it was added before the press");
    await ravi.picture("3-receiver-add");
    await ravi.press("Add");
    await ravi.says("Team lunch is ready");
    await ravi.press("Open Team lunch");
    await until("the app to open", async () => (await ravi.frame(id).locator("h1").innerText()) === "Team lunch");
    must((await ravi.apps()).find((a) => a.id === id).scope.kind === "user", "it was added for more than Ravi");
  });

  await check("a newer version is sent to the same person, who gets it with one press and no second notice", async () => {
    await asha.build("Call it Lunch this week", [answer("Team lunch", "Lunch this week")], 2);
    await asha.share();
    await asha.says("They have an earlier version.");
    await asha.picture("4-sender-new-version");
    await asha.press("Send this version");
    await asha.says("New version sent");
    await asha.press("Done");
    const before = await ravi.has(id);
    await ravi.view.getByRole("button", { name: /Update available.*Team lunch/ }).first().click({ timeout: 20000 });
    await until("the new version", async () => { const now = await ravi.has(id); return now && now !== before; });
    must((await ravi.unread()) === 0, "a version made another notice");
  });

  await check("its records are a choice of their own, asked again in the app, and nothing is shared before that press", async () => {
    const b = asha.frame(BUILDER);
    await b.getByRole("button", { name: "Publish", exact: true }).click();
    await b.getByRole("button", { name: "Add to my Mini", exact: true }).click();
    await asha.says("Team lunch is ready");
    must((await asha.has(id)) === (await ravi.has(id)), "Asha's own copy is another version than the shared one");
    await asha.press("Done");
    await asha.share();
    await asha.choose("The app and its records");
    await asha.says("not only the people you chose");
    await asha.picture("5-sender-records");
    await asha.press("Share its records");
    const line = (p) => p.frame(id).locator("[data-mini-team-bar]");
    await until("the app's question", async () => (await line(asha).innerText()).includes("Share this app's records with Sales?"));
    must((await line(ravi).innerText()).includes("Only you can see these records"), "Ravi was offered records before the press");
    await line(asha).getByRole("button", { name: "Share with Sales" }).click();
    await until("Ravi to be asked", async () => (await line(ravi).innerText()).includes("Asha shares this app's records with Sales."));
    await ravi.picture("6-receiver-records");
  });

  await check("stopped, nobody new can add it, and Ravi keeps the copy", async () => {
    await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    await asha.share();
    await asha.press("Stop sharing");
    await asha.says("People who added it keep their copy");
    await asha.press("Stop sharing");
    await asha.says("Sharing stopped");
    await asha.press("Done");
    await until("the catalogue without it", async () => !(await ravi.offered(id)));
    must(await ravi.has(id), "Ravi lost the copy");
  });

  const SWITCH = "Members share their own apps";
  // A window that has just opened may not hear the first call, so it is asked again.
  const settings = async (who) => {
    const s = who.view.getByRole("switch", { name: SWITCH, exact: true });
    await until(`Settings in ${who.name}'s window`, async () => { await who.call("POST", "/views/open", { appId: "core", viewId: "settings", params: { section: "accounts" } }); await sleep(700); return s.isVisible(); });
    await s.evaluate((el) => el.scrollIntoView({ block: "center" }));
    return s;
  };
  const inForce = async () => (await pcall("GET", `/orgs/${org}/policy`, operator)).policies.publishing?.json;
  const isOn = async (s) => (await s.getAttribute("aria-checked")) === "true";

  await check("the organization's owner turns the switch off in Settings; a member and the workspace's admin see it change and cannot press it; the policy says the same", async () => {
    // Other publishing rules are in force, and someone is working on a draft of them.
    await pcall("PUT", `/orgs/${org}/policies/publishing`, operator, { publishRequires: "member", approverCanApproveOrg: true });
    await pcall("POST", `/orgs/${org}/policies/publishing/publish`, operator, {});
    await pcall("PUT", `/orgs/${org}/policies/publishing`, operator, { publishRequires: "developer", approverCanApproveOrg: true });
    olga = await person("Olga", portalUrl, { email: "op@e2e.test", password: operatorPassword }, { org, ws });
    const mine = await settings(olga), his = await settings(ravi), hers = await settings(asha);
    must(await isOn(mine) && await isOn(his) && await isOn(hers), "the switch is not on to begin with");
    must(await mine.isEnabled() && await his.isDisabled() && await hers.isDisabled(), "the wrong person can press the switch");
    must(/Set by your organisation/.test(await ravi.view.locator('[data-setting="org-sharing"]').innerText()), "Ravi is not told who sets it");
    await olga.picture("11-admin-switch-on");
    await mine.click();
    await until("the switch to be off for Olga", async () => !(await isOn(mine)));
    await until("Ravi's window to follow by itself", async () => !(await isOn(his)));
    await until("the notice to go", async () => (await olga.view.getByText("An admin now approves each app").count()) === 0, 15000);
    await olga.picture("12-admin-switch-off");
    await olga.view.emulateMedia({ colorScheme: "dark" });
    await olga.view.setViewportSize({ width: 560, height: 820 });
    await mine.evaluate((el) => el.scrollIntoView({ block: "center" }));
    must(await mine.isVisible(), "the switch is cut off in a narrow window");
    await olga.picture("14-narrow-dark");
    await olga.view.setViewportSize({ width: 1280, height: 820 });
    await olga.view.emulateMedia({ colorScheme: "light" });
    await ravi.picture("13-member-sees-switch");
    const now = await inForce();
    must(now.memberShare === false && now.publishRequires === "member" && now.approverCanApproveOrg === true, `in force: ${JSON.stringify(now)}`);
  });

  await check("where the organization wants it, a member asks; the admin says no with a reason, then yes, and only then does Priya hear of it", async () => {
    await ravi.build("Who sits where", [plan("Desk bookings"), answer("Desk bookings", "Desk bookings")], 1);
    await ravi.share();
    await ravi.says("An admin of Sales says yes before anyone gets it.");
    await ravi.press("Ask to share");
    await ravi.says("Waiting for an admin");
    await ravi.press("Done");
    const answerIt = async () => {
      await until("Asha's inbox", async () => (await asha.unread()) >= 1);
      const inbox = await asha.openInbox();
      await inbox.locator("[data-inbox-row]").filter({ hasText: "Desk bookings" }).first().getByRole("button", { name: /Answer/ }).click();
      await asha.says("Ravi asks to share Desk bookings");
    };
    await answerIt();
    await asha.picture("7-admin-answers");
    await asha.press("Say no…");
    await asha.box().locator("input").fill("Add the floor, please");
    await asha.press("Say no");
    await until("Ravi to hear no", async () => (await ravi.unread()) === 1);
    must((await priya.unread()) === 0, "Priya heard of an app that was refused");
    await ravi.build("Add the floor", [answer("Desk bookings", "Desk bookings by floor")], 2);
    await ravi.share();
    await ravi.says("Add the floor, please");
    await ravi.press("Ask to share");
    await ravi.says("Waiting for an admin");
    await ravi.press("Done");
    await answerIt();
    await asha.press("Let them share it");
    await until("Priya to hear", async () => (await priya.unread()) === 1);
    await priya.library();
    await until("the app on top of the Library", async () => (await priya.view.locator(".lib-shared").first().innerText()).includes("Shared by Ravi"));
    await priya.picture("8-receiver-library");
  });

  await check("where nobody is asked first, the member sends the next version themselves", async () => {
    const s = await settings(olga);
    must(!(await isOn(s)), "the switch does not show what is in force");
    await s.click();
    await until("the switch to be on", () => isOn(s));
    must((await inForce()).memberShare === true, "the policy does not follow the switch");
    const asked = await asha.unread();
    await ravi.build("Add the window seats", [answer("Desk bookings", "Desk bookings by window")], 3);
    await ravi.share();
    must(!(await ravi.box().innerText()).includes("says yes before anyone gets it"), "Ravi is told to wait for an admin");
    await ravi.picture("8b-member-shares");
    await ravi.press("Send this version");
    await ravi.says("New version sent");
    await ravi.press("Done");
    must((await asha.unread()) === asked, "an admin was asked");
  });

  await check("someone outside gets the app as a file, and chooses it without knowing its path", async () => {
    await asha.share();
    await asha.press("Someone outside?");
    await asha.says("never your records");
    await asha.picture("9-sender-file");
    const [download] = await Promise.all([asha.view.waitForEvent("download"), asha.press("Save the file")]);
    file = join(tmp, download.suggestedFilename());
    await download.saveAs(file);
    must(file.endsWith("Team lunch.minipkg"), `the file is called ${file}`);
    await asha.press("Done");
    await lee.view.getByRole("button", { name: "Skip for now" }).click();
    await lee.library();
    await lee.view.getByRole("button", { name: "More Library actions" }).click();
    await lee.view.getByRole("menuitem", { name: /Install from file/ }).click();
    await lee.view.locator('input[type="file"]').setInputFiles(file);
    await lee.says("Ready to install Team lunch.");
    await lee.picture("10-outsider-file");
    await lee.press("Continue");
    await until("Lee to have it", async () => lee.has(id));
    await lee.says("Team lunch is ready");
  });

  await check("no page errors in any window", async () => { const all = people.flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`)); must(all.length === 0, all.join(" / ")); });
  console.log(`\n${failed ? `${failed} failed` : "all passed"} · pictures in ${out}`);
} catch (e) {
  failed++;
  console.log(`FAIL setup: ${e.stack}`);
} finally {
  await browser?.close();
  llm.close();
  await Promise.all(procs.map(end));
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
