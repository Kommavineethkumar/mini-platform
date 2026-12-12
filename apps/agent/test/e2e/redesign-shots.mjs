// Pictures of the redesigned Agent screens on the real host, for looking at: the chat with sub-agent cards and the
// strip above the composer, the inspector's Agents tab (list and one sub-agent opened), the side panel view (mid-run,
// finished, waiting on the person), the Bots page (the Fleet list) and the Night crew. Light and dark; the chat and the
// panel also at a narrow width. It asserts nothing about looks: a scene that cannot be reached is reported and the rest
// still run. A scripted model answers (tool steps, a `delegate` sub-agent, a `delegate_parallel` fan-out), so no key.
//
//   MINI_HOST_BIN=/path/to/mini node apps/agent/test/e2e/redesign-shots.mjs
//   env: SHOTS=docs/design/agent-redesign-shots (where the pictures go)   SCENES=chat,panel,ask,bots,night (default all)
//        CHROME=<path>
//
// Needs the built Agent, Notes and Recipes (`pnpm build`). Each picture is `<scene>-<step>-<size>-<light|dark>.png`;
// `console.json` beside them lists what each page wrote to the console as an error.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromePath } from "../../../../tools/chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const agentVersion = JSON.parse(readFileSync(resolve(root, "apps/agent/dist/manifest.json"), "utf8")).version;
const { chromium } = createRequire(`${root}/package.json`)("playwright-core");
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const SHOTS = resolve(process.env.SHOTS || join(root, "docs/design/agent-redesign-shots"));
mkdirSync(SHOTS, { recursive: true });
const SCENES = new Set((process.env.SCENES || "chat,panel,ask,bots,night").split(","));
const SIZES = { wide: { width: 1280, height: 860 }, narrow: { width: 360, height: 780 }, panel: { width: 440, height: 820 } };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = createNetServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const problems = [];
const notes = [];
const consoleErrors = {};
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------- the scripted model

/** Named holds: a reply that waits on one is not sent until the walk lets it go, which is how a run is caught mid-way. */
const gates = new Map();
const gate = (name) => {
  if (!gates.has(name)) { let open; const p = new Promise((r) => { open = r; }); gates.set(name, { p, open }); }
  return gates.get(name);
};
const release = (name) => gate(name).open();

const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => c?.text ?? "").join("") : "");

const FINAL = `Here is what I found across **Notes** and **Recipes**.

- Notes: three open notes, two of them about the same release checklist.
- Recipes: the list is short and none has run this week.
- The reviewer found one duplicate title; the planner drafted a three-step merge.

One sub-agent could not finish (the provider refused its request), so the archive was not checked.`;

