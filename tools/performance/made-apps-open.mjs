// Several apps made in Builder, open side by side: what they cost together, in Mini's real shell with a real team.
//
//   pnpm build && cargo build --release -p mini --no-default-features
//   CHROME=/path/to/chromium MINI_E2E_BINARY=$PWD/target/release/mini node tools/performance/made-apps-open.mjs
//   APPS=desk,stock,orders  which ready-made apps of Builder (twelve when left out)     ROWS=500     records in each, shared with the team
//   IDLE_MS=10000           how long nothing is touched                                 OUT=file     every number, as JSON
//   PROFILE=dir             a CPU profile of the shell and of the apps' process for each part
//
// Two people in one workspace, Asha and Ben, each with their own Mini, over one Portal; the apps are added to both and their records
// shared. Asha's window is the one that is measured: she opens every app, one after another, so the last is on screen and the ones
// before it wait out of sight, as Mini keeps them. Then: nothing is touched; Ben changes records in the app on her screen, and in one
// that is out of sight; her own Agent does the same two; she goes from app to app. Processor time is what the kernel says each process
// used (Linux only), memory is PSS, which counts a shared page once. "stuck" is how long the window could not answer.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { madePackages } from "../team-live.mjs";
import { loadTs } from "../team-window.mjs";

const IDS = (process.env.APPS ?? "desk,equipment,tracker,customers,hours,feedback,leave,hiring,goals,contracts,orders,stock").split(",");
const ROWS = Number(process.env.ROWS ?? 500), IDLE = Number(process.env.IDLE_MS ?? 10_000), CHANGES = Number(process.env.CHANGES ?? 20), OUT = process.env.OUT, PROFILE = process.env.PROFILE;
process.env.MINI_E2E_BINARY ??= resolve("target/release/mini");
if (process.platform !== "linux") throw new Error("This reads /proc: Linux only.");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), round = (n, d = 0) => Number(n.toFixed(d));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

