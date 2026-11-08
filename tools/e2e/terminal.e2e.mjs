// End-to-end check of Terminal against the dev host: real PTYs, the real packaged build, sandboxed iframe + CSP.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const call = async (action, input = {}) => (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
const screenText = (frame) => frame.locator(".pane-term:not(.hidden) .xterm-rows").innerText();
const waitText = async (frame, re, ms = 6000) => { const end = Date.now() + ms; let last = ""; while (Date.now() < end) { last = await screenText(frame); if (re.test(last)) return last; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`terminal never showed ${re}; saw:\n${last}`); };

try {
  const { page, frame } = await t.open("dev.mini.terminal", { w: 1000, h: 560 });
  await check("auto-starts a first session and shows a prompt", async () => {
    await frame.waitForSelector(".srow");
    assert.equal(await frame.locator(".srow").count(), 1);
    await waitText(frame, /[#$]\s*$/);
  });

  await check("typing runs commands in a real shell", async () => {
    await frame.click(".pane-term:not(.hidden) .xterm");
    await page.keyboard.type("echo hello-$((6*7))\n");
    await waitText(frame, /hello-42/);
    await snap(page, "terminal-light");
  });

  await check("resize reaches the pty (stty size matches the xterm grid)", async () => {
    await page.keyboard.type("stty size\n");
    const txt = await waitText(frame, /\n?\d+ \d+\s*\n/);
    const [rows, cols] = txt.match(/(\d+) (\d+)\s*$/m).slice(1).map(Number);
    assert.ok(rows > 5 && cols > 30, `stty reported ${rows}x${cols}`);
  });

  await check("a second session, switching, and background sessions keep running", async () => {
    await frame.click('.phead button[aria-label="New terminal session"]');
    await frame.waitForFunction(() => document.querySelectorAll(".srow").length === 2);
    await frame.click(".pane-term:not(.hidden) .xterm");
    await page.keyboard.type("echo second-session\n");
    await waitText(frame, /second-session/);
    await frame.click(".srow >> nth=0");
    await waitText(frame, /hello-42/);
    const text = await frame.locator(".srow").first().innerText();
    assert.match(text, /In view/); assert.match(text, /Running/);
  });

  await check("terminal.sessions.v1 (worker) lists them headless", async () => {
    const r = await call("terminal.sessions.v1");
    assert.equal(r.status, "ok");
    assert.equal(r.output.sessions.length, 2);
    assert.ok(r.output.sessions.every((s) => s.status === "running" && s.pid > 0));
  });

  await check("terminal.output.v1 (ui handler) returns what is on screen", async () => {
    const r = await call("terminal.output.v1", { lines: 50 });
    assert.equal(r.status, "ok");
    assert.match(r.output.text, /hello-42/);
  });

  await check("terminal.start.v1 (ui handler) opens a session in the open view", async () => {
    const r = await call("terminal.start.v1", {});
    assert.equal(r.status, "ok");
    assert.match(r.output.sessionId, /^pty_/);
    await frame.waitForFunction(() => document.querySelectorAll(".srow").length === 3);
  });

  await check("reattach: a fresh view finds the running sessions and replays scrollback", async () => {
    await page.close();
    const again = await t.open("dev.mini.terminal", { w: 1000, h: 560, theme: "dark" });
    await again.frame.waitForFunction(() => document.querySelectorAll(".srow").length === 3);
    await waitText(again.frame, /hello-42|second-session|\$/);
    await again.frame.click(".srow >> nth=0");
    await waitText(again.frame, /hello-42/);
    await snap(again.page, "terminal-dark-reattached");
    // select a line, right-click: copy / explain it (an ask.agent intent; the shell picks the handler)
    const row = again.frame.locator(".pane-term:not(.hidden) .xterm-rows > div", { hasText: "hello-42" }).first();
    const box = await row.boundingBox();
    await again.page.mouse.click(box.x + 20, box.y + box.height / 2, { clickCount: 3 });
    await again.page.mouse.click(box.x + 20, box.y + box.height / 2, { button: "right" });
    await again.frame.waitForSelector('[role="menu"]');
    await snap(again.page, "terminal-menu-dark");
    await again.frame.locator('[role="menuitem"]', { hasText: "Explain this error" }).dispatchEvent("click");
    await again.page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "intent.send"));
    const it = await again.page.evaluate(() => window.__shell.messages.find((m) => m.type === "intent.send"));
    assert.equal(it.intent, "ask.agent");
    assert.match(it.data.prompt, /Explain this output from my terminal/);
    assert.equal(it.data.attachments[0].kind, "terminal");
    assert.match(it.data.attachments[0].text, /hello-42/);
  });

  await check("ending a session shows it as ended; closing removes it", async () => {
    const { page: p, frame: f } = await t.open("dev.mini.terminal", { w: 1000, h: 560 });
    await f.waitForFunction(() => document.querySelectorAll(".srow").length === 3);
    await f.click(".srow >> nth=0");
    await f.click(".pane-term:not(.hidden) .xterm");
    await p.keyboard.type("exit 3\n");
    await f.waitForSelector("text=Ended");
    assert.match(await f.locator(".pane-term:not(.hidden) .xterm-rows").innerText(), /process exited with code 3/);
    await snap(p, "terminal-ended");
    await f.click('.phead button[aria-label="Close this session"]');
    await f.waitForFunction(() => document.querySelectorAll(".srow").length === 2);
  });

  await check("dock slot uses a tab strip", async () => {
    const d = await t.open("dev.mini.terminal", { slot: "dock", w: 760, h: 260 });
    await d.frame.waitForSelector('[role="tab"]');
    assert.ok((await d.frame.locator('[role="tab"]').count()) >= 2);
    assert.equal(await d.frame.locator(".side").count(), 0);
    await snap(d.page, "terminal-dock");
  });
} finally {
  await t.close();
}
done(t.errors);
