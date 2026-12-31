// Real shell + PTY regression. Build the shell first, then run:
// MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
// node tools/e2e/shell-focus.e2e.mjs --binary target/release/mini --packages-dir /path/to/packages
// Set MINI_FOCUS_RELAY=1 to repeat through a paired Cloudflare quick tunnel.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { openSettingsTab, startRealHost } from "./lib.mjs";
import { redact } from "./relay-meter.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const host = await startRealHost(resolve(arg("--binary", "target/release/mini")));
let browser;
const results = { cases: [], policy: [], clicks: [], frameFocus: [] };
const until = async (label, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) { const value = await fn(); if (value) return value; assert(Date.now() < end, `timed out: ${label}`); await sleep(100); }
};
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const value = await r.json(); assert(r.ok, `${method} ${path}: ${r.status}`); return value;
};
try {
  for (const id of ["dev.mini.notes", "dev.mini.terminal"]) {
    const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(arg("--packages-dir", "packages/.local"), `${id}.minipkg`) } });
    if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter(c => !c.autoGranted).map(c => c.id) });
    else assert.equal(r.status, "installed");
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-proxy-server"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const cdp = await page.context().newCDPSession(page);
  const contexts = new Map();
  cdp.on("Runtime.executionContextCreated", ({ context }) => contexts.set(context.id, context));
  cdp.on("Runtime.executionContextDestroyed", ({ executionContextId }) => contexts.delete(executionContextId));
  cdp.on("Log.entryAdded", ({ entry }) => {
    if (/focus-without-user-activation/.test(entry.text)) { results.policy.push(entry); console.error("Native focus diagnostic", JSON.stringify(entry)); }
  });
  await cdp.send("Runtime.enable"); await cdp.send("Log.enable");
  await page.addInitScript(() => {
    if (window !== window.top) return;
    let duringClick = false;
    document.addEventListener("click", e => {
      duringClick = true;
      const b = e.target instanceof Element ? e.target.closest("button.app-btn") : null;
      if (b) console.debug("FOCUS_CLICK " + JSON.stringify({ label: b.getAttribute("aria-label"), trusted: e.isTrusted, active: navigator.userActivation.isActive }));
    }, true);
    document.addEventListener("click", () => { duringClick = false; });
    document.addEventListener("focusin", e => {
      if (e.target instanceof HTMLIFrameElement) console.debug("FRAME_FOCUS " + JSON.stringify({ item: e.target.dataset.item, active: navigator.userActivation.isActive, duringClick }));
    });
  });
  page.on("console", m => {
    if (m.text().startsWith("FOCUS_CLICK ")) results.clicks.push(JSON.parse(m.text().slice(12)));
    if (m.text().startsWith("FRAME_FOCUS ")) results.frameFocus.push(JSON.parse(m.text().slice(12)));
  });
  if (process.env.MINI_FOCUS_RELAY === "1") {
    const originPort = await new Promise(ok => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
    const snap = await api("GET", "/api/v1/relay");
    await api("PUT", "/api/v1/relay", { ...snap.config, mode: "quick", originPort });
    await api("POST", "/api/v1/relay/start", {});
    await until("quick tunnel", async () => { const { status } = await api("GET", "/api/v1/relay"); assert.notEqual(status.state, "error", status.error); return status.state === "running" && status.url; }, 90000);
    const pair = await api("POST", "/api/v1/relay/pair", { scope: "full" });
    await until("public pairing page", async () => {
      try { await page.goto(pair.url, { timeout: 15000 }); return true; }
      catch (e) { console.log(redact(e.message).split("\n")[0]); return false; }
    }, 90000);
    await page.waitForSelector("#connected:not([hidden])", { timeout: 30000 });
    await page.getByText("Open full Mini", { exact: true }).click();
  } else await page.goto(host.url);
  await page.waitForSelector("aside.sidebar");
  const click = name => page.locator(`button.app-btn[aria-label="${name}"]:visible`).first().click();
  await click("Terminal");
  const term = await until("Terminal frame", () => page.frames().find(f => f.url().includes("/apps/dev.mini.terminal/")));
  await term.waitForSelector(".xterm");
  const walk = t => [t.frame, ...(t.childFrames ?? []).flatMap(walk)];
  // Playwright frame.evaluate activates the child. CDP reads here explicitly preserve expired activation.
  const expression = "({active:navigator.userActivation.isActive,focused:document.hasFocus(),textarea:document.activeElement?.classList.contains('xterm-helper-textarea'),find:document.activeElement?.classList.contains('findq')})";
  // Where the Terminal frame's document can be read without activating it. App frames are sandboxed (opaque origin:
  // ui/shell/src/frame/AppFrame.tsx); Chrome may run one in its own process (then it is not in the page's frame tree and is
  // read through the frame's own CDP session) or in the page's (then through the page session and the frame's default context).
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const inPage = walk(frameTree).find(f => f.url.includes("/apps/dev.mini.terminal/"));
  const reader = inPage
    ? { session: cdp, contextId: [...contexts.values()].find(c => c.auxData?.isDefault && c.auxData.frameId === inPage.id).id }
    : { session: await page.context().newCDPSession(term), contextId: undefined };
  const inspect = async () => (await reader.session.send("Runtime.evaluate", { contextId: reader.contextId, userGesture: false, returnByValue: true, expression })).result.value;
  const output = async () => {
    results.lastOutput = await api("POST", "/api/v1/actions/invoke", { action: "terminal.output.v1", input: { lines: 1000 } });
    return String(results.lastOutput.output?.text ?? "");
  };
  await until("Terminal PTY initial prompt", async () => (await output()).length > 0, 30000);
  await until("cold Terminal focus without an iframe click", async () => { const s = await inspect(); return s.focused && s.textarea; });
  await page.keyboard.type("echo shell-focus-setup\n");
  await until("setup command output", async () => (await output()).split(/\r?\n/).includes("shell-focus-setup"));
  results.cases.push({ label: "cold-open", marker: "shell-focus-setup", received: true, after: await inspect() });
  console.log("ok cold-open: setup echo reached PTY without an iframe click");
  await sleep(100); // Let the initial session's queued show/focus finish before switching away.
  const probe = async (label, beforeReturn = async () => {}) => {
    await click("Notes"); await sleep(6500);
    const before = await inspect(); assert(!before.active && !before.focused, `${label}: child activation must expire`);
    const mark = `shell-focus-${label}-${Date.now().toString(36)}`;
    const start = results.frameFocus.length;
    await beforeReturn();
    const policiesBeforeReturn = results.policy.length;
    await click("Terminal");
    await until(`${label}: Terminal input focus without another click`, async () => { const s = await inspect(); return s.textarea && s.focused; });
    await page.keyboard.type(`echo ${mark}\n`);
    await until(`${label}: PTY output`, async () => (await output()).split(/\r?\n/).some(line => line.trim() === mark));
    const after = await inspect();
    assert(after.focused && after.textarea, `${label}: input has keyboard focus`);
    assert(results.frameFocus.slice(start).some(f => f.active && f.duringClick), `${label}: iframe focused synchronously in the shell click`);
    assert.equal(results.policy.length, policiesBeforeReturn, `${label}: return focus was not refused`);
    results.cases.push({ label, marker: mark, received: true, before, after }); console.log(`ok ${label}: ${mark} reached PTY without another click`);
  };
  await probe("full-shell"); await probe("repeat");
  const mod = process.platform === "darwin" ? "Meta" : "Control+Shift";
  await page.keyboard.press(`${mod}+f`);
  await until("Find input focus", async () => (await inspect()).find);
  await page.keyboard.press("Escape");
  await until("Escape restores terminal input", async () => (await inspect()).textarea);
  await page.keyboard.type("echo shell-focus-keyboard\n");
  await until("keyboard PTY output", async () => (await output()).split(/\r?\n/).includes("shell-focus-keyboard"));
  console.log("ok Find and Escape preserve keyboard input");
  // A narrow window hides the sidebar completely, unless the person keeps a strip of icons there: they do, for this one.
  const whenHidden = async (choice) => {
    await openSettingsTab(page, "Appearance", "Look");
    await page.locator('[data-setting="sidebar-collapse"]').getByRole("radio", { name: choice, exact: true }).click();
    await click("Terminal");
  };
  await whenHidden("Show icons");
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.locator(".shell.rail").waitFor();
  await probe("rail");
  await page.setViewportSize({ width: 1440, height: 900 });
  await whenHidden("Hide completely");
  await probe("launcher-strip", async () => {
    await page.getByRole("button", { name: "Sidebar menu: layout", exact: true }).click();
    await page.getByRole("menuitem", { name: "More…" }).click();
    await page.getByRole("menuitem", { name: /Sidebar only/ }).click();
    await page.locator('.shell[data-stage="launcher-strip"]').waitFor();
  });
  await probe("sidebar-sheet", async () => {
    await page.setViewportSize({ width: 760, height: 800 });
    // The bars this size of window had last come back once it rests (state/bars.ts, REST_MS). This is about the focus after that.
    await sleep(500);
    await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  assert(results.clicks.filter(c => c.label === "Terminal").every(c => c.trusted && c.active));
  console.log(`${results.policy.length} raw focus policy diagnostic(s) retained, zero during tested return clicks`);
} finally {
  writeFileSync(process.env.OUT ?? "/tmp/mini-shell-focus-e2e.json", JSON.stringify(results, null, 2));
  await browser?.close(); await host.close();
}