/** What the model says next: `{ text?, tools?: [name, input][], hold?: gate name, fail?: true }`. */
function plan(body) {
  const msgs = body.messages ?? [];
  let ui = -1;
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "user") { ui = i; break; }
  const user = textOf(msgs[ui]?.content);
  const n = msgs.slice(ui + 1).filter((m) => m.role === "tool").length;
  const names = (body.tools ?? []).map((t) => t.function?.name).filter(Boolean);
  const has = (x) => names.includes(x);
  const find = (re) => names.find((x) => re.test(x));
  const notesList = find(/^notes__list/) ?? "notes__list__v1";
  const recipesList = find(/^recipes__list__v1/) ?? find(/^recipes__list/) ?? notesList;
  const recipesActivity = find(/^recipes__activity/) ?? recipesList;

  // ---- sub-agents (each sees only its task)
  if (/List every note and say which ones are still open/.test(user)) {
    if (n === 0) return { tools: [[notesList, {}]] };
    return { text: "There are three notes. Two are open: **Release checklist** and **Release checklist (copy)**. One is done: **Oat milk**." };
  }
  if (/Research how the recipes are organised/.test(user)) {
    if (n === 0) return { text: "Reading the recipe list.", tools: [[recipesList, {}]] };
    if (n === 1) return { tools: [[recipesActivity, {}]] };
    return { text: "The recipes are a flat list with no folders. Nothing has run in the last seven days, so none looks stale from failures; they are simply unused." };
  }
  if (/Review the note titles for duplicates/.test(user)) {
    if (n === 0) return { tools: [[notesList, {}]] };
    return { hold: "fan", text: "One duplicate: **Release checklist** and **Release checklist (copy)** have the same first line. Keep the older one." };
  }
  if (/Draft a three-step plan to merge/.test(user)) {
    if (n === 0) return { hold: "fan", tools: [[notesList, {}]] };
    return { text: "1. Merge the two release checklists.\n2. Archive the copy.\n3. Turn the merged checklist into a recipe." };
  }
  if (/Check the archive for anything older than a year/.test(user)) return { fail: true };
  if (/Scout the recipes and report which ones have never run/.test(user)) {
    if (n === 0) return { tools: [[recipesList, {}]] };
    if (n === 1) return { hold: "panel", tools: [[recipesActivity, {}]] };
    return { text: "None of the recipes has ever run. The list is empty of activity." };
  }

  // ---- the person's prompts
  if (/Compare my notes and recipes/.test(user)) {
    if (n === 0) return { text: "Let me look at what you have first.", tools: [[notesList, {}]] };
    if (n === 1) return { tools: [[recipesList, {}]] };
    if (n === 2 && has("delegate")) return { text: "I will hand the reading to a scout.", tools: [["delegate", { task: "List every note and say which ones are still open. Report the titles only.", role: "explore" }]] };
    if (n === 3 && has("delegate_parallel")) {
      return {
        text: "Now three things side by side.",
        tools: [["delegate_parallel", {
          tasks: [
            { id: "recipes", task: "Research how the recipes are organised and which of them look stale. Cite the list you read.", role: "researcher" },
            { id: "titles", task: "Review the note titles for duplicates and say which copy to keep.", role: "reviewer" },
            { id: "plan", task: "Draft a three-step plan to merge the duplicate notes and keep the list tidy.", role: "planner" },
            { id: "archive", task: "Check the archive for anything older than a year and list what could be deleted safely." },
          ],
        }]],
      };
    }
    return { text: has("delegate_parallel") || n > 3 ? FINAL : `${FINAL}\n\n(delegate_parallel was not offered to this run.)` };
  }
  if (/Which recipes have never run/.test(user)) {
    if (n === 0) return { text: "Checking the recipes.", tools: [[recipesList, {}]] };
    if (n === 1 && has("delegate")) return { tools: [["delegate", { task: "Scout the recipes and report which ones have never run. Titles only.", role: "explore" }]] };
    return { text: "None of your recipes has run yet. If you want, I can run the first one now." };
  }
  if (/tidy one of my lists/i.test(user)) {
    if (n === 0 && has("ask_user")) return { text: "Before I start I need one thing from you.", tools: [["ask_user", { question: "Which list should I tidy first?", choices: ["Notes", "Recipes", "Both, notes first"] }]] };
    return { text: "Thanks. I will start with that list." };
  }
  if (/\bnote\b/i.test(user) && find(/^notes__create/)) {
    if (n === 0) return { text: "Let me check your notes first.", tools: [[notesList, {}]] };
    if (n === 1) return { tools: [[find(/^notes__create/), { text: (/note[:\s]+(.+)$/i.exec(user)?.[1] ?? user).trim() }]] };
    const denied = /denied/i.test(textOf(msgs.at(-1)?.content));
    return { text: denied ? "I could not save the note because the request was denied. Nothing was changed." : "Saved it as a new note. It is at the top of **Notes**." };
  }
  return { text: `Hello! I'm Mini's agent. I can use ${names.length} actions from your apps.` };
}

