#!/usr/bin/env node
// The Agent's nine labs in a running Mini: the real `mini serve --dev` host, the built shell and the built Agent in
// headless Chrome, and a scripted local model. For each lab: the feature is absent while the switch is off; the switch
// is turned on in Settings > Labs; the thing its sentence promises is done and seen; it is still there after a reload;
// and it is gone again once the switch is off. Any console error or uncaught page error while a lab is on fails it.
//
// From the repository root, after `pnpm build:ui`, building the Agent, Notes and Browser, and packing them:
//   node tools/pack-apps.mjs --apps agent,notes,browser --out /tmp/labs-pkgs --quiet
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-app-agent.e2e.mjs --binary target/debug/mini --packages-dir /tmp/labs-pkgs [--only shades,crew]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, openLabsTab, snap, startRealHost } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");
const only = opt("only")?.split(",");
const wanted = (id) => !only || only.includes(id);

const AGENT = "dev.mini.agent";
/** LABS_E2E_TRACE=1 prints what the scripted model was asked and what the page showed. */
/** What a part of the page says ("" once it is gone). */
const text = (loc) => loc.textContent().then((t) => t ?? "", () => "");
const trace = (...a) => { if (process.env.LABS_E2E_TRACE) console.log("   ", ...a); };

// ------------------------------------------------------------------------------------------------ the scripted model
// An OpenAI-compatible server that answers from the last thing the person said. A reply can be held (`hold`) so a run
// stays in progress while the page is looked at, and let go with `release()`.
const sse = (res, id, model, obj) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model, ...obj })}\n\n`);
function startModel() {
  const calls = [];
  const scripts = [];
  let gate = null;
  const state = { hold: false };
  const release = () => { state.hold = false; gate?.(); gate = null; };
  const held = () => (state.hold ? new Promise((r) => { const prev = gate; gate = () => { prev?.(); r(); }; }) : Promise.resolve());
  const server = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] }));
      return;
    }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    calls.push(body);
    // A lab's own script (tools/e2e/labs-app-agent/<lab>.mjs) answers first; the shared plan below is the fallback.
    let p;
    // The host can fold its namespace hint into the same user message as the cue.
    // Keep the hint available for activate_tools and give each script the cue as a separate turn.
    const messages = (body.messages ?? []).flatMap((m) => {
      const hint = m.role === "user" && /^(Additional tool namespaces:[^\n]*)\n([\s\S]+)/.exec(textOf(m.content));
      return hint ? [{ ...m, content: hint[1] }, { ...m, content: hint[2] }] : [m];
    });
    for (const f of scripts) { p = f(body, { user: lastUser({ messages }), textOf, tools: new Set((body.tools ?? []).map((t) => t.function?.name)), messages }); if (p) break; }
    p ??= plan(body);
    if (process.env.LABS_E2E_TRACE) console.log(`  model #${calls.length}: ${JSON.stringify(lastUser(body).slice(0, 60))} tools=${(body.tools ?? []).length} -> ${p.tool ? p.tool[0] : p.hold && state.hold ? "(held) text" : "text"}`);
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    sse(res, id, body.model, { choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (p.hold) await held();
    if (p.text) for (const w of p.text.split(/(?<= )/)) { sse(res, id, body.model, { choices: [{ index: 0, delta: { content: w } }] }); await delay(4); }
    if (p.tool) {
      sse(res, id, body.model, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: p.tool[0], arguments: JSON.stringify(p.tool[1]) } }] } }] });
    }
    sse(res, id, body.model, { choices: [{ index: 0, delta: {}, finish_reason: p.tool ? "tool_calls" : "stop" }] });
    sse(res, id, body.model, { choices: [], usage: { prompt_tokens: 900, completion_tokens: 40 } });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, port: server.address().port, calls, scripts, state, release })));
}

const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p?.text ?? "").join(" ") : "");
const LONG = [
  "Here is the long answer you asked for, in three parts, so that there is something worth shortening.",
  "First, the harbour: boats come in on the morning tide, unload at the north quay, and leave again before the wind turns in the afternoon, which is why the market opens early and closes by two.",
  "Second, the code that must stay word for word:",
  "```js\nconst tide = (hour) => (hour < 12 ? \"in\" : \"out\");\n```",
  "Third, the hill road: it is closed in winter after the first snow, reopens when the council has cleared the two hairpins, and is the only way to the upper village when the ferry is not running.",
].join("\n\n");

