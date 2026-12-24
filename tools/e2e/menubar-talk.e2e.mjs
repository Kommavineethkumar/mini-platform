// Talking to Mini in the menu bar window, end to end on the real host with the real Voice and Agent, a scripted model, a scripted speech
// server and Chrome's microphone playing a file. Mini's main window is in the background the whole time, as it is when the person only
// has the menu bar window open. The desktop's part is played by `relay`, as in menubar.e2e.mjs.
// Run: node tools/e2e/menubar-talk.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMockModel } from "../../apps/agent/test/e2e/mock-model.mjs";
import { check, done, setup, snap } from "./lib.mjs";

const RATE = 16000;
/** Mono sound, `[seconds, loudness]` after one another: a buzz as deep as a voice, or silence. */
function wav(parts) {
  const pcm = parts.flatMap(([s, loud]) => Array.from({ length: Math.round(s * RATE) }, (_, i) => {
    const t = i / RATE, wave = [1, 2, 3, 5, 8].reduce((v, h) => v + Math.sin(2 * Math.PI * 140 * h * t) / h, 0);
    return Math.round(loud * 12000 * wave * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)));
  }));
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, pcm[i])), 44 + i * 2);
  return b;
}
const dir = mkdtempSync(join(tmpdir(), "mini-talk-"));
const file = join(dir, "voice.wav");
// Each time the microphone opens the file starts again: a breath, something said, and quiet.
writeFileSync(file, wav([[0.8, 0], [1.6, 0.9], [40, 0]]));

/** What the speech server hears next, and what it was asked to say. */
const words = [], spoken = [];
let heardBytes = 0, broken = false;
const speech = http.createServer(async (req, res) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  const body = Buffer.concat(parts);
  if (req.url.endsWith("/audio/transcriptions")) {
    heardBytes = body.length;
    if (broken) { res.writeHead(500, { "content-type": "application/json" }); return res.end('{"error":{"message":"The speech server is asleep."}}'); }
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ text: words.shift() ?? "" }));
  }
  if (req.url.endsWith("/audio/speech")) {
    spoken.push(JSON.parse(body.toString()).input);
    res.writeHead(200, { "content-type": "audio/wav" });
    return res.end(wav([[1.5, 0.2]]));
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end('{"data":[]}');
});
await new Promise((ok) => speech.listen(0, "127.0.0.1", ok));

const t = await setup({ chrome: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${file}%noloop`, "--autoplay-policy=no-user-gesture-required"] });
const { host, browser } = t;
const model = await startMockModel(0);
const call = async (method, path, body) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
const until = async (fn, what, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}; talk: ${JSON.stringify(latest?.talk)}`); await new Promise((r) => setTimeout(r, 50)); }
};

const errors = [];
let main, menu, shown = true, latest = null;
const sent = [], sizes = [], phases = [];
const run = (page, hook, msg) => page.evaluate(([h, m]) => window.__MINI_SHELL__?.[h]?.(m), [hook, msg]);
const push = () => run(menu, "menubarShown", { shown, kept: false, snapshot: { locked: false, pausedUntil: null, services: 0, routines: 0, pendingApprovals: 0 } });
async function relay(from, raw) {
  const m = JSON.parse(raw);
  if (from === "main" && m.type === "glance") {
    latest = m.model;
    if (latest.talk && phases.at(-1) !== latest.talk.phase) phases.push(latest.talk.phase);
    if (menu) await run(menu, "glance", latest);
  }
  if (from === "main" && m.type === "glance.result") await run(menu, "glanceResult", { id: m.id, ok: m.ok, message: m.message });
  if (from !== "menubar") return;
  if (m.act?.kind !== "mic") sent.push(m);
  if (m.type === "menubar.ready") { await push(); if (latest) await run(menu, "glance", latest); else await run(main, "glanceWatch", { open: true, resend: true }); }
  if (m.type === "menubar.size") sizes.push(m.height);
  if (m.type === "menubar.action") sent.push(m);
  if (m.type === "glance.act") await run(main, "glanceDispatch", { from: "menubar", id: m.id, act: m.act });
}
/** The window opens or closes: the desktop tells both pages (native/auxiliary.rs). */
const setShown = async (on) => { shown = on; await push(); await run(main, "glanceWatch", { open: on, resend: false }); };
const open = async (name, path, viewport) => {
  const ctx = await browser.newContext({ viewport, colorScheme: "dark", permissions: ["microphone"] });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`[${name}] ${e.message}`));
  await page.exposeFunction("__toDesktop", (raw) => relay(name, raw).catch((e) => { if (!/closed|navigat/.test(e.message)) errors.push(`[relay ${name}] ${e.message}`); }));
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.__MINI__ = { ...(window.__MINI__ ?? {}), desktop: true, platform: "macos" };
    window.ipc = { postMessage: (raw) => { window.__toDesktop(raw); } };
    // The main window in the background, as the browser would report it.
    Object.defineProperty(document, "visibilityState", { get: () => (window.__behind ? "hidden" : "visible") });
  });
  await page.goto(host.url + path);
  return page;
};
const shot = async (name) => { await menu.setViewportSize({ width: 360, height: Math.min(600, Math.max(200, Math.round(sizes.at(-1) ?? 380))) }); await snap(menu, name); };
const phase = (p, ms) => until(() => latest?.talk?.phase === p, `the talk is ${p}`, ms);
const big = () => menu.locator(".mb-talk-main");

