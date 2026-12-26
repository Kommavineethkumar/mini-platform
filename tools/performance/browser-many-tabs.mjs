// CHROME=… PACKAGES="$PWD/packages/.local" MINI_E2E_BINARY=… TABS=500 node tools/performance/browser-many-tabs.mjs
// What a list of many tabs costs, on the real host and shell: opening the Browser with it, switching, opening and closing one, a new
// title in the background, searching, and what is left while nothing happens. Beside the time to the screen it says the processor time
// of the host and the shell's browser together, and the bytes that went over the wire, because most of the work comes after the screen
// is right. The tabs sleep (their pages are not loaded), with a site icon each and 40 previews, as a real list has. Set-up: README.md.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { startRealHost } from "../e2e/lib.mjs";
import { CHROME, stats } from "./browser-frame-lib.mjs";
import { statCpuSecs } from "./browser-resources.mjs";

const appId = "dev.mini.browser";
const count = Number(process.env.TABS ?? 500), rate = Number(process.env.CPU_RATE ?? 1), rounds = Number(process.env.ROUNDS ?? 8);
const idleMs = Number(process.env.IDLE_MS ?? 8000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every process under `root`, from /proc (Linux only). */
function tree(root) {
  const kids = new Map(), stat = new Map();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const s = readFileSync(`/proc/${name}/stat`, "utf8"), pid = Number(name), parent = Number(s.slice(s.lastIndexOf(")") + 2).split(" ")[1]);
      stat.set(pid, s);
      kids.set(parent, [...(kids.get(parent) ?? []), pid]);
    } catch { /* it ended meanwhile */ }
  }
  const out = [], next = [root];
  while (next.length) { const pid = next.pop(); if (stat.has(pid)) out.push([pid, stat.get(pid)]); next.push(...(kids.get(pid) ?? [])); }
  return out;
}
const cpuMs = (root) => 1000 * tree(root).reduce((sum, [, s]) => sum + statCpuSecs(s), 0);
const pssMb = (root) => Math.round(tree(root).reduce((sum, [pid]) => {
  try { return sum + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0); } catch { return sum; }
}, 0) / 1024);

