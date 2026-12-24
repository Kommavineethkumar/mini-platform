#!/usr/bin/env node
// End-to-end check of the Agent app against a real Mini host (test-only; not part of the package).
//
//   MINI_HOST_BIN=<binary that prints "READY http://host:port <shellToken>"> node apps/agent/test/e2e/agent.e2e.mjs
//   or MINI_HOST_URL=http://127.0.0.1:7410 MINI_SHELL_TOKEN=… node apps/agent/test/e2e/agent.e2e.mjs
//
// 1. packs and installs Agent + Notes, configures a model provider (a scripted OpenAI-compatible mock started here),
// 2. headless: agent.ask.v1 through the dispatcher; the agent's notes.create.v1 raises a request, which we allow,
// 3. UI: loads the Agent view in a stand-in shell frame in headless Chrome, sends a prompt, allows the request,
//    waits for the answer, and screenshots the chat, the side panel and the run inspector.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { startMockModel } from "./mock-model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const out = process.env.OUT ?? join(root, "apps/agent/test/e2e/out");
mkdirSync(out, { recursive: true });
const log = (...a) => console.log("[e2e]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`assertion failed: ${m}`);
};

// ---------------------------------------------------------------- host
let hostProc;
async function startHost() {
  if (process.env.MINI_HOST_URL) return { url: process.env.MINI_HOST_URL, shell: process.env.MINI_SHELL_TOKEN };
  const bin = process.env.MINI_HOST_BIN;
  if (!bin) throw new Error("set MINI_HOST_BIN or MINI_HOST_URL + MINI_SHELL_TOKEN");
  const profile = mkdtempSync(join(tmpdir(), "mini-agent-e2e-"));
  hostProc = spawn(bin, [profile, process.env.MINI_PORT ?? "7431"], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((res, rej) => {
    let buf = "";
    hostProc.stdout.on("data", (d) => {
      buf += d;
      const m = /READY (\S+) (\S+)/.exec(buf);
      if (m) res({ url: m[1], shell: m[2] });
    });
    hostProc.on("exit", (c) => rej(new Error(`host exited ${c}`)));
  });
}

const H = await startHost();
log("host", H.url);
async function api(method, path, body, token = H.shell) {
  const r = await fetch(`${H.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let v;
  try {
    v = JSON.parse(t);
  } catch {
    v = t;
  }
  return { status: r.status, body: v };
}

let model;
try {
  // ---------------------------------------------------------------- install
  const pkgs = mkdtempSync(join(tmpdir(), "mini-agent-pkgs-"));
  execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "agent,notes", "--out", pkgs, "--quiet"], { stdio: "inherit" });
  for (const id of ["dev.mini.notes", "dev.mini.agent"]) {
    let r = await api("POST", "/apps/install", { source: { kind: "file", path: join(pkgs, `${id}.minipkg`) }, scope: { kind: "user" } });
    if (r.body?.status === "review") {
      const rv = r.body.review;
      const grants = (rv.capabilities ?? rv.grants ?? rv.manifest?.capabilities ?? []).map((c) => (typeof c === "string" ? c : c.id ?? c.capability));
      r = await api("POST", "/apps/install/confirm", { reviewId: rv.id ?? rv.reviewId, grants });
    }
    assert(r.status < 300, `install ${id}: ${JSON.stringify(r.body)}`);
    log("installed", id);
  }

  // ---------------------------------------------------------------- model provider (mock)
  model = await startMockModel(0);
  const pr = await api("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  assert(pr.status < 300, `provider: ${JSON.stringify(pr.body)}`);
  // The host's agent mode defaults to "ask": notes.create.v1 (local) will need the person's approval.

  // Allow whatever the agent asks for (as the person would in Requests), recording what was asked.
  const decided = [];
  let approving = true;
  const approver = (async () => {
    while (approving) {
      const r = await api("GET", "/requests?status=pending");
      const list = Array.isArray(r.body) ? r.body : r.body?.requests ?? [];
      for (const q of list) {
        if (decided.includes(q.id)) continue;
        await sleep(Number(process.env.APPROVE_DELAY_MS ?? 600));
        const d = await api("POST", `/requests/${q.id}/decide`, { decision: "allow_task" });
        decided.push(q.id);
        log("allowed", q.id, q.action, d.status);
      }
      await sleep(250);
    }
  })();

  // ---------------------------------------------------------------- headless: agent.ask.v1
  const ask = await api("POST", "/actions/invoke", { action: "agent.ask.v1", input: { prompt: "Make a note: buy oat milk" } });
  log("agent.ask.v1 →", ask.status, JSON.stringify(ask.body).slice(0, 300));
  assert(ask.body?.status === "ok", "agent.ask.v1 ok");
  assert(ask.body.output.status === "done", "run done");
  assert(ask.body.output.steps === 2, "two tool steps (list, create)");
  const notes = await api("POST", "/actions/invoke", { action: "notes.list.v1", input: {} });
  assert(JSON.stringify(notes.body).includes("buy oat milk"), "note created");
  const runs = await api("POST", "/actions/invoke", { action: "agent.runs.list.v1", input: {} });
  assert(runs.body.output.runs[0].id === ask.body.output.runId, "run listed");
  log("headless OK; requests allowed:", decided.length);

  // ---------------------------------------------------------------- UI in headless Chrome
  const appTok = await api("POST", "/apps/dev.mini.agent/token", { instance: "e2e" });
  assert(appTok.status < 300, `token: ${JSON.stringify(appTok.body)}`);
  const ver = (await api("GET", "/apps/dev.mini.agent")).body?.version ?? "1.0.0";
  const frame = (view, params, w, h, theme = "light") => `
    <iframe id="f-${view}" style="border:0;width:${w}px;height:${h}px;border-radius:11px;box-shadow:0 0 0 1px rgba(0,0,0,.1);background:${theme === "dark" ? "#121215" : "#fff"}"
      sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
      src="${H.url}/apps/dev.mini.agent/${ver}/ui/index.html?view=${view}&instance=${view}" data-view="${view}" data-params='${JSON.stringify(params)}' data-theme="${theme}"></iframe>`;
  const shellPage = (body, theme = "light") => `<!doctype html><html><body style="margin:0;padding:12px;background:${theme === "dark" ? "#0b0b0d" : "#e9e9ea"};font-family:sans-serif;display:flex;gap:10px">${body}
    <script>
      window.opened = []; window.islands = [];
      addEventListener("message", (e) => {
        const m = e.data; if (!m || m.mini !== 1) return;
        const f = [...document.querySelectorAll("iframe")].find((x) => x.contentWindow === e.source);
        if (m.type === "hello") e.source.postMessage({ mini: 1, type: "init", re: m.id, hostUrl: ${JSON.stringify(H.url)}, token: ${JSON.stringify(appTok.body.token)},
          app: { id: "dev.mini.agent", version: ${JSON.stringify(ver)} }, view: { id: f.dataset.view, instance: f.dataset.view, slot: "pane", params: JSON.parse(f.dataset.params) },
          context: { workspace: "local:default" }, theme: f.dataset.theme, settings: { defaultMode: "ask", maxSteps: 25 } }, "*");
        if (m.type === "openView") window.opened.push(m);
        if (m.type === "island") window.islands.push(m);
        if (m.re === undefined && m.id && m.type === "requestRect") e.source.postMessage({ mini: 1, type: "rect", re: m.id, x: 0, y: 0, w: 100, h: 100 }, "*");
      });
    </script></body></html>`;

  const pages = new Map();
  const srv = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(pages.get(req.url) ?? "not found");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  pages.set("/chat", shellPage(frame("main", {}, 1180, 820)));

  const require = createRequire(join(root, "package.json"));
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox", "--force-device-scale-factor=2"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1204, height: 844 }, deviceScaleFactor: 2 });
    page.on("console", (m) => m.type() === "error" && log("console:", m.text()));
    await page.goto(`${base}/chat`);
    const f = page.frameLocator("#f-main");
    await f.locator("#ag-input").waitFor({ timeout: 15000 });
    // hosted in a shell frame the chat list starts closed: open it
    await f.getByRole("button", { name: "Show chats" }).click();
    // the headless run from above shows in the list
    await f.getByText("Make a note: buy oat milk").first().waitFor({ timeout: 10000 });
    await f.getByRole("button", { name: "New chat" }).first().click();
    await f.locator("#ag-input").fill("Make a note: book the dentist for Friday");
    // A click on Send leaves the cursor in the box, so the next words can be typed at once.
    await f.getByRole("button", { name: "Send", exact: true }).click();
    await sleep(200);
    assert(await f.locator("#ag-input").evaluate((el) => el.ownerDocument.activeElement === el), "focus stays in the message box after a click on Send");
    // queue a follow-up while it works
    await sleep(300);
    await f.locator("#ag-input").fill("Then say hi");
    await f.locator("#ag-input").press("Enter");
    await f.getByText("Queued:").waitFor({ timeout: 5000 });
    // waiting for you: the request card appears before the approver allows it
    process.env.APPROVE_DELAY_MS = "2500";
    await f.getByRole("button", { name: "Review to allow or deny" }).waitFor({ timeout: 20000 }).catch(() => log("(request card not seen; approver may have been quicker)"));
    await page.screenshot({ path: join(out, "agent-chat-waiting.png") });
    await f.getByText("Saved it as a new note").waitFor({ timeout: 30000 });
    await f.getByText("Hello! I'm Mini's agent").waitFor({ timeout: 30000 });
    await sleep(400);
    await page.screenshot({ path: join(out, "agent-chat.png") });
    log("chat OK; islands seen:", await page.evaluate(() => window.islands.map((i) => i.state).join(",")));

    // model menu
    await f.getByRole("button", { name: /^Model:/ }).click();
    await sleep(200);
    await page.screenshot({ path: join(out, "agent-model-menu.png") });
    await page.keyboard.press("Escape");

    // run inspector and side panel
    const convs = await api("POST", "/actions/invoke", { action: "agent.runs.list.v1", input: {} });
    const runId = convs.body.output.runs.find((r) => r.title.startsWith("Make a note: book"))?.id;
    assert(runId, "ui run stored");
    pages.set("/run", shellPage(frame("run", { runId }, 1180, 820)));
    await page.goto(`${base}/run`);
    await page.frameLocator("#f-run").getByText("Save as recipe").waitFor({ timeout: 15000 });
    await sleep(300);
    await page.screenshot({ path: join(out, "agent-run.png") });
    await page.frameLocator("#f-run").getByRole("button", { name: "Save as recipe" }).click();
    await page.frameLocator("#f-run").getByText(/as a recipe/).first().waitFor({ timeout: 5000 });

    pages.set("/panel", shellPage(frame("panel", {}, 380, 760, "dark"), "dark"));
    const p2 = await browser.newPage({ viewport: { width: 404, height: 784 }, deviceScaleFactor: 2 });
    await p2.goto(`${base}/panel`);
    await p2.frameLocator("#f-panel").getByText("Allowed for this task").waitFor({ timeout: 15000 });
    await sleep(300);
    await p2.screenshot({ path: join(out, "agent-panel-dark.png") });
    log("screenshots in", out);
  } finally {
    await browser.close();
    srv.close();
  }
  approving = false;
  await approver;
  log("PASS");
} finally {
  model?.server.close();
  hostProc?.kill();
}
process.exit(0);
