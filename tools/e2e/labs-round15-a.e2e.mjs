#!/usr/bin/env node
// Two round-fifteen labs in a running Mini: Baton (labs.baton) and Circle it (labs.circleit). The real `mini serve --dev`
// host, the built shell, the built Notes and Agent, headless Chrome, and a scripted local model. For each lab: the
// feature is absent while the switch is off; the switch is turned on in Settings > Labs; the thing its sentence promises
// is done and seen; it is still there after a reload; and it is gone again once the switch is off.
//
// The Agent's edits are real ones: the scripted model calls Notes' own `notes__update__v1` tool, so the write reaches
// Notes with the Agent as its actor. Pen strokes are CDP pointer events with pointerType "pen".
//
// From the repository root, after `pnpm build:ui` and `pnpm build:apps`:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round15-a.e2e.mjs --binary target/debug/mini --packages-dir packages/.local [--only baton,circleit]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost, openLabsTab } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");
const only = opt("only")?.split(",");
const wanted = (id) => !only || only.includes(id);
const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
const trace = (...a) => { if (process.env.LABS_E2E_TRACE) console.log("   ", ...a); };

// ------------------------------------------------------------------------------------------------ the scripted model
// An OpenAI-compatible server. A message that says BATONWRITE makes the Agent write `model.next` into Notes through
// Notes' own tool (its namespace is loaded first), then say it is done.
const sse = (res, id, model, obj) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model, ...obj })}\n\n`);
const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p?.text ?? "").join(" ") : "");
function startModel() {
  const model = { calls: 0, next: null, wrote: 0 };
  const plan = (body) => {
    const msgs = body.messages ?? [];
    let at = -1;
    for (let i = msgs.length - 1; i >= 0 && at < 0; i--) if (msgs[i].role === "user" && /\bBATONWRITE\b/.test(textOf(msgs[i].content))) at = i;
    if (at < 0) return { text: "Hello from the scripted model." };
    const tools = new Set((body.tools ?? []).map((t) => t.function?.name));
    const called = (name) => msgs.slice(at + 1).some((m) => m.role === "assistant" && (m.tool_calls ?? []).some((c) => c.function?.name === name));
    if (!called("notes__update__v1")) {
      if (tools.has("notes__update__v1")) { model.wrote++; return { tool: ["notes__update__v1", model.next] }; }
      if (!called("activate_tools")) return { tool: ["activate_tools", { namespaces: ["notes"] }] };
      return { text: "BATON-FAILED: the Notes tool was not offered." };
    }
    return { text: "BATON-DONE: the note was written." };
  };
  const server = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] }));
      return;
    }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    model.calls++;
    const p = plan(body);
    trace(`model #${model.calls} -> ${p.tool ? p.tool[0] : p.text}`);
    const id = `chatcmpl_${model.calls}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    sse(res, id, body.model, { choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (p.text) sse(res, id, body.model, { choices: [{ index: 0, delta: { content: p.text } }] });
    if (p.tool) sse(res, id, body.model, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${model.calls}`, type: "function", function: { name: p.tool[0], arguments: JSON.stringify(p.tool[1]) } }] } }] });
    sse(res, id, body.model, { choices: [{ index: 0, delta: {}, finish_reason: p.tool ? "tool_calls" : "stop" }] });
    sse(res, id, body.model, { choices: [], usage: { prompt_tokens: 900, completion_tokens: 40 } });
    res.end("data: [DONE]\n\n");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => { model.server = server; model.port = server.address().port; ok(model); }));
}