function startModel() {
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] }));
      return;
    }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    calls.push(body);
    const p = plan(body);
    if (p.fail) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "The provider refused this request (scripted failure).", type: "invalid_request_error" } }));
      return;
    }
    if (p.hold) await gate(p.hold).p;
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (obj) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...obj })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (p.text) {
      for (const w of p.text.split(/(?<= )/)) { send({ choices: [{ index: 0, delta: { content: w } }] }); await sleep(8); }
    }
    (p.tools ?? []).forEach(([name, input], index) => {
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index, id: `call_${calls.length}_${index}`, type: "function", function: { name, arguments: JSON.stringify(input) } }] } }] });
    });
    send({ choices: [{ index: 0, delta: {}, finish_reason: p.tools?.length ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 900 + calls.length * 150, completion_tokens: 40 } });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port, calls })));
}

// ---------------------------------------------------------------- the host

const model = await startModel();
const port = await freePort();
const host = `http://127.0.0.1:${port}`;
const profile = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "redesign-shots-"));
const proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], { env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: ["ignore", "ignore", "pipe"] });
let hostErr = "";
proc.stderr.on("data", (d) => { hostErr = (hostErr + d).slice(-4000); });

let api;
let approving = false;
let browser;
try {
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    try { up = !!(await fetch(`${host}/api/v1/status`)); } catch { await sleep(100); }
  }
  if (!up) throw Error(`host failed to start: ${bin}\n${hostErr}`);
  const token = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
  api = async (method, path, body) => {
    const r = await fetch(`${host}/api/v1${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    const v = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(`${path} ${r.status} ${JSON.stringify(v)}`);
    return v;
  };
  for (const app of ["agent", "recipes", "notes"]) await api("POST", "/dev/link", { path: `${root}/apps/${app}/dist` });
  await api("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  const workspace = (await api("GET", "/contexts")).active.workspace;
  const appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "test" })).token;
  // Some notes to read, so the tool steps have something in them.
  for (const text of ["Release checklist\n- tag\n- changelog", "Release checklist (copy)\n- tag", "Oat milk"]) {
    await api("POST", "/actions/invoke", { action: "notes.create.v1", input: { text } }).catch((e) => log("(seed note failed)", String(e).slice(0, 160)));
  }

  /** Allows what the agent asks for while `approving` is on, the way the person would in Requests. */
  const decided = new Set();
  const approver = (async () => {
    for (;;) {
      if (approving) {
        const r = await api("GET", "/requests?status=pending").catch(() => []);
        for (const q of Array.isArray(r) ? r : r?.requests ?? []) {
          if (decided.has(q.id)) continue;
          decided.add(q.id);
          await api("POST", `/requests/${q.id}/decide`, { decision: "allow_task" }).then(() => log("allowed", q.action ?? q.id), (e) => log("(decide failed)", String(e).slice(0, 160)));
        }
      }
      await sleep(250);
      if (approver.stop) return;
    }
  });
  const approverRun = approver();

  // The stand-in for the shell is answered under the host's own address, as in look-shots.mjs.
  const pageFor = (view, settings) => {
    const init = { mini: 1, type: "init", hostUrl: host, token: appToken, app: { id: "dev.mini.agent", version: agentVersion }, view: { id: view, instance: "test", slot: "pane" }, context: { workspace }, theme: "light", settings };
    return `<!doctype html><body style="margin:0"><iframe id="f" style="display:block;border:0;width:100vw;height:100vh" sandbox="allow-scripts allow-forms allow-modals" src="${host}/apps/dev.mini.agent/${agentVersion}/ui/index.html?view=${view}&instance=test"></iframe><script>window.opened=[];addEventListener("message",(e)=>{const m=e.data;if(m?.mini===1&&m.type==="hello")e.source.postMessage({...${JSON.stringify(init)},re:m.id},"*");if(m?.mini===1&&m.type==="openView")window.opened.push(m)})</script>`;
  };

  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });

  /** One page on one view at one size; `shot(step)` takes it in light and dark. */
  // As built, the chat's thread does not scroll inside its pane: `.ag-thread-pane` (Chat.tsx) has no style, so a
  // thread taller than the window pushes the composer and the strip off the bottom. The chat pictures are taken with
  // the one rule below added, so the rest can be judged; `asBuilt(step)` takes the same screen without it.
  const PANE_SHIM = ".ag-thread-pane{flex:1 1 0;min-height:0;display:flex;flex-direction:column;position:relative}";
  const open = async (scene, view, size, settings = {}) => {
    const name = `${scene}-${size}`;
    consoleErrors[name] ??= [];
    const page = await browser.newPage({ viewport: SIZES[size], deviceScaleFactor: 2 });
    page.on("pageerror", (e) => consoleErrors[name].push(`pageerror: ${String(e).slice(0, 400)}`));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors[name].push(m.text().slice(0, 400)); });
    page.on("response", (r) => { if (r.status() >= 400) consoleErrors[name].push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(host, "").slice(0, 200)}`); });
    const key = `${host}/redesign-shots/${view}-${Object.keys(settings).join("-") || "plain"}`;
    await page.route(key, (r) => r.fulfill({ contentType: "text/html", body: pageFor(view, settings) }));
    await page.goto(key);
    const f = page.frameLocator("#f");
    const frame = () => page.frames().find((x) => x.url().includes("/apps/dev.mini.agent/"));
    const shot = async (step) => {
      for (const theme of ["light", "dark"]) {
        await frame().evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
        await sleep(250);
        await page.screenshot({ path: join(SHOTS, `${scene}-${step}-${size}-${theme}.png`) });
      }
      await frame().evaluate(() => document.documentElement.classList.remove("dark"));
      await sleep(100);
      log("shot", `${scene}-${step}-${size}`);
    };
    const shim = async (on) => {
      await frame().evaluate(([css, want]) => {
        let el = document.getElementById("redesign-shots-shim");
        if (want && !el) { el = document.createElement("style"); el.id = "redesign-shots-shim"; el.textContent = css; document.head.append(el); }
        if (!want) el?.remove();
      }, [PANE_SHIM, on]);
      await sleep(300);
    };
    const asBuilt = async (stepName) => { await shim(false); await shot(`${stepName}-asbuilt`); await shim(true); };
    if (view === "main") {
      for (let i = 0; i < 100 && !frame(); i++) await sleep(100);
      await f.locator("body").waitFor({ timeout: 15000 });
      await shim(true);
    }
    return { page, f, frame, shot, asBuilt, size, close: () => page.close() };
  };
  /** A step of a scene: a failure is written down and the scene goes on. */
  const step = async (what, go) => {
    try { await go(); return true; } catch (e) { problems.push(`${what}: ${String(e).split("\n")[0]}`); log("FAILED", what, String(e).split("\n").slice(0, process.env.DEBUG ? 30 : 3).join(" | ")); return false; }
  };
  /** Whether the thing a person would press is still the same element a second later, and what is under its middle. A control that is rebuilt while a run is live loses presses and forgets that it was opened. */
  const steady = async (t, what, selector) => {
    const r = await t.frame().evaluate(async (sel) => {
      const all = [...document.querySelectorAll(sel)];
      const el = all[all.length - 1];
      if (!el) return "not there";
      const up = []; for (let p = el; p; p = p.parentElement) up.push(p);
      await new Promise((r) => setTimeout(r, 1500));
      const gone = up.find((p) => !p.isConnected);
      const firstGone = gone ? up.filter((p) => !p.isConnected).pop() : undefined;
      const now = [...document.querySelectorAll(sel)].pop();
      const b = now?.getBoundingClientRect();
      const at = b ? document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) : null;
      return JSON.stringify({ sameElementAfter1500ms: el.isConnected, outermostRebuilt: firstGone ? `${firstGone.tagName.toLowerCase()}.${firstGone.className}` : null, underItsMiddle: at ? `${at.tagName.toLowerCase()}.${at.className}` : null, pressable: !!(at && now && (now === at || now.contains(at))) });
    }, selector);
    if (process.env.DEBUG) log("DEBUG click", what, await t.frame().evaluate(async (sel) => {
      const el = [...document.querySelectorAll(sel)].pop();
      const seen = [];
      const mo = new MutationObserver((ms) => { for (const m of ms) seen.push(`${m.type}:${m.target.nodeName}.${m.target.className ?? ""}:${m.attributeName ?? ""}+${m.addedNodes.length}-${m.removedNodes.length}`); });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true });
      el.click();
      await new Promise((r) => setTimeout(r, 600));
      mo.disconnect();
      const now = [...document.querySelectorAll(sel)].pop();
      return JSON.stringify({ connected: el.isConnected, expanded: now?.getAttribute("aria-expanded"), steps: !!document.querySelector(".pn-act-steps"), inspector: !!document.querySelector(".ag-inspector"), agents: !!document.querySelector(".ag-agents"), seen: seen.slice(0, 25) });
    }, selector));
    log("steady?", what, r);
    notes.push(`${what}: ${r}`);
  };
  /** A real pointer press on the middle of the last match. While a run is live Playwright's own click keeps reporting the thread as "intercepting" (the element is steady and is what `elementFromPoint` gives), so the mouse is used directly. */
  const press = async (t, selector) => {
    const b = await t.frame().evaluate((sel) => { const el = [...document.querySelectorAll(sel)].pop(); if (!el) return null; el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector);
    if (!b) throw Error(`nothing matches ${selector}`);
    await t.page.mouse.click(b.x, b.y);
  };
  const send = async (t, text) => { await t.f.locator("#ag-input").fill(text); await t.f.locator("#ag-input").press("Enter"); };
  const openAgents = async (t) => {
    await press(t, ".ag-strip-open");
    await t.f.locator(".ag-agents").waitFor({ timeout: 8000 });
    await sleep(500);
  };

  // ---------------------------------------------------------------- the chat, its sub-agent cards, the strip, the Agents tab
  if (SCENES.has("chat")) {
    approving = true;
    const t = await open("chat", "main", "wide");
    await step("chat: the chat opens", async () => { await t.f.locator("#ag-input").waitFor({ timeout: 20000 }); await sleep(600); });
    await step("chat: a run with sub-agents, caught mid-way", async () => {
      await send(t, "Compare my notes and recipes and tell me what to tidy up.");
      await t.f.locator(".ag-strip").waitFor({ timeout: 30000 });
      await t.f.locator(".fan-card").first().waitFor({ timeout: 40000 });
      await sleep(3500);
    });
    await t.shot("1-midrun");
    await t.asBuilt("1-midrun");
    await steady(t, "chat wide, mid-run, the strip's Show all agents", ".ag-strip-open");
    await step("chat: the Agents tab while they work", async () => { await openAgents(t); });
    await t.shot("2-agents-list-midrun");
    await step("chat: one going sub-agent opened", async () => {
      await press(t, ".ag-agent-row[data-going] .ag-agent-open");
      await t.f.locator(".ag-agent-detail").waitFor({ timeout: 8000 });
      await sleep(600);
    });
    await t.shot("3-agent-detail-midrun");
    await step("chat: back to the list", async () => { await t.f.getByRole("button", { name: "Back to all agents" }).click({ timeout: 5000 }); });
    release("fan");
    await step("chat: the run finishes", async () => { await t.f.getByText("Here is what I found across").first().waitFor({ timeout: 60000 }); await sleep(1500); });
    await t.shot("4-agents-list-done");
    await step("chat: a finished sub-agent opened", async () => {
      await t.f.locator(".ag-agent-row .ag-agent-open").first().click({ timeout: 8000 });
      await t.f.locator(".ag-agent-detail").waitFor({ timeout: 8000 });
      await sleep(800);
    });
    await t.shot("5-agent-detail-done");
    await step("chat: the failed sub-agent opened", async () => {
      await t.f.getByRole("button", { name: "Back to all agents" }).click({ timeout: 5000 });
      await t.f.locator('.ag-agent-row[data-state="failed"] .ag-agent-open').first().click({ timeout: 8000 });
      await t.f.locator(".ag-agent-detail").waitFor({ timeout: 8000 });
      await sleep(800);
    });
    await t.shot("6-agent-detail-failed");
    await step("chat: the inspector closed", async () => {
      await t.page.keyboard.press("Escape");
      const close = t.f.getByRole("button", { name: /^(Close inspector|Hide inspector|Close)$/ }).first();
      if (await close.isVisible().catch(() => false)) await close.click({ timeout: 3000 });
      await sleep(500);
    });
    await t.shot("7-done");
    await t.asBuilt("7-done");
    await step("chat: the top of the reply, where the cards are", async () => {
      await t.frame().evaluate(() => { const el = document.querySelector(".sub-card, .fan-card"); el?.scrollIntoView({ block: "start" }); });
      await sleep(400);
    });
    await t.shot("8-done-cards");
    await t.close();

    // The same chat at a narrow width (the host has it stored; the view opens the last chat).
    const n = await open("chat", "main", "narrow");
    await step("chat narrow: the stored chat opens", async () => { await n.f.getByText("Here is what I found across").first().waitFor({ timeout: 20000 }); await sleep(800); });
    await n.shot("7-done");
    await n.asBuilt("7-done");
    await step("chat narrow: the cards", async () => {
      await n.frame().evaluate(() => { const el = document.querySelector(".sub-card, .fan-card"); el?.scrollIntoView({ block: "start" }); });
      await sleep(400);
    });
    await n.shot("8-done-cards");
    await step("chat narrow: the Agents tab", async () => { await openAgents(n); });
    await n.shot("4-agents-list-done");
    await step("chat narrow: a sub-agent opened", async () => {
      await n.f.locator(".ag-agent-row .ag-agent-open").first().click({ timeout: 8000 });
      await n.f.locator(".ag-agent-detail").waitFor({ timeout: 8000 });
      await sleep(800);
    });
    await n.shot("5-agent-detail-done");
    await n.close();
  }

  // ---------------------------------------------------------------- the side panel: finished, mid-run, finished again
  if (SCENES.has("panel")) {
    approving = true;
    for (const size of ["panel", "narrow"]) {
      const t = await open("panel", "panel", size);
      await step(`panel ${size}: opens`, async () => { await t.f.locator("#ag-input").waitFor({ timeout: 20000 }); await sleep(1200); });
      await t.shot("1-opened");
      if (size === "panel") {
        await step("panel: a run caught mid-way", async () => {
          await send(t, "Which recipes have never run?");
          await t.f.locator(".ag-strip").waitFor({ timeout: 30000 });
          await sleep(2500);
        });
        await t.shot("2-midrun");
        await steady(t, "panel, mid-run, the activity line", ".pn-act-line[aria-expanded]");
        await steady(t, "panel, mid-run, the strip's Show all agents", ".ag-strip-open");
        await step("panel: the activity line opened mid-run", async () => { await press(t, ".pn-act-line[aria-expanded]"); await sleep(500); if (!(await t.f.locator(".pn-act-steps").count())) throw Error("pressed, and its steps did not open"); });
        await t.shot("3-midrun-steps");
        await step("panel: the activity line closed", async () => { await press(t, ".pn-act-line[aria-expanded]"); });
        release("panel");
        await step("panel: the run finishes", async () => { await t.f.getByText("None of your recipes has run yet").first().waitFor({ timeout: 60000 }); await sleep(1500); });
        await t.shot("4-done");
        await step("panel: the finished activity line opened", async () => { await t.f.locator(".pn-act-line[aria-expanded]").last().click({ timeout: 5000 }); await sleep(500); });
        await t.shot("5-done-steps");
        await step("panel: an earlier turn opened", async () => {
          await t.f.locator(".pn-act-line[aria-expanded]").last().click({ timeout: 5000 });
          await t.f.locator(".pn-past-row").first().click({ timeout: 5000 });
          await sleep(700);
        });
        await t.shot("6-earlier-turn");
        await step("panel: the switcher menu", async () => { await t.f.locator(".ag-switch-btn").click({ timeout: 5000 }); await sleep(400); });
        await t.shot("7-switcher");
        await t.page.keyboard.press("Escape");
      } else {
        await step("panel narrow: the activity line opened", async () => { await t.f.locator(".pn-act-line[aria-expanded]").last().click({ timeout: 5000 }); await sleep(500); });
        await t.shot("5-done-steps");
      }
      await t.close();
    }
  }

  // ---------------------------------------------------------------- waiting on the person: a question, then a request
  if (SCENES.has("ask")) {
    approving = false;
    const t = await open("handoff", "panel", "panel");
    await step("handoff: the panel opens", async () => { await t.f.locator("#ag-input").waitFor({ timeout: 20000 }); await sleep(800); });
    await step("handoff: a new chat", async () => { await t.f.getByRole("button", { name: "New chat", exact: true }).first().click({ timeout: 5000 }); await sleep(300); });
    await step("handoff: the agent asks a question", async () => {
      await send(t, "Please tidy one of my lists.");
      await t.f.locator(".pn-handoff").waitFor({ timeout: 30000 });
      await sleep(800);
    });
    await t.shot("1-question");
    await step("handoff: answered", async () => {
      // The answer goes through the shell (askBridge.ts), which this page only stands in for: it is given to the host directly.
      const r = await api("GET", "/requests?status=pending");
      for (const q of Array.isArray(r) ? r : r?.requests ?? []) {
        decided.add(q.id);
        await api("POST", `/requests/${q.id}/decide`, { decision: "answer", text: "Notes" }).catch(async (e) => { log("(answer refused, cancelling)", String(e).slice(0, 200)); await api("POST", `/requests/${q.id}/decide`, { decision: "deny" }); });
      }
      await t.f.getByText("Thanks. I will start with that list.").first().waitFor({ timeout: 30000 });
      await sleep(800);
    });
    await t.shot("2-question-answered");
    await step("handoff: the agent needs a permission", async () => {
      await send(t, "Make a note: book the dentist for Friday");
      await t.f.locator(".pn-handoff").waitFor({ timeout: 30000 });
      await sleep(800);
    });
    await t.shot("3-request");
    await t.close();

    // The same wait, seen in the chat, wide and narrow.
    for (const size of ["wide", "narrow"]) {
      const c = await open("handoff-chat", "main", size);
      await step(`handoff chat ${size}: the waiting chat opens`, async () => { await c.f.getByText("book the dentist").first().waitFor({ timeout: 20000 }); await sleep(1500); });
      await c.shot("3-request");
      await c.close();
    }
    const n = await open("handoff", "panel", "narrow");
    await step("handoff narrow: the waiting panel opens", async () => { await n.f.locator(".pn-handoff").waitFor({ timeout: 20000 }); await sleep(800); });
    await n.shot("3-request");
    approving = true;
    await step("handoff narrow: allowed, the run finishes", async () => { await n.f.getByText("Saved it as a new note").first().waitFor({ timeout: 40000 }); await sleep(1200); });
    await n.shot("4-request-allowed");
    await n.close();
  }

  // ---------------------------------------------------------------- the Bots page (the Fleet list)
  if (SCENES.has("bots")) {
    approving = true;
    const t = await open("bots", "main", "wide");
    const button = (label) => t.f.getByRole("button", { name: label, exact: true }).first();
    const openBots = async (x = t) => {
      const b = x.f.getByRole("button", { name: "Bots", exact: true }).first();
      const show = x.f.getByRole("button", { name: "Show chats", exact: true }).first();
      if (!(await b.isVisible()) && (await show.isVisible())) await show.click({ timeout: 8000 });
      await b.click({ timeout: 8000 });
    };
    const create = async (name, tagline, role) => {
      await openBots();
      await button("New bot").click({ timeout: 8000 });
      await t.f.getByLabel("Describe your bot").waitFor({ timeout: 8000 });
      await button("Next").click({ timeout: 8000 });
      await t.f.getByLabel("Bot name").fill(name, { timeout: 8000 });
      await t.f.getByLabel("Tagline").fill(tagline);
      await button("Next").click({ timeout: 8000 });
      await t.f.getByLabel("Role").fill(role, { timeout: 8000 });
      await button("Next").click({ timeout: 8000 });
      await button("Create bot").click({ timeout: 8000 });
      await t.f.locator(".bot-presence").waitFor({ timeout: 10000 });
      await sleep(500);
    };
    await step("bots: the chat opens", async () => { await t.f.locator("#ag-input").waitFor({ timeout: 20000 }); await sleep(600); });
    await step("bots: Scout made", () => create("Scout", "Reads the release notes so you do not have to", "Field researcher"));
    await step("bots: Scout answers once", async () => { await send(t, "Hello"); await t.f.getByText("Hello! I'm Mini's agent").first().waitFor({ timeout: 20000 }); await sleep(800); });
    await step("bots: Ledger made", () => create("Ledger", "Keeps the monthly numbers honest", "Bookkeeper"));
    await step("bots: Muse made", () => create("Muse", "Drafts the first version of anything", "Writer"));
    await step("bots: the Bots page with bots on it", async () => { await openBots(); await t.f.getByRole("list", { name: "Your bots" }).waitFor({ timeout: 8000 }); await sleep(800); });
    await t.shot("1-fleet");
    await t.close();
    for (const size of ["narrow"]) {
      const n = await open("bots", "main", size);
      await step(`bots ${size}: the Bots page`, async () => {
        await n.f.locator("#ag-input").waitFor({ timeout: 20000 });
        await sleep(600);
        await openBots(n);
        await n.f.getByRole("list", { name: "Your bots" }).waitFor({ timeout: 8000 });
        await sleep(800);
      });
      await n.shot("1-fleet");
      await n.close();
    }
    const p = await open("bots", "panel", "panel");
    await step("bots: the panel's switcher with bot faces", async () => { await p.f.locator(".ag-switch-btn").click({ timeout: 15000 }); await sleep(500); });
    await p.shot("2-panel-switcher");
    await step("bots: a bot's chat in the panel", async () => { await p.f.getByRole("menuitemradio", { name: /Scout/ }).first().click({ timeout: 5000 }); await sleep(1200); });
    await p.shot("3-panel-bot");
    await p.close();
  }

  // ---------------------------------------------------------------- the Night crew
  if (SCENES.has("night")) {
    approving = true;
    for (const size of ["wide", "narrow"]) {
      const t = await open("nightcrew", "nightcrew", size, { labsNightCrew: true });
      await step(`night crew ${size}: opens`, async () => { await t.f.getByText("The night crew").first().waitFor({ timeout: 20000 }); await sleep(800); });
      if (size === "wide") {
        await t.shot("1-empty");
        await step("night crew: tasks added", async () => {
          for (const task of ["Compare the three laptop quotes", "Budget the team offsite for twelve people", "Draft the release announcement"]) {
            await t.f.getByLabel("New task").fill(task, { timeout: 5000 });
            await t.f.getByRole("button", { name: "Add to queue" }).click({ timeout: 5000 });
            await sleep(300);
          }
          await sleep(500);
        });
        await t.shot("2-queued");
        await step("night crew: the night runs", async () => {
          await t.f.getByRole("button", { name: "Run the night" }).click({ timeout: 5000 });
          await sleep(1500);
        });
        await t.shot("3-running");
        await step("night crew: the night ends", async () => { await t.f.getByRole("button", { name: "Run the night" }).waitFor({ timeout: 60000 }); await sleep(1000); });
        await t.shot("4-after");
      } else {
        await t.shot("4-after");
      }
      await t.close();
    }
  }

  approver.stop = true;
  await approverRun;
} catch (e) {
  problems.push(`stopped: ${String(e).split("\n").slice(0, 3).join(" | ")}`);
  log("STOPPED", e);
} finally {
  for (const g of gates.values()) g.open();
  await browser?.close().catch(() => {});
  proc.kill("SIGTERM");
  model.server.close();
  writeFileSync(join(SHOTS, "console.json"), JSON.stringify({ consoleErrors, problems, notes, modelCalls: model.calls.length }, null, 2));
}
log("console errors:", JSON.stringify(consoleErrors, null, 1));
if (problems.length) log(`could not reach:\n${problems.join("\n")}`);
log("pictures in", SHOTS);
process.exit(0);