/** Every process under `root`: what it is, the processor time it has used (ms) and its memory (MB). */
function tree(root) {
  const kids = new Map(), all = [];
  for (const d of readdirSync("/proc")) if (/^\d+$/.test(d)) try { const s = readFileSync(`/proc/${d}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" "); kids.set(Number(f[1]), [...(kids.get(Number(f[1])) ?? []), { pid: Number(d), cpu: (Number(f[11]) + Number(f[12])) * 10 }]); } catch { /* gone */ }
  const walk = (pid) => { for (const k of kids.get(pid) ?? []) { all.push(k); walk(k.pid); } };
  walk(root);
  return all.map(({ pid, cpu }) => {
    let cmd = "", mb = 0;
    try { cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " "); mb = Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0) / 1024; } catch { /* gone */ }
    return { pid, cpu, mb, cmd, kind: /--type=renderer/.test(cmd) ? "pages" : /--type=/.test(cmd) || /chrom/i.test(cmd.split(" ")[0]) ? "browser" : / serve /.test(cmd) ? "host" : / portal /.test(cmd) ? "portal" : "other" };
  });
}

const tmp = mkdtempSync(join(tmpdir(), "mini-made-open-"));
const { team, until } = await loadTs("tools/e2e/two-people.ts");
const made = await madePackages(IDS, tmp);
const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.notes"] });
const browsers = [];
const out = { asked: {}, apps: IDS.length, rows: ROWS };
try {
  const live = async (name) => {
    const p = t.of(name), browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
    browsers.push(browser);
    await p.call("PUT", "/settings", { onboarding: { done: true } });
    for (const m of made) {
      const r = await p.call("POST", "/apps/install", { source: { kind: "file", path: m.file } });
      if (r.status === "review") await p.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    }
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    const seen = { requests: 0, paths: [] }; page.on("request", (r) => { seen.requests++; const b = /storage\.kv/.test(r.url()) ? r.postData() ?? "" : ""; seen.paths.push(`${r.method()} ${new URL(r.url()).pathname} ${b.slice(0, process.env.KEYS ? 110 : 0)}`.replace(/_grant\/[^/]+/, "_grant/…").replace(/~?[0-9a-f]{24,}/g, "…")); });
    const sockets = new Set(); page.on("websocket", (w) => { sockets.add(w); w.on("close", () => sockets.delete(w)); });
    await page.goto(`${p.url}/?perf=1`);
    await page.locator("aside.sidebar").waitFor();
    page.setDefaultTimeout(8000);
    const frame = (id) => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${id}/`)).at(-1);
    const open = async (id, slot = "pane") => {
      const at = Date.now();
      await p.call("POST", "/views/open", { appId: id, viewId: "main", slot, ...(slot === "pane" ? { newInstance: false } : {}) });
      const f = await until(`${id} of ${name}`, async () => { const x = frame(id); return x && (await x.evaluate(() => document.querySelector("[data-mini-team-bar]")?.innerText.length > 5 && document.body.innerText.trim().length > 20).catch(() => false)) ? x : undefined; }, 15_000).catch(async (e) => { await page.screenshot({ path: join(tmpdir(), "made-apps-open.png") }); const x = frame(id); console.error(x ? await x.evaluate(() => ({ mini: typeof mini, table: typeof globalThis.mini?.table, bar: !!document.querySelector("[data-mini-team-bar]"), text: document.body.innerText.slice(0, 200) })).catch(String) : page.frames().map((f) => f.url()), errors); throw e; });
      return { f, ms: Date.now() - at };
    };
    return { ...p, page, errors, seen, sockets, open, frame, browser };
  };
  const [asha, ben] = [await live("Asha"), await live("Ben")];

  // Asha shares each app's records, a page's worth in each, and closes her window: what is measured starts from an app that is in use.
  const tables = {};
  for (const m of made) {
    const { f } = await asha.open(m.id, "full-page");
    tables[m.id] = await f.evaluate(() => { const all = JSON.parse(document.querySelector("[data-mini-tables]").textContent), table = Object.keys(all)[0]; return { table, spec: all[table] }; });
    const { table, spec } = tables[m.id], needs = Object.entries(spec.fields).filter(([k, v]) => String(v).includes("!") && k !== spec.title);
    const filled = Object.fromEntries(needs.map(([k, v]) => [k, /^number/.test(v) ? 1 : /^date/.test(v) ? new Date().toISOString().slice(0, 10) : /^choice/.test(v) ? v.split(":")[1].split("|")[0].trim() : "Something"]));
    await asha.action(`${m.id}.${table}.import.v1`, { records: Array.from({ length: ROWS }, (_, i) => ({ ...filled, [spec.title]: `Number ${i + 1}` })) });
    await f.locator("[data-mini-team-bar] button", { hasText: /^Share$/ }).first().click();
    await f.locator("[data-mini-team-bar] button", { hasText: /^Share (with|and|these)/ }).first().click();
    await until(`${m.name} shared`, () => f.evaluate(() => /Shared|can see/i.test(document.querySelector("[data-mini-team-bar]")?.innerText ?? "")), 20_000);
  }
  await asha.page.screenshot({ path: join(tmpdir(), "made-apps-shared.png") });
  await sleep(2000);
  const benOn = {};
  for (const m of made.slice(-2)) { const { f } = await ben.open(m.id); await f.locator("[data-mini-team-bar] button", { hasText: "Open the shared records" }).click(); await until("Ben's records", () => f.evaluate(() => /Shared with/.test(document.querySelector("[data-mini-team-bar]")?.innerText ?? "")), 20_000); benOn[m.id] = f; }
  await asha.page.goto("about:blank");
  await asha.page.goto(`${asha.url}/?perf=1`);
  await asha.page.locator("aside.sidebar").waitFor();
  await sleep(5000);

  const ashaHost = tree(process.pid).find((x) => x.kind === "host" && x.cmd.includes(asha.home))?.pid;
  const ashaBrowser = tree(process.pid).find((x) => x.kind === "browser" && !/--type=/.test(x.cmd))?.pid;
  const now = () => {
    const mine = tree(ashaBrowser).concat(tree(process.pid).filter((x) => x.pid === ashaBrowser)), host = tree(process.pid).find((x) => x.pid === ashaHost);
    const sum = (xs, k) => xs.reduce((n, x) => n + x[k], 0), pages = mine.filter((x) => x.kind === "pages");
    return { pagesCpu: sum(pages, "cpu"), browserCpu: sum(mine, "cpu") - sum(pages, "cpu"), hostCpu: host.cpu, pagesMb: round(sum(pages, "mb")), browserMb: round(sum(mine, "mb")), hostMb: round(host.mb), requests: asha.seen.requests, processes: pages.length };
  };
  /** What a part cost, over what the same time cost with nothing open. */
  const part = async (name, run) => {
    const cdp = PROFILE ? await asha.browser.newBrowserCDPSession() : null, at = now(), began = Date.now();
    let traced; if (cdp) { traced = []; cdp.on("Tracing.dataCollected", (e) => traced.push(...e.value)); await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-v8.cpu_profiler", "v8.execute", "toplevel"] } }); }
    await asha.page.evaluate(() => { globalThis.__stuck = []; globalThis.__watch ??= new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.__stuck.push(Math.round(e.duration)); }); globalThis.__watch.observe({ type: "longtask" }); });
    const from = asha.seen.paths.length, more = (await run()) ?? {}, end = now(), s = (Date.now() - began) / 1000;
    if (cdp) { const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r)); await cdp.send("Tracing.end"); await done; mkdirSync(PROFILE, { recursive: true }); writeFileSync(join(PROFILE, `${name}.json`), JSON.stringify({ traceEvents: traced })); }
    const asked = {}; for (const x of asha.seen.paths.slice(from)) asked[x] = (asked[x] ?? 0) + 1;
    out.asked[name] = Object.fromEntries(Object.entries(asked).sort((a, b) => b[1] - a[1]));
    // How long the window did not answer at a stretch: every app in it works on the one thread, so this is felt in all of them.
    const stuck = await asha.page.evaluate(() => globalThis.__stuck);
    out[name] = { seconds: round(s, 1), pagesCpuMs: end.pagesCpu - at.pagesCpu, browserCpuMs: end.browserCpu - at.browserCpu, hostCpuMs: end.hostCpu - at.hostCpu, requests: end.requests - at.requests, stuckMs: stuck.reduce((n, x) => n + x, 0), longestStuckMs: Math.max(0, ...stuck), ...more };
    console.log(name, JSON.stringify(out[name]));
  };
  const memory = async (name) => {
    // What is really in use: without this the number says when the browser last tidied up.
    const cdp = await asha.page.context().newCDPSession(asha.page); await cdp.send("HeapProfiler.collectGarbage"); await cdp.detach(); await sleep(1000);
    const n = now(); out[name] = { pagesMb: n.pagesMb, browserMb: n.browserMb, hostMb: n.hostMb, pageProcesses: n.processes, frames: asha.page.frames().length - 1, sockets: asha.sockets.size }; console.log(name, JSON.stringify(out[name])); };

  await memory("home");
  await part("idleHome", () => sleep(IDLE));
  await part("opening", async () => {
    const ms = [], req = [];
    for (const m of made) { const r = asha.seen.requests; const o = await asha.open(m.id); ms.push(o.ms); await sleep(1500); req.push(asha.seen.requests - r); }
    return { eachMs: ms, medianMs: median(ms), lastMs: ms.at(-1), eachRequests: req };
  });
  await sleep(4000);
  await memory("open");
  out.mounted = asha.page.frames().filter((f) => f.url().includes("local.live")).map((f) => f.url().match(/local\.live(\w+)/)[1]);
  await part("idle", () => sleep(IDLE));

  /** Changes to records of `id`, one every quarter of a second, as `who`: the way another app or the Agent asks for one, which the open page then makes. */
  const change = async (who, id, n) => {
    const { table, spec } = tables[id], got = await who.action(`${id}.${table}.list.v1`, { limit: 10 }), list = Object.values(got).find(Array.isArray);
    for (let i = 0; i < n; i++) { await who.action(`${id}.${table}.change-shared.v1`, { id: list[i % list.length].id, [spec.title]: `Changed ${i} ${Date.now()}` }); await sleep(250); }
    return `Changed ${n - 1} `;
  };
  // The last app opened is on screen. The one before it is kept ready behind it, out of sight.
  const [second, first] = made.slice(-2).map((m) => m.id);
  await part("teammateChangesOpenApp", async () => { await change(ben, first, CHANGES); await sleep(1500); });
  await part("teammateChangesHidden", async () => { await change(ben, second, CHANGES); await sleep(1500); });
  await part("ownChanges", async () => { await change(asha, first, CHANGES); await sleep(1500); });
  let last = "";
  await part("ownChangesHidden", async () => { last = await change(asha, second, CHANGES); });
  // What was held back is there the moment the app is looked at.
  const { f: back } = await asha.open(second), text = await back.evaluate(() => document.body.innerText);
  if (!text.includes(last)) throw new Error(`${second} came on screen without its last change.`);
  await sleep(1500);
  // Going round the apps that are open: what a person feels when they switch.
  await part("switching", async () => { const ms = []; for (const m of made.slice(-6)) { const o = await asha.open(m.id, "full-page"); ms.push(o.ms); await sleep(400); } return { eachMs: ms }; });
  await memory("end");
  if (process.env.SHOT) await asha.page.screenshot({ path: process.env.SHOT });
  if (asha.errors.length) { console.log("page errors", [...new Set(asha.errors)].slice(0, 5)); out.errors = asha.errors.length; }
  if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
} finally {
  await Promise.all(browsers.map((b) => b.close()));
  await t.end();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
