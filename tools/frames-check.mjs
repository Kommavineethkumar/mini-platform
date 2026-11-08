// Frame lifecycle check: switching between mini apps must never reload their iframes.
//
//   node tools/frames-check.mjs [path/to/mini] [--ui DIR] [--rounds N] [--measure-only]
//   env: CHROME=/usr/bin/google-chrome  OUT=/tmp/frames-check.json
//
// Starts `mini serve --dev` on a fresh profile, installs Notes, Terminal, Editor, Browser and Agent through the
// host API, then drives the real shell in headless Chrome like a person would: clicking app icons, splitting into
// panes, docking a view, moving one to the sidebar panel, toggling the sidebar and resizing the window through
// its rail / hidden breakpoints. It asserts that no app iframe navigates again after its first load, that the
// Terminal keeps its session and scrollback, and reports renderer memory (RSS of Chrome's processes) and
// time-to-switch. `--ui DIR` serves another shell build (MINI_DEV_UI) so two builds can be compared;
// `--measure-only` prints the numbers without failing.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (name, d) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : d; };
const flag = (name) => { const i = argv.indexOf(name); if (i >= 0) argv.splice(i, 1); return i >= 0; };
const UI = opt("--ui", "");
const ROUNDS = Number(opt("--rounds", "4"));
const MEASURE_ONLY = flag("--measure-only");
const BIN = resolve(argv[0] ?? join(root, "target/debug/mini"));
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const OUT = process.env.OUT ?? "/tmp/frames-check.json";

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond, what, detail) => { console.log(`${cond ? "ok  " : "FAIL"}  ${what}`); if (!cond) { failures++; if (detail !== undefined) console.log("      " + JSON.stringify(detail).slice(0, 800)); } };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

/** Sum of VmRSS (kB) of the Chrome processes under `pid` (browser, GPU, utility and renderer processes). */
function treeRss(pid) {
  const kids = new Map();
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(Number(d));
    } catch { /* gone */ }
  }
  let total = 0, renderers = 0, rendererKb = 0;
  const walk = (p) => {
    try {
      const st = readFileSync(`/proc/${p}/status`, "utf8");
      const kb = Number(st.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0);
      const cmd = readFileSync(`/proc/${p}/cmdline`, "utf8");
      if (/chrom/i.test(cmd)) total += kb;
      if (cmd.includes("--type=renderer")) { renderers++; rendererKb += kb; }
    } catch { /* gone */ }
    for (const k of kids.get(p) ?? []) walk(k);
  };
  walk(pid);
  return { totalMB: Math.round(total / 1024), rendererMB: Math.round(rendererKb / 1024), renderers };
}

const tmp = mkdtempSync(join(tmpdir(), "mini-frames-"));
const env = { ...process.env, MINI_HOME: join(tmp, "home"), RUST_LOG: "warn", MINI_KEYSTORE: "keyfile", ...(UI ? { MINI_DEV_UI: resolve(UI) } : {}) };
const hport = await freePort();
const H = `http://127.0.0.1:${hport}`;
const host = spawn(BIN, ["serve", "--port", String(hport), "--profile", join(tmp, "home"), "--dev"], { env, stdio: "ignore" });

