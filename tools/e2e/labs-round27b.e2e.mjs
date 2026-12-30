// Live check of one Labs switch in the real shell on the real host, with a phone paired over a direct link: the run on the
// phone (labs.runcard). While an Agent run is going, the paired phone pins a card for it at the top of Remote: titles and
// progress only, a Stop that takes two presses, and Steer chips that go through the Agent's own steer action. With the lab
// off no card is sent; turning it off mid-run takes the card away; a run that ends or is stopped takes its card away; a
// caller that is not the paired phone is refused.
//
// What stands in:
//   - the model: a local OpenAI-compatible mock. A prompt with "harbour" in it gets a three-step checklist (the Agent's
//     `todo` tool) and then an answer held back until `release()`, so the run stays live while the phone is looked at;
//   - the phone: a 360 px page in the same Chrome, paired through the Remote pane's direct link.
// Not seen here: a real phone's haptics, and a phone on another network (the direct link is the same host on loopback).
//
// From the repository root, after building the shell and the apps:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round27b.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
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
/** Words that are in the prompt but not its first sentence (the run's title): they must never reach the phone. */
const SECRET = "ZEPHYR-PRIVATE-7731";
const STEPS = ["Look at the harbour", "Count the boats", "Write it up"];

async function until(label, predicate, ms = 30000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await predicate();
    if (v) return v;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(150);
  }
}

/** A model that gives a "harbour" prompt a checklist, then holds its answer until `release()`. */
async function startMockModel() {
  const calls = [];
  const state = { waiting: [] };
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const tools = new Set((body.tools ?? []).map((t) => t.function?.name ?? ""));
    const text = (m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? ""));
    let lastUser = -1;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "user") { lastUser = i; break; }
    const said = text(msgs[lastUser]);
    const results = msgs.slice(lastUser + 1).filter((m) => m.role === "tool");
    calls.push({ said: said.slice(0, 300), all: JSON.stringify(msgs).slice(-4000) });
    const id = `chatcmpl_${calls.length}`;
    const out = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    const end = (reason) => { out({ choices: [{ index: 0, delta: {}, finish_reason: reason }] }); out({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } }); res.end("data: [DONE]\n\n"); };
    const harbour = /harbour/i.test(JSON.stringify(msgs.filter((m) => m.role === "user")));
    if (harbour && !results.length && tools.has("todo") && !/todo/.test(JSON.stringify(msgs.slice(lastUser)))) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      out({ choices: [{ index: 0, delta: { role: "assistant" } }] });
      const items = STEPS.map((t, i) => ({ text: t, status: i === 0 ? "completed" : i === 1 ? "in_progress" : "pending" }));
      out({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: "todo", arguments: JSON.stringify({ items }) } }] } }] });
      end("tool_calls");
      return;
    }
    if (harbour) await new Promise((ok) => state.waiting.push(ok));
    if (res.destroyed) return;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    out({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    out({ choices: [{ index: 0, delta: { content: "The harbour has four boats in it." } }] });
    end("stop");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const release = () => { for (const ok of state.waiting.splice(0)) ok(); };
  return { calls, state, release, port: server.address().port, close: () => { release(); return new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }); } };
}

const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const model = await startMockModel();

