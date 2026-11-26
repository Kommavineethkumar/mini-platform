// Voice Island (dev.mini.voice-island 1.0.1, "Voice Island (replaced)") against the real binary.
//
//   MINI_E2E_BINARY=$PWD/target/release/mini node tools/e2e/voice-island.e2e.mjs      (or --binary target/release/mini)
//
// WHAT THIS APP IS NOW. Voice Island is retired: Voice (the session and the microphone) and Island (what is drawn in the top bar)
// replaced it, it has no package under packages/ and is not in the bundled catalogue. So on this binary it can only be linked from
// its built folder (apps/voice-island/dist) in developer mode, and a dev link is never first party. Consequences, each checked below:
//   * the shell does not mount its `bar` view in the top band (the shell only does that for a first-party Voice Island), so the
//     real top-band pill cannot be driven; what the pill/bar shows is exercised instead by mounting the `bar` view in the dev
//     host's fake shell page, with a small stand-in for the shell's `island.mode` answer (see `shellDouble`);
//   * Voice and Voice Island cannot be installed together (both declare the action voiceisland.say.v1), so the shell's "Switch"
//     removes Voice Island first (keeping its data), then installs Voice; the last check shows the host rule still holds.
//
// The microphone is Chrome's fake device (--use-fake-ui-for-media-stream --use-fake-device-for-media-stream). lib.mjs offers no way to
// add launch flags, so this script launches its own Chrome with lib's flags for the real host plus those two. There is no speech
// model, so a session ends in "I didn't hear anything" or an error card: that is what is asserted, not a transcript.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { renderedText } from "./rendered-text.mjs";
import { check as libCheck, done, setup } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const VI = "dev.mini.voice-island";
const VI_NAME = "Voice Island (replaced)";
const DIST = resolve(here, "../../apps/voice-island/dist");

// Pages opened by a scenario are closed when it ends, pass or fail: a page left open by a failed check would keep a session and
// answer the next check's actions.
const openPages = [];
const check = (name, fn) => libCheck(name, async () => {
  try { await fn(); } finally { for (const p of openPages.splice(0)) await p.close().catch(() => undefined); }
});