/** The words the scripted model acts on. */
const CUE = /\b(SUBTASK|CHECKLIST|QUESTION|SPLIT|LONG)\b/;

function lastUser(body) {
  const msgs = body.messages ?? [];
  // With many tools the loop repeats its list of tool namespaces as a user message of its own: not the person's words.
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role !== "user") continue;
    const said = textOf(msgs[i].content);
    if (!said.startsWith("Additional tool namespaces:")) return said;
  }
  return "";
}

/** What the model does next, from the newest message of the person and the tool results since. */
function plan(body) {
  const msgs = body.messages ?? [];
  // The newest message that is the person's own: the loop adds notes of its own as user messages (the checklist so
  // far), which carry none of the words this script acts on.
  let ui = -1;
  for (let i = msgs.length - 1; i >= 0 && ui < 0; i--) if (msgs[i].role === "user" && CUE.test(textOf(msgs[i].content))) ui = i;
  const user = textOf(msgs[ui]?.content);
  const results = msgs.slice(ui + 1).filter((m) => m.role === "tool");
  const tools = new Set((body.tools ?? []).map((t) => t.function?.name));
  const said = (re) => re.test(user);

  // A sub-agent's own run: its task is its message.
  if (said(/SUBTASK (\w+)/)) return { text: `Report from ${/SUBTASK (\w+)/.exec(user)[1]}: nothing unusual.` };
  if (said(/\bCHECKLIST\b/)) {
    if (results.length === 0 && tools.has("todo")) return { tool: ["todo", { items: [{ text: "Look at the harbour", status: "in_progress" }, { text: "Write it up", status: "pending" }] }] };
    return { hold: true, text: "The checklist run has finished." };
  }
  if (said(/\bQUESTION\b/)) {
    if (results.length === 0 && tools.has("ask_user")) return { tool: ["ask_user", { question: "Which quay should I describe?", choices: ["North", "South"] }] };
    return { text: `You chose ${/North|South/.exec(textOf(results.at(-1)?.content))?.[0] ?? "something"}.` };
  }
  if (said(/\bSPLIT\b/)) {
    if (results.length === 0 && tools.has("delegate_parallel")) return { tool: ["delegate_parallel", { tasks: [{ id: "alpha", task: "SUBTASK alpha: look at the north quay" }, { id: "beta", task: "SUBTASK beta: look at the south quay" }] }] };
    return { text: results.length ? "Both quays were checked and nothing unusual was found." : "I could not split this task." };
  }
  if (said(/\bLONG\b/)) return { text: LONG };
  return { text: "Hello from the scripted model." };
}

