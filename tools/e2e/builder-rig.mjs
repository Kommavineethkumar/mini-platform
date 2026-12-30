// Shared by the end-to-end checks of what people do with an app made in Builder (builder-share, builder-update): one `mini portal`,
// people in one workspace, each with their own `mini serve` and Mini's real window in Chromium, and a stand-in model on this
// computer that answers with fixed pages. One run per process.
//   CHROME=/path/to/chromium node tools/e2e/<name>.e2e.mjs [--binary target/debug/mini] [--out DIR] [--bail]
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

/** The words a person sees in a place on the page. */
export const words = (place, options) => place.innerText(options);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (option, or) => { const i = process.argv.indexOf(option); return i > 0 ? process.argv[i + 1] : or; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const name = basename(process.argv[1] ?? "builder").replace(/\.e2e\.mjs$/, "");
export const out = resolve(val("--out", join(tmpdir(), `mini-${name}`)));
export const tmp = mkdtempSync(join(tmpdir(), `mini-${name}-`));
mkdirSync(out, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = netServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v, e; try { v = await fn(); } catch (x) { e = x; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}${e ? `: ${e.message.split("\n")[0]}` : ""}`); await sleep(100); } };
export const must = (ok, message) => { if (!ok) throw new Error(message); };
/**
 * Presses `button` until `then` holds: Chrome can lose a press in the first milliseconds after a view comes back into sight, and a
 * window that still grows can move a button from under it. `at`: when it was pressed already.
 */
export const pressUntil = (what, button, then, at = 0) => {
  return until(what, async () => {
    if (await then()) return true;
    if (Date.now() - at > 3000) { at = Date.now(); await button.click({ timeout: 2000 }).catch(() => {}); }
    return then();
  });
};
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
export const check = async (name, fn) => { if (failed && process.argv.includes("--bail")) return; const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); for (const p of people) await p.picture(`failed-${failed}-${p.name}`).catch(() => {}); } };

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
export const answer = (name, heading) => written(name, page(name, heading));
/** A model's whole answer for an app: its header, then its page. */
export const written = (name, html, permissions = ["storage.kv"]) => `@@SAY ${name} is ready.\n@@APP\n${JSON.stringify({ name, description: `${name} for the team.`, icon: "list", permissions })}\n@@END\n${html}\n`;
export const plan = (name) => `APP: ${name} - a list the team keeps together.\nFOR: A small team.\nDATA: a table of orders: who, paid.\nVIEWS: One view: the list.\nSCREEN: The list, and a field to add to it.\nFEATURES:\n- Add → puts it in the list.\nMINI: Permissions: "storage.kv".\nDONE WHEN: Adding a name shows it in the list.\n`;
let next = [], means = "";
/** What the stand-in says a change means for the people who use the app (docs/design/builder-says-first.md), until it is told otherwise. */
export const tells = (text) => { means = text; };
/** What the stand-in model answers next, one answer per request. */
export const replies = (list) => { next = list; };
const llm = createServer((q, s) => {
  if (q.method === "GET") { s.writeHead(200, { "content-type": "application/json" }); return s.end(JSON.stringify({ data: [{ id: "stand-in" }] })); }
  let b = "";
  q.on("data", (d) => { b += d; });
  q.on("end", () => {
    const body = JSON.parse(b), asked = JSON.stringify(body.messages ?? b);
    // A larger change to an app is planned first. A check that has no plan of its own among its answers gets a plain one.
    const text = /You draw (app icons|the pictures)/.test(b) ? "@@OK" : asked.includes("you say what the change means for the people") ? means : asked.includes("write a short change plan") && !next[0]?.startsWith("CHANGE:") ? "CHANGE: as asked.\n" : next.shift() ?? "@@OK";
    if (!body.stream) { s.writeHead(200, { "content-type": "application/json" }); return s.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); }
    s.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o) => s.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: "stand-in", choices: [o] })}\n\n`);
    send({ index: 0, delta: { content: text } }); send({ index: 0, delta: {}, finish_reason: "stop" });
    return s.end("data: [DONE]\n\n");
  });
});
const llmPort = await freePort();
await new Promise((r) => llm.listen(llmPort, "127.0.0.1", r));