// ------------------------------------------------------------------------------------------------------- the harness
const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const model = await startModel();
const errors = [];
let seen = [];
const watch = () => { seen = []; };
const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on: ${seen.join(" | ").slice(0, 600)}`);

async function api(method, path, body) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} returned ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const invoke = async (action, input) => (await api("POST", "actions/invoke", { action, input, waitMs: 20000 })).output;
const coreSetting = async (key) => (await api("GET", "settings"))[key];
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
  for (const id of [NOTES, AGENT]) await host.install(id);
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  await api("PUT", `apps/${AGENT}/settings`, { defaultMode: "full" });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const note = (kind, text) => {
    // Chrome's own note that a favicon or a source map is missing says nothing about the lab.
    if (/favicon|\.map\b/.test(text)) return;
    if (kind === "console" && /Failed to load resource/.test(text)) return;
    if (/Blocked autofocusing on a <input> element in a cross-origin subframe/.test(text)) return;
    seen.push(`${kind}: ${text}`);
    errors.push(`${kind}: ${text}`);
  };
  page.on("console", (m) => { if (m.type() === "error") note("console", `${m.text()} @ ${m.location()?.url ?? ""}`); });
  page.on("pageerror", (e) => note("page", e.message));

  const frameOf = (title) => page.frameLocator(`iframe[data-item][title="${title}"]:visible`).first();
  const notes = frameOf("Notes");
  const agent = frameOf("Agent");
  const openShell = async () => {
    await page.goto(host.url);
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    const skip = page.getByRole("button", { name: "Skip for now" });
    await delay(600);
    if (await skip.count()) await skip.click();
  };
  const openApp = async (name) => {
    if (!(await page.locator(`iframe[data-item][title="${name}"]:visible`).count())) await page.locator(`button.app-btn[aria-label="${name}"]:visible`).first().click();
    await page.locator(`iframe[data-item][title="${name}"]:visible`).first().waitFor();
  };
  const openNote = async (title) => {
    await openApp("Notes");
    await notes.getByText(title, { exact: true }).first().click();
    await until(`the note ${title} to open`, async () => ((await notes.locator("textarea.body").inputValue().catch(() => "")).startsWith(title)));
  };
  const openLabs = async () => {
    await openLabsTab(page);
    await page.locator('[data-setting="lab-baton"] button[role="switch"]:not([disabled])').waitFor();
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] button[role="switch"]`);
  /** Turn a lab on or off the way a person does: its switch in Settings > Labs. Waits for the host to have stored it. */
  async function setLab(id, on) {
    await openLabs();
    const sw = labSwitch(id);
    await sw.scrollIntoViewIfNeeded();
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `${id}: the switch already reads ${on}`);
    await sw.click();
    await until(`labs.${id} stored as ${on}`, async () => (await coreSetting(`labs.${id}`)) === on);
    await until(`${id} switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  }
  async function labReads(id, on) {
    await openLabs();
    assert.equal(await labSwitch(id).getAttribute("aria-checked"), String(on), `${id}: the switch after a reload`);
  }
  const palette = async (text) => {
    await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
    await page.keyboard.type(text);
    await delay(700);
    const rows = await page.locator(".pal-item").evaluateAll((els) => els.map((e) => e.textContent.trim()));
    // The first Escape empties the box, the next one closes it.
    for (let i = 0; i < 4 && await page.locator(".pal-item").count(); i++) { await page.keyboard.press("Escape"); await delay(200); }
    return rows;
  };

  await openShell();

  // ---------------------------------------------------------------------------------------------------------- Baton
  if (wanted("baton")) {
    const PLAN = "Baton plan\nmilk\neggs\ntea";
    const id = (await invoke("notes.create.v1", { text: PLAN, pinned: true })).id;
    const ta = notes.locator("textarea.body");
    const strip = notes.locator("[data-testid=baton-strip]");
    const marker = notes.locator("[data-testid=baton-marker]");
    const review = notes.locator("[data-testid=baton-review]");
    const stored = async () => (await invoke("notes.list.v1", {})).notes.find((n) => n.id === id)?.text;
    const history = async () => (await invoke("notes.revisions.list.v1", { id })).revisions.map((r) => r.text);
    /** Type as a person does: the whole body replaced through the field's own input event. */
    const type = async (text) => { await ta.fill(text); };
    /** The Agent writes `text` into the note: a real run in the Agent app, whose model calls Notes' update tool. */
    const agentWrites = async (text) => {
      const before = model.wrote;
      model.next = { id, text };
      await openApp("Agent");
      const box = agent.locator("#ag-input");
      await box.waitFor();
      // A chat of its own each time (the chat list starts folded), so "done" on screen is this run's.
      const show = agent.getByRole("button", { name: "Show chats", exact: true });
      if (await show.isVisible().catch(() => false)) await show.click();
      await agent.getByRole("button", { name: "New chat" }).first().click();
      await until("an empty chat", async () => (await agent.getByText("BATON-DONE").count()) === 0);
      await box.fill("BATONWRITE change the plan");
      await box.press("Enter");
      // Notes' update may wait for the person (the request card): allow it, as they would.
      const approve = page.getByRole("button", { name: "Allow once", exact: true }).first(), review1 = agent.getByRole("button", { name: "Review to allow or deny" }).first();
      await until("the Agent to write the note", async () => {
        if (await approve.isVisible().catch(() => false)) await approve.click().catch(() => undefined);
        // The card in the chat opens Mini's own request, where the yes is.
        else if (await review1.isVisible().catch(() => false)) await review1.click({ timeout: 2000 }).catch(() => undefined);
        return model.wrote > before && (await agent.getByText("BATON-DONE").count()) > 0
          && (await agent.locator('button.send.stop[aria-label="Stop"]').count()) === 0;
      }, 40000).catch(async (e) => { await snap(page, "r15a-baton-agent-stuck"); throw e; });
      await openApp("Notes");
      await ta.waitFor();
    };

    await check("baton off: no line under the toolbar, and an Agent edit is not held", async () => {
      await openNote("Baton plan");
      assert.equal(await strip.count(), 0, "off: no baton line");
      const rows = await palette("baton");
      assert.deepEqual(rows.filter((r) => /baton/i.test(r) && !/Baton plan|“baton”/.test(r)), [], "off: nothing in the command bar but the note, and what any words can be sent to");
      await agentWrites("Baton plan\nmilk\neggs\ntea\nrice");
      assert.equal(await strip.count(), 0, "off: still no baton line after the Agent wrote");
      assert.equal(await marker.count(), 0, "off: nothing waits");
      assert.equal(await review.count(), 0, "off: no review");
      await snap(page, "r15a-baton-0-off");
      // Start the lab from a known text.
      await invoke("notes.update.v1", { id, text: PLAN });
    });

    await check("baton on: the line under the toolbar says who has the pen", async () => {
      watch();
      await setLab("baton", true);
      await snap(page, "r15a-baton-1-labs-on");
      await openNote("Baton plan");
      await strip.waitFor();
      assert.match(await strip.textContent(), /You have the pen/);
      assert.equal(await marker.count(), 0, "nothing waits yet");
      await until("the note to show the plan", async () => (await ta.inputValue()) === PLAN);
      await snap(page, "r15a-baton-2-strip");
    });

    await check("baton: an Agent edit waits beside the note, is listed once you stop, and is taken on a press", async () => {
      await type(`${PLAN}\njam`);
      await delay(1200); // the pane's own save
      await agentWrites("Baton plan\nmilk\nfree-range eggs\ntea\njam");
      await marker.waitFor();
      assert.equal((await marker.textContent()).trim(), "1 Agent edit waiting");
      assert.equal(await ta.inputValue(), `${PLAN}\njam`, "the person's text is not changed under them");
      await until("the note to go back to the person's text", async () => (await stored()) === `${PLAN}\njam`);
      assert.ok((await history()).includes("Baton plan\nmilk\nfree-range eggs\ntea\njam"), "the Agent's text is kept in History");
      await review.waitFor();
      assert.equal(await review.locator("[data-testid=baton-clean]").count(), 1, "one edit that still fits");
      assert.match(await review.textContent(), /free-range eggs/);
      assert.ok(await review.getAttribute("aria-labelledby"), "the review is a named region for a screen reader");
      await snap(page, "r15a-baton-3-review-clean");
      await review.getByRole("button", { name: /^Take, line/ }).click();
      await until("the edit to be in the note", async () => (await ta.inputValue()) === "Baton plan\nmilk\nfree-range eggs\ntea\njam");
      await until("the review to close", async () => (await review.count()) === 0 || !(await review.locator("[data-testid=baton-clean]").count()));
      await until("the take to be saved", async () => (await stored()) === "Baton plan\nmilk\nfree-range eggs\ntea\njam");
      await snap(page, "r15a-baton-4-taken");
    });

    await check("baton: an edit to a line you changed since is a clash with both versions, and nothing merges on its own", async () => {
      const mine0 = "Baton plan\nmilk\nfree-range eggs\ntea\njam";
      await until("a settled note", async () => (await ta.inputValue()) === mine0 && (await stored()) === mine0);
      await agentWrites("Baton plan\nsoy milk\nfree-range eggs\ntea\njam");
      await marker.waitFor();
      // The person now changes the very line the Agent's waiting edit touches.
      const mine = "Baton plan\noat milk\nfree-range eggs\ntea\njam";
      await type(mine);
      await review.locator("[data-testid=baton-clash]").waitFor();
      assert.equal(await ta.inputValue(), mine, "the clash is shown, not merged");
      const words = await review.textContent();
      assert.match(words, /oat milk/, "the clash shows the person's line");
      assert.match(words, /soy milk/, "the clash shows the Agent's line");
      assert.equal(await review.getByRole("button", { name: /^Take, line/ }).count(), 0, "a clash cannot be taken as it stands");
      await snap(page, "r15a-baton-5-clash");
      await review.getByRole("button", { name: /^Keep mine, line/ }).click();
      await until("the clash to go", async () => (await marker.count()) === 0);
      assert.equal(await ta.inputValue(), mine, "Keep mine leaves the person's text");
      await until("the person's text to be saved", async () => (await stored()) === mine);
      assert.ok((await history()).includes("Baton plan\nsoy milk\nfree-range eggs\ntea\njam"), "the dropped Agent text is still in History");
    });

    await check("baton: handed to the Agent its edits go straight in, and typing takes the pen back", async () => {
      await strip.getByRole("button", { name: "Hand to the Agent", exact: true }).click();
      await until("the line to say the Agent has the pen", async () => /The Agent has the pen/.test(await strip.textContent()));
      await snap(page, "r15a-baton-6-handed");
      const theirs = "Baton plan\noat milk\nfree-range eggs\ngreen tea\njam";
      await agentWrites(theirs);
      await until("the Agent's edit to land in the note", async () => (await ta.inputValue()) === theirs);
      assert.equal(await marker.count(), 0, "nothing waits while the Agent has the pen");
      await type(`${theirs}\nsalt`);
      await until("typing to take the pen back", async () => /You have the pen/.test(await strip.textContent()));
    });

    await check("baton: it is there after a reload, and keyboard alone reaches the marker", async () => {
      await delay(1200);
      await openShell();
      await labReads("baton", true);
      await openNote("Baton plan");
      await strip.waitFor();
      const mine = await ta.inputValue();
      await agentWrites("Baton plan\noat milk\nfree-range eggs\ngreen tea\njam\nsalt\npepper");
      await marker.waitFor();
      assert.equal(await ta.inputValue(), mine);
      // The marker is a real button: focus and Enter fold the review, and say so to assistive tech.
      await review.waitFor();
      await marker.focus();
      assert.equal(await marker.getAttribute("aria-expanded"), "true");
      await page.keyboard.press("Enter");
      await until("the review to fold on Enter", async () => (await review.count()) === 0);
      assert.equal(await marker.getAttribute("aria-expanded"), "false");
      assert.equal((await marker.textContent()).trim(), "1 Agent edit waiting", "folded away, the edit still waits");
      quiet("baton");
    });

    await check("baton: an edit still waiting is there after a reload, and History marks the Agent's text as held", async () => {
      const mine = await ta.inputValue();
      await openShell();
      await labReads("baton", true);
      await openNote("Baton plan");
      await marker.waitFor();
      assert.equal((await marker.textContent()).trim(), "1 Agent edit waiting", "a reload keeps the waiting edit");
      assert.equal(await ta.inputValue(), mine, "after a reload the note is still the person's");
      const histButton = notes.getByRole("button", { name: "History", exact: true });
      await histButton.click();
      const hist = notes.locator("#note-history");
      await hist.waitFor();
      // The scrubber shows the summary of the step it is on; walk back by keyboard until a step says "held".
      const slider = hist.getByRole("slider").first();
      await slider.focus();
      let found = false;
      for (let i = 0; i < 12 && !found; i++) {
        found = /held, from the Agent/.test((await hist.textContent()) ?? "");
        if (!found) { await page.keyboard.press("ArrowLeft"); await delay(150); }
      }
      assert.ok(found, `History names the held text: ${(await hist.textContent())?.slice(0, 300)}`);
      await snap(page, "r15a-baton-6b-reload-held-history");
      await histButton.click();
      await until("History to close", async () => (await histButton.getAttribute("aria-pressed")) === "false");
    });

    await check("baton off with an edit waiting: it is set aside out loud, never put in, and the line is gone", async () => {
      const mine = await ta.inputValue();
      const theirs = "Baton plan\noat milk\nfree-range eggs\ngreen tea\njam\nsalt\npepper";
      await setLab("baton", false);
      const toast = page.locator(".mini-toast").filter({ hasText: "set aside" });
      await toast.waitFor();
      assert.match(await toast.textContent(), /1 Agent edit was set aside, not put in\. It waits with that note on this device, and is in its History\./);
      await snap(page, "r15a-baton-7-off-set-aside");
      await openNote("Baton plan");
      assert.equal(await strip.count(), 0, "off: the line is gone");
      assert.equal(await review.count(), 0, "off: the review is gone");
      assert.equal(await ta.inputValue(), mine, "off: the waiting edit was not applied");
      assert.equal(await stored(), mine, "off: the stored note is the person's");
      assert.ok((await history()).includes(theirs), "off: the Agent's text is still in History");
      await openShell();
      await labReads("baton", false);
      await openNote("Baton plan");
      assert.equal(await strip.count(), 0, "off after a reload: no line");
      assert.equal(await ta.inputValue(), mine);
      await snap(page, "r15a-baton-8-off-reload");
    });

    await check("baton: an edit set aside by turning it off waits with the note, and is back once it is on again", async () => {
      await setLab("baton", true);
      await openNote("Baton plan");
      await marker.waitFor();
      assert.equal((await marker.textContent()).trim(), "1 Agent edit waiting", "the set-aside edit waits again");
      await snap(page, "r15a-baton-9-on-again");
      await setLab("baton", false);
    });
  }

  // ------------------------------------------------------------------------------------------------------ Circle it
  if (wanted("circleit")) {
    const INK = "Ink plan\n\nmilk and bread from the corner shop\n\neggs for the weekend";
    const PARA = "milk and bread from the corner shop";
    const id = (await invoke("notes.create.v1", { text: INK, pinned: true })).id;
    const ta = notes.locator("textarea.body");
    const prompt = page.locator(".ink-prompt");
    const trace = page.locator("[data-testid=ink-trace]");
    const stored = async () => (await invoke("notes.list.v1", {})).notes.find((n) => n.id === id)?.text;
    const cdp = await page.context().newCDPSession(page);
    // A note made through the host while Notes is already open is not in its list until Notes loads again.
    await openShell();

    /** Where line `line` of the note's text sits on the page (window coordinates), and how wide its words are. */
    const lineBox = async (line, words) => {
      const frame = await page.locator('iframe[data-item][title="Notes"]:visible').first().boundingBox();
      const g = await ta.evaluate((el, w) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const c = document.createElement("canvas").getContext("2d");
        c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.5;
        return { x: r.left + Number.parseFloat(cs.paddingLeft) + Number.parseFloat(cs.borderLeftWidth), y: r.top + Number.parseFloat(cs.paddingTop) + Number.parseFloat(cs.borderTopWidth) - el.scrollTop, lh, w: c.measureText(w).width };
      }, words);
      return { x: frame.x + g.x, y: frame.y + g.y + line * g.lh, w: g.w, h: g.lh };
    };
    /** Draw `pts` with one pointer of the given kind (pen or mouse), as Chrome's own input would. */
    const draw = async (pts, pointerType) => {
      const [x0, y0] = pts[0];
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, pointerType });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType });
      for (const [x, y] of pts.slice(1)) { await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1, pointerType }); await delay(6); }
      const [x1, y1] = pts[pts.length - 1];
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType });
      await delay(500);
    };
    /** The same path under a finger. */
    const touch = async (pts) => {
      const at = ([x, y]) => [{ x, y, id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(pts[0]) });
      for (const p of pts.slice(1)) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(p) }); await delay(6); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await delay(500);
    };
    const strike = (b) => Array.from({ length: 24 }, (_, i) => [b.x + 4 + (i * (b.w - 8)) / 23, b.y + b.h / 2 + (i % 2)]);
    const loop = (b) => Array.from({ length: 41 }, (_, i) => {
      const a = (i / 40) * 2 * Math.PI;
      return [b.x + b.w / 2 + (b.w / 2 + 14) * Math.cos(a), b.y + b.h / 2 + (b.h / 2 + 7) * Math.sin(a)];
    });
    const zigzag = (b) => Array.from({ length: 30 }, (_, i) => [b.x + i * 6, b.y + b.h / 2 + (i % 2 ? 45 : -45)]);
    const para = () => lineBox(2, PARA);
    const say = async () => (await prompt.textContent()).replace(/\s+/g, " ");
    /** A result stays up until it is closed: close it with its Close, as a person would. */
    const closeResult = async () => {
      if (!(await prompt.count())) return;
      assert.equal(await prompt.getAttribute("data-state"), "done", `a finished result: ${await say()}`);
      await prompt.getByRole("button", { name: "Close", exact: true }).click();
      await until("the result to close", async () => (await prompt.count()) === 0);
    };

    await check("circleit off: a pen stroke over a paragraph is only ink, and the command bar has no Pick or Cut", async () => {
      await openNote("Ink plan");
      await draw(strike(await para()), "pen");
      assert.equal(await prompt.count(), 0, "off: no prompt");
      assert.equal(await trace.count(), 0, "off: no trace");
      assert.equal(await ta.inputValue(), INK);
      assert.deepEqual((await palette("paragraph at the cursor")).filter((r) => /paragraph at the cursor/i.test(r) && !r.includes("“paragraph at the cursor”")), [], "off: no typed twins");
      await snap(page, "r15a-circleit-0-off");
    });

    await check("circleit on: a strike asks before it cuts, and Not that leaves the note alone", async () => {
      await setLab("circleit", true);
      await snap(page, "r15a-circleit-1-labs-on");
      await openNote("Ink plan");
      await draw(strike(await para()), "pen");
      await prompt.waitFor();
      assert.equal(await prompt.getAttribute("data-state"), "ask", `the prompt asks first: ${await say()}`);
      assert.match(await say(), /Cut/, "it says what it read");
      assert.equal(await prompt.getAttribute("role"), "dialog");
      assert.equal(await ta.inputValue(), INK, "nothing is cut before the person says so");
      assert.equal(await stored(), INK);
      await snap(page, "r15a-circleit-2-strike-asks");
      await prompt.getByRole("button", { name: "Not that", exact: true }).click();
      await until("the prompt to close", async () => (await prompt.count()) === 0);
      assert.equal(await ta.inputValue(), INK, "Not that: unchanged");
    });

    await check("circleit on: Do it cuts the paragraph, and Undo puts it back", async () => {
      await draw(strike(await para()), "pen");
      await prompt.waitFor();
      await prompt.getByRole("button", { name: "Do it", exact: true }).click();
      await until("the paragraph to be cut", async () => !(await ta.inputValue()).includes(PARA));
      await until("the cut to be saved", async () => !(await stored()).includes(PARA));
      assert.equal(await ta.inputValue(), "Ink plan\n\neggs for the weekend", "the cut leaves one empty line, not two");
      await snap(page, "r15a-circleit-3-cut-done");
      await prompt.getByRole("button", { name: "Undo", exact: true }).click();
      await until("the paragraph to be back", async () => (await ta.inputValue()) === INK);
      await until("the note to be saved as it was", async () => (await stored()) === INK);
    });

    await check("circleit on: a loop picks the paragraph on Do it, by keyboard, and Escape drops an ask", async () => {
      await closeResult();
      await draw(loop(await para()), "pen");
      await prompt.waitFor();
      assert.match(await say(), /Pick/, `a loop reads as Pick: ${await say()}`);
      await snap(page, "r15a-circleit-4-loop-asks");
      await page.keyboard.press("Escape");
      await until("Escape to close the ask", async () => (await prompt.count()) === 0);
      await draw(loop(await para()), "pen");
      await prompt.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Do it", "focus lands on the first button");
      await page.keyboard.press("Enter");
      await until("the paragraph to be selected", async () => (await ta.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))) === PARA);
      assert.equal(await ta.inputValue(), INK, "picking changes no text");
      await snap(page, "r15a-circleit-5-picked");
    });

    await check("circleit on: ink that is no command says so and changes nothing; a mouse and a finger are not read", async () => {
      await closeResult();
      await draw(zigzag(await para()), "pen");
      await prompt.waitFor();
      assert.equal(await prompt.getAttribute("data-state"), "info");
      assert.match(await say(), /Nothing changed/, await say());
      await snap(page, "r15a-circleit-6-not-read");
      await until("the note to close by itself", async () => (await prompt.count()) === 0, 9000);
      const before = await ta.inputValue();
      await draw(strike(await para()), "mouse");
      assert.equal(await prompt.count(), 0, "a mouse drag is not ink");
      await touch(strike(await para()));
      assert.equal(await prompt.count(), 0, "a finger is not ink");
      assert.equal((await stored()), INK);
      if ((await ta.inputValue()) !== before) await invoke("notes.update.v1", { id, text: INK });
    });

    await check("circleit: it is there after a reload, and turning it off mid-ask drops the ask and cuts nothing", async () => {
      await openShell();
      await labReads("circleit", true);
      await openNote("Ink plan");
      await draw(strike(await para()), "pen");
      await prompt.waitFor();
      assert.equal(await prompt.getAttribute("data-state"), "ask");
      await setLab("circleit", false);
      await until("the ask to go with the lab", async () => (await prompt.count()) === 0);
      assert.equal(await trace.count(), 0);
      assert.equal(await stored(), INK, "off mid-ask: nothing was cut");
      await openNote("Ink plan");
      await draw(strike(await para()), "pen");
      assert.equal(await prompt.count(), 0, "off: the pen is only a pen again");
      await openShell();
      await labReads("circleit", false);
      await openNote("Ink plan");
      await draw(loop(await para()), "pen");
      assert.equal(await prompt.count(), 0, "off after a reload: no prompt");
      assert.equal(await ta.inputValue(), INK);
      await snap(page, "r15a-circleit-7-off-reload");
    });
  }

  await browser.close();
  browser = undefined;
} finally {
  await browser?.close();
  await new Promise((r) => model.server.close(r));
  await host.close();
}
done(errors);
