#!/usr/bin/env node
// Three labs, in a running Mini: The night crew (Agent, `labsNightCrew`), Chrome on demand (core, `labs.chromeond`) and
// Phone as a remote hand (core, `labs.remotehand`).
//
// What is real here: the host (`mini serve --dev`), the built shell in headless Chrome, the Agent and Remote installed from
// their packages, the Labs page and its switches (flipped from a second window, as a person with two windows would), the
// Agent's own run loop, the direct pairing link and a phone-sized page that pairs with it. What stands in:
//   - the model: a local OpenAI-compatible mock that answers each crew member in words, and records the tools it was offered;
//   - the phone: a 360 px page in the same Chrome, with a mouse for a finger.
// Not seen here (no native window in headless Chrome): the window's own buttons beside the seam.
//
// From the repository root, after `scripts/build.sh --headless --debug` (which builds the shell and packs the apps):
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round12-b.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { appInAllApps, frameWithButton, check, done, snap, startRealHost, openLabsTab } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>.");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist).");

const AGENT = "dev.mini.agent", REMOTE = "dev.mini.remote";
const errors = [];
/** LABS_ONLY=nightcrew,chromeond,remotehand runs just those parts. */
const only = (process.env.LABS_ONLY ?? "").split(",").filter(Boolean);
const want = (id) => !only.length || only.includes(id);

async function until(label, predicate, ms = 30000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await predicate();
    if (v) return v;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(150);
  }
}

/** The file a crew member's refused command would have made. */
const RAN = `${process.env.TMPDIR ?? "/tmp"}/r12b-nightcrew-ran-${process.pid}`;

