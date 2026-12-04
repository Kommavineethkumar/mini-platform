// Diagnostic, not a gate script (not in gate-list.txt; always exits 0 unless it crashes).
// Opens Terminal in the real host, the way terminal.e2e.mjs's first check does, and records each step a person
// depends on for a working shell:
//   (a) the session-start call the view sends (host.pty spawn) and the host's answer
//   (b) the shell process the host spawned (a child of the mini process) and the host's own PTY registry
//       (terminal.sessions.v1, headless)
//   (c) the PTY WebSocket the view opens and the first output frame it receives
//   (d) what the pane shows: which xterm renderer is attached, which of the elements terminal.e2e.mjs reads exist,
//       and the visible text read from the element a person sees; plus a screenshot
//   (e) after typing a command, whether its output reaches the pane
//   (f) in a second view with Renderer = dom (as terminal.e2e.mjs opens it), `exit 3`: when "Ended" shows in the
//       session list and when "[process exited with code 3]" shows on the pane, and the PTY exit frame
//   (g) closing that ended session's tab: the host.pty kill call and answer, the host's registry, the tabs and rows after
// Run: node tools/e2e/terminal-first-session.diag.mjs --binary $CARGO_TARGET_DIR/debug/mini
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setup, shots } from "./lib.mjs";

const t = await setup();
const log = (...a) => console.log(...a);
const t0 = Date.now();
const at = () => `+${Date.now() - t0}ms`;
const net = [];
const frames = [];
const onPage = (page) => {
  page.on("request", (r) => { if (/pty|caps|invoke/.test(r.url())) net.push(`${at()} REQ ${r.method()} ${new URL(r.url()).pathname} ${(r.postData() ?? "").slice(0, 200)}`); });
  page.on("response", async (r) => { if (/pty|caps|invoke/.test(r.url())) net.push(`${at()} RESP ${r.status()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => "?")).slice(0, 200)}`); });
  page.on("websocket", (ws) => {
    frames.push(`${at()} WS open ${new URL(ws.url()).pathname}`);
    let n = 0;
    ws.on("framereceived", (f) => {
      n++;
      if (n <= 3) {
        const p = typeof f.payload === "string" ? `text ${f.payload.slice(0, 120)}` : `binary ${f.payload.length}B ${JSON.stringify(f.payload.toString("utf8").slice(0, 80))}`;
        frames.push(`${at()} WS frame #${n} ${p}`);
      }
    });
    ws.on("close", () => frames.push(`${at()} WS close ${new URL(ws.url()).pathname} after ${n} frames`));
  });
};
const shellToken = t.host.shellToken;
const action = async (name, input = {}) => (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: name, input }) })).json();

/** Descendants of the mini process serving this run (found by its port argument). */
function hostChildren() {
  const ps = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
  const port = new URL(t.host.url).port;
  const root = ps.find((m) => m[3].includes(t.host.binary) && m[3].includes(`--port ${port}`));
  if (!root) return "mini process not found";
  const out = [];
  const walk = (pid, depth) => { for (const m of ps.filter((x) => x[2] === pid)) { out.push(`${"  ".repeat(depth)}${m[1]} ${m[3].slice(0, 80)}`); walk(m[1], depth + 1); } };
  walk(root[1], 0);
  return `mini pid ${root[1]}; children:\n    ${out.join("\n    ") || "(none)"}`;
}