async function call(method, path, body, headers = { authorization: `Bearer ${host.shellToken}` }) {
  const res = await fetch(`${host.url}${path}`, { method, headers: { ...headers, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json, text };
}
async function api(method, path, body) {
  const r = await call(method, `/api/v1/${path}`, body);
  assert.ok(r.status < 400, `${method} ${path} returned ${r.status}: ${r.text.slice(0, 300)}`);
  return r.json;
}

let browser;
try {
  await host.install(AGENT);
  await host.install(REMOTE);
  await api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  // The run's checklist needs no approval here: the lab is about what the phone shows and does, not about approvals.
  await call("PUT", `/api/v1/apps/${AGENT}/settings`, { defaultMode: "full" });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const watchPage = (p, name) => {
    const note = (kind, text) => { if (!/favicon|\.map\b/.test(text)) errors.push(`${name} ${kind}: ${text}`); };
    // The Agent looks for a folder of commands (.mini/commands) as it starts; the host's plain "not found" is no fault.
    p.on("console", (m) => { if (m.type() === "error" && !(/404/.test(m.text()) && /\/actions\/invoke$/.test(m.location()?.url ?? ""))) note("console", `${m.text()} ${m.location()?.url ?? ""}`); });
    p.on("pageerror", (e) => note("page", e.message));
  };
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desk.newPage();
  page.setDefaultTimeout(15000);
  watchPage(page, "desk");
  /** A second window of the same Mini, with Settings > Labs open: where the switch is flipped while the first one is busy. */
  const side = await desk.newPage();
  await side.setViewportSize({ width: 1200, height: 800 });
  side.setDefaultTimeout(15000);
  watchPage(side, "side");

  const openShell = async (p = page) => { await p.goto(host.url); await p.locator('.sb-foot button[aria-label="Settings"]').waitFor(); };
  const labSwitch = (id, p = side) => p.locator(`[data-setting="lab-${id}"] button[role="switch"]`);
  const openLabs = async (p = side) => {
    await openShell(p);
    await p.locator('.sb-foot button[aria-label="Settings"]').click();
    await openLabsTab(p);
    await p.locator('[data-setting^="lab-"] button[role="switch"]:not([disabled])').first().waitFor();
  };
  const setLab = async (id, on, p = side) => {
    const sw = labSwitch(id, p);
    if (!(await sw.isVisible())) await openLabs(p);
    await sw.scrollIntoViewIfNeeded();
    await until(`the ${id} switch can be pressed`, async () => !(await sw.isDisabled()));
    assert.equal(await sw.getAttribute("aria-checked"), String(!on), `the ${id} switch already reads ${on}`);
    await sw.click();
    await until(`the ${id} switch reads ${on}`, async () => (await sw.getAttribute("aria-checked")) === String(on));
  };
  const appFrame = (appId, view) => page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${appId}/`) && (!view || new URL(x.url()).searchParams.get("view") === view));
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

  let phone, remote, agent, session = "";
  const cards = () => phone.locator("article.rc-card");
  const running = async () => (await agent.locator('button.send.stop[aria-label="Stop"]').count()) > 0;
  /** Start a run in the Agent pane, as a person does, and wait until it is going. */
  const startRun = async (words) => {
    const before = model.calls.length;
    const box = agent.locator("#ag-input");
    await box.fill(words);
    await box.press("Enter");
    const asked = await until("the model is asked", async () => model.calls.length > before, 5000).catch(() => false);
    if (!asked) {
      await snap(page, "r27b-runcard-desk-not-sent");
      await agent.locator('button.send:not(.stop)').first().click();
      await until("the model is asked", async () => model.calls.length > before);
    }
    await until("the run is going", running);
  };
  const shellState = async () => JSON.stringify(await api("GET", "remote/state"));

  await openLabs(side);
  await openShell();

  await check("runcard, off: a run goes, and the paired phone gets no card and your computer publishes none", async () => {
    assert.equal(await labSwitch("runcard").getAttribute("aria-checked"), "false", "the lab is off by default");
    remote = await openApp(REMOTE, "Remote");
    await remote.getByRole("button", { name: "Connect a phone" }).first().click();
    remote = await frameWithButton(page, "dev.mini.remote", "Connect on this network");
    await remote.getByRole("button", { name: "Connect on this network" }).click();
    await remote.getByText(/Expires in/).waitFor({ timeout: 15000 });
    const info = await remote.evaluate(() => ({ link: document.querySelector('input[aria-label="Link for the phone"]').value, code: document.querySelector(".pair-code .code").textContent.trim() }));
    phone = await browser.newPage({ viewport: { width: 360, height: 740 } });
    phone.setDefaultTimeout(15000);
    watchPage(phone, "phone");
    phone.on("request", (r) => { const m = /\/api\/v1\/remote\/client\/([^/]+)\//.exec(r.url()); if (m) session = m[1]; });
    await phone.goto(`${new URL(info.link).origin}${new URL(info.link).pathname}`);
    await phone.locator('input[aria-label^="Character 1 "]').click();
    await phone.keyboard.type(info.code);
    await phone.locator(".mobile").waitFor();
    await phone.waitForFunction(() => /Live/.test(document.querySelector(".conn-pill")?.textContent ?? ""), null, { timeout: 15000 });

    agent = await openApp(AGENT, "Agent", "main");
    await agent.locator("#ag-input").waitFor();
    await startRun(`Check the harbour boats. Then also look at ${SECRET} and keep that word to yourself.`);
    await delay(4000);
    assert.equal(await cards().count(), 0, "off: the phone shows no run card");
    assert.doesNotMatch(await shellState(), /"runcard"|rc-card/, "off: your computer publishes no run card");
    await snap(phone, "r27b-runcard-phone-off");
  });

  await check("runcard, on: the phone pins a card at the top of Remote with the run's title, its plan step titles and progress, and nothing else of the prompt", async () => {
    await setLab("runcard", true);
    const card = cards().first();
    await card.waitFor({ timeout: 15000 });
    await until("the card shows the plan", async () => (await card.locator(".rc-steps li").count()) === 3, 15000);
    assert.match(await card.getAttribute("aria-label"), /^Agent run: Check the harbour boats\.?$/, "the card is named with the run's title (the prompt's first sentence)");
    assert.equal((await card.locator(".rc-title").textContent()).trim(), "Count the boats", "the headline is the step in progress");
    assert.deepEqual((await card.locator(".rc-steps li").allTextContents()).map((s) => s.replace(/^[✓›·]\s*/, "").trim()), STEPS);
    assert.match(await card.locator(".rc-pct").textContent(), /\d+\s*%/);
    const pageText = await phone.locator("body").textContent();
    assert.ok(!pageText.includes(SECRET), "the rest of the prompt is not on the phone");
    assert.ok(!(await shellState()).includes(SECRET), "the rest of the prompt is not in what your computer publishes");
    assert.ok(!/four boats/.test(pageText), "no answer text on the card");
    // At the top of Remote: the card comes before anything else on the phone's home.
    const first = await phone.evaluate(() => { const c = document.querySelector("article.rc-card"); const all = [...document.querySelectorAll(".mobile .deck-sec")]; return all.indexOf(c); });
    assert.equal(first, 0, "the card is the first section on the phone");
    await snap(phone, "r27b-runcard-phone-card");
  });

  await check("runcard: a caller that is not the paired phone is refused (no token, a made-up token, your computer's own Remote pane)", async () => {
    assert.ok(session, "the phone's session id was seen");
    const runId = await page.evaluate(() => null);
    void runId;
    const wire = (cmd) => ({ op: "focus_app", appId: "core", viewId: "runcard", openIfClosed: false, target: "host", params: { runcard: 1, kind: "stop", run: "x", cmd } });
    const none = await call("POST", `/api/v1/remote/client/${session}/command`, wire("u1"), {});
    assert.equal(none.status, 401, `no token: ${none.status} ${none.text.slice(0, 120)}`);
    const fake = await call("POST", `/api/v1/remote/client/${session}/command`, wire("u2"), { authorization: "Bearer not-a-paired-device" });
    assert.equal(fake.status, 401, `made-up token: ${fake.status} ${fake.text.slice(0, 120)}`);
    // The Mac's own Remote pane may send commands, but the shell takes a Stop only from what the host marked as a paired phone.
    const runIdOnCard = await phone.evaluate(() => null);
    void runIdOnCard;
    const runs = await api("POST", "actions/invoke", { action: "agent.runs.list.v1", input: { limit: 5 } }).catch(() => null);
    const live = (runs?.output?.runs ?? runs?.runs ?? []).find((r) => r.status === "running" || r.status === "waiting");
    assert.ok(live, `a live run is listed: ${JSON.stringify(runs)?.slice(0, 200)}`);
    const local = await call("POST", "/api/v1/remote/act", { ...wire("u3"), params: { runcard: 1, kind: "stop", run: live.id, cmd: "u3" } });
    assert.ok(local.status < 500, `the Remote pane's command: ${local.status}`);
    await delay(3000);
    assert.ok(await running(), "the run is still going after the unpaired Stop");
    assert.equal(await cards().count(), 1, "the card is still there");
  });

  await check("runcard: Steer offers only the fixed chips, and a chip goes through the Agent's steer action", async () => {
    const card = cards().first();
    await card.getByRole("button", { name: "Steer", exact: true }).click();
    const chips = await card.locator(".rc-chip").allTextContents();
    assert.deepEqual(chips, ["Skip this step", "Slower, ask me first", "Wrap up now"]);
    assert.equal(await card.locator("input, textarea").count(), 0, "no free-text box on the phone");
    await snap(phone, "r27b-runcard-phone-steer");
    await card.getByRole("button", { name: "Slower, ask me first" }).click();
    await until("the phone hears the steer", async () => /st-steered|st-approval/.test(await card.locator(".rc-last").getAttribute("class")), 15000);
    console.log(`       the phone says: ${JSON.stringify((await card.locator(".rc-last").textContent()).trim())}`);
    await snap(phone, "r27b-runcard-phone-steered");
  });

  await check("runcard: turning the lab off mid-run takes the card off the phone; on again brings it back without the old outcome", async () => {
    await setLab("runcard", false);
    await until("the card goes", async () => (await cards().count()) === 0, 15000);
    assert.ok(await running(), "the run keeps going");
    assert.doesNotMatch(await shellState(), /"runcard"/, "nothing is published with the lab off");
    await snap(phone, "r27b-runcard-phone-labs-off-midrun");
    await setLab("runcard", true);
    await cards().first().waitFor({ timeout: 15000 });
    assert.equal((await cards().first().locator(".rc-last").textContent()).trim(), "", "no old outcome on the card");
  });

  await check("runcard: a run that finishes on your computer takes its card off the phone", async () => {
    const end = Date.now() + 30000;
    while ((await running()) && Date.now() < end) { model.release(); await delay(500); }
    assert.ok(!(await running()), "the run finished");
    await until("the card goes", async () => (await cards().count()) === 0, 20000);
    await snap(phone, "r27b-runcard-phone-finished");
  });

  await check("runcard: Stop takes two presses; the first only asks, the second stops the run and the card goes", async () => {
    await startRun("Check the harbour again.");
    const card = cards().first();
    await card.waitFor({ timeout: 15000 });
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    const ask = card.getByRole("alertdialog");
    await ask.waitFor();
    await snap(phone, "r27b-runcard-phone-stop-ask");
    await delay(2500);
    assert.ok(await running(), "the first press stopped nothing");
    await ask.getByRole("button", { name: "Keep running" }).click();
    await delay(1500);
    assert.ok(await running(), "Keep running stopped nothing");
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await card.getByRole("alertdialog").getByRole("button", { name: "Stop run" }).click();
    await until("the run stops", async () => !(await running()), 20000);
    await until("the card goes", async () => (await cards().count()) === 0, 20000);
    await snap(phone, "r27b-runcard-phone-stopped");
    model.release();
    await setLab("runcard", false);
  });
} finally {
  await browser?.close().catch(() => undefined);
  await model.close().catch(() => undefined);
  await host.close().catch(() => undefined);
}
done(errors);