const t = await setup();
const { host } = t;
if (!host.install) throw new Error("this script needs the real host: pass --binary or MINI_E2E_BINARY");
const api = async (method, path, body) => {
  const r = await fetch(`${host.url}${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const appList = async () => { const r = await api("GET", "/api/v1/apps"); return r.json.apps ?? r.json; };
const waitUntil = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms; let last;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`timed out: ${what}${last ? ` (${last.message.split("\n")[0]})` : ""}`);
    await new Promise((r) => setTimeout(r, 120));
  }
};

// ---- problems: every console error/warning and every 4xx/5xx the pages see. Any of them fails the run.
const problems = [];
const watch = (page, label) => {
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push({ label, text: `${m.type()}: ${m.text()}` }); });
  page.on("pageerror", (e) => problems.push({ label, text: `pageerror: ${e.message}` }));
  page.on("response", (r) => { if (r.status() >= 400) problems.push({ label, text: `HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`, status: r.status(), method: r.request().method(), path: new URL(r.url()).pathname }); });
};

// ---- the browsers: lib's launch flags for the real host (the shell page is fulfilled by a route, so newer Chrome treats it as public and
// must be allowed to reach 127.0.0.1) plus the fake microphone. Something on this Mac sends SIGTERM to a headless Chrome about 30 s
// after launch (see island.e2e.mjs), so every scenario gets its own Chrome, closed when the run ends.
const launched = [];
const newBrowser = async () => {
  const b = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
  launched.push(b);
  return b;
};

// ---- the stand-in for the shell, for the `bar` view (dev host's own shell page, which does not answer `island.mode`):
//  * the iframe gets allow="microphone" (Mini's real shell grants it; the dev page does not)
//  * an `island.mode` request is answered the way the shell does: phase "start", then "end", with the bar/stage boxes; the iframe is
//    resized to the band (60 px) or the whole window for "stage".
//  * `settings` are handed to the app in `init`.
const shellDouble = (settings) => {
  let html = readFileSync(join(here, "../dev-host/shell.html"), "utf8");
  const swap = (marker, value) => {
    const n = html.split(marker).length - 1;
    if (n !== 1) throw new Error(`tools/dev-host/shell.html: expected ${JSON.stringify(marker)} once, found ${n}`);
    html = html.replace(marker, value);
  };
  swap('<iframe id="frame"', '<iframe allow="microphone" id="frame"');
  swap('workspace: "local:dev"', `workspace: ${JSON.stringify(host.workspaceId)}`);
  swap("settings: {} })", `settings: ${JSON.stringify(settings)} })`);
  return html;
};
const MODE_DOUBLE = () => {
  let cur = "rest";
  const BAR_H = 60;
  window.__modeRequests = [];
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (m?.mini !== 1 || m.type !== "island.mode") return;
    window.__modeRequests.push(m.mode);
    const fr = document.getElementById("frame");
    if (!fr?.contentWindow) { console.log(`DROPPED island.mode ${m.mode} (the frame is gone)`); return; } // the page is being torn down
    const from = cur; cur = m.mode;
    const bar = { x: 0, y: 0, w: innerWidth, h: BAR_H };
    const stage = { x: 0, y: 0, w: innerWidth, h: innerHeight };
    const base = { mini: 1, type: "island.mode", re: m.id, mode: m.mode, from, durationMs: 0, reduceMotion: true, bar, stage, safeLeft: 0, chip: { right: 0, width: 0 } };
    fr.contentWindow.postMessage({ ...base, phase: "start" }, "*");
    fr.style.height = `${m.mode === "stage" ? innerHeight : BAR_H}px`;
    setTimeout(() => fr.contentWindow?.postMessage({ ...base, phase: "end" }, "*"), 30);
  });
};
const openBar = async (settings = { speakReplies: false, shortcut: "F9" }) => {
  const page = await (await newBrowser()).newPage({ viewport: { width: 1140, height: 640 } });
  page.setDefaultTimeout(8000);
  openPages.push(page);
  watch(page, "bar");
  await page.addInitScript(MODE_DOUBLE);
  await page.route(`${host.url}/shell*`, (route) => route.fulfill({ contentType: "text/html", body: shellDouble(settings) }));
  await page.goto(`${host.url}/shell?${new URLSearchParams({ app: VI, theme: "dark", slot: "topbar-island", w: 1100, h: 60, view: "bar" })}`);
  const handle = await page.waitForSelector("#frame");
  const frame = await handle.contentFrame();
  await frame.waitForSelector(".vi");
  return { page, frame };
};
// Keys reach the app only when its iframe has the keyboard (in Mini the shell hands it over; here nothing has clicked it), so give
// the iframe element focus first and send keys through the page.
const focusApp = (page) => page.locator("#frame").focus();
const face = (frame) => frame.locator(".vi").getAttribute("data-face");
const status = (frame) => renderedText(frame.locator("[role=status]"));
const faceIs = async (frame, want, ms = 12000) => {
  try { await waitUntil(async () => (await face(frame)) === want, `face "${want}"`, ms); }
  catch (e) { throw new Error(`${e.message}; the face is "${await face(frame).catch(() => "?")}", status "${await status(frame).catch(() => "?")}"`); }
};
const command = (page, name, args) => page.evaluate(([name, args]) => window.__shell.send({ type: "command", name, args, id: `c${Math.random().toString(36).slice(2)}` }), [name, args]);
// A click on the bar: the iframe is resized when the mode changes, and a click during that is lost. So click only once the box has stopped
// moving (same box two animation frames apart) and `document.elementFromPoint` at its centre is the bar's iframe and, inside the frame, the target.
const settledClick = async (page, loc) => {
  await waitUntil(async () => {
    const a = await loc.boundingBox(); if (!a) return false;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const b = await loc.boundingBox(); if (!b || ["x", "y", "width", "height"].some((k) => Math.abs(a[k] - b[k]) > 0.5)) return false;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    if (!(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === "IFRAME", [x, y]))) return false;
    return loc.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (hit === el || el.contains(hit)); });
  }, "click target settled and reachable");
  await loc.click();
};

try {
  // ============================================================ the link (what "installed" means for a retired app)
  await check("it is not packaged or in the catalogue: it can only be linked from its built folder, and a link is not first party", async () => {
    assert.ok((await api("GET", `/api/v1/apps/${VI}`)).status === 404, "not installed at the start");
    const cat = await api("GET", "/api/v1/catalog");
    assert.ok(!JSON.stringify(cat.json).includes(VI), "the catalogue does not offer Voice Island");
    const r = await api("POST", "/api/v1/dev/link", { path: DIST });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 200));
    const me = (await appList()).find((a) => a.id === VI);
    assert.ok(me, "linked");
    assert.equal(me.firstParty, false);
    assert.equal(me.version, "1.0.1");
    assert.equal(me.manifest.name, VI_NAME);
    assert.deepEqual(me.manifest.views.map((v) => v.id), ["main", "bar"]);
  });

  // ============================================================ in Mini's own shell: the pane (Home) and the missing top-band pill
  const shellBrowser = await newBrowser();
  const shell = await shellBrowser.newPage({ viewport: { width: 1140, height: 860 } });
  shell.setDefaultTimeout(8000);
  watch(shell, "shell");
  const viFrame = (view) => shell.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${VI}/`) && new URL(f.url()).searchParams.get("view") === view);
  // biome-ignore lint/performance/useDomNodeTextContent: toasts are read as a person sees them (layout, no hidden nodes), inside the page
  const toasts = () => shell.evaluate(() => [...document.querySelectorAll("[role=status],[role=alert]")].map((e) => e.innerText.replace(/\s+/g, " ").trim()).filter(Boolean));
  const openPane = async () => {
    await shell.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
    const pinned = shell.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: VI_NAME, exact: true });
    if (await pinned.count()) await pinned.first().click(); else {
      await shell.getByRole("button", { name: /All apps/ }).first().click();
      await shell.getByRole("dialog").getByRole("button", { name: VI_NAME, exact: true }).first().click();
    }
    const f = await waitUntil(() => viFrame("main"), "the Voice Island pane");
    await f.waitForSelector("#app > *");
    return f;
  };
  await shell.goto(host.url);
  // The offer toast is raised once per page load when the apps arrive; read it before anything else is opened.
  const offerText = await waitUntil(async () => (await toasts()).find((s) => s.includes("Voice Island is now two apps")), "the Switch offer toast", 20000).catch((e) => e);
  let pane = await openPane();

  await check("the pane says what it is for: Start talking, the shortcut, the speech engine, and that the Agent is missing", async () => {
    const txt = await renderedText(pane.locator("body"));
    for (const s of ["Talk to Mini from anywhere", "the top bar becomes the island", "Mute and Done", "Start talking", "or hold", "anywhere in Mini", "Listening with Browser speech recognition.", "The Agent is not installed."]) assert.ok(txt.includes(s), `pane shows "${s}"; has: ${txt.slice(0, 300)}`);
    await pane.getByRole("button", { name: "Start talking" }).waitFor();
  });

  await check("the shell does not mount its bar in the top band (a dev link is not first party): no bar frame, so no pill of its own", async () => {
    await shell.waitForTimeout(1500);
    assert.equal(viFrame("bar"), undefined, "no bar frame");
    assert.ok(!shell.frames().some((f) => f.url().includes(`/apps/${VI}/`) && new URL(f.url()).searchParams.get("view") === "bar"));
  });

  await check("Start talking in the pane, with no bar to open, leaves the pane as it was and raises no error", async () => {
    await pane.getByRole("button", { name: "Start talking" }).click();
    await shell.waitForTimeout(1500);
    assert.ok((await renderedText(pane.locator("body"))).includes("Talk to Mini from anywhere"));
    assert.equal(viFrame("bar"), undefined);
  });

  await check("the pane is back after a reload of the shell, with the same words", async () => {
    await shell.reload();
    pane = await waitUntil(async () => { const f = viFrame("main"); if (!f) return null; await f.waitForSelector("#app > *"); return f; }, "the pane after the reload", 30000);
    const txt = await renderedText(pane.locator("body"));
    assert.ok(txt.includes("Talk to Mini from anywhere") && txt.includes("Start talking"), txt.slice(0, 200));
  });

  // ============================================================ the bar view, in the dev host's fake shell (idle, session, mute, stop, stage, keys)
  await check("bar, idle: nothing is open, no status is read out, and the app asked the shell for no mode", async () => {
    const { page, frame } = await openBar();
    assert.equal(await face(frame), "off");
    assert.equal((await status(frame)).trim(), "");
    assert.deepEqual(await page.evaluate(() => window.__modeRequests), []);
    assert.equal(await frame.locator(".vi").getAttribute("data-stage"), null);
    await page.close();
  });

  await check("bar, a session: Start asks for the bar, shows Starting, then Listening with Mute and Send; Mute and Unmute; Done stops and folds back", async () => {
    const { page, frame } = await openBar();
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "listening");
    assert.deepEqual(await page.evaluate(() => window.__modeRequests), ["bar"]);
    assert.match(await status(frame), /Listening\. Go ahead, I'm listening\./);
    const mute = frame.getByRole("button", { name: "Mute", exact: true });
    await settledClick(page, mute);
    await faceIs(frame, "muted");
    assert.match(await status(frame), /Muted/);
    await settledClick(page, frame.getByRole("button", { name: "Unmute", exact: true }));
    await faceIs(frame, "listening");
    await frame.getByRole("button", { name: "Send", exact: true }).waitFor();
    await settledClick(page, frame.getByRole("button", { name: "Send", exact: true }));
    // Sent with nothing said: no speech model here, so the island says so and offers Try again.
    await faceIs(frame, "error");
    assert.match(await status(frame), /Needs attention\./);
    await frame.getByRole("button", { name: "Try again", exact: true }).waitFor();
    await settledClick(page, frame.getByRole("button", { name: "Try again", exact: true }));
    await faceIs(frame, "listening");
    await settledClick(page, frame.getByRole("button", { name: "Done", exact: true }));
    await faceIs(frame, "off");
    assert.equal((await status(frame)).trim(), "");
    assert.equal((await page.evaluate(() => window.__modeRequests)).at(-1), "rest", "folded back to rest");
    await page.close();
  });

  await check("bar, the Escape key and the shell's voice.escape both stop a session; Escape with nothing open does nothing", async () => {
    const { page, frame } = await openBar();
    await focusApp(page); await page.keyboard.press("Escape");
    assert.equal(await face(frame), "off");
    assert.deepEqual(await page.evaluate(() => window.__modeRequests), []);
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "listening");
    await focusApp(page); await page.keyboard.press("Escape");
    await faceIs(frame, "off");
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "listening");
    await command(page, "voice.escape");
    await faceIs(frame, "off");
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "listening");
    await command(page, "voice.end");
    await faceIs(frame, "off");
    await page.close();
  });

  await check("bar, click-away: a click on the page outside the bar does not stop a session in progress", async () => {
    const { page, frame } = await openBar();
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "listening");
    await page.mouse.click(300, 400);
    await page.waitForTimeout(600);
    assert.equal(await face(frame), "listening");
    await command(page, "voice.end");
    await faceIs(frame, "off");
    await page.close();
  });

  await check("bar, the full window: the toggle opens the stage with its hints and Esc folds back to the bar", async () => {
    const { page, frame } = await openBar();
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "listening");
    await settledClick(page, frame.getByRole("button", { name: "Open the full window" }));
    await waitUntil(async () => (await frame.locator(".vi").getAttribute("data-stage")) === "1", "stage on");
    assert.equal((await page.evaluate(() => window.__modeRequests)).at(-1), "stage");
    await frame.waitForSelector(".vi-st-hint");
    const hint = await renderedText(frame.locator(".vi-st-hint"));
    assert.ok(/hold to talk/.test(hint) && /fold back/.test(hint) && /end/.test(hint) && /F9/.test(hint), hint);
    await focusApp(page); await page.keyboard.press("Escape");
    await waitUntil(async () => (await frame.locator(".vi").getAttribute("data-stage")) === null, "back to the bar");
    assert.equal(await face(frame), "listening", "Esc in the stage folds back and keeps the session");
    assert.equal((await page.evaluate(() => window.__modeRequests)).at(-1), "bar");
    await command(page, "voice.end");
    await faceIs(frame, "off");
    await page.close();
  });

  await check("bar, hold-to-talk: holding the chosen key (F9) listens, letting go after a moment sends", async () => {
    const { page, frame } = await openBar({ speakReplies: false, shortcut: "F9", wake: "tap" });
    await focusApp(page);
    await page.keyboard.down("F9");
    await faceIs(frame, "listening");
    await page.waitForTimeout(700);
    await page.keyboard.up("F9");
    // Letting go ends the push-to-talk: it is sent (nothing was said, no model), so the island ends in an error or folds away.
    await waitUntil(async () => ["error", "off", "thinking"].includes(await face(frame)), "push-to-talk released");
    await page.close();
  });

  await check("bar, settings are read from init and survive a reload: wake \"tap\" waits for the orb, and the session is not carried over a reload", async () => {
    const { page, frame } = await openBar({ speakReplies: false, shortcut: "F9", wake: "tap" });
    await command(page, "voice.start", { source: "native" });
    await faceIs(frame, "ready");
    assert.match(await status(frame), /Ready\. Tap the orb when you want to talk\./);
    await settledClick(page, frame.getByRole("button", { name: /^Start/ }).first().or(frame.locator(".vi-orb")));
    await faceIs(frame, "listening");
    await page.reload();
    const f2 = await (await page.waitForSelector("#frame")).contentFrame();
    await f2.waitForSelector(".vi");
    assert.equal(await face(f2), "off", "after a reload there is no session");
    assert.deepEqual(await page.evaluate(() => window.__modeRequests), [], "and no mode is asked for until one is started");
    await command(page, "voice.start", { source: "native" });
    await faceIs(f2, "ready");
    await page.close();
  });

  // ============================================================ the actions the app offers to other apps
  await check("action voiceisland.stop.v1 with no session answers stopped:false", async () => {
    const { page } = await openBar();
    const r = await api("POST", "/api/v1/actions/invoke", { action: "voiceisland.stop.v1", input: {} });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
    assert.equal(r.json.output?.stopped ?? r.json.stopped, false, JSON.stringify(r.json));
    await page.close();
  });

  // ============================================================ the move to Voice and Island
  await check("the offer: reloading the shell raises \"Voice Island is now two apps\" with a Switch button", async () => {
    assert.ok(typeof offerText === "string", `the toast was shown on the first load: ${offerText?.message ?? offerText}`);
    await shell.reload();
    const again = await waitUntil(async () => (await toasts()).find((s) => s.includes("Voice Island is now two apps")), "the offer after a reload", 20000);
    assert.match(again, /Switch/);
    await shell.getByRole("button", { name: "Switch", exact: true }).first().waitFor();
  });

  // The switch. The host refuses Voice while Voice Island is installed (both declare voiceisland.say.v1 and voiceisland.stop.v1; the
  // refusal comes when the install is requested), so the shell removes Voice Island first, keeping its data, installs Voice, carries
  // the settings over. Needs a shell that has that order (ui/shell/src/state/islandMigration.ts).
  await check("Switch installs Voice and Island, removes Voice Island and carries its settings (wake, language) to Voice", async () => {
    assert.equal((await api("PUT", `/api/v1/apps/${VI}/settings`, { wake: "tap", language: "en-GB" })).status, 200);
    await shell.getByRole("button", { name: "Switch", exact: true }).first().click();
    const done = await waitUntil(async () => (await toasts()).find((s) => /^Switched to Voice and Island/.test(s)), "the toast after the switch", 30000);
    assert.equal(done, "Switched to Voice and Island. Your settings were kept.");
    const ids = (await appList()).map((a) => a.id);
    assert.ok(ids.includes("dev.mini.voice"), "Voice is installed");
    assert.ok(ids.includes("dev.mini.island"), "Island is installed");
    assert.ok(!ids.includes(VI), "Voice Island is gone");
    const s = (await api("GET", "/api/v1/apps/dev.mini.voice/settings")).json;
    assert.equal(s.wake, "tap", "the wake setting was carried over");
    assert.equal(s.language, "en-GB", "the language setting was carried over");
  });

  await check("Voice and Voice Island cannot be installed together: with Voice installed the link is refused", async () => {
    assert.ok(!(await appList()).some((a) => a.id === VI), "removed by the switch");
    assert.ok((await appList()).some((a) => a.id === "dev.mini.voice"), "Voice installed by the switch");
    const r = await api("POST", "/api/v1/dev/link", { path: DIST });
    assert.equal(r.status, 409, JSON.stringify(r.json).slice(0, 200));
    assert.equal(r.json.error?.detail?.reason, "action_id_taken");
    assert.equal(r.json.error?.detail?.action, "voiceisland.say.v1");
    assert.equal(r.json.error?.detail?.appId, "dev.mini.voice");
    assert.ok(!(await appList()).some((a) => a.id === VI), "still not installed");
  });
} finally {
  for (const b of launched) await b.close().catch(() => undefined);
  await t.close();
}

// ---- the problems: nothing is explained away any more (the switch no longer meets a 409); anything at all fails the run.
const left = problems.map((p) => `[${p.label}] ${p.text}`);
done([...t.errors, ...left]);