/** A model that answers in words. `hold` keeps every answer back until `release()`; `turns` records what each call offered. */
async function startMockModel() {
  const turns = [];
  const state = { hold: false, waiting: [], acted: false };
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const names = (body.tools ?? []).map((t) => t.function?.name ?? "");
    const system = String((body.messages ?? []).find((m) => m.role === "system")?.content ?? "");
    const who = /You are (Wren|Tally|Ode)\b/.exec(JSON.stringify(body.messages ?? []))?.[1] ?? "";
    turns.push({ who, tools: names, system: system.slice(0, 200) });
    if (state.hold) await new Promise((ok) => state.waiting.push(ok));
    if (res.destroyed) return;
    const id = `chatcmpl_${turns.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const out = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    out({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    // Once, Wren tries to act: a command of her own. The night must refuse it and turn it into a question.
    if (who === "Wren" && !state.acted && names.includes("bash_background")) {
      state.acted = true;
      out({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${turns.length}`, type: "function", function: { name: "bash_background", arguments: JSON.stringify({ command: `touch ${RAN}` }) } }] } }] });
      out({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
      out({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
      res.end("data: [DONE]\n\n");
      return;
    }
    out({ choices: [{ index: 0, delta: { content: "The 9:05 and the 11:20 both run; the 9:05 is cheaper." } }] });
    out({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    out({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const release = () => { state.hold = false; for (const ok of state.waiting.splice(0)) ok(); };
  return { turns, state, release, port: server.address().port, close: () => { release(); return new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }); } };
}

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const model = await startMockModel();

async function api(method, path, body) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} returned ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

let browser;
try {
  await host.install(AGENT);
  await host.install(REMOTE);
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const watchPage = (p, name) => {
    const note = (kind, text) => { if (!/favicon|\.map\b/.test(text)) errors.push(`${name} ${kind}: ${text}`); };
    // The Agent looks for a folder of commands (.mini/commands) as it starts; the host's plain "not found" is no fault.
    p.on("console", (m) => { if (m.type() === "error" && !(/404/.test(m.text()) && /\/actions\/invoke$/.test(m.location()?.url ?? ""))) note("console", `${m.text()} ${m.location()?.url ?? ""}`); });
    p.on("pageerror", (e) => note("page", e.message));
    p.on("response", async (r) => { if (process.env.LABS_DEBUG && (r.request().method() === "POST" || r.status() >= 400)) console.log(`debug ${name}: ${r.status()} ${r.url().replace(host.url, "").slice(0, 90)} ${r.request().postData()?.slice(0, 220) ?? ""} -> ${(await r.text().catch(() => "")).slice(0, 160)}`); });
  };
  // Both Mini windows are tabs of one browser profile, as two windows of one Mini are.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desk.newPage();
  page.setDefaultTimeout(15000);
  watchPage(page, "desk");
  if (process.env.LABS_DEBUG) page.on("websocket", (ws) => ws.on("framereceived", (f) => { const t = String(f.payload); if (/remote.command|settings.changed/.test(t)) console.log("debug ws:", t.slice(0, 400)); }));
  /** A second window of the same Mini: where the Labs switches are flipped while the first one is busy. */
  const side = await desk.newPage();
  await side.setViewportSize({ width: 1200, height: 800 });
  side.setDefaultTimeout(15000);
  watchPage(side, "side");

  const openShell = async (p = page) => { await p.goto(host.url); await p.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  const labSwitch = (id, p = side) => p.locator(`[data-setting="lab-${id}"] button[role="switch"]`);
  const openLabs = async (p = side) => {
    if (p === side) await openShell(p);
    await p.locator('.sb-foot button[aria-label="Settings"]').click();
    await openLabsTab(p);
    await p.locator('[data-setting^="lab-"] button[role="switch"]:not([disabled])').first().waitFor();
  };
  /** The window used last (a click in it, or brought to the front): the one the phone's hand works in. */
  let front;
  /** Flip one lab in the side window's Labs page (left open between flips). */
  const setLab = async (id, on, p = side) => {
    const sw = labSwitch(id, p);
    if (!(await sw.isVisible())) await openLabs(p);
    await sw.scrollIntoViewIfNeeded();
    await until(`the ${id} switch can be pressed`, async () => !(await sw.isDisabled()));
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `the ${id} switch already reads ${on}`);
    await sw.click();
    front = p;
    await until(`the ${id} switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  };
  const appFrame = (appId, view, p = page) => p.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${appId}/`) && (!view || new URL(x.url()).searchParams.get("view") === view));
  /** An app's pane in Mini's own shell, opened from the sidebar as a person does. */
  const openApp = async (appId, name, view) => {
    const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
    if (await pinned.count()) await pinned.first().click();
    else {
      await page.getByRole("button", { name: /All apps/ }).first().click();
      await appInAllApps(page, name).click();
    }
    return until(`the ${name} pane`, async () => {
      const f = appFrame(appId, view);
      if (!f) return undefined;
      await f.waitForSelector("#app > *");
      return f;
    });
  };
  const openAgent = () => openApp(AGENT, "Agent", "main");
  /** The Agent's command palette, searched for `q`: the option labels it lists. */
  const palette = async (frame, q) => {
    await frame.getByRole("button", { name: "Search", exact: true }).first().click();
    const dlg = frame.getByRole("dialog", { name: "Command palette" });
    await dlg.getByRole("combobox").or(dlg.locator("input")).first().fill(q);
    await delay(400);
    return dlg;
  };

  // Both windows share the workspace's saved layout, and the last one to change it wins a reload. The side window opens
  // its Labs page now, before the first window opens anything, so a reload of the first window brings back its own panes.
  await openLabs(side);
  await delay(1200);

  // ------------------------------------------------------------------------------------------------ the night crew
  let agent;
  if (want("nightcrew")) {
  await check("night crew, off: the Agent's palette has no way in, and nothing of the board is asked of the model", async () => {
    await openShell();
    agent = await openAgent();
    const dlg = await palette(agent, "night crew");
    assert.equal(await dlg.getByRole("option", { name: /Open overnight tasks/ }).count(), 0, "a command for a lab that is off");
    await agent.locator("body").press("Escape");
    assert.equal((await api("GET", `apps/${AGENT}/settings`)).labsNightCrew ?? false, false);
    assert.equal(model.turns.filter((t) => t.who).length, 0);
    await snap(page, "r12b-nightcrew-off");
  });

  let crew;
  await check("night crew, on: the palette opens a board with Wren, Tally and Ode, and a task goes to the colleague whose work it is", async () => {
    await setLab("nightcrew", true);
    await until("labsNightCrew stored", async () => (await api("GET", `apps/${AGENT}/settings`)).labsNightCrew === true);
    const dlg = await until("the palette offers the night crew", async () => {
      const d = await palette(agent, "night crew");
      if (await d.getByRole("option", { name: /Open overnight tasks/ }).count()) return d;
      await agent.locator("body").press("Escape");
      return undefined;
    });
    await dlg.getByRole("option", { name: /Open overnight tasks/ }).first().click();
    crew = await until("the night crew's view", async () => {
      const f = appFrame(AGENT, "nightcrew");
      if (!f) return undefined;
      await f.waitForSelector(".nc-page .nc-head");
      return f;
    });
    const names = await crew.locator(".nc-crew .nc-mhead b").allTextContents();
    assert.deepEqual(names, ["Wren", "Tally", "Ode"]);
    assert.match(await crew.locator(".nc-page").textContent(), /The board is empty/);
    assert.equal(await crew.getByRole("button", { name: "Run the night" }).isDisabled(), true, "an empty board cannot be run");
    await crew.getByLabel("New task").fill("Find the train times to Leeds");
    await crew.getByRole("button", { name: "Add to queue" }).click();
    await crew.getByLabel("New task").fill("Check the figures in the travel budget");
    await crew.getByRole("button", { name: "Add to queue" }).click();
    await crew.getByLabel("New task").fill("Write the invite for the offsite");
    await crew.getByRole("button", { name: "Add to queue" }).click();
    const whys = await crew.locator(".nc-col.queue .nc-card .nc-cwhy").allTextContents();
    assert.equal(whys.length, 3, `three cards in the queue, got ${whys.length}`);
    assert.deepEqual(whys.map((w) => w.split(" · ")[0].trim()), ["Wren", "Tally", "Ode"], "each task goes to the colleague whose work it is");
    await snap(page, "r12b-nightcrew-board");
  });

  await check("night crew: Run the night works each card with read-only tools inside the budget, and the standup says what happened", async () => {
    const before = model.turns.length;
    await crew.getByRole("button", { name: "Run the night" }).click();
    await until("every card worked", async () => (await crew.locator(".nc-col.queue .nc-card, .nc-col.working .nc-card").count()) === 0, 60000);
    assert.equal(await crew.locator(".nc-col.done .nc-card").count(), 3, "the three tasks are done");
    assert.match(await crew.locator(".nc-col.need").textContent(), /Read the draft/, "Ode's draft waits for the person to read it");
    await crew.getByRole("button", { name: "Run the night" }).waitFor();
    const mine = model.turns.slice(before).filter((t) => t.who);
    assert.deepEqual([...new Set(mine.map((t) => t.who))].sort(), ["Ode", "Tally", "Wren"], "each colleague asked the model");
    const offered = [...new Set(mine.flatMap((t) => t.tools))];
    console.log(`       tools offered to the crew: ${offered.join(", ") || "(none)"}`);
    // The loop's own tools are named to every run, and the gate refuses the ones a colleague may not use: Wren asked for a
    // command, it did not run, and it is a question for the morning. No app action that writes or sends is offered at all.
    const acts = offered.filter((n) => /__/.test(n) && /send|write|create|delete|remove|update|mail|pay/i.test(n));
    assert.deepEqual(acts, [], "an app action that acts was offered to a crew member");
    assert.equal(model.state.acted, true, "the model never tried the command");
    assert.equal(existsSync(RAN), false, "a crew member's command ran");
    assert.match(await crew.locator(".nc-col.need").textContent(), /Wren wanted to use agent\.bash_background\.v1, which needs your yes/, "the refused command is a question for the morning");
    const standup = await crew.locator('aside[aria-label="Standup"]').textContent();
    assert.match(standup, /Standup · night 1/);
    assert.match(standup, /Wren/);
    assert.match(standup, /tokens/);
    const spend = await crew.locator(".nc-crew .nc-spend").allTextContents();
    assert.match(spend[0], /of .* tokens/);
    await snap(page, "r12b-nightcrew-standup");
  });

  await check("night crew: a reload keeps the board, and turning the lab off mid-run stops every colleague and takes the board away", async () => {
    await page.reload();
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    crew = await until("the night crew's view after a reload", async () => {
      const f = appFrame(AGENT, "nightcrew");
      if (!f || !(await f.locator(".nc-page .nc-head").count())) return undefined;
      return f;
    });
    assert.equal(await crew.locator(".nc-col.done .nc-card").count(), 3, "the board is kept across a reload");
    assert.match(await crew.locator('aside[aria-label="Standup"]').textContent(), /Standup · night 1/, "the standup is kept across a reload");
    await crew.getByLabel("New task").fill("Find the ferry times to Arran");
    await crew.getByRole("button", { name: "Add to queue" }).click();
    model.state.hold = true;
    const before = model.turns.length;
    await crew.getByRole("button", { name: "Run the night" }).click();
    await crew.getByRole("button", { name: "Stop the night" }).waitFor();
    await until("the model is asked", async () => model.turns.length > before);
    await snap(page, "r12b-nightcrew-running");
    await setLab("nightcrew", false);
    await crew.getByText("Overnight tasks are off").waitFor();
    assert.equal(await crew.locator(".nc-page").count(), 0, "the board is still drawn with the lab off");
    const asked = model.turns.length;
    model.release();
    await delay(2500);
    assert.equal(model.turns.filter((t) => t.who).length, model.turns.slice(0, asked).filter((t) => t.who).length, "a colleague asked the model again after the lab went off");
    await snap(page, "r12b-nightcrew-off-midrun");
    await setLab("nightcrew", true);
    await crew.locator(".nc-page .nc-head").waitFor();
    assert.equal(await crew.getByRole("button", { name: "Stop the night" }).count(), 0, "the night came back running by itself");
    assert.equal(await crew.locator(".nc-col.working .nc-card").count(), 0, "a card is still marked working");
    await setLab("nightcrew", false);
    await crew.getByText("Overnight tasks are off").waitFor();
  });
  }

  // ------------------------------------------------------------------------------------------------ chrome on demand
  if (want("chromeond")) {
  const shell = page.locator(".shell").first();
  /** A pane's View options menu, open: resolves to its last row. */
  const viewOptions = async () => {
    await page.getByRole("button", { name: "View options" }).first().click();
    return page.getByText("Close view", { exact: true });
  };
  /** Close every open view, so the next one opened is the only pane. */
  const closeViews = async () => {
    for (let i = 0; i < 6 && (await page.getByRole("button", { name: "View options" }).count()); i++) {
      await (await viewOptions()).click();
      await delay(300);
    }
  };
  /** Type in the Agent's composer, a key every 300 ms, for `ms`. */
  const typeFor = async (frame, ms) => {
    const box = frame.getByRole("textbox").first();
    await box.click();
    const end = Date.now() + ms;
    while (Date.now() < end) { await box.pressSequentially("a", { delay: 0 }); await delay(300); }
  };

  await check("chrome on demand, off: a pane's View options has no pace, and typing for 10 s leaves the band alone", async () => {
    await openShell();
    await closeViews();
    agent = await openAgent();
    const menu = await viewOptions();
    await menu.waitFor();
    assert.equal(await page.getByText("Hide the top bar…").count(), 0, "the pace row shows with the lab off");
    await page.keyboard.press("Escape");
    await typeFor(agent, 10000);
    assert.equal(await shell.getAttribute("data-chrome"), null);
    assert.equal(await page.locator(".cod-seam").count(), 0);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => /chrome/i.test(k)).length), 0, "something about the band was stored with the lab off");
  });

  await check("chrome on demand, on: a pane set to 8 s lets the band settle into a seam after 8 s of typing, and F6 or the grip brings it back", async () => {
    await setLab("chromeond", true);
    await until("the pace row appears", async () => {
      await (await viewOptions()).waitFor();
      if (await page.getByText("Hide the top bar…").count()) return true;
      await page.keyboard.press("Escape");
      return false;
    });
    await page.getByText("Hide the top bar…").click();
    const choice = (l) => page.locator('[role^="menuitem"], button').filter({ hasText: new RegExp(`^${l}`) }).first();
    for (const l of ["Never", "After 8 s", "After 20 s", "After 1 min"]) await choice(l).waitFor();
    await choice("After 8 s").click();
    assert.equal(await shell.getAttribute("data-chrome"), null, "the band left before any work");
    const t0 = Date.now();
    const typing = typeFor(agent, 14000);
    await until("the band settles into a seam", async () => (await shell.getAttribute("data-chrome")) === "seam", 20000);
    const took = (Date.now() - t0) / 1000;
    console.log(`       the band settled after ${took.toFixed(1)} s of typing`);
    assert.ok(took >= 7 && took <= 13, `settled after ${took} s, not about 8`);
    const grip = page.getByRole("button", { name: "Show the top bar" });
    await grip.waitFor();
    await typing;
    assert.equal(await shell.getAttribute("data-chrome"), "seam", "the band came back while the person was still typing");
    // Settled: the band is a thin strip and nothing of its content is still painted or clickable.
    const band = await page.evaluate(() => {
      const b = document.querySelector(".shell > .topband");
      const kids = [...b.children].filter((c) => !c.classList.contains("win-caption") && !c.classList.contains("cod-grip") && !c.classList.contains("cod-seam"));
      return {
        h: b.getBoundingClientRect().height,
        painted: kids.filter((c) => getComputedStyle(c).opacity !== "0").map((c) => c.className),
        clickable: kids.filter((c) => getComputedStyle(c).pointerEvents !== "none").map((c) => c.className),
      };
    });
    console.log(`       the seam is ${band.h} px tall`);
    assert.ok(band.h > 0 && band.h <= 16, `the seam is ${band.h} px tall`);
    assert.deepEqual(band.painted, [], "band content still painted in the seam");
    assert.deepEqual(band.clickable, [], "band content still clickable in the seam");
    await snap(page, "r12b-chromeond-seam");
    await page.keyboard.press("F6");
    await until("F6 brings the band back", async () => (await shell.getAttribute("data-chrome")) === null);
    await typeFor(agent, 11000);
    await until("it settles again", async () => (await shell.getAttribute("data-chrome")) === "seam", 8000);
    await grip.click();
    await until("the grip brings the band back", async () => (await shell.getAttribute("data-chrome")) === null);
  });

  await check("chrome on demand: the lab turned off while the band is a seam puts the band back at once; the pane's pace survives a reload", async () => {
    await typeFor(agent, 11000);
    await until("it settles", async () => (await shell.getAttribute("data-chrome")) === "seam", 8000);
    await setLab("chromeond", false);
    await until("the band is back with the lab off", async () => (await shell.getAttribute("data-chrome")) === null, 5000);
    assert.equal(await page.locator(".cod-seam").count(), 0, "the seam is still drawn with the lab off");
    await typeFor(agent, 10000);
    assert.equal(await shell.getAttribute("data-chrome"), null, "the band settled with the lab off");
    await snap(page, "r12b-chromeond-off-midseam");
    await setLab("chromeond", true);
    await page.reload();
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    agent = await until("the Agent pane after a reload", async () => { const f = appFrame(AGENT, "main"); return f && (await f.locator("#app > *").count()) ? f : undefined; });
    await (await viewOptions()).waitFor();
    assert.match(await page.getByText("Hide the top bar…").locator("xpath=ancestor::*[self::button or @role='menuitem'][1]").textContent(), /After 8 s/, "the pane's pace is kept on this device");
    assert.equal(await shell.getAttribute("data-chrome"), null, "a reload starts with the whole band");
    await page.keyboard.press("Escape");
    await setLab("chromeond", false);
  });
  }

  // ------------------------------------------------------------------------------------------------ phone as a remote hand
  if (want("remotehand")) {
  let phone, remote;
  const hand = page.locator('[data-testid="remote-hand"]');
  const pad = () => phone.locator(".rh-pad");
  /** Drag on the phone's pad until the Mac's second cursor is at (tx, ty) in the desktop window. */
  /**
   * Bring a window to the front, which makes it the one the phone's hand works in. Headless Chrome has no window manager, so
   * the focus event the system would send is sent here; clicks and keys in the window's own page claim it as they do for a person.
   */
  const use = async (p) => {
    if (front === p) return;
    front = p;
    await p.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await delay(300);
  };
  const pointAt = async (tx, ty, p = page) => {
    await use(p);
    const hand = p.locator('[data-testid="remote-hand"]');
    const r = await pad().boundingBox();
    const vp = p.viewportSize();
    for (let i = 0; i < 8; i++) {
      const at = (await hand.count()) ? await hand.boundingBox() : null;
      const dx = at ? tx - at.x : 30, dy = at ? ty - at.y : 30;
      if (at && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
      // A full drag across the pad moves the cursor 1.25 windows (apps/remote/src/remotehand.ts GAIN).
      const px = Math.max(-r.width * 0.45, Math.min(r.width * 0.45, (dx / vp.width) * r.width / 1.25));
      const py = Math.max(-r.height * 0.45, Math.min(r.height * 0.45, (dy / vp.height) * r.height / 1.25));
      const sx = r.x + r.width / 2 - px / 2, sy = r.y + r.height / 2 - py / 2;
      await phone.mouse.move(sx, sy);
      await phone.mouse.down();
      await phone.mouse.move(sx + px / 2, sy + py / 2, { steps: 4 });
      await delay(120);
      await phone.mouse.move(sx + px, sy + py, { steps: 4 });
      await delay(450);
      await phone.mouse.up();
      await delay(350);
    }
    const at = (await hand.count()) ? await hand.boundingBox() : null;
    if (process.env.LABS_DEBUG) { console.log("debug hand: desk", await page.locator(".rhand").count(), "side", await side.locator(".rhand").count(), "phone says", await phone.locator(".rh").textContent()); await snap(page, "r12b-debug-desk"); }
    assert.fail(`the second cursor did not reach ${tx},${ty}; it is at ${at?.x},${at?.y}`);
  };
  const tap = async () => { const r = await pad().boundingBox(); await phone.mouse.click(r.x + r.width / 2, r.y + r.height / 2); };
  const lastSaid = () => phone.locator(".rh-last").textContent();
  const centre = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

  await check("remote hand, off: a paired phone's Remote has no Hand tab, and your computer draws no second cursor", async () => {
    await openShell();
    remote = await openApp(REMOTE, "Remote");
    await remote.getByRole("button", { name: "Connect a phone" }).first().click();
    remote = await frameWithButton(page, "dev.mini.remote", "Connect on this network");
    await remote.getByRole("button", { name: "Connect on this network" }).click();
    await remote.getByText(/Expires in/).waitFor({ timeout: 15000 });
    const info = await remote.evaluate(() => ({ link: document.querySelector('input[aria-label="Link for the phone"]').value, code: document.querySelector(".pair-code .code").textContent.trim() }));
    phone = await browser.newPage({ viewport: { width: 360, height: 740 } });
    phone.setDefaultTimeout(15000);
    watchPage(phone, "phone");
    await phone.goto(`${new URL(info.link).origin}${new URL(info.link).pathname}`);
    await phone.locator('input[aria-label^="Character 1 "]').click();
    await phone.keyboard.type(info.code);
    await phone.locator(".mobile").waitFor();
    await phone.waitForFunction(() => /Live/.test(document.querySelector(".conn-pill")?.textContent ?? ""), null, { timeout: 15000 });
    const tabs = await phone.locator('nav[aria-label="Remote"] [role="tab"]').allTextContents();
    assert.ok(tabs.length > 0 && !tabs.some((t) => /Hand/.test(t)), `tabs with the lab off: ${tabs.join(", ")}`);
    assert.equal(await hand.count(), 0);
    await remote.locator("body").press("Escape").catch(() => undefined);
    await snap(phone, "r12b-remotehand-phone-off");
  });

  await check("remote hand, on: the phone gets a Hand tab; dragging its pad moves a second cursor on your computer, labelled with the phone", async () => {
    await setLab("remotehand", true);
    const tab = phone.locator('nav[aria-label="Remote"] [role="tab"]', { hasText: "Trackpad" });
    await tab.waitFor({ timeout: 30000 });
    await tab.click();
    await pad().waitFor();
    assert.match(await pad().getAttribute("aria-label"), /Arrow keys move your phone cursor/);
    assert.equal(await hand.count(), 0, "a cursor before the pad was touched");
    const all = page.getByRole("button", { name: /All apps/ }).first();
    await pointAt(...(await centre(all)));
    assert.match(await hand.locator(".rhand-tag").textContent(), /phone/i);
    assert.equal(await hand.getAttribute("aria-hidden"), "true");
    const colour = await hand.evaluate((el) => getComputedStyle(el).color);
    console.log(`       the cursor is labelled "${await hand.locator(".rhand-tag").textContent()}", colour ${colour}`);
    await snap(page, "r12b-remotehand-cursor");
    await snap(phone, "r12b-remotehand-phone-pad");
  });

  await check("remote hand: with two Mini windows open, only the one used last has the cursor", async () => {
    const other = side.locator('[data-testid="remote-hand"]');
    assert.equal(await hand.count(), 1);
    assert.equal(await other.count(), 0, "the window that was not used last drew a cursor too");
    await pointAt(500, 400, side);
    assert.equal(await other.count(), 1, "the window used last has no cursor");
    assert.equal(await hand.count(), 0, "the window left behind kept its cursor");
    await snap(side, "r12b-remotehand-second-window");
    const all = page.getByRole("button", { name: /All apps/ }).first();
    await pointAt(...(await centre(all)));
    assert.equal(await other.count(), 0);
  });

  await check("remote hand: a tap clicks what the cursor is over; inside a question that holds the window it presses nothing and says why", async () => {
    await tap();
    await page.getByRole("dialog").first().waitFor();
    await until("the phone hears the click", async () => /Clicked on your computer/.test(await lastSaid()));
    const inDialog = page.getByRole("dialog").getByRole("button", { name: "Agent", exact: true }).first();
    const modal = await inDialog.evaluate((el) => !!el.closest('[role="alertdialog"], [aria-modal="true"]'));
    await delay(700); // the launcher's entrance has finished, so the button is where it will stay
    await pointAt(...(await centre(inDialog)));
    const over = await page.evaluate(() => { const c = document.querySelector(".rhand")?.getBoundingClientRect(); const e = c && document.elementFromPoint(c.x, c.y); return !!e?.closest('[role="dialog"]'); });
    assert.equal(over, true, "the cursor is over the launcher's button");
    await tap();
    if (modal) {
      const heard = await until("the phone hears the refusal", async () => /needs your hand on your computer/.test(await lastSaid()), 12000).catch(() => false);
      assert.ok(heard, `the phone hears the refusal; it heard ${JSON.stringify(await lastSaid())}, your computer's cursor says ${JSON.stringify(await hand.locator(".rhand-tip").textContent().catch(() => null))}`);
      assert.equal(await page.getByRole("dialog").count() > 0, true, "the dialog was answered by the phone");
      await snap(phone, "r12b-remotehand-phone-refused");
      await page.keyboard.press("Escape");
    } else {
      await until("the phone hears the click", async () => /Clicked on your computer/.test(await lastSaid()));
    }
    console.log(`       the launcher ${modal ? "holds the window, so the phone's tap was refused" : "is not modal, so the phone's tap opened the app"}`);
  });

  await check("remote hand: it cannot end or widen its own pairing from the Remote pane (Stop sharing is refused), but the keyboard can move and click", async () => {
    if (!appFrame(REMOTE)) await openApp(REMOTE, "Remote");
    // The bar in the dock has the button too; the dialog it opens is in the pane.
    if (!(await frameWithButton(page, REMOTE, "Stop sharing", 500).catch(() => undefined))) await (await frameWithButton(page, REMOTE, /^(Connect a phone|Connected phones)$/)).getByRole("button", { name: /^(Connect a phone|Connected phones)$/ }).first().click();
    remote = await frameWithButton(page, REMOTE, "Stop sharing");
    const stop = remote.getByRole("button", { name: "Stop sharing" }).first();
    await stop.waitFor().catch(async (e) => { await snap(page, "r12b-debug-stop"); throw e; });
    await stop.scrollIntoViewIfNeeded();
    await pointAt(...(await centre(stop)));
    await tap();
    await delay(1500);
    assert.match(await lastSaid(), /needs your hand on your computer/, "the phone hears the refusal");
    assert.match(await phone.locator(".conn-pill").textContent(), /Live/, "the phone ended its own pairing");
    const before = await hand.boundingBox();
    await pad().focus();
    await phone.keyboard.press("ArrowRight");
    await phone.keyboard.press("ArrowDown");
    await until("arrow keys move the cursor", async () => { const b = await hand.boundingBox(); return b && b.x > before.x && b.y > before.y; });
  });

  await check("remote hand: the lab turned off while the cursor is on screen takes the cursor and the Hand tab away at once", async () => {
    await pointAt(700, 450);
    assert.equal(await hand.count(), 1);
    // Flipped in this same window's Labs page, so the cursor is still this window's when the lab goes off.
    await page.locator('.sb-foot button[aria-label="Settings"]').click();
    await openLabsTab(page);
    await labSwitch("remotehand", page).scrollIntoViewIfNeeded();
    await pointAt(700, 450); // it fades when it has not moved for a while, and opening the page takes one
    assert.equal(await hand.count(), 1, "the cursor left before the lab was turned off");
    await setLab("remotehand", false, page);
    await until("the cursor goes", async () => (await hand.count()) === 0, 5000);
    await until("the Hand tab goes", async () => !(await phone.locator('nav[aria-label="Remote"] [role="tab"]', { hasText: "Trackpad" }).count()), 30000);
    await snap(page, "r12b-remotehand-off-midcursor");
    await setLab("remotehand", true, page);
    const tab = phone.locator('nav[aria-label="Remote"] [role="tab"]', { hasText: "Trackpad" });
    await tab.waitFor({ timeout: 30000 });
    await tab.click();
    await pad().waitFor();
  });

  await check("remote hand: the Remote pane on this computer cannot move the cursor, and ending the pairing takes the cursor away at once", async () => {
    await pointAt(600, 400);
    const at = await hand.boundingBox();
    // The same command, sent with the shell's own token and claiming to be a paired phone: the host does not say so.
    await api("POST", "remote/act", { op: "focus_app", appId: "core", viewId: "remotehand", openIfClosed: false, via: "paired", params: { hand: 1, kind: "move", pad: "forged", seq: 1, x: 0.1, y: 0.1, phone: "Forged" } }).catch((e) => console.log(`       the forged command was refused outright: ${String(e.message).slice(0, 80)}`));
    await delay(800);
    const still = await hand.boundingBox();
    assert.ok(still && Math.abs(still.x - at.x) < 2 && Math.abs(still.y - at.y) < 2, "a command that did not come from the paired phone moved the cursor");
    assert.doesNotMatch(await hand.locator(".rhand-tag").textContent(), /Forged/);
    const t0 = Date.now();
    await api("POST", "remote/pairing/stop");
    await until("the cursor goes when pairing ends", async () => (await hand.count()) === 0, 4000);
    console.log(`       the cursor went ${Date.now() - t0} ms after pairing ended`);
    await snap(page, "r12b-remotehand-unpaired");
    await setLab("remotehand", false, page);
  });
  }
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close().catch(() => undefined);
  await model.close().catch(() => undefined);
  await host.close().catch(() => undefined);
}
done(errors);