export const BUILDER = "dev.mini.builder";
/** The stand-in model as a provider, for `POST /models/providers`. */
export const standIn = { id: "standin", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${llmPort}/v1`, models: ["stand-in"], default: true, contextWindow: 200000 };
let browser;
export const people = [];
export async function person(name, portalUrl, invite, at) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  let p, token;
  const start = async () => {
    p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
    await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
    token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  };
  await start();
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  if (invite) {
    const account = await call("POST", "/accounts", { portalUrl, ...invite });
    await at.joined?.();
    await call("PUT", "/contexts/active", { account: account.id, org: at.org, workspace: `${account.id}/${at.ws}` });
    const r = await call("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: BUILDER }, scope: { kind: "user" } });
    if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.map((c) => c.id) });
    await call("POST", "/models/providers", standIn);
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
    /** Their Mini quits, comes back on the same profile and address, or stops answering without going away. */
    quit: () => end(p), start, freeze: () => p.kill("SIGSTOP"), thaw: () => p.kill("SIGCONT"),
    press: async (label) => {
      const button = box().getByRole("button", { name: label, exact: true });
      await button.click();
      if (label.startsWith("Open ")) await pressUntil(`"${label}" to be taken`, button, async () => (await button.count()) === 0, Date.now());
    },
    /** After "Add to my Mini": Mini's review, pressed through when there is one, until the app is there. Answers with its id. */
    adds: (app) => until(`${app} in ${name}'s Mini`, async () => {
      const id = (await self.apps()).find((a) => a.manifest.name === app)?.id;
      if (id) return id;
      const go = box().getByRole("button", { name: /^(Add|Install)$/ });
      if (await go.count()) await go.last().click({ timeout: 1000 }).catch(() => {});
      return null;
    }, 20000),
    choose: (label) => box().locator("label").filter({ hasText: label }).first().click(),
    says: (text, ms) => until(`${name}'s window to say "${text}"`, async () => { self.last = (await words(box())).replace(/\s+/g, " "); return self.last.includes(text); }, ms).catch((e) => { throw new Error(`${e.message}; it says "${self.last}"`); }),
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
      await until(`version ${version}`, async () => {
        const allow = f.getByRole("button", { name: "Allow", exact: true }); // a change that uses something new waits for this
        if (await allow.isVisible()) await allow.click();
        return (await words(f.locator("header").first())).includes(`Version ${version}`);
      }, 30000);
    },
    // Pressed again after a moment: Chrome can lose a press in the first milliseconds after a view comes back into sight.
    share: async () => { if (await view.getByRole("heading", { name: "Settings", exact: true }).first().isVisible()) await view.getByRole("button", { name: "Builder", exact: true }).first().click(); await frame(BUILDER).getByRole("button", { name: "Share", exact: true }).click(); const ask = frame(BUILDER).getByRole("dialog", { name: "Share this version?" }); let at = Date.now(); await until("the Share window", async () => { if (Date.now() - at > 3000) { at = Date.now(); await frame(BUILDER).getByRole("button", { name: "Share", exact: true }).click({ timeout: 1000 }).catch(() => {}); } if (await ask.count()) await ask.getByRole("button", { name: "Share", exact: true }).click({ timeout: 1000 }).catch(() => {}); return view.getByRole("dialog").first().isVisible(); }); await until("what is shared now", async () => /Who gets it|You are not in a team/.test(await words(box()))); },
    picture: async (file, of = view) => { await sleep(300); await of.screenshot({ path: join(out, `${file}.png`) }); },
  };
  people.push(self);
  return self;
}


/** The Portal with one workspace, Sales, and its people: the first is its admin, "Lee" has no account. */
export async function team(names) {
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
  const email = (name) => `${name.toLowerCase()}@e2e.test`;
  const invited = async (name) => ({ email: email(name), name, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email: email(name), role: "member", workspaceIds: [ws] })).token });
  const admin = async () => { const m = (await pcall("GET", `/orgs/${org}/members`, operator)).members.find((x) => (x.email ?? x.user?.email) === email(names[0])); await pcall("POST", `/workspaces/${ws}/members`, operator, { userId: m.userId ?? m.user?.id, role: "admin" }); };
  // `--dist` (builder-saved-data): a page this script serves itself may call the Mini on this computer.
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server", ...(process.argv.includes("--dist") ? ["--disable-features=LocalNetworkAccessChecks"] : [])] });
  const all = await Promise.all(names.map(async (name, i) => (name === "Lee" ? person(name) : person(name, portalUrl, await invited(name), { org, ws, ...(i === 0 ? { joined: admin } : {}) }))));
  return { all, portalUrl, pcall, operator, operatorPassword, org, ws };
}

/** Runs the checks, closes everything and ends the process. */
export async function run(checks) {
  try {
    await checks();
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
}