try {
  for (const app of ["dev.mini.agent", "dev.mini.voice"]) await host.install(app);
  await call("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  main = await open("main", "/", { width: 1200, height: 800 });
  await main.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  await main.evaluate(() => { window.__behind = true; document.dispatchEvent(new Event("visibilitychange")); });
  menu = await open("menubar", "/?menubar=1", { width: 360, height: 380 });
  await menu.locator(".mb-mode").first().waitFor({ timeout: 20000 }).catch(() => {});
  await setShown(true);

  await check("without a speech model it says what to do, and opens Voice", async () => {
    await until(() => main.frames().some((f) => f.url().includes("/apps/dev.mini.voice/")), "Voice is ready");
    const talk = menu.getByRole("button", { name: "Talk", exact: true });
    await until(async () => { await talk.click(); await menu.waitForTimeout(400); return latest?.talk; }, "a talk begins");
    await phase("error");
    await menu.getByText("Set up your voice first").waitFor();
    await shot("menubar-talk-setup");
    await menu.getByRole("button", { name: "End and type instead" }).click();
    await until(() => !latest.talk, "it ended");
    await menu.locator("textarea").waitFor();
  });

  await call("POST", "/models/providers", { id: "ears", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${speech.address().port}/v1`, models: [], speech: { transcribe: "hear-1", speak: "say-1" } });
  await call("PUT", "/apps/dev.mini.voice/settings", { speakProvider: "ears" });
  await menu.waitForTimeout(1000);

  await check("what is said goes into the chat, the answer is read out, and it listens again", async () => {
    phases.length = 0;
    words.push("Hello there");
    await menu.getByRole("button", { name: "Talk", exact: true }).click();
    await phase("listening");
    assert.equal(await menu.locator(".mb-face").getAttribute("data-mood"), "listening");
    assert.equal(await big().evaluate((b) => document.activeElement === b), true, "the keyboard is on the one button");
    await until(() => latest.talk?.hearing, "it hears something being said");
    await until(async () => (await menu.locator(".mb-meter i").last().evaluate((b) => new DOMMatrix(getComputedStyle(b).transform).d)) > .3, "the bars show the voice");
    await shot("menubar-talk-listening");
    await menu.locator(".mb-you", { hasText: "Hello there" }).waitFor({ timeout: 15000 });
    assert.ok(heardBytes > 2000, `a recording was sent: ${heardBytes}`);
    await menu.locator('.mb-mini[data-state="done"]', { hasText: "I'm Mini's agent" }).waitFor({ timeout: 30000 });
    await phase("speaking");
    await shot("menubar-talk-speaking");
    assert.match(spoken.join(" "), /I'm Mini's agent/);
    words.push("And once more");
    await phase("listening", 15000);
    await menu.locator(".mb-you", { hasText: "And once more" }).waitFor({ timeout: 15000 });
    assert.deepEqual(phases.slice(0, 7), ["starting", "listening", "reading", "thinking", "speaking", "starting", "listening"]);
  });

  await check("the answer can be talked over, and End gives the box back", async () => {
    await phase("speaking", 30000);
    await big().click();
    await phase("listening");
    await menu.keyboard.press("Escape");
    await until(() => !latest.talk, "Escape ends the talk");
    await menu.locator("textarea").waitFor();
    assert.equal(await menu.locator(".mb-pop").getAttribute("data-view"), "chat");
    assert.equal(sent.filter((m) => m.type === "menubar.close").length, 0);
    const asked = model.calls.length;
    await menu.waitForTimeout(2500);
    assert.equal(model.calls.length, asked, "nothing said after the end goes anywhere");
  });

  await check("closing the window lets go of the microphone, and what was being said waits in the box", async () => {
    words.push("Remind me to call the printer");
    await menu.getByRole("button", { name: "Talk", exact: true }).click();
    await until(() => latest.talk?.hearing, "it hears something being said");
    const asked = model.calls.length;
    await setShown(false);
    await until(() => latest.said && !latest.talk, "the words are kept and the talk is over");
    assert.equal(model.calls.length, asked, "nothing was sent");
    await setShown(true);
    await until(async () => (await menu.locator("textarea").inputValue()) === "Remind me to call the printer", "the words are in the box");
    await until(() => !latest.said, "they are there once");
    await shot("menubar-talk-kept");
    await menu.locator("textarea").fill("");
  });

  await check("a speech server that fails says so, and the same words can be tried again", async () => {
    broken = true;
    await menu.getByRole("button", { name: "Talk", exact: true }).click();
    await phase("error", 20000);
    await menu.getByText("Your words were not understood").waitFor();
    await shot("menubar-talk-error");
    broken = false;
    words.push("Hello after all");
    await big().click();
    await menu.locator(".mb-you", { hasText: "Hello after all" }).waitFor({ timeout: 15000 });
    await menu.getByRole("button", { name: "End and type instead" }).click();
    await until(() => !latest.talk, "it ended");
  });

  await check("a refused microphone says where to allow it", async () => {
    await menu.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")); });
    await menu.getByRole("button", { name: "Talk", exact: true }).click();
    await phase("error");
    await menu.getByText("Mini can't use the microphone").first().waitFor();
    const asking = sent.filter((m) => m.type === "menubar.asking").map((m) => m.on);
    assert.equal(asking.at(-1), false);
    assert.ok(asking.includes(true), "the desktop knew the system might ask");
    await shot("menubar-talk-refused");
    await menu.getByRole("button", { name: "Back", exact: true }).click();
    await until(() => !latest.talk, "Back ends it too");
  });
} finally {
  model.server.close();
  speech.close();
  await t.close();
  rmSync(dir, { recursive: true, force: true });
}
done(errors);