const site = createServer((_req, res) => { res.setHeader("Content-Type", "text/html"); res.end("<!doctype html><title>Front</title><h1>Local</h1>"); });
const dir = mkdtempSync(join(tmpdir(), "mini-many-tabs-"));
let host, browser;
try {
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  host = await startRealHost(resolve(process.env.MINI_E2E_BINARY ?? "target/release/mini"), process.env.PACKAGES);
  await host.install(appId);
  const post = async (path, body, token = host.shellToken) => {
    const r = await fetch(`${host.url}/api/v1/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    assert.ok(r.ok, `${path} returned ${r.status}`);
    return r.json();
  };
  const { token } = await post(`apps/${appId}/token`, {});
  const now = Date.now(), here = `http://127.0.0.1:${site.address().port}`;
  const local = (i) => i < 6 || i === count - 1; // the rows that are pressed have a page to load
  const groups = Array.from({ length: 6 }, (_, i) => ({ id: `g${i}`, name: `Group ${i}`, color: "#3b82f6", collapsed: false }));
  const tabs = Array.from({ length: count }, (_, i) => ({
    id: `f${i}`, title: `Fixture ${i} about something`, url: local(i) ? `${here}/${i}` : `https://site${i % 120}.example/page/${i}`,
    lastActive: now - (count - i) * 1000, openedAt: now - (count - i) * 5000, private: false, agent: false, pinned: false, sleeping: i < count - 1,
    group: i > 20 && i % 4 === 0 ? groups[i % 6].id : null,
  }));
  const list = { tabs, groups, activeId: tabs.at(-1).id, rev: 1 };
  const set = (key, value) => post("cap/storage.kv/set", { key, value }, token);
  await set("browser.tabs", list);
  await set("browser.icons", Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`site${i}.example`, `data:image/png;base64,${Buffer.alloc(1500, i).toString("base64")}`])));
  await set("browser.thumbs", Object.fromEntries(tabs.slice(-41, -1).map((t, i) => [t.id, `data:image/jpeg;base64,${Buffer.alloc(9000, i).toString("base64")}`])));

  // Playwright does not say its process, so the browser is found by the profile's folder.
  const context = await chromium.launchPersistentContext(dir, { executablePath: CHROME, viewport: { width: 1280, height: 800 } });
  browser = context;
  const browserPid = tree(process.pid).map(([pid]) => pid).find((pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(dir); } catch { return false; } });
  const hostPid = host.pid ?? tree(process.pid).map(([pid]) => pid).find((pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("serve\0--dev"); } catch { return false; } });
  assert.ok(browserPid && hostPid);
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate });
  let bytes = 0;
  page.on("requestfinished", async (r) => {
    if (!/shell\.sidebar|\/api\/v1\/sidebar/.test(r.url())) return;
    bytes += r.postDataBuffer()?.length ?? 0;
    try { bytes += (await r.sizes()).responseBodySize; } catch { /* the page went */ }
  });
  const cpu = () => cpuMs(browserPid) + cpuMs(hostPid);
  const row = '.sb-item[data-kind="tab"]';
  const shown = (n) => page.waitForFunction(([row, n]) => document.querySelectorAll(row).length === n, [row, n], { polling: "raf", timeout: 30_000 });
  const report = { tabs: count, rate };
  /** `act` until it resolves is the time to the screen; the processor and the wire are counted until it has settled. */
  const measure = async (name, act, { times = rounds, settle = 700 } = {}) => {
    const ms = [], work = [], kb = [];
    for (let i = 0; i < times; i++) {
      const c = cpu(), b = bytes, t = performance.now();
      const inPage = await act(i);
      ms.push(typeof inPage === "number" ? inPage : performance.now() - t);
      await sleep(settle);
      work.push(cpu() - c); kb.push((bytes - b) / 1024);
    }
    const mid = (a) => Math.round(stats(a).p50 * 10) / 10;
    report[name] = { ms: mid(ms), worstMs: Math.round(Math.max(...ms)), cpuMs: mid(work), kB: mid(kb) };
  };

  await page.goto(host.url);
  await page.locator("aside.sidebar").waitFor();
  await sleep(1500);
  await measure("open the Browser", async () => { await post("views/open", { appId, viewId: "main", slot: "full-page" }); await page.locator(`${row}.sel`).waitFor(); await shown(count); }, { times: 1, settle: 3000 });
  assert.equal(await page.locator(row).count(), count);

  /** Press inside the page and wait there frame by frame, so that the test's own messages are not in the time. */
  const press = (what, i) => page.evaluate(async ([row, what, i]) => {
    const rows = () => document.querySelectorAll(row), before = rows().length, at = rows()[i], id = at.dataset.entry, t = performance.now();
    at.querySelector(what === "close" ? 'button[aria-label^="Close "]' : ".sb-r").click();
    do { await new Promise((r) => requestAnimationFrame(r)); if (performance.now() - t > 5000) throw new Error(`${what} timed out`); }
    while (what === "close" ? rows().length >= before : document.querySelector(`${row}.sel`)?.dataset.entry !== id);
    return performance.now() - t;
  }, [row, what, i]);
  const drawn = await page.locator(row).evaluateAll((rows) => rows.map((r) => r.dataset.entry));
  const first = drawn.findIndex((id) => id.endsWith("f0"));
  const spots = [0, 1, 2, 3, 4, 5].map((n) => drawn.findIndex((id) => id.endsWith(`f${n}`))).filter((n) => n >= 0);
  assert.ok(first >= 0 && spots.length === 6);
  await measure("switch, first time", (i) => press("switch", spots[i]), { times: 6 });
  await measure("switch", (i) => press("switch", spots[i % 6]));
  // A new title for a tab in the background, as another pane or window says it: that is how the row of a sleeping tab changes here.
  await measure("title in the background", async (i) => {
    const cur = (await post("cap/storage.kv/get", { key: "browser.tabs" }, token)).value;
    const title = `New title ${i}`;
    cur.tabs[Math.min(40, count - 3)].title = title; cur.rev += 1;
    await set("browser.tabs", cur);
    const t = performance.now();
    await page.locator(row).filter({ hasText: title }).waitFor();
    return performance.now() - t;
  });
  await measure("close near the top", () => press("close", 8), { times: Math.min(rounds, count - 15) });
  let n = await page.locator(row).count();
  // A link opened from the tab in front, as an agent or another app opens one: it comes to the front.
  await measure("open a tab", async (i) => {
    const t = performance.now();
    await post("actions/invoke", { action: "browser.open.v1", input: { url: `${here}/opened/${i}` } });
    await shown(Math.min(500, ++n));
    return performance.now() - t;
  }, { times: 5 });
  await page.locator(".th-tab-search").click();
  const search = page.getByRole("searchbox", { name: "Search tabs" });
  await measure("search, each key", async (i) => {
    const text = "Fixture 7".slice(0, 1 + i), t = performance.now();
    await search.fill(text);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return performance.now() - t;
  }, { times: 9, settle: 100 });
  await search.press("Escape");
  await sleep(3000);
  const c = cpu(), hostCpu = cpuMs(hostPid), t = performance.now();
  await sleep(idleMs);
  const secs = (performance.now() - t) / 1000;
  report.idle = { cpuMsPerSecond: Math.round((cpu() - c) / secs * 10) / 10, hostMsPerSecond: Math.round((cpuMs(hostPid) - hostCpu) / secs * 10) / 10, memoryMb: pssMb(browserPid), hostMb: pssMb(hostPid) };
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(report, null, 1));
  for (const [k, v] of Object.entries(report)) console.log(k.padEnd(26), JSON.stringify(v));
} finally {
  site.close();
  await Promise.all([browser?.close(), host?.close()]);
  rmSync(dir, { recursive: true, force: true });
}
