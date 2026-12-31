#!/usr/bin/env node
// Generative UI in a running Mini: the real `mini serve --dev` host, the built shell, the built Agent, Builder and
// Dashboard in headless Chrome, and a scripted local model. It checks what the unit tests cannot: that `show_ui` is
// offered only while its lab is on, that a press reaches the model (as the tool's result, or as the next message), that
// a surface the catalog refuses comes back as a list of reasons, that a surface is drawn again after a reload, that
// the Agent's call of `builder.draft.create.v1` runs Builder's packed worker in the host, and Rapid, the interface
// improvements and the Dashboard's "app to build" card in Builder.
//
// From the repository root, after `pnpm build` and a build of the binary:
//   node tools/pack-apps.mjs --apps agent,builder,dashboard,notes,focus --out /tmp/genui-pkgs --quiet
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/genui-shots \
//     node tools/e2e/genui.e2e.mjs --binary target/release/mini --packages-dir /tmp/genui-pkgs [--only form,rapid]
// GENUI_E2E_TRACE=1 prints what the scripted model was asked and what it answered.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsTab, pressApp } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");
const only = opt("only")?.split(",");
const wanted = (id) => !only || only.includes(id);
const trace = (...a) => { if (process.env.GENUI_E2E_TRACE) console.log("   ", ...a); };

const AGENT = "dev.mini.agent";
const BUILDER = "dev.mini.builder";
const SHOW_UI = "show_ui";
/** `builder.draft.create.v1` as the Agent names it for a model (apps/agent/src/core/tools.ts `sanitizeToolName`). */
const DRAFT_TOOL = "builder__draft__create__v1";

// ------------------------------------------------------------------------------------------------ what the model shows
const FORM = {
  title: "Harbour form",
  wait: true,
  dataModel: { name: "", quay: "north" },
  components: [
    { id: "root", component: "Column", children: ["name", "quay", "send"] },
    { id: "name", component: "TextField", label: "Your name", value: { "@path": "/name" } },
    { id: "quay", component: "Select", label: "Which quay", value: { "@path": "/quay" }, options: [{ value: "north", label: "North quay" }, { value: "south", label: "South quay" }] },
    { id: "send", component: "Button", label: "Send it", kind: "primary", action: { event: { name: "submit_form", context: { who: { "@path": "/name" }, from: "genui-e2e" } } } },
  ],
};
const LATER = {
  title: "Ferry choice",
  wait: false,
  dataModel: { note: "" },
  components: [
    { id: "root", component: "Column", children: ["why", "note", "keep"] },
    { id: "why", component: "Text", text: "Keep the ferry on the list?" },
    { id: "note", component: "TextField", label: "A note", value: { "@path": "/note" } },
    { id: "keep", component: "Button", label: "Keep it", action: { event: { name: "keep", context: { item: "ferry" } } } },
  ],
};
/** Two faults: a component the catalog does not have, and a child that is not in the list. */
const BROKEN = {
  title: "Broken surface",
  wait: false,
  components: [
    { id: "root", component: "Column", children: ["spin", "ghost"] },
    { id: "spin", component: "Carousel", text: "BROKENMARK" },
  ],
};
/** A draft with two things the improvement rules find: the same heading twice, and a form with nothing to submit it to. */
const DRAFT = {
  name: "Harbour log",
  blocks: [
    { kind: "Hero", text: "Harbour log" },
    { kind: "Metric", text: "Boats today" },
    { kind: "Form", text: "Which quay did you use?" },
    { kind: "Hero", text: "Harbour log" },
  ],
};