const APPS = [
  ["Notes", "dev.mini.notes"], ["Terminal", "dev.mini.terminal"], ["Editor", "dev.mini.editor"], ["Browser", "dev.mini.browser"], ["Agent", "dev.mini.agent"],
];
const result = { ui: UI || "embedded", rounds: ROUNDS };
let browser;
try {
  for (let i = 0; i < 150; i++) { try { await fetch(H + "/api/v1/status"); break; } catch { await sleep(100); } }
  const { token: T } = await (await fetch(H + "/api/v1/dev/shell-token")).json();
  const api = async (method, path, body) => {
    const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: "Bearer " + T }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  for (const [, id] of APPS) {
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId: id }, scope: { kind: "user" } });
    if (r.body?.status === "review") {
      const rev = r.body.review;
      const caps = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
      r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: caps });
    }
    check(r.body?.status === "installed", `install ${id}`, r.body);
  }
  await api("POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text: "Frames check\nnothing reloads" } });

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const failed = [];
  page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url().replace(H, "")}`); });

  // Every navigation of an app frame (a new iframe or a reload of one), per app.
  const navs = new Map();
  let counting = false;
  const navLog = [];
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) return;
    const m = f.url().match(/\/apps\/([^/]+)\/[^?]*\?view=([^&]+)&instance=([^&]+)/);
    if (!m) return;
    if (counting) { navs.set(m[1], (navs.get(m[1]) ?? 0) + 1); navLog.push(`${m[1]}/${m[2]}#${m[3]}`); }
  });

  await page.goto(H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 15000 });
  await sleep(800);

  /** The visible iframe of an app (in any slot), or null. */
  const visibleFrameOf = (appId) => page.evaluate((appId) => {
    const all = [...document.querySelectorAll(`iframe[src*="/apps/${appId}/"]`)];
    const vis = all.find((f) => { const r = f.getBoundingClientRect(); return r.width > 40 && r.height > 40 && (f.checkVisibility ? f.checkVisibility({ visibilityProperty: true }) : true); });
    return vis ? vis.dataset.item ?? "?" : null;
  }, appId);
  /** Wait until the app shows a booted document in a visible frame; returns ms since `t0`. */
  async function waitShown(appId, t0, ms = 15000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const item = await visibleFrameOf(appId);
      if (item) {
        const el = await page.$(`iframe[data-item="${item}"]`);
        const fr = el && (await el.contentFrame());
        const ok = fr && (await fr.evaluate(() => document.readyState === "complete" && !!document.body && document.body.childElementCount > 0 && (document.body.innerText.trim().length > 0 || !!document.querySelector("canvas,.xterm"))).catch(() => false));
        if (ok) return performance.now() - t0;
      }
      await sleep(5);
    }
    return NaN;
  }
  const clickApp = async (name) => { await page.click(`button.app-btn[aria-label="${name}"]`); };
  const focusShell = async () => { await page.mouse.click(720, 20); };
  const shortcut = async (k) => { await focusShell(); await page.keyboard.press(`Control+${k}`); await sleep(250); };
  const paneMenu = async (appName, item) => {
    const head = page.locator(".phead", { has: page.locator(".app", { hasText: new RegExp(`^${appName}$`) }) });
    const btn = head.locator('button[aria-label="View options"]').first();
    if (!(await btn.count())) return false;
    await btn.click();
    const mi = page.getByRole("menuitem", { name: item });
    if (!(await mi.count())) { await page.keyboard.press("Escape"); return false; }
    await mi.first().click();
    await sleep(350);
    return true;
  };
  const toggleSidebar = async () => { await page.evaluate(() => window.__MINI_SHELL__.command("toggleSidebar")); await sleep(450); };

  // ---- warm-up: every app loads once
  for (const [name, id] of APPS) { const t0 = performance.now(); await clickApp(name); await waitShown(id, t0); }
  await sleep(800);
  const memWarm = treeRss(process.pid);

  // Terminal: leave a mark in the scrollback, and a marker in its JS realm (gone if the document is replaced).
  await clickApp("Terminal");
  await waitShown("dev.mini.terminal", performance.now());
  const termEl = await page.$(`iframe[src*="/apps/dev.mini.terminal/"]`);
  const term = await termEl.contentFrame();
  await term.waitForSelector(".xterm", { timeout: 10000 });
  await term.click(".pane-term:not(.hidden) .xterm").catch(() => term.click(".xterm"));
  const MARK = `frames-mark-${Date.now().toString(36)}`;
  await page.keyboard.type(`echo ${MARK}\n`);
  await sleep(700);
  const typed = await term.locator(".pane-term:not(.hidden) .xterm-rows").first().innerText().catch(() => "");
  check(typed.includes(MARK), "typed a mark into the Terminal", typed.slice(-200));
  await term.evaluate(() => { window.__framesRealm = 42; });

  // ---- the switching phase: nothing may navigate from here on
  counting = true;
  const switchTimes = [];
  const timeSwitch = async (name, id) => { const t0 = performance.now(); await clickApp(name); const ms = await waitShown(id, t0); if (Number.isFinite(ms)) switchTimes.push(ms); };
  for (let r = 0; r < ROUNDS; r++) {
    for (const [name, id] of APPS) await timeSwitch(name, id);
    for (const [name, id] of [...APPS].reverse()) await timeSwitch(name, id);
    // split into two panes and fill the second one
    await clickApp("Notes"); await waitShown("dev.mini.notes", performance.now());
    await shortcut("2");
    await timeSwitch("Terminal", "dev.mini.terminal");
    await timeSwitch("Browser", "dev.mini.browser");
    await shortcut("3");
    await timeSwitch("Notes", "dev.mini.notes");
    await shortcut("1");
    // dock the Terminal and bring it back
    await timeSwitch("Terminal", "dev.mini.terminal");
    await paneMenu("Terminal", "Dock at the bottom");
    await timeSwitch("Notes", "dev.mini.notes");
    await paneMenu("Terminal", "Move to a pane");
    // Notes in the sidebar panel, through every sidebar mode
    await timeSwitch("Notes", "dev.mini.notes");
    await paneMenu("Notes", "Show in sidebar panel");
    await toggleSidebar(); await toggleSidebar();
    await page.setViewportSize({ width: 1000, height: 800 }); await sleep(400); // rail
    await page.setViewportSize({ width: 760, height: 800 }); await sleep(400);  // hidden
    await page.setViewportSize({ width: 1440, height: 900 }); await sleep(500);
    await shortcut("2"); // a free column, so moving Notes back does not swap another view into the sidebar
    await paneMenu("Notes", "Move to a pane");
    await shortcut("1");
    await timeSwitch("Editor", "dev.mini.editor");
    await timeSwitch("Agent", "dev.mini.agent");
    if (process.env.FC_DEBUG) {
      const o = await api("POST", "/api/v1/actions/invoke", { action: "terminal.output.v1", input: { lines: 50 } });
      console.log(`      round ${r}: terminal ${o.body?.output?.sessionId} ${JSON.stringify(String(o.body?.output?.text ?? "").slice(-120))}`, JSON.stringify((await api("GET", "/api/v1/sessions")).body).slice(0, 300));
    }
  }
  await sleep(1200);
  counting = false;

  const memAfter = treeRss(process.pid);
  const iframes = await page.evaluate(() => document.querySelectorAll("iframe").length);
  const reloads = [...navs.values()].reduce((a, b) => a + b, 0);
  result.reloads = reloads;
  result.reloadsByApp = Object.fromEntries(navs);
  result.switches = switchTimes.length;
  result.switchMs = { median: Math.round(median(switchTimes)), p90: Math.round([...switchTimes].sort((a, b) => a - b)[Math.floor(switchTimes.length * 0.9)] ?? NaN), max: Math.round(Math.max(...switchTimes)) };
  result.memory = { afterWarmup: memWarm, afterSwitching: memAfter };
  result.iframesInDom = iframes;

  check(reloads === 0, `zero app iframe reloads over ${switchTimes.length} switches`, { reloads, byApp: result.reloadsByApp, sample: navLog.slice(0, 12) });

  // ---- the Terminal kept its session and scrollback
  await clickApp("Terminal");
  await waitShown("dev.mini.terminal", performance.now());
  const realm = await term.evaluate(() => window.__framesRealm).catch(() => null);
  check(realm === 42 && !term.isDetached(), "the Terminal's document survived every switch (same session)", { realm });
  // The buffer including scrollback, from the running view (`terminal.output.v1` is answered by the UI).
  const out = await api("POST", "/api/v1/actions/invoke", { action: "terminal.output.v1", input: { lines: 2000 } });
  const text = String(out.body?.output?.text ?? "");
  check(text.includes(MARK), "the Terminal kept its scrollback", out.body);
  result.terminalKept = realm === 42 && text.includes(MARK);

  // ---- keep-alive limit: with core.frames.keepAlive = 1 only one hidden frame stays; a discarded view reloads on return
  const cur = (await api("GET", "/api/v1/settings")).body ?? {};
  const put = await api("PUT", "/api/v1/settings", { ...cur, frames: { ...(cur.frames ?? {}), keepAlive: 1 } });
  check(put.status < 300, "set core.frames.keepAlive = 1", put.body);
  await sleep(600);
  for (const [name, id] of APPS) { await clickApp(name); await waitShown(id, performance.now()); }
  await sleep(900);
  const live = await page.evaluate(() => [...document.querySelectorAll("iframe[data-item]")].map((f) => f.src.match(/\/apps\/([^/]+)\//)?.[1]));
  // Views marked `keepAlive: true` in their manifest (Terminal, Agent) are never discarded, so they don't count.
  const pinned = new Set();
  for (const [, id] of APPS) {
    const m = (await api("GET", `/api/v1/apps/${id}`)).body?.manifest ?? (await api("GET", "/api/v1/apps")).body?.find?.((a) => a.id === id)?.manifest;
    if (m?.views?.some((v) => v.keepAlive)) pinned.add(id);
  }
  const counted = live.filter((id) => !pinned.has(id));
  result.keepAlive1 = { iframes: live.length, counted: counted.length, pinned: [...pinned] };
  check(counted.length <= 2, "keepAlive = 1: the visible frame plus at most one hidden frame stay (keepAlive views aside)", { live, pinned: [...pinned] });
  navs.clear(); counting = true;
  const t0 = performance.now(); await clickApp("Notes"); const back = await waitShown("dev.mini.notes", t0);
  counting = false;
  check(Number.isFinite(back) && (navs.get("dev.mini.notes") ?? 0) === 1, "a discarded view loads again when it comes back", { ms: back, navs: Object.fromEntries(navs) });
  result.keepAlive1.reopenMs = Math.round(back);
  await api("PUT", "/api/v1/settings", cur);

  // The Editor asks for a folder it has no `host.fs` grant for on a fresh profile (403): the app's business, not the frames'.
  const only403Fs = failed.filter((f) => f.startsWith("403 ")).every((f) => f.includes("/api/v1/cap/host.fs/"));
  const real = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED|net::ERR_/.test(e) && !(only403Fs && /status of 403/.test(e)));
  check(real.length === 0, "no console errors", { errors: [...new Set(real)].slice(0, 5), failed: [...new Set(failed)].slice(0, 8) });

  console.log(JSON.stringify(result, null, 2));
  writeFileSync(OUT, JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  host.kill();
  if (process.env.KEEP !== "1") rmSync(tmp, { recursive: true, force: true });
}
if (MEASURE_ONLY) process.exit(0);
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
