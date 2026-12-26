// Many watched pages at once: the Browser's own watcher (apps/browser/src/watch), a real host and a real engine, on pages served here.
// It says what one round of checks costs the computer: processor, memory, data and time, and what is left of it afterwards.
//
//   WATCHES=30 node tools/performance/browser-watches.mjs          Chromium; set-up as in README.md
//   ENGINE=built-in xvfb-run -a node tools/performance/browser-watches.mjs   the real window's own engine
//
// Two things stand between the watcher and the host. The watcher looks at public sites only, so w<n>.watch.example is led to this
// script's own server; and its schedule is not set in the host, because this script wakes it and nothing else may at the same time.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sleep, startHost } from "./browser-frame-lib.mjs";
import { sample } from "./browser-resources.mjs";

const WATCHES = Number(process.env.WATCHES ?? 30);
const BUILT_IN = process.env.ENGINE === "built-in";
const REPO = resolve(import.meta.dirname, "../..");

// ---- the pages: two of three can be read as they are, the third is an app that draws itself with a script
let served = 0, sold = true;
const prose = "The hall is open every evening this week, and the desk by the door is there until late. ".repeat(20);
const text = () => `<h1>Tickets</h1><p>${prose}</p><p>${sold ? "Sold out" : "Book now"}</p>`;
const app = () => `<!doctype html><title>Tickets</title><div id=root></div><noscript>You need to enable JavaScript to run this app.</noscript><script>
window.keep=Array.from({length:20},(_,i)=>new Uint8Array(1e6).fill(i+1));setInterval(()=>keep[0][0]++,100);
setTimeout(()=>{root.innerHTML=${JSON.stringify(text())}+'<ul>'+'<li>a row of the list</li>'.repeat(3000)+'</ul>'},300)</script>`;
const web = createServer((q, r) => {
  const body = q.url === "/app" ? app() : `<!doctype html><title>Tickets</title>${text()}`;
  served += Buffer.byteLength(body);
  r.setHeader("content-type", "text/html; charset=utf-8");
  r.end(body);
});
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
const port = web.address().port;
const inward = (url) => url.replace(/^https:\/\/(w\d+)\.watch\.example\//, `http://$1.localhost:${port}/`);
const outward = (value) => JSON.parse(JSON.stringify(value ?? null).replace(new RegExp(`http://(w\\d+)\\.localhost:${port}/`, "g"), "https://$1.watch.example/"));

const tmp = mkdtempSync(join(tmpdir(), "mini-watches-"));
const report = { engine: BUILT_IN ? "built-in" : "chromium", watches: WATCHES, platform: process.platform };
let host;
try {
  const vite = createRequire(createRequire(join(REPO, "package.json")).resolve("vite/package.json"));
  const file = join(tmp, "watch.mjs");
  await vite("esbuild").build({ entryPoints: [join(REPO, "apps/browser/src/watch/worker.ts")], bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], outfile: file, logLevel: "error" });
  const { watchActions } = await import(file);

  host = await startHost({ desktop: BUILT_IN });
  const instance = "mini-page-watch";
  const token = (await host.api("POST", "/api/v1/apps/dev.mini.browser/token", { instance })).body?.token;
  assert.ok(token, "Browser token required");
  let open = 0, most = 0, opened = 0, peak = 0, every = 0, notices = 0;
  const take = () => sample(host.host.pid, host.tmp);
  const cpu = (a) => a.hostCpuS + a.engineCpuS;
  const memory = (a) => a.treePssMiB ?? a.hostRssMB + a.engineRssMB;
  const plain = async (url) => { const r = await fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`), body = await r.text(); return { status: r.status, url, headers: { "content-type": r.headers.get("content-type") }, body, size: body.length }; };
  const cap = async (capability, op, args = {}) => {
    if (capability === "schedule") { if (op === "set") every = Number.parseInt(args.every, 10); return op === "list" ? { schedules: [] } : {}; }
    if (capability === "notify") { if (op === "toast") notices++; return op === "dnd" ? { on: false } : { ok: true }; }
    if (capability === "net.fetch") return plain(args.url);
    if (op === "close") peak = Math.max(peak, memory(take()));
    const r = await host.api("POST", `/api/v1/cap/${capability}/${op}`, args.url ? { ...args, url: inward(args.url) } : args, token);
    if (r.status !== 200) throw Object.assign(new Error(r.body?.error?.message), r.body?.error);
    if (op === "create") { opened++; most = Math.max(most, ++open); }
    if (op === "close") open--;
    return outward(r.body);
  };
  const ctx = { cap, actor: { kind: "app", appId: "dev.mini.browser" }, invoke: async () => ({}), log: console.log };
  report.conditions = await cap("host.webview", "conditions");
  assert.equal(typeof report.conditions.paused, "boolean", "the host says how the computer is doing");

  for (let i = 0; i < WATCHES; i++) await watchActions["browser.watch.create.v1"]({ url: `https://w${i}.watch.example/${i % 3 === 2 ? "app" : "page"}`, ask: "when it says “Book now”", tell: "notice", check: false }, { ...ctx, actor: { kind: "user" } });
  await sleep(5000);
  const idle = take(), idleAt = performance.now();
  await sleep(5000);
  const before = take(), idleCpu = (cpu(before) - cpu(idle)) / ((performance.now() - idleAt) / 1000);

  // One round: the watcher is woken again and again until nothing that was due is left. On the clock it would be woken every 5 minutes.
  const goes = [], at = performance.now(), from = served;
  for (let waiting = 1; waiting > 0;) {
    const t = performance.now(), r = await watchActions["browser.watch.tick.v1"]({}, ctx);
    goes.push({ checked: r.checked, seconds: +((performance.now() - t) / 1000).toFixed(1) });
    waiting = r.waiting;
    assert.ok(r.checked > 0, "every go gets somewhere");
    assert.equal(every, waiting ? 5 : 15, "while something waits, the watcher comes back sooner");
  }
  const seconds = (performance.now() - at) / 1000, end = take();
  report.round = {
    seconds: +seconds.toFixed(1), goes, openedPages: opened, openAtOnce: most, cpuSeconds: +(cpu(end) - cpu(before) - idleCpu * seconds).toFixed(2),
    kB: Math.round((served - from) / 1000), idleMemoryMiB: memory(before), peakMemoryMiB: peak - memory(before),
  };
  report.round.cpuSecondsEach = +(report.round.cpuSeconds / WATCHES).toFixed(3);
  // Longer than the engine keeps a private Chromium with nothing in it.
  await sleep(65_000);
  report.leftMemoryMiB = memory(take()) - memory(before);

  const watches = (await watchActions["browser.watch.list.v1"]({}, ctx)).watches;
  assert.equal(watches.length, WATCHES);
  assert.deepEqual(watches.filter((w) => w.problem || w.met !== false).map((w) => w.url), [], "every page was read, and none says it yet");
  assert.equal(notices, 0);
  assert.equal(most, opened ? 1 : 0, "one page at a time");
  assert.equal((await cap("host.webview", "list")).webviews.length, 0, "no page is left open");
  // And they do tell: one page of each kind, looked at again after it changed.
  sold = false;
  for (const w of [watches.find((x) => x.url.endsWith("/page")), watches.find((x) => x.url.endsWith("/app"))]) {
    const r = await watchActions["browser.watch.check.v1"]({ id: w.id }, { ...ctx, actor: { kind: "user" } });
    assert.equal(r.check.result, "match", JSON.stringify(r.check));
  }
  assert.ok(notices >= 1, "and the person is told"); // the second may wait to share a notice
} catch (e) {
  report.error = String(e);
  throw e;
} finally {
  console.log(JSON.stringify(report, null, 1));
  writeFileSync(process.env.OUT ?? join(tmpdir(), "mini-browser-watches.json"), JSON.stringify(report, null, 2));
  web.closeAllConnections(); web.close();
  rmSync(tmp, { recursive: true, force: true });
  await host?.stop();
}
