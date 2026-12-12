// Pictures of the redesigned Agent screens on the real host, for looking at: the chat with sub-agent cards and the
// strip above the composer, the inspector's Agents tab (list and one sub-agent opened), the side panel view (mid-run,
// finished, waiting on the person), the Bots page (the Fleet list) and the Night crew. Light and dark; the chat and the
// panel also at a narrow width. It asserts nothing about looks: a scene that cannot be reached is reported and the rest
// still run. A scripted model answers (tool steps, a `delegate` sub-agent, a `delegate_parallel` fan-out, a `delegate`
// to a bot), so no key. Nothing is added to the pages: they are pictured as built.
//
//   MINI_HOST_BIN=/path/to/mini node apps/agent/test/e2e/redesign-shots.mjs
//   env: SHOTS=docs/design/agent-redesign-shots (where the pictures go)   SCENES=chat,panel,ask,subwait,bots,night (default all)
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
const SCENES = new Set((process.env.SCENES || "chat,panel,ask,subwait,bots,night").split(","));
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
/** The id of the bot the `delegate` goes to, once the Bots scene has made it. */
let scoutId = "";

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

  // ---- the night crew's tasks wait until the board has been pictured with the crew at work
  if (/laptop quotes|team offsite|release announcement/.test(user) && n === 0) return { hold: "night", text: "Done. A short answer for the card." };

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

  if (/Read the release notes and list what changed/.test(user)) {
    if (n === 0) return { tools: [[notesList, {}]] };
    return { hold: "bot", text: "Two things changed: the release checklist gained a changelog step, and there is a copy of it that can go." };
  }

  // ---- a sub-agent that changes something, so it has to wait for the person
  if (/File exactly one note with this text/.test(user)) {
    if (n === 0 && find(/^notes__create/)) return { text: "Filing it now.", tools: [[find(/^notes__create/), { text: "call the plumber" }]] };
    return { text: /denied/i.test(textOf(msgs.at(-1)?.content)) ? "The note was not filed: the request was denied." : "Filed the note **call the plumber**." };
  }

  // ---- the person's prompts
  if (/Ask a helper to file a reminder/.test(user)) {
    if (n === 0 && has("delegate")) return { text: "A helper will file it.", tools: [["delegate", { task: "File exactly one note with this text: call the plumber. Then say that it is filed.", role: "worker" }]] };
    return { text: "The helper filed the reminder in **Notes**." };
  }
  if (/Have Scout read the release notes/.test(user)) {
    if (n === 0 && has("delegate") && scoutId) return { text: "Scout knows the release notes best, so I will hand it over.", tools: [["delegate", { task: "Read the release notes and list what changed. Keep it to two lines.", botId: scoutId }]] };
    return { text: scoutId ? "Scout read them: the release checklist gained a changelog step, and its copy can be removed." : "(No bot id was found, so nothing was handed over.)" };
  }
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
  if (/Count my recipes/.test(user)) {
    if (n === 0) return { hold: "midnarrow", text: "Counting your recipes.", tools: [[recipesList, {}]] };
    return { text: "You have seven recipes." };
  }
  if (/How many notes do I have/.test(user)) {
    if (n === 0) return { hold: "narrow", text: "Counting them.", tools: [[notesList, {}]] };
    return { text: "You have three notes." };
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
  const pageFor = (view, settings, params) => {
    const init = { mini: 1, type: "init", hostUrl: host, token: appToken, app: { id: "dev.mini.agent", version: agentVersion }, view: { id: view, instance: "test", slot: "pane", ...(params ? { params } : {}) }, context: { workspace }, theme: "light", settings };
    return `<!doctype html><body style="margin:0"><iframe id="f" style="display:block;border:0;width:100vw;height:100vh" sandbox="allow-scripts allow-forms allow-modals" src="${host}/apps/dev.mini.agent/${agentVersion}/ui/index.html?view=${view}&instance=test"></iframe><script>window.opened=[];addEventListener("message",(e)=>{const m=e.data;if(m?.mini===1&&m.type==="hello")e.source.postMessage({...${JSON.stringify(init)},re:m.id},"*");if(m?.mini===1&&m.type==="openView")window.opened.push(m)})</script>`;
  };

  // Both the flag and the page's own factor, as in agent.e2e.mjs: with the page's factor alone, presses inside the
  // sandboxed frame land at half their coordinates once a run is live.
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--force-device-scale-factor=2"] });

  /** One page on one view at one size; `shot(step)` takes it in light and dark. */
  const open = async (scene, view, size, settings = {}, params = undefined) => {
    const name = `${scene}-${size}`;
    consoleErrors[name] ??= [];
    const page = await browser.newPage({ viewport: SIZES[size], deviceScaleFactor: 2 });
    page.on("pageerror", (e) => consoleErrors[name].push(`pageerror: ${String(e).slice(0, 400)}`));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors[name].push(m.text().slice(0, 400)); });
    page.on("response", (r) => { if (r.status() >= 400) consoleErrors[name].push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(host, "").slice(0, 200)}`); });
    const key = `${host}/redesign-shots/${view}-${Object.keys(settings).join("-") || "plain"}${params ? `-${scene}` : ""}`;
    await page.route(key, (r) => r.fulfill({ contentType: "text/html", body: pageFor(view, settings, params) }));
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
    if (view === "main") {
      for (let i = 0; i < 100 && !frame(); i++) await sleep(100);
      await f.locator("body").waitFor({ timeout: 15000 });
    }
    return { page, f, frame, shot, size, close: () => page.close() };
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
    log("steady?", what, r);
    notes.push(`${what}: ${r}`);
  };
  /** A real pointer press on the middle of the last match. */
  const press = async (t, selector) => {
    const b = await t.frame().evaluate((sel) => { const el = [...document.querySelectorAll(sel)].pop(); if (!el) return null; el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector);
    if (!b) throw Error(`nothing matches ${selector}`);
    await t.page.mouse.click(b.x, b.y);
  };
  /**
   * Empties the composer and lets go of any draft the view keeps for the chat, so a draft typed in one scene never shows
   * in the next one's pictures: the field is emptied (the empty draft is saved after the composer's pause), then a kept
   * draft's Discard is pressed where one is offered.
   */
  const clearDraft = async (t) => {
    const input = t.f.locator("#ag-input");
    await input.fill("");
    await sleep(1500);
    const d = t.f.getByRole("button", { name: "Discard", exact: true }).first();
    if (await d.isVisible().catch(() => false)) await d.click();
    await sleep(300);
  };
  /** A scene's start: the composer is there, and empty. */
  const ready = async (t, timeout = 20000) => {
    await t.f.locator("#ag-input").waitFor({ timeout });
    await clearDraft(t);
  };
  const send = async (t, text) => { await t.f.locator("#ag-input").fill(text); await t.f.locator("#ag-input").press("Enter"); };
  const openAgents = async (t) => {
    await press(t, ".ag-strip-open");
    await t.f.locator(".ag-agents").waitFor({ timeout: 8000 });
    await sleep(500);
  };

  /** The full view on a new chat: the hero, whatever chat the view would open last. */
  const newChat = async (t) => {
    await ready(t);
    const b = t.f.getByRole("button", { name: "New chat", exact: true }).first();
    if (!(await t.f.locator(".composer.hero").isVisible().catch(() => false)) && await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) await b.click({ timeout: 5000 });
    await t.f.locator(".composer.hero").waitFor({ timeout: 8000 });
    await sleep(800);
  };
  /** Whether the composer's tool row shows Stop beside Send (and the other view's note), written down with the pictures. */
  const stopBesideSend = async (t, what) => {
    const r = await t.frame().evaluate(() => {
      const stop = document.querySelector(".bar button.send.stop");
      const next = stop?.nextElementSibling;
      const then = "then"; // the record's key for what follows Stop (a plain data key, not a thenable)
      return JSON.stringify({ stop: stop?.getAttribute("aria-label") ?? null, disabled: stop ? stop.disabled : null, [then]: next?.getAttribute("aria-label") ?? null, note: document.querySelector("[data-foreign-run]")?.textContent ?? null });
    });
    log("stop beside send?", what, r);
    notes.push(`${what}: ${r}`);
  };
  /**
   * The cards brought into view (run in the page): the first card at the top of the thread, unless that leaves the thread
   * a little short of its end, where a person who scrolled up to the cards would be at the bottom anyway. The thread is
   * then scrolled to its end, so its last line (the run's foot) is in full and not cut at the scroller's edge under the
   * bottom fade (which shows only while there is more below).
   */
  const cardsInView = () => {
    const el = document.querySelector(".sub-card, .fan-card");
    el?.scrollIntoView({ block: "start" });
    const n = document.querySelector(".ag-scroll");
    if (n && n.scrollHeight - n.scrollTop - n.clientHeight < n.clientHeight / 3) n.scrollTop = n.scrollHeight;
  };
  /** The inspector a hand-off opened is put away, so the thread and the composer are what the picture shows. */
  const closeInspector = async (t) => {
    await t.page.keyboard.press("Escape");
    const close = t.f.getByRole("button", { name: /^(Close inspector|Hide inspector|Close)$/ }).first();
    if (await close.isVisible().catch(() => false)) await close.click({ timeout: 3000 });
  };

  // ---------------------------------------------------------------- the new-chat hero composer, idle and with a draft
  if (SCENES.has("hero")) {
    approving = true;
    for (const size of ["wide", "narrow"]) {
      const t = await open("hero", "main", size);
      await step(`hero ${size}: a new chat`, () => newChat(t));
      await t.shot("1-idle");
      await step(`hero ${size}: a draft typed, so Review context shows`, async () => {
        await t.f.locator("#ag-input").fill("Sum up my open notes and say which ones are duplicates.");
        await t.f.locator(".composer-review").first().waitFor({ timeout: 5000 });
        await sleep(400);
      });
      await t.shot("2-typed");
      await step(`hero ${size}: the draft cleared`, async () => { await clearDraft(t); });
      await t.close();
    }
  }

  // ---------------------------------------------------------------- the chat, its sub-agent cards, the strip, the Agents tab
  if (SCENES.has("chat")) {
    approving = true;
    const t = await open("chat", "main", "wide");
    await step("chat: the chat opens", async () => { await ready(t); await sleep(600); });
    await step("chat: a run with sub-agents, caught mid-way", async () => {
      await send(t, "Compare my notes and recipes and tell me what to tidy up.");
      await t.f.locator(".ag-strip").waitFor({ timeout: 30000 });
      await t.f.locator(".fan-card").first().waitFor({ timeout: 40000 });
      await sleep(3500);
    });
    await t.shot("1-midrun");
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
    await step("chat: the pointer over one row of the list", async () => {
      const b = await t.frame().evaluate(() => { const r = document.querySelectorAll(".ag-agent-row")[1]?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; });
      if (!b) throw Error("no second row");
      await t.page.mouse.move(b.x, b.y);
      await sleep(400);
    });
    await t.shot("4b-agents-list-hover");
    await t.page.mouse.move(2, 2);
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
    await step("chat: the top of the reply, where the cards are", async () => {
      // A finished run's steps fold to their head: open every folded block first, so the cards are on screen.
      await t.frame().evaluate(() => { for (const b of document.querySelectorAll('.steps-toggle[aria-expanded="false"]')) b.click(); });
      await sleep(200);
      await t.frame().evaluate(cardsInView);
      await sleep(400);
    });
    await t.shot("8-done-cards");
    await t.close();

    // The same chat at a narrow width (the host has it stored; the view opens the last chat).
    const n = await open("chat", "main", "narrow");
    await step("chat narrow: the stored chat opens", async () => { await n.f.getByText("Here is what I found across").first().waitFor({ timeout: 20000 }); await sleep(800); });
    await n.shot("7-done");
    await step("chat narrow: the cards", async () => {
      // A finished run's steps fold to their head: open every folded block first, so the cards are on screen.
      await n.frame().evaluate(() => { for (const b of document.querySelectorAll('.steps-toggle[aria-expanded="false"]')) b.click(); });
      await sleep(200);
      await n.frame().evaluate(cardsInView);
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

  // ---------------------------------------------------------------- the full chat at 360px mid-run: Stop beside Send
  if (SCENES.has("midrun")) {
    approving = true;
    const t = await open("chat-midrun", "main", "narrow");
    await step("chat midrun narrow: a new chat", () => newChat(t));
    await step("chat midrun narrow: a run caught mid-way", async () => {
      await send(t, "Count my recipes, please.");
      await t.f.getByText("Count my recipes, please.").first().waitFor({ timeout: 15000 });
      await t.f.locator(".bar button.send.stop").waitFor({ timeout: 15000 });
      await sleep(2000);
    });
    await stopBesideSend(t, "chat narrow, mid-run, its own run");
    await t.shot("1-midrun");
    await step("chat midrun narrow: a follow-up typed while it works", async () => { await t.f.locator("#ag-input").fill("And which of them has never run?"); await sleep(400); });
    await t.shot("2-midrun-typed");
    await step("chat midrun narrow: the draft cleared", async () => { await clearDraft(t); });
    release("midnarrow");
    await step("chat midrun narrow: the run finishes", async () => { await t.f.getByText("You have seven recipes.").first().waitFor({ timeout: 30000 }); await sleep(800); });
    await t.shot("3-done");
    await t.close();
  }

  // ---------------------------------------------------------------- the side panel: finished, mid-run, finished again
  if (SCENES.has("panel")) {
    approving = true;
    for (const size of ["panel", "narrow"]) {
      const t = await open("panel", "panel", size);
      await step(`panel ${size}: opens`, async () => { await ready(t); await sleep(1200); });
      await t.shot("1-opened");
      await step(`panel ${size}: something typed, so Send is live`, async () => { await t.f.locator("#ag-input").fill("And which notes are still open?"); await sleep(400); });
      await t.shot("1b-typed");
      await step(`panel ${size}: the draft cleared`, async () => { await clearDraft(t); });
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
        // Mid-run the earlier turns fold to one row each, so at the usual height the thread has nothing to scroll: the
        // panel is made short (a docked panel in a small window) and the steps opened, and then it is scrolled up.
        await step("panel: short and scrolled up while it works, so Jump to latest shows", async () => {
          await t.page.setViewportSize({ width: SIZES.panel.width, height: 380 });
          await sleep(400);
          await press(t, ".pn-act-line[aria-expanded]");
          await sleep(500);
          const b = await t.frame().evaluate(() => { const r = document.querySelector(".ag-scroll").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
          await t.page.mouse.move(b.x, b.y);
          await t.page.mouse.wheel(0, -700);
          await sleep(300);
          const m = await t.frame().evaluate(() => { const n = document.querySelector(".ag-scroll"); return { scrollHeight: n.scrollHeight, clientHeight: n.clientHeight, scrollTop: n.scrollTop }; });
          log("panel short thread:", JSON.stringify(m));
          await t.f.locator(".pn-jump button").waitFor({ timeout: 5000 });
          await sleep(500);
        });
        await t.shot("2b-midrun-scrolled-up-short");
        await step("panel: Jump to latest pressed", async () => { await press(t, ".pn-jump button"); await sleep(600); if (await t.f.locator(".pn-jump").count()) throw Error("pressed, and it is still there"); });
        await t.shot("2c-midrun-jumped-short");
        await step("panel: back to its usual height, the steps closed", async () => {
          await t.page.setViewportSize(SIZES.panel);
          await sleep(300);
          if (await t.f.locator(".pn-act-steps").count()) await press(t, ".pn-act-line[aria-expanded]");
          await sleep(300);
        });
        // The panel has no inspector: its strip asks the shell for the full view on the Agents tab. This page stands in
        // for the shell, so what was asked for is read back and a full view is opened with exactly those params.
        let asked;
        await step("panel: the strip pressed, which asks for the full view", async () => {
          await press(t, ".ag-strip-open");
          await sleep(600);
          asked = (await t.page.evaluate(() => window.opened)).at(-1);
          notes.push(`panel strip asked the shell for: ${JSON.stringify(asked)}`);
          log("panel strip openView:", JSON.stringify(asked));
          await t.page.mouse.move(2, 2);
          if (!asked) throw Error("no openView reached the shell");
        });
        if (asked) {
          const params = asked.params ?? asked.spec?.params ?? asked.view?.params;
          const full = await open("panel-strip", "main", "wide", {}, params);
          const ok = await step("panel strip: the full view opens on its Agents tab", async () => { await full.f.locator(".ag-agents").waitFor({ timeout: 20000 }); await sleep(1200); });
          if (!ok) await sleep(1500);
          await full.shot("1-full-view-agents-tab");
          // The run is the panel's: the full view has no session of its own there, yet its composer shows the run as
          // running, with a Stop that asks the panel to stop it (not pressed here: the panel's run goes on below).
          await step("panel strip: the inspector closed, the composer in view", async () => {
            await closeInspector(full);
            await full.f.locator("[data-foreign-run]").waitFor({ timeout: 8000 });
            await sleep(600);
          });
          await stopBesideSend(full, "full view wide on the panel's live run");
          await full.shot("2-full-view-foreign-run");
          await step("panel strip: a draft typed in the full view while the panel's run goes", async () => { await full.f.locator("#ag-input").fill("And the notes?"); await sleep(400); });
          await full.shot("3-full-view-foreign-run-typed");
          await step("panel strip: the draft cleared", async () => { await clearDraft(full); });
          await full.close();
          const narrowFull = await open("panel-strip", "main", "narrow", {}, params);
          await step("panel strip narrow: the full view on the panel's live run", async () => {
            await ready(narrowFull);
            await sleep(1200);
            await closeInspector(narrowFull);
            await narrowFull.f.locator("[data-foreign-run]").waitFor({ timeout: 8000 });
            await sleep(600);
          });
          await stopBesideSend(narrowFull, "full view narrow on the panel's live run");
          await narrowFull.shot("2-full-view-foreign-run");
          await narrowFull.close();
        }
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
        await step("panel narrow: a run caught mid-way, so Stop shows", async () => {
          await t.f.locator(".pn-act-line[aria-expanded]").last().click({ timeout: 5000 });
          await send(t, "How many notes do I have?");
          await t.f.getByText("How many notes do I have?").first().waitFor({ timeout: 15000 });
          await sleep(2500);
        });
        await t.shot("8-midrun");
        release("narrow");
        await step("panel narrow: that run finishes", async () => { await t.f.getByText("You have three notes.").first().waitFor({ timeout: 30000 }); await sleep(800); });
      }
      await t.close();
    }
  }

  // ---------------------------------------------------------------- waiting on the person: a question, then a request
  if (SCENES.has("ask")) {
    approving = false;
    const t = await open("handoff", "panel", "panel");
    await step("handoff: the panel opens", async () => { await ready(t); await sleep(800); });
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
        await api("POST", `/requests/${q.id}/decide`, { decision: "answer", answer: { choiceId: q.detail?.choices?.[0]?.id } }).catch(async (e) => { log("(answer refused, cancelling)", String(e).slice(0, 200)); await api("POST", `/requests/${q.id}/decide`, { decision: "deny" }); });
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
    await step("handoff narrow: allowed, the run finishes", async () => { await n.f.getByText(/Saved it as a new note|Interrupted/).first().waitFor({ timeout: 40000 }); await sleep(1200); });
    await n.shot("4-request-allowed");
    await n.close();
  }

  // ---------------------------------------------------------------- a sub-agent that waits on the person
  if (SCENES.has("subwait")) {
    approving = false;
    const t = await open("subwait", "main", "wide");
    await step("subwait: the chat opens", async () => { await ready(t); await sleep(600); });
    await step("subwait: a sub-agent needs approval", async () => {
      await t.f.getByRole("button", { name: "New chat", exact: true }).first().click({ timeout: 3000 }).catch(() => {});
      await t.f.locator("#ag-input").waitFor({ timeout: 8000 });
      await sleep(400);
      await send(t, "Ask a helper to file a reminder for me.");
      await t.f.locator(".ag-strip").waitFor({ timeout: 30000 });
      for (let i = 0; i < 80; i++) { const r = await api("GET", "/requests?status=pending").catch(() => []); if ((Array.isArray(r) ? r : r?.requests ?? []).length) break; await sleep(250); }
      await sleep(2500);
    });
    await t.shot("1-chat");
    await step("subwait: the Agents tab", async () => { await openAgents(t); });
    await t.shot("2-agents-list");
    await step("subwait: the waiting sub-agent opened", async () => {
      await t.f.locator(".ag-agent-row .ag-agent-open").first().click({ timeout: 8000 });
      await t.f.locator(".ag-agent-detail").waitFor({ timeout: 8000 });
      await sleep(800);
    });
    await t.shot("3-agent-detail");
    const p = await open("subwait", "panel", "panel");
    await step("subwait: the same chat in the panel", async () => { await ready(p); await sleep(1500); });
    await p.shot("4-panel");
    await p.close();
    approving = true;
    await step("subwait: allowed, the run finishes", async () => { await t.f.getByText(/The helper filed the reminder/).first().waitFor({ timeout: 40000 }); await sleep(1200); });
    await t.shot("5-allowed");
    await t.close();
  }

  // ---------------------------------------------------------------- the Bots page (the Fleet list)
  if (SCENES.has("bots")) {
    approving = true;
    const t = await open("bots", "main", "wide");
    const button = (label) => t.f.getByRole("button", { name: label, exact: true }).first();
    const openBots = async (x = t) => {
      const b = x.f.getByRole("button", { name: "Bots", exact: true }).first();
      const show = x.f.getByRole("button", { name: "Show chats", exact: true }).first();
      const more = x.f.getByRole("button", { name: "More", exact: true }).first();
      if (!(await b.isVisible()) && !(await more.isVisible()) && (await show.isVisible())) await show.click({ timeout: 8000 });
      if (!(await b.isVisible())) {
        // A narrow header keeps Bots under More.
        await more.click({ timeout: 8000 });
        await x.f.getByRole("menuitem", { name: /^Bots/ }).first().click({ timeout: 8000 });
        return;
      }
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
    await step("bots: the chat opens", async () => { await ready(t); await sleep(600); });
    await step("bots: Scout made", () => create("Scout", "Reads the release notes so you do not have to", "Field researcher"));
    await step("bots: Scout answers once", async () => { await send(t, "Hello"); await t.f.getByText("Hello! I'm Mini's agent").first().waitFor({ timeout: 20000 }); await sleep(800); });
    await step("bots: Ledger made", () => create("Ledger", "Keeps the monthly numbers honest", "Bookkeeper"));
    await step("bots: Muse made", () => create("Muse", "Drafts the first version of anything", "Writer"));
    await step("bots: the Bots page with bots on it", async () => { await openBots(); await t.f.getByRole("list", { name: "Your bots" }).waitFor({ timeout: 8000 }); await sleep(800); });
    await t.shot("1-fleet");
    await step("bots: Scout's id", async () => {
      const r = await api("POST", "/actions/invoke", { action: "agent.bots.list.v1", input: {} });
      const bots = r?.output?.bots ?? r?.bots ?? r?.result?.bots ?? [];
      scoutId = bots.find((b) => b.title === "Scout" || b.name === "Scout")?.id ?? "";
      if (!scoutId) throw Error(`no Scout in ${JSON.stringify(r).slice(0, 300)}`);
    });
    await step("bots: a new chat hands a task to Scout, caught mid-way", async () => {
      await t.f.getByRole("button", { name: "New chat", exact: true }).first().click({ timeout: 8000 });
      await t.f.locator("#ag-input").waitFor({ timeout: 8000 });
      await sleep(400);
      await send(t, "Have Scout read the release notes and tell me what changed.");
      await t.f.locator(".ag-strip").waitFor({ timeout: 30000 });
      await sleep(3000);
    });
    await t.shot("4-delegate-to-bot-midrun");
    await step("bots: the Agents tab with the bot working", async () => { await openAgents(t); });
    await t.shot("5-delegate-to-bot-agents-list");
    await step("bots: the bot opened in the sub-agent viewer", async () => {
      await t.f.locator(".ag-agent-row .ag-agent-open").first().click({ timeout: 8000 });
      await t.f.locator(".ag-agent-detail").waitFor({ timeout: 8000 });
      await sleep(800);
    });
    await t.shot("6-delegate-to-bot-detail-midrun");
    release("bot");
    await step("bots: the hand-over finishes", async () => { await t.f.getByText("Scout read them").first().waitFor({ timeout: 60000 }); await sleep(1500); });
    await t.shot("7-delegate-to-bot-detail-done");
    await step("bots: the inspector closed", async () => {
      await t.page.keyboard.press("Escape");
      const close = t.f.getByRole("button", { name: /^(Close inspector|Hide inspector|Close)$/ }).first();
      if (await close.isVisible().catch(() => false)) await close.click({ timeout: 3000 });
      await sleep(500);
    });
    await t.shot("8-delegate-to-bot-done");
    await t.close();
    for (const size of ["narrow"]) {
      const n = await open("bots", "main", size);
      await step(`bots ${size}: the Bots page`, async () => {
        await ready(n);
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
          await sleep(3000);
        });
        await t.shot("3-running");
        release("night");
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