// ------------------------------------------------------------------------------------------------ the scripted model
// An OpenAI-compatible server (the shape tools/e2e/labs-app-agent.e2e.mjs uses) that answers from the newest thing
// the person said and the tool results since.
const sse = (res, id, model, obj) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model, ...obj })}\n\n`);
const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p?.text ?? "").join(" ") : "");
/** The words the scripted model acts on. A press on a surface nobody waits on arrives as a message that starts `I pressed`. */
const CUE = /\b(FORMCUE|LATERCUE|BROKENCUE|DRAFTCUE|PLAINCUE)\b|^I pressed "/;

/** The person's newest message the script acts on, and the tool results after it. */
function turn(body) {
  const msgs = body.messages ?? [];
  let at = -1;
  for (let i = msgs.length - 1; i >= 0 && at < 0; i--) if (msgs[i].role === "user" && CUE.test(textOf(msgs[i].content))) at = i;
  return { user: textOf(msgs[at]?.content), results: msgs.slice(at + 1).filter((m) => m.role === "tool").map((m) => textOf(m.content)) };
}
const toolsOf = (body) => (body.tools ?? []).map((t) => t.function?.name);

function plan(body) {
  const { user, results } = turn(body);
  const first = results.length === 0;
  const has = (name) => toolsOf(body).includes(name);
  if (/^I pressed "/.test(user)) return { text: "Noted, the ferry stays." };
  if (/\bFORMCUE\b/.test(user)) return first && has(SHOW_UI) ? { tool: [SHOW_UI, FORM] } : { text: first ? "I have no way to show a form." : "Thank you, the form is in." };
  if (/\bLATERCUE\b/.test(user)) return first && has(SHOW_UI) ? { tool: [SHOW_UI, LATER] } : { text: first ? "I have no way to show a choice." : "Choose above when you are ready." };
  if (/\bBROKENCUE\b/.test(user)) return first && has(SHOW_UI) ? { tool: [SHOW_UI, BROKEN] } : { text: first ? "I have no way to show that." : "That could not be shown." };
  if (/\bDRAFTCUE\b/.test(user)) {
    // Builder's actions come in when the model asks for them.
    if (!has(DRAFT_TOOL)) return first ? { tool: ["activate_tools", { namespaces: ["builder"] }] } : { text: "Builder is not among my tools." };
    return results.some((r) => /draftId/.test(r)) ? { text: "The draft is in Builder." } : { tool: [DRAFT_TOOL, DRAFT] };
  }
  return { text: "Hello from the scripted model." };
}

function startModel() {
  const calls = [];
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
    const p = plan(body);
    trace(`model #${calls.length}: ${JSON.stringify(turn(body).user.slice(0, 60))} tools=${toolsOf(body).length} results=${turn(body).results.length} -> ${p.tool ? p.tool[0] : "text"}`);
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    sse(res, id, body.model, { choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (p.text) for (const w of p.text.split(/(?<= )/)) { sse(res, id, body.model, { choices: [{ index: 0, delta: { content: w } }] }); await delay(4); }
    if (p.tool) sse(res, id, body.model, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: p.tool[0], arguments: JSON.stringify(p.tool[1]) } }] } }] });
    sse(res, id, body.model, { choices: [{ index: 0, delta: {}, finish_reason: p.tool ? "tool_calls" : "stop" }] });
    sse(res, id, body.model, { choices: [], usage: { prompt_tokens: 900, completion_tokens: 40 } });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, port: server.address().port, calls })));
}

// ------------------------------------------------------------------------------------------------------- the harness
const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const model = await startModel();
const errors = [];

async function api(method, path, body, token = host.shellToken) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} returned ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const settingsOf = (app) => api("GET", `apps/${app}/settings`);
async function until(label, predicate, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await predicate()) return;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(100);
  }
}
/** The calls the model got whose newest acted-on message matches `re`, oldest first. */
const asked = (re) => model.calls.filter((c) => re.test(turn(c).user));
/** Builder's own `storage.kv`, read with Builder's token: what its worker and its view both write. */
async function builderKv(key) {
  const { token } = await api("POST", `apps/${BUILDER}/token`);
  return (await api("POST", "cap/storage.kv/get", { key }, token)).value;
}
const builderDrafts = async () => { const rows = await builderKv("builder:projects:v2"); return Array.isArray(rows) ? rows : []; };
/** The ids of everything installed, sorted. */
const installedIds = async () => { const r = await api("GET", "apps"); return (Array.isArray(r) ? r : r.apps).map((a) => a.id ?? a.manifest?.id).sort(); };