try {
  log("(a)-(c) open dev.mini.terminal");
  const { page, frame } = await t.open("dev.mini.terminal", { w: 900, h: 560, onPage });
  // Not a wait for a condition the product owes: a fixed window so every step that is going to happen has happened.
  await page.waitForTimeout(4000);
  log("  session-start and PTY requests:");
  for (const l of net) log(`    ${l}`);
  log("  PTY WebSocket:");
  for (const l of frames) log(`    ${l}`);
  log(`  host process tree: ${hostChildren()}`);
  log(`  terminal.sessions.v1 (host registry): ${JSON.stringify(await action("terminal.sessions.v1"))}`);

  log("(d) what the pane shows");
  const dom = await frame.evaluate(() => {
    const pane = document.querySelector(".pane-term:not(.hidden)");
    const q = (s) => pane?.querySelectorAll(s).length ?? 0;
    return {
      panes: document.querySelectorAll(".pane-term").length,
      visiblePaneClass: pane?.className ?? null,
      xterm: q(".xterm"),
      xtermRows: q(".xterm-rows"),
      xtermScreen: q(".xterm-screen"),
      canvases: [...(pane?.querySelectorAll("canvas") ?? [])].map((c) => c.className || "(no class)"),
      accessibilityTree: q(".xterm-accessibility-tree"),
      helperTextarea: q(".xterm-helper-textarea"),
      sessionRows: document.querySelectorAll(".srow").length,
      errorText: document.querySelector("[role=alert], .error")?.textContent ?? null,
    };
  });
  log(`  DOM: ${JSON.stringify(dom)}`);
  const gl = await frame.evaluate(() => {
    const c = document.createElement("canvas").getContext("webgl2");
    if (!c) return "no webgl2";
    const i = c.getExtension("WEBGL_debug_renderer_info");
    return String(i ? c.getParameter(i.UNMASKED_RENDERER_WEBGL) : c.getParameter(c.RENDERER));
  });
  log(`  webview WebGL2 renderer: ${gl}`);
  const rowsText = await frame.locator(".pane-term:not(.hidden) .xterm-rows").textContent({ timeout: 1000 }).catch((e) => `(not readable: ${e.message.split("\n")[0]})`);
  log(`  terminal.e2e.mjs's read (.xterm-rows innerText): ${JSON.stringify(rowsText)}`);
  const ui = await action("terminal.output.v1", {});
  log(`  terminal.output.v1 (the view's own screen text): ${JSON.stringify(ui).slice(0, 400)}`);
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: join(shots, "terminal-first-session.png") });
  log(`  screenshot: ${join(shots, "terminal-first-session.png")}`);

  log("(e) type a command");
  await frame.click(".pane-term:not(.hidden) .xterm").catch((e) => log(`  click .xterm failed: ${e.message.split("\n")[0]}`));
  await page.keyboard.type("echo diag-$((6*7))\n");
  await page.waitForTimeout(1500);
  const after = await action("terminal.output.v1", {});
  log(`  terminal.output.v1 after typing: ${JSON.stringify(after).slice(0, 400)}`);
  log(`  frames now: ${frames.length} lines recorded`);
  await page.screenshot({ path: join(shots, "terminal-first-session-typed.png") });
  log(`  screenshot: ${join(shots, "terminal-first-session-typed.png")}`);

  log("(f) a second view (Renderer = dom, as terminal.e2e.mjs opens it) ends the session with `exit 3`: what shows, in which order");
  const ctl = [];
  const onPage2 = (p) => p.on("websocket", (ws) => {
    if (!/ws\/pty\//.test(ws.url())) return;
    ws.on("framereceived", (f) => { if (typeof f.payload === "string") ctl.push(`${at()} ${f.payload.slice(0, 120)}`); });
  });
  const v2 = await t.open("dev.mini.terminal", { w: 900, h: 560, onPage: onPage2, settings: { renderer: "dom" } });
  await v2.frame.waitForSelector(".srow");
  await v2.frame.click(".srow >> nth=0");
  await v2.frame.click(".pane-term:not(.hidden) .xterm");
  const typedAt = Date.now();
  await v2.page.keyboard.type("exit 3\n");
  const seen = {};
  for (let i = 0; i < 40; i++) {
    const s = await v2.frame.evaluate(() => ({
      ended: !!document.querySelector(".srow .srow-state"),
      exitLine: /process exited with code 3/.test(document.querySelector(".pane-term:not(.hidden) .xterm-rows")?.textContent ?? ""),
      exitAnywhere: [...document.querySelectorAll(".pane-term .xterm-rows")].map((e) => /process exited with code 3/.test(e.textContent)),
      visiblePanes: document.querySelectorAll(".pane-term:not(.hidden)").length,
    }));
    for (const k of ["ended", "exitLine"]) if (s[k] && !seen[k]) seen[k] = `+${Date.now() - typedAt}ms after typing`;
    if (i === 0 || (s.ended && s.exitLine) || i === 39) log(`  poll ${i}: ${JSON.stringify(s)}`);
    if (s.ended && s.exitLine) break;
    await v2.page.waitForTimeout(100);
  }
  log(`  first seen: "Ended" in the session list ${seen.ended ?? "never"}; "[process exited with code 3]" on the visible pane ${seen.exitLine ?? "never (in 4s)"}`);
  log("  PTY control frames this view received:");
  for (const l of ctl) log(`    ${l}`);
  log(`  visible pane text now: ${JSON.stringify((await v2.frame.locator(".pane-term:not(.hidden) .xterm-rows").textContent().catch(() => "?")).slice(-300))}`);
  await v2.page.screenshot({ path: join(shots, "terminal-first-session-ended.png") });
  log(`  screenshot: ${join(shots, "terminal-first-session-ended.png")}`);

  log("(g) close the ended session's tab (its × button): the kill call, the host's registry, and the tabs and rows after");
  const kills = [];
  v2.page.on("request", (r) => { if (/host\.pty\/kill/.test(r.url())) kills.push(`${at()} REQ ${r.postData()}`); });
  v2.page.on("response", async (r) => { if (/host\.pty\/kill/.test(r.url())) kills.push(`${at()} RESP ${r.status()} ${await r.text().catch(() => "?")}`); });
  const tabsRows = async () => JSON.stringify(await v2.frame.evaluate(() => ({
    tabs: [...document.querySelectorAll('[role="tab"]')].map((x) => `${x.getAttribute("aria-selected") === "true" ? "*" : ""}${x.className}`),
    rows: [...document.querySelectorAll(".srow")].map((r) => r.textContent),
  })));
  log(`  before: ${await tabsRows()}`);
  await v2.frame.click('[role="tab"][aria-selected="true"] .tclose');
  await v2.page.waitForTimeout(300);
  log(`  +300ms: ${await tabsRows()}`);
  await v2.page.waitForTimeout(2700);
  log(`  +3s:    ${await tabsRows()}`);
  for (const l of kills) log(`    ${l}`);
  const reg = (await action("terminal.sessions.v1")).output?.sessions ?? [];
  log(`  host registry after the close (terminal.sessions.v1): ${JSON.stringify(reg.map((s) => ({ id: s.id, status: s.status, exitCode: s.exitCode })))}`);
  await v2.page.screenshot({ path: join(shots, "terminal-first-session-closed.png") });
  log(`  screenshot: ${join(shots, "terminal-first-session-closed.png")}`);
} catch (e) {
  log(`diag crashed at a step: ${e.stack}`);
} finally {
  log("host log (pty lines):");
  for (const l of t.host.log?.().split("\n").filter((x) => /pty|terminal|spawn/i.test(x)).slice(0, 20) ?? []) log(`    ${l}`);
  await t.close();
}