// ------------------------------------------------------------------------------------------------------- the harness
const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const model = await startModel();
const errors = [];
/** Console and page errors seen since the last `watch()`: a lab fails when it logged one while it was on. */
let seen = [];
const watch = () => { seen = []; };
const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on: ${seen.join(" | ").slice(0, 600)}`);

async function api(method, path, body, token = host.shellToken) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} returned ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const agentSettings = () => api("GET", `apps/${AGENT}/settings`);
async function until(label, predicate, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await predicate()) return;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(100);
  }
}

let browser;
try {
  // The Agent itself is installed by the first check, after the Labs page has been seen without it.
  for (const id of ["dev.mini.notes", "dev.mini.browser"]) await host.install(id);
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const note = (kind, text) => {
    // Chrome's own note that a favicon or a source map is missing says nothing about the lab.
    if (/favicon|\.map\b/.test(text)) return;
    if (kind === "console" && /^Failed to load resource/.test(text)) return;
    // Chrome refuses an autofocus inside the Agent frame (it is a cross-origin subframe); that is its note, not a fault of the lab.
    if (/Blocked autofocusing on a <input> element in a cross-origin subframe/.test(text)) return;
    seen.push(`${kind}: ${text}`);
    errors.push(`${kind}: ${text}`);
  };
  page.on("console", (m) => { if (m.type() === "error") note("console", `${m.text()} ${m.location()?.url ?? ""}`); });
  // A refused request counts by what was asked, not by Chrome's bare "Failed to load resource" line. One is expected: with
  // the Editor installed every run looks in the folder for its own files (AGENTS.md, CLAUDE.md, .mini/AGENT.md, .mini/hooks.json), and a folder without them answers 404.
  // A lab that makes a request fail on purpose (to see how the app says so) lists it here while it does.
  const planned = [];
  page.on("response", async (r) => {
    if (r.status() < 400) return;
    const asked = `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${(r.request().postData() ?? "").slice(0, 260)}`;
    trace(`http ${asked}`);
    if (r.status() === 404 && /"action":"editor\.read\.v1","input":\{"path":"(AGENTS\.md|CLAUDE\.md|\.mini\/AGENT\.md|\.mini\/hooks\.json)"\}/.test(asked)) return;
    if (planned.some((re) => re.test(asked))) return;
    // The host's answer says which check refused it (its `reason`), so a failure names its cause instead of only a status.
    const answer = await r.text().catch(() => "");
    note("http", `${asked} -> ${answer.slice(0, 300)}`);
  });
  page.on("pageerror", (e) => note("page", e.message));

  const frameSel = 'iframe[data-item][title="Agent"]';
  const agent = page.frameLocator(`${frameSel}:visible`).first();
  const openShell = async () => { await page.goto(host.url); await page.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  const openAgent = async () => {
    if (!(await page.locator(`${frameSel}:visible`).count())) await page.locator('button.app-btn[aria-label="Agent"]:visible').first().click();
    await agent.locator("#ag-input").waitFor();
    // New chat lives in the chat list, which starts folded.
    const show = agent.getByRole("button", { name: "Show chats", exact: true });
    if (await show.isVisible()) await show.click();
  };
  const openLabs = async () => {
    await openLabsTab(page);
    // The switches are held until the page has read what is installed and what each lab is set to.
    await page.locator('[data-setting="lab-stain"] button[role="switch"]:not([disabled])').waitFor();
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] button[role="switch"]`);
  /** Turn a lab on or off the way a person does: its switch in Settings > Labs. Waits for the host to have stored it. */
  async function setLab(id, key, on) {
    await openLabs();
    const sw = labSwitch(id);
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `${id}: the switch already reads ${on}`);
    await sw.click();
    await until(`${key} stored as ${on}`, async () => (await agentSettings())[key] === on);
    await until(`${id} switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  }
  async function labReads(id, on) {
    await openLabs();
    assert.equal(await labSwitch(id).getAttribute("aria-checked"), String(on), `${id}: the switch after a reload`);
  }
  const say = async (text) => {
    const before = model.calls.length;
    const box = agent.locator("#ag-input");
    await box.fill(text);
    await box.press("Enter");
    await until("the scripted model to be asked", () => model.calls.length > before);
  };
  const newChat = async () => { await agent.getByRole("button", { name: "New chat" }).first().click(); await agent.locator("#ag-input").waitFor(); };
  const idle = () => until("the run to end", async () => (await agent.locator('button.send.stop[aria-label="Stop"]').count()) === 0, 30000);

  await openShell();

  // -------------------------------------------------------------------------------------- the Labs page and the Agent
  await check("labs page without the Agent: its nine switches cannot be turned and say what they need", async () => {
    await openShell();
    await openLabsTab(page);
    for (const id of ["stain", "replay", "stream", "shades", "crew", "porthole", "zoom", "notebook", "wakelater"]) {
      const row = page.locator(`[data-setting="lab-${id}"]`);
      await row.getByText("Needs Agent, which is not installed.").waitFor();
      const sw = row.locator('button[role="switch"]');
      assert.equal(await sw.isDisabled(), true, `${id}: cannot be turned on without the Agent`);
      assert.equal(await sw.getAttribute("aria-checked"), "false", `${id}: reads off without the Agent`);
    }
    await snap(page, "labs-app-agent-not-installed");
    await host.install(AGENT);
    // The labs are about what a run shows, not about approvals: let the scripted runs act without asking.
    await api("PUT", `apps/${AGENT}/settings`, { defaultMode: "full" });
    await openShell();
    await page.locator('button.app-btn[aria-label="Agent"]:visible').first().waitFor();
  });

  await check("labs page: the Agent's nine switches are there, off, and can be turned", async () => {
    await openLabs();
    for (const id of ["stain", "replay", "stream", "shades", "crew", "porthole", "zoom", "notebook", "wakelater"]) {
      const sw = labSwitch(id);
      assert.equal(await sw.count(), 1, `${id}: one switch`);
      assert.equal(await sw.getAttribute("aria-checked"), "false", `${id}: off at first`);
      assert.equal(await sw.isDisabled(), false, `${id}: can be turned on while the Agent is installed`);
    }
    await snap(page, "labs-app-agent-page");
  });

  // ------------------------------------------------------------------------------- the shell's notice over the app
  if (wanted("toast")) await check("toast: a click on the Agent's toolbar under the shell's \"is on\" notice reaches the Agent", async () => {
    // A chat with a message in it keeps the message box at the bottom of the pane, where the shell's notices show.
    await openAgent();
    await newChat();
    await say("Hello there");
    await idle();
    await openShell();
    await setLab("porthole", "labsPorthole", true);
    await openAgent();
    const ens = agent.locator("button.pick.ensemble:visible").first();
    const box = await ens.boundingBox();
    assert.ok(box, "the Ensemble button is on screen");
    // By geometry: a notice that lets the pointer through is not found by hit-testing.
    const tb = await page.locator(".mini-toast").first().boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const over = !!tb && cx > tb.x && cx < tb.x + tb.width && cy > tb.y && cy < tb.y + tb.height;
    if (!over) {
      const all = await agent.locator(".composer button:visible").evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [(b.getAttribute("aria-label") ?? b.textContent ?? "").slice(0, 24), Math.round(r.x), Math.round(r.y), Math.round(r.width)]; }));
      trace("toast box", JSON.stringify(tb), "button", JSON.stringify(box), "frame", JSON.stringify(await page.locator(`${frameSel}:visible`).first().boundingBox()), JSON.stringify(all));
    }
    assert.equal(over, true, "the notice is lying over the button when it is clicked (otherwise this proves nothing)");
    await snap(page, "labs-app-agent-toast-over-toolbar");
    await ens.click();
    await until("the click to reach the button under the notice", async () => (await ens.getAttribute("aria-pressed")) === "true", 3000);
    assert.ok(await page.locator(".mini-toast").count(), "the notice was still showing when the click landed");
    // Its own Dismiss button still works.
    await page.locator(".mini-toast button[aria-label='Dismiss']").first().click();
    await until("the notice to be dismissed", async () => (await page.locator(".mini-toast").count()) === 0);
    await ens.click();
    await setLab("porthole", "labsPorthole", false);
    await openAgent();
  });

  // ------------------------------------------------------------------------------------------------------------ shades
  if (wanted("shades")) await check("shades: the message box follows the run, docks a question, and goes plain when off", async () => {
    await openAgent();
    await newChat();
    model.state.hold = true;
    await say("CHECKLIST please");
    await agent.locator('button.send.stop[aria-label="Stop"]').waitFor();
    assert.equal(await agent.locator(".ag-shade-now").count(), 0, "off: no live line over the box while a run goes");
    assert.equal(await agent.locator(".ag-shade-mic").count(), 0, "off: no dictation button");

    watch();
    await setLab("shades", "labsShades", true);
    await openAgent();
    // The Agent was open the whole time: the line appears for the run already going.
    await agent.locator(".ag-shade-now").waitFor();
    assert.match(await text(agent.locator(".ag-shade-now").first()), /^Thinking\s*\d+s/, "on: the live line says what the run is doing and for how long");
    await snap(page, "labs-app-agent-shades-live");
    model.release();
    // How it ended, for a moment, on the same line.
    const ended = agent.locator(".ag-shade-now.done");
    await ended.waitFor();
    trace("shades, the ended line:", await text(ended));
    assert.match(await text(ended), /Done|Finished/i, "on: the line says how the run ended");
    await idle();
    await agent.getByText("The checklist run has finished.").first().waitFor();

    // Your tools as chips: Double-check, turned on from Mode, is a chip whose × turns it off.
    // The completed-run notice can cover the toolbar until it fades.
    await page.locator(".mini-toast").first().waitFor({ state: "hidden" });
    const mode = agent.getByRole("button", { name: /^Mode:/ });
    const menu = agent.getByRole("menu", { name: "Mode", exact: true });
    const doubleCheck = menu.getByRole("menuitemcheckbox", { name: /^Double-check\b/ });
    await mode.click();
    await doubleCheck.waitFor();
    assert.equal(await doubleCheck.getAttribute("aria-checked"), "false", "Double-check is initially off");
    await doubleCheck.click();
    await until("Double-check to be on", async () => (await doubleCheck.getAttribute("aria-checked")) === "true");
    await doubleCheck.press("Escape");
    await menu.waitFor({ state: "hidden" });
    const off = agent.locator(".composer .chips").getByRole("button", { name: "Turn Double-check off", exact: true });
    await off.waitFor();
    await off.click();
    await until("the Double-check chip to go", async () => (await off.count()) === 0);
    await mode.click();
    await doubleCheck.waitFor();
    assert.equal(await doubleCheck.getAttribute("aria-checked"), "false", "the chip turned Double-check off in the menu");
    await doubleCheck.press("Escape");
    await menu.waitFor({ state: "hidden" });
    // Dictation is offered only where the browser can recognise speech; headless Chrome has the API but no microphone.
    const canDictate = await agent.locator("body").evaluate(() => "SpeechRecognition" in window || "webkitSpeechRecognition" in window);
    assert.equal(await agent.getByRole("button", { name: "Dictate", exact: true }).count(), canDictate ? 1 : 0, "on: a Dictate button exactly where speech recognition exists");
    trace("shades, speech recognition in this browser:", canDictate);

    await newChat();
    await say("QUESTION please");
    const line = agent.locator(".ag-shade-now.wait");
    await line.waitFor();
    assert.match(await text(line), /Which quay should I describe\?/, "on: the question is docked on the box");
    await snap(page, "labs-app-agent-shades-question");
    await line.getByRole("button", { name: "North", exact: true }).click();
    await agent.getByText("You chose North.").first().waitFor();
    await idle();

    await openShell();
    await labReads("shades", true);
    await openAgent();
    quiet("shades");

    await setLab("shades", "labsShades", false);
    await openAgent();
    await newChat();
    model.state.hold = true;
    await say("CHECKLIST again");
    await agent.locator('button.send.stop[aria-label="Stop"]').waitFor();
    await delay(600);
    assert.equal(await agent.locator(".ag-shade-now").count(), 0, "off again: no live line");
    model.release();
    await idle();
  });

  // --------------------------------------------------------------------------------------------------------- dictation
  // A fake recogniser stands in for the device's (headless Chrome has no microphone): marks and capitals in the box, the
  // listening line, Escape, and the key.
  if (wanted("dictation")) await check("dictation: spoken marks, the listening line, Escape and Mod+Shift+U", async () => {
    await setLab("shades", "labsShades", true);
    await openAgent();
    await agent.locator("body").evaluate(() => {
      const w = window;
      class Fake {
        constructor() { this.lang = ""; w.__speech = this; }
        start() { this.started = true; }
        stop() { if (this.onend) this.onend(); }
        abort() { if (this.onend) this.onend(); }
      }
      w.SpeechRecognition = Fake;
      w.webkitSpeechRecognition = Fake;
    });
    await newChat();
    const box = agent.locator("#ag-input");
    const listening = agent.locator(".ag-shade-listen");
    await agent.getByRole("button", { name: "Dictate", exact: true }).click();
    await listening.waitFor();
    assert.match(await text(listening), /Say something/, "listening: the line asks for words until some arrive");
    await agent.locator("body").evaluate(() => {
      window.__speech.onresult({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: "hello comma world question mark" } }] });
    });
    await delay(200);
    assert.equal(await box.inputValue(), "Hello, world?", "the spoken marks and the capital are in the box");
    assert.doesNotMatch(await text(listening), /Say something|Nothing heard yet/, "once words arrive the line stops asking");
    await box.press("Escape");
    await listening.waitFor({ state: "hidden" });
    assert.equal(await box.inputValue(), "Hello, world?", "Escape ends listening and the words stay");
    // The key starts and stops it while the box is here.
    await box.click();
    await page.keyboard.press("ControlOrMeta+Shift+U");
    await listening.waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+U");
    await listening.waitFor({ state: "hidden" });
    await setLab("shades", "labsShades", false);
    await openAgent();
    assert.equal(await agent.locator(".ag-shade-mic").count(), 0, "off: no dictation button again");
  });

  // ---------------------------------------------------------------------------------------------------------- porthole
  if (wanted("porthole")) await check("porthole: a card for the run with its plan and a Stop that halts it", async () => {
    await openAgent();
    await newChat();
    model.state.hold = true;
    await say("CHECKLIST please");
    await agent.getByText("Look at the harbour").first().waitFor();
    assert.equal(await agent.locator('[data-mini-region="agent/porthole"]').count(), 0, "off: no run card");

    watch();
    await setLab("porthole", "labsPorthole", true);
    await openAgent();
    const card = agent.locator('[data-mini-region="agent/porthole"]');
    await card.waitFor();
    assert.match(await text(card.locator(".ph-plan")), /Look at the harbour\s*in progress\s*Write it up\s*to do/, "on: the plan, with what is in progress and what is still to do");
    assert.match(await text(card), /Not in an app yet/, "on: the window says the run is not in an app");
    await snap(page, "labs-app-agent-porthole");
    await card.getByRole("button", { name: /^Stop/ }).click();
    await idle();
    await until("the card to say the run stopped", async () => /You stopped it/.test(await text(card)));
    assert.equal(await card.getByRole("button", { name: /^Stop/ }).count(), 0, "a stopped run has no Stop left on its card");
    // Halted, not only hidden: letting the model go on now adds nothing to the chat.
    model.release();
    await delay(800);
    assert.equal(await agent.getByText("The checklist run has finished.").count(), 0, "the stopped run wrote no more");

    await openShell();
    await labReads("porthole", true);
    await openAgent();
    quiet("porthole");

    await setLab("porthole", "labsPorthole", false);
    await openAgent();
    await newChat();
    model.state.hold = true;
    await say("CHECKLIST again");
    await agent.getByText("Look at the harbour").first().waitFor();
    assert.equal(await agent.locator('[data-mini-region="agent/porthole"]').count(), 0, "off again: no run card");
    model.release();
    await idle();
  });

  // -------------------------------------------------------------------------------------------------------------- crew
  if (wanted("crew")) await check("crew: a split shows a lead, a card per sub-agent, the merged summary, and how many run at once", async () => {
    await openAgent();
    await newChat();
    await say("SPLIT the harbour check");
    await agent.getByText("Both quays were checked and nothing unusual was found.").first().waitFor({ timeout: 30000 });
    await idle();
    assert.equal(await agent.locator("section.crew").count(), 0, "off: the split is not shown as a crew");

    watch();
    await setLab("crew", "labsCrew", true);
    await openAgent();
    // The reply already on screen becomes a crew without reopening the chat.
    const crew = agent.locator("section.crew").first();
    const reveal = async () => {
      const step = agent.locator("button.steps-toggle").first();
      if (await step.getAttribute("aria-expanded") === "false") await step.click();
    };
    await reveal();
    await crew.waitFor();
    assert.match(await crew.getAttribute("aria-label"), /Lead and 2 sub-agents: Done/);
    assert.match(await text(crew), /Merged 2 results/, "on: the merged summary line");
    assert.match(await text(crew), /alpha|north quay/i, "on: a card for the first sub-agent");
    assert.match(await text(crew), /beta|south quay/i, "on: a card for the second sub-agent");
    const two = crew.getByRole("button", { name: "Run 2 at once", exact: true });
    await two.click();
    await until("crewConcurrency stored as 2", async () => (await agentSettings()).crewConcurrency === 2);
    await until("the choice to read as pressed", async () => (await two.getAttribute("aria-pressed")) === "true");
    await snap(page, "labs-app-agent-crew");

    await openShell();
    await labReads("crew", true);
    await openAgent();
    await reveal();
    await agent.locator("section.crew").first().waitFor();
    assert.equal(await agent.locator("section.crew").first().getByRole("button", { name: "Run 2 at once", exact: true }).getAttribute("aria-pressed"), "true", "the choice survives a reload");
    quiet("crew");

    await setLab("crew", "labsCrew", false);
    await openAgent();
    await until("the crew to be gone", async () => (await agent.locator("section.crew").count()) === 0);
  });

  // ------------------------------------------------------------------------------- one file per lab, same harness
  // Each exports `default async (t) => { await t.check("<lab>: ...", async () => { ... }); }`.
  // A lab that fails leaves a picture of the page as it was.
  const pictured = (name, fn) => check(name, async () => {
    try { await fn(); } catch (e) {
      await snap(page, `labs-app-agent-failed-${name.split(":")[0].replace(/\W+/g, "-")}`).catch(() => undefined);
      throw e;
    }
  });
  const t = { planned, assert, AGENT, host, model, browser, page, agent, frameSel, api, agentSettings, until, delay, trace, text, check: pictured, snap, watch, quiet, openShell, openAgent, openLabs, labSwitch, setLab, labReads, say, newChat, idle };
  // "stainamount" (Stain's money amounts) and "stain-drop" (wash by drop) configure the same two test servers as "stain",
  // so they run only when asked for.
  const optIn = new Set(["stainamount", "stain-drop"]);
  for (const lab of ["zoom", "replay", "stain", "stream", "notebook", "wakelater", "stainamount", "stain-drop"]) {
    if (optIn.has(lab) ? !only?.includes(lab) : !wanted(lab)) continue;
    const mod = await import(`./labs-app-agent/${lab}.mjs`);
    await mod.default(t);
  }
} finally {
  await browser?.close();
  await new Promise((r) => model.server.close(r));
  await host.close();
}
done(errors);