let browser;
try {
  for (const id of [AGENT, BUILDER, "dev.mini.dashboard", "dev.mini.notes", "dev.mini.focus"]) await host.install(id);
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  // These checks are about what a run shows, not about approvals: let the scripted runs act without asking.
  await api("PUT", `apps/${AGENT}/settings`, { defaultMode: "full" });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const note = (kind, text) => {
    // Chrome's own note that a favicon or a source map is missing says nothing about these features.
    if (/favicon|\.map\b/.test(text)) return;
    if (kind === "console" && /^Failed to load resource/.test(text)) return;
    // Chrome refuses an autofocus inside an app's frame (it is a cross-origin subframe); that is its note, not a fault.
    if (/Blocked autofocusing on a <\w+> element in a cross-origin subframe/.test(text)) return;
    // Chrome refuses a focus() an app's frame makes before the person has pressed anything in that frame; the same note
    // the other scripts here set aside (tools/focus-policy.mjs). With the trace on, the lines below say which script asked.
    if (/focus-without-user-activation/.test(text)) return;
    errors.push(`${kind}: ${text}`);
  };
  if (process.env.GENUI_E2E_TRACE) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    const told = (e) => { if (/focus-without-user-activation/.test(e.entry.text)) trace("focus refused, asked by:", JSON.stringify((e.entry.stackTrace?.callFrames ?? []).slice(0, 4).map((f) => `${f.functionName} ${f.url.replace(/^https?:\/\/[^/]+/, "")}:${f.lineNumber + 1}`))); };
    cdp.on("Log.entryAdded", told);
    await cdp.send("Log.enable");
  }
  page.on("console", (m) => { if (m.type() === "error") note("console", `${m.text()} ${m.location()?.url ?? ""}`); });
  // A refused request counts by what was asked. One is expected: with no Editor installed every run looks in the folder
  // for its own files (AGENTS.md, CLAUDE.md, .mini/AGENT.md, .mini/hooks.json) and is told there is nothing to read them.
  page.on("response", async (r) => {
    if (r.status() < 400) return;
    const sent = `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${(r.request().postData() ?? "").slice(0, 260)}`;
    trace(`http ${sent}`);
    if (r.status() === 404 && /"action":"editor\.read\.v1","input":\{"path":"(AGENTS\.md|CLAUDE\.md|\.mini\/AGENT\.md|\.mini\/hooks\.json)"\}/.test(sent)) return;
    // The person's own messages wait for the portal on this computer, which may still be starting.
    if (r.status() === 502 && r.url().endsWith("/api/v1/messages/me")) return;
    const answer = await r.text().catch(() => "");
    // Builder's start page asks which websites a new app could read from. This Mini has no Browser, and says so.
    if (r.status() === 422 && /^422 POST \/api\/v1\/cap\/web\.data\/list /.test(sent) && /"no_browser"/.test(answer)) return;
    note("http", `${sent} -> ${answer.slice(0, 300)}`);
  });
  page.on("pageerror", (e) => note("page", e.message));

  const frameOf = (name) => page.frameLocator(`iframe[data-item][title="${name}"]:visible`).first();
  const agent = frameOf("Agent");
  const openShell = async () => { await page.goto(host.url); await page.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  /** Open an app the way a person does: its button in the sidebar. */
  const openApp = async (name) => {
    if (!(await page.locator(`iframe[data-item][title="${name}"]:visible`).count())) await pressApp(page, name);
    await frameOf(name).locator("#app > *").first().waitFor();
    return frameOf(name);
  };
  const openAgent = async () => {
    await openApp("Agent");
    await agent.locator("#ag-input").waitFor();
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] button[role="switch"]`);
  /** Turn a lab on or off the way a person does: its switch in Settings > Labs. Waits for the host to have stored it. */
  async function setLab(id, app, key, on) {
    await openLabsTab(page);
    const sw = labSwitch(id);
    await page.locator(`[data-setting="lab-${id}"] button[role="switch"]:not([disabled])`).waitFor();
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `${id}: the switch already reads ${on}`);
    await sw.click();
    await until(`${key} stored as ${on}`, async () => (await settingsOf(app))[key] === on);
    await until(`${id} switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  }
  const say = async (text) => {
    const before = model.calls.length;
    const box = agent.locator("#ag-input");
    await box.fill(text);
    await box.press("Enter");
    await until("the scripted model to be asked", () => model.calls.length > before);
  };
  const idle = () => until("the run to end", async () => (await agent.locator('button.send.stop[aria-label="Stop"]').count()) === 0, 30000);
  const cards = () => agent.locator("section.surface-card");
  const card = (title) => agent.locator(`section.surface-card[aria-label="The agent shows: ${title}"]`);
  /** A check that leaves a picture of the page when it fails. */
  const pictured = (id, name, fn) => (wanted(id) ? check(name, async () => {
    try { await fn(); } catch (e) {
      await snap(page, `genui-failed-${id}`).catch(() => undefined);
      throw e;
    }
  }) : undefined);

  await openShell();

  // ------------------------------------------------------------------------------------------------- 1. the lab is off
  await pictured("off", "off: the model is not offered show_ui, and the Labs switch reads off", async () => {
    assert.equal((await settingsOf(AGENT)).labsGenUi ?? false, false, "the setting starts off");
    await openAgent();
    await say("PLAINCUE hello");
    await idle();
    const calls = asked(/PLAINCUE/);
    assert.ok(calls.length > 0, "the model was asked");
    for (const c of calls) {
      assert.ok(toolsOf(c).length > 0, "the model was offered tools at all (otherwise their absence proves nothing)");
      assert.equal(toolsOf(c).includes(SHOW_UI), false, `off: show_ui is not among the ${toolsOf(c).length} tools`);
      assert.equal(JSON.stringify(c.messages).includes(SHOW_UI), false, "off: nothing in the request names show_ui");
    }
    // Asked for a form while off, the model has nothing to show one with and no card is drawn.
    await say("FORMCUE while off");
    await idle();
    await agent.getByText("I have no way to show a form.").first().waitFor();
    assert.equal(await cards().count(), 0, "off: no surface in the chat");
  });

  // ---------------------------------------------------------------------------- 2. on: a form the tool call waits on
  await pictured("form", "form: show_ui with wait draws a form, and the press comes back to the model as the tool's result", async () => {
    await setLab("genui", AGENT, "labsGenUi", true);
    await openAgent();
    await say("FORMCUE please");
    const [first] = asked(/FORMCUE please/);
    assert.equal(toolsOf(first).includes(SHOW_UI), true, "on: show_ui is among the tools");
    assert.match(JSON.stringify(first.tools.find((t) => t.function?.name === SHOW_UI)), /mini:catalog\/basic\/v1/, "on: the tool carries the catalog's instructions");

    const form = card(FORM.title);
    await form.waitFor();
    await form.getByText("Waiting for you.").waitFor();
    assert.equal(await cards().count(), 1, "one surface in the chat");
    const name = form.getByLabel("Your name");
    const quay = form.getByLabel("Which quay");
    assert.equal(await name.inputValue(), "", "the text field shows the data model's empty name");
    assert.equal(await quay.inputValue(), "north", "the choice shows the data model's quay");
    // The run is held: the model is not asked again until the person presses.
    const held = model.calls.length;
    await name.fill("Ada Lovelace");
    await quay.selectOption("south");
    await delay(500);
    assert.equal(model.calls.length, held, "typing alone sends the model nothing");
    await snap(page, "genui-form-waiting");
    await form.getByRole("button", { name: "Send it", exact: true }).click();
    await until("the model to get the tool's result", () => asked(/FORMCUE please/).length > 1);
    await idle();

    const { results } = turn(asked(/FORMCUE please/).at(-1));
    assert.equal(results.length, 1, "one tool result");
    const got = JSON.parse(results[0]);
    trace("form, the tool result:", results[0]);
    assert.equal(got.status, "acted");
    assert.match(got.surfaceId, /\S/, "the result names the surface");
    assert.deepEqual(got.action, { name: "submit_form", context: { who: "Ada Lovelace", from: "genui-e2e" } }, "the action's name, and its context with the path resolved");
    assert.deepEqual(got.dataModel, { name: "Ada Lovelace", quay: "south" }, "the data model as the person left it");

    await agent.getByText("Thank you, the form is in.").first().waitFor();
    await form.getByText("You pressed “Send it”.").waitFor();
    assert.equal(await form.getByRole("button", { name: "Send it", exact: true }).isDisabled(), true, "answered: the button cannot be pressed again");
    await snap(page, "genui-form-answered");
  });

  // ----------------------------------------------------------------- 3. a surface nobody waits on: the next message
  await pictured("later", "later: show_ui without wait returns at once, and a later press arrives as the person's next message", async () => {
    await openAgent();
    await say("LATERCUE please");
    await until("the model to get the tool's result", () => asked(/LATERCUE please/).length > 1);
    await idle();
    const shown = JSON.parse(turn(asked(/LATERCUE please/).at(-1)).results[0]);
    assert.equal(shown.status, "shown", "the tool returned without a press");
    await agent.getByText("Choose above when you are ready.").first().waitFor();
    assert.equal(asked(/^I pressed "/).length, 0, "nothing was pressed yet");

    const choice = card(LATER.title);
    await choice.getByText("What you choose is sent as your next message.").waitFor();
    await choice.getByText("Keep the ferry on the list?").waitFor();
    await choice.getByLabel("A note").fill("until spring");
    await snap(page, "genui-later-open");
    await choice.getByRole("button", { name: "Keep it", exact: true }).click();
    await until("the press to reach the model as a message", () => asked(/^I pressed "/).length > 0);
    await idle();

    const said = turn(asked(/^I pressed "/).at(-1)).user;
    trace("later, the next message:", JSON.stringify(said));
    assert.equal(said, `I pressed "Keep it" in "Ferry choice".\n(Surface ${shown.surfaceId}, action "keep", context {"item":"ferry"}, data {"note":"until spring"})`);
    assert.equal(turn(asked(/^I pressed "/).at(-1)).results.length, 0, "it is a message of the person's, not a tool result");
    await agent.getByText("Noted, the ferry stays.").first().waitFor();
    await choice.getByText("You pressed “Keep it”.").waitFor();
    assert.equal(await choice.getByRole("button", { name: "Keep it", exact: true }).isDisabled(), true, "answered: the button cannot be pressed again");
  });

  // ------------------------------------------------------------------------------- 4. a surface the catalog refuses
  await pictured("broken", "broken: a surface with an unknown component and a missing child comes back as a list of reasons, and nothing is drawn", async () => {
    await openAgent();
    const before = await cards().count();
    const problems = errors.length;
    await say("BROKENCUE please");
    await until("the model to get the tool's result", () => asked(/BROKENCUE please/).length > 1);
    await idle();
    const [refused] = turn(asked(/BROKENCUE please/).at(-1)).results;
    trace("broken, the tool result:", JSON.stringify(refused));
    assert.match(refused, /^\[TOOL CALL FAILED\b/, "the loop marks it as a failed call");
    assert.match(refused, /\nNothing was shown\. Fix this and call show_ui again:\n/);
    assert.match(refused, /there is no component "Carousel"\. Use one of: Column, Row, Card/, "the unknown component is named, with what there is instead");
    assert.match(refused, /Component "root" names the child "ghost", which is not in the list\./, "the missing child is named");
    await agent.getByText("That could not be shown.").first().waitFor();
    assert.equal(await cards().count(), before, "no surface was added to the chat");
    assert.equal(await card(BROKEN.title).count(), 0, "the refused surface has no card");
    assert.equal(await agent.getByText("BROKENMARK").count(), 0, "none of its text reached the page");
    assert.deepEqual(errors.slice(problems), [], "the page logged no error over it");
    await snap(page, "genui-broken-refused");
  });

  // -------------------------------------------------------------------------------------------- 5. after a reload
  await pictured("reload", "reload: the surfaces are drawn again from the saved chat, and an answered one cannot be pressed again", async () => {
    await page.reload();
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    await openAgent();
    const form = card(FORM.title), choice = card(LATER.title);
    await form.waitFor();
    await choice.waitFor();
    assert.equal(await cards().count(), 2, "both surfaces, and still none for the refused one");
    await form.getByText("You pressed “Send it”.").waitFor();
    assert.equal(await form.getByLabel("Your name").inputValue(), "Ada Lovelace", "the form shows what the person entered");
    assert.equal(await form.getByLabel("Which quay").inputValue(), "south");
    assert.equal(await form.getByLabel("Your name").isDisabled(), true, "the field is read-only");
    for (const [where, label] of [[form, "Send it"], [choice, "Keep it"]]) {
      const button = where.getByRole("button", { name: label, exact: true });
      assert.equal(await button.isDisabled(), true, `${label}: disabled after the reload`);
      const calls = model.calls.length;
      // A press a person could not make: even forced past the disabled state it sends nothing.
      await button.click({ force: true });
      await button.dispatchEvent("click");
      await delay(700);
      assert.equal(model.calls.length, calls, `${label}: a second press reaches nobody`);
    }
    await snap(page, "genui-after-reload");
  });
  // ------------------------------------------------------------------- 6. the Agent starts a draft through Builder's action
  let draftId = "";
  const builder = frameOf("Builder");
  const savedDraft = async () => { const key = await builderKv("builder:current"); return { key, draft: typeof key === "string" ? await builderKv(key) : null }; };
  const pane = (name) => builder.locator('nav[aria-label="Builder tools"]').getByText(name, { exact: true }).first().click();
  /** Builder's Start, where a new app begins: the sidebar's New app. */
  const start = async () => {
    const asks = builder.getByRole("heading", { name: "What do you want to make?" });
    if (!(await asks.isVisible())) await page.getByRole("button", { name: /^New app/ }).first().click();
    await asks.waitFor();
  };
  await pictured("draft", "draft: the Agent calls builder.draft.create.v1, the packed worker writes a draft, and nothing is installed", async () => {
    await openAgent();
    assert.equal(await page.locator('iframe[data-item][title="Builder"]').count(), 0, "Builder's view was never opened, so only its worker can write");
    const before = await installedIds();
    const draftsBefore = await builderDrafts();
    await say("DRAFTCUE please");
    // The host asks the person first: the action writes to another app, so the Agent's own approval mode does not cover it.
    const approve = agent.getByRole("button", { name: /^(Approve|Review to allow or deny)$/ }).first();
    await approve.waitFor();
    await page.getByText(/wants to start an app draft \(Builder\)/).first().waitFor();
    assert.equal((await builderDrafts()).length, draftsBefore.length, "nothing is written before the person approves");
    await snap(page, "genui-draft-approval");
    await approve.click();
    await page.getByRole("button", { name: "Allow once", exact: true }).click();
    await until("the model to get the tool's result", () => asked(/DRAFTCUE please/).length > 2);
    await idle();
    assert.ok(asked(/DRAFTCUE please/).some((b) => toolsOf(b).includes(DRAFT_TOOL)), "the action is among the model's tools");
    const raw = turn(asked(/DRAFTCUE please/).at(-1)).results.at(-1);
    trace("draft, the tool result:", raw.slice(0, 600));
    const got = JSON.parse(raw.slice(raw.indexOf("{")));
    const out = got.output ?? got;
    assert.match(out.draftId, /\S/, "the result carries the draft's id");
    assert.equal(out.name, DRAFT.name);
    draftId = out.draftId;
    await agent.getByText("The draft is in Builder.").first().waitFor();

    const drafts = await builderDrafts();
    assert.equal(drafts.length, draftsBefore.length + 1, "one more draft in Builder's list");
    assert.equal(drafts.find((d) => d.id === draftId)?.name, DRAFT.name, "the draft is listed under its name");
    const kept = await builderKv(`project:${draftId}`);
    assert.deepEqual(kept.visual.blocks.map((b) => b.kind), DRAFT.blocks.map((b) => b.kind), "the blocks are the ones the model sent");
    assert.deepEqual(await installedIds(), before, "nothing was installed");

    await openApp("Builder");
    // Builder opens on its start page, which offers the newest draft.
    await builder.getByRole("button", { name: `Continue ${DRAFT.name}`, exact: true }).click();
    await builder.locator(".bd-org b").getByText(DRAFT.name, { exact: true }).waitFor();
    await snap(page, "genui-draft-in-builder");
  });

  // -------------------------------------------------------------------------------------- 8. improvements, and one fix
  await pictured("improve", "improve: the readiness pane lists what the draft's page could do better, and a fix changes the saved draft", async () => {
    await openApp("Builder");
    await pane("Check before sharing");
    const found = builder.locator('section[aria-label="How the page reads"]');
    await found.waitFor();
    const twice = found.locator("li", { hasText: "The same heading twice" });
    const form = found.locator("li", { hasText: "A form with nothing to submit it to" });
    await twice.waitFor();
    await form.waitFor();
    const titles = () => found.locator("li b").allTextContents();
    const first = await titles();
    trace("improve, the findings:", JSON.stringify(first));
    assert.ok(first.includes("Nothing to press"), `a page whose only form is unconnected has nothing to press from the start: ${first.join(" | ")}`);
    await snap(page, "genui-improvements");
    const heroes = async () => (await builderKv(`project:${draftId}`)).visual.blocks.filter((b) => b.kind === "Hero").length;
    assert.equal(await heroes(), 2, "the saved draft has the heading twice");
    await twice.getByRole("button", { name: /^Fix: / }).click();
    await until("the finding to go", async () => (await twice.count()) === 0);
    await until("the saved draft to lose the second heading", async () => (await heroes()) === 1);
    assert.equal(await form.count(), 1, "the other finding is still there");
    await form.getByRole("button", { name: /^Fix: / }).click();
    await until("the form finding to go", async () => (await form.count()) === 0);
    await until("the saved draft to have no form", async () => !(await builderKv(`project:${draftId}`)).visual.blocks.some((b) => b.kind === "Form"));
    const after = await titles();
    assert.deepEqual(after.filter((t) => !first.includes(t)), [], "a fix raises no finding that was not already shown");
    await snap(page, "genui-improvements-fixed");
  });

  // ------------------------------------------------------------------------------------------------------- 7. Rapid
  const takeKeys = () => builder.locator("li.rp-take").evaluateAll((all) => all.map((li) => li.getAttribute("data-take")));
  await pictured("rapid", "rapid: off there is no Rapid; on, one sentence gives four takes, More like this replaces the others, Use this one becomes the draft", async () => {
    await openApp("Builder");
    await start();
    assert.equal((await settingsOf(BUILDER)).labsRapid ?? false, false, "the setting starts off");
    assert.equal(await builder.getByRole("button", { name: "Rapid", exact: true }).count(), 0, "off: no Rapid button on Start");

    await setLab("rapid", BUILDER, "labsRapid", true);
    await openApp("Builder");
    await start();
    const rapid = builder.locator('section[aria-label="Rapid"]');
    // Chrome drops a press in the first moment after a frame comes back into sight: it never reaches the page. Press again, as a person would.
    await until("Rapid to open", async () => {
      if (!(await rapid.count())) await builder.getByRole("button", { name: "Rapid", exact: true }).click({ timeout: 2000 }).catch(() => undefined);
      return rapid.waitFor({ timeout: 2000 }).then(() => true, () => false);
    });
    await rapid.locator("#rp-in").fill("A habit tracker with a weekly chart");
    await rapid.getByRole("button", { name: "Make 4 takes", exact: true }).click();
    await until("four takes", async () => (await takeKeys()).length === 4);
    const first = await takeKeys();
    assert.equal(new Set(first).size, 4, "the four takes differ");
    await until("the previews to load", async () => (await rapid.getByText("Loading preview…").count()) === 0);
    await delay(1500);
    await snap(page, "genui-rapid-takes");

    const before = await savedDraft();
    await rapid.locator("li.rp-take").nth(1).getByRole("button", { name: /^More like this/ }).click();
    await rapid.locator('li.rp-take[data-near="true"]').waitFor();
    const second = await takeKeys();
    trace("rapid, the takes:", JSON.stringify(first), "then", JSON.stringify(second));
    assert.equal(second.length, 4);
    assert.equal(await rapid.locator('li.rp-take[data-near="true"]').getAttribute("data-take"), first[1], "the take that was kept is the one pressed");
    assert.equal(second.filter((k) => k !== first[1]).some((k) => !first.includes(k)), true, "its neighbours were replaced");
    assert.deepEqual(await savedDraft(), before, "nothing changed in the project while choosing");
    await delay(1500);
    await snap(page, "genui-rapid-more");

    const chosen = rapid.locator("li.rp-take").nth(2);
    const title = (await chosen.locator(".rp-h b").textContent()).trim();
    await chosen.getByRole("button", { name: /^Use this one/ }).click();
    await builder.getByText("This take is now your draft").waitFor();
    await builder.getByText(`${title}, `).first().waitFor();
    await until("the saved draft to change", async () => JSON.stringify(await savedDraft()) !== JSON.stringify(before));
    assert.equal(await rapid.count(), 0, "Rapid closed");
    await snap(page, "genui-rapid-used");
  });

  // ------------------------------------------------------------------------------ 9. the Dashboard's app to build
  await pictured("suggest", "suggest: three often pressed actions of two apps bring a Build one card, which opens Builder with the sentence and makes nothing", async () => {
    // The counters are written through the host's own route, the one the shell calls on a press; no press is driven here.
    const steps = [["dev.mini.focus", "focus.session.start.v1"], ["dev.mini.notes", "notes.create.v1"], ["dev.mini.notes", "notes.search.v1"]];
    for (const [app, action] of steps) for (let i = 0; i < 5; i++) assert.equal((await api("POST", "usage/record", { app, action })).recorded, true, "the host counted the press");
    const sentence = "A small app with a button for each of these: Start a focus block (Focus), Create a note (Notes) and Search notes (Notes)";
    const draftsBefore = await builderDrafts();
    const before = await savedDraft();
    await page.reload();
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    const dash = await openApp("Dashboard");
    // While the Dashboard still shows a new person's first steps, its suggestions wait behind one button.
    const waiting = dash.getByRole("button", { name: /^Show \d+ suggestions?$/ }), shelf = dash.locator('[data-testid="suggested-shelf"]');
    await waiting.or(shelf).first().waitFor({ timeout: 30000 });
    if (await waiting.count()) await waiting.click();
    const build = dash.locator('[data-testid="suggested-shelf"] article[data-suggestion][aria-label^="Suggested: a small app for this"]');
    await build.first().waitFor({ timeout: 30000 });
    trace("suggest, the card:", JSON.stringify(await build.first().getAttribute("aria-label")), JSON.stringify(((await build.first().textContent()) ?? "").replace(/\s+/g, " ")));
    assert.match(await build.first().getAttribute("aria-label"), /a small app for this/);
    await snap(page, "genui-suggestion-card");
    const askedBefore = model.calls.length;
    await build.first().getByRole("button", { name: "Build one", exact: true }).click();
    // With a model at hand Builder opens on its start page, and the sentence waits in the one box there.
    const box = builder.getByRole("textbox", { name: "Describe your app" });
    await box.waitFor();
    assert.equal(await box.inputValue(), sentence, "the sentence is in the box");
    await delay(1000);
    assert.equal(await builder.locator("li.rp-take").count(), 0, "no take was made by itself");
    assert.equal((await builderDrafts()).length, draftsBefore.length, "no draft was added");
    assert.deepEqual(await savedDraft(), before, "the draft in hand is unchanged");
    assert.equal(model.calls.length, askedBefore, "the model was not asked by itself");
    await snap(page, "genui-suggestion-prefill");
  });
} finally {
  await browser?.close();
  await new Promise((r) => model.server.close(r));
  await host.close();
}
done(errors);
