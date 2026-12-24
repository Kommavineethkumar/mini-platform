// What a page loaded in the background costs on the real host and its engine: memory, processor and requests while it is kept open, right after it
// is closed and half a minute later, and for several kept open together. browser-watches.mjs measures the page watcher itself.
// ENGINE=built-in measures the real window's own engine instead (WebKitGTK here; run it under xvfb-run).
// Set-up is README.md's; it needs Node 22.18 or newer, which reads the .ts module as it is.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_LIMITS } from "../../apps/browser/src/core/backgroundLimits.ts";
import { sleep, startHost } from "./browser-frame-lib.mjs";
import { sample } from "./browser-resources.mjs";

const WINDOW = Number(process.env.WINDOW_MS ?? 6000);
const HELD = Number(process.env.HELD ?? 6);
const BUILT_IN = process.env.ENGINE === "built-in";

// ---- three pages, served here so that what they ask for can be counted
const words = "A plain page with a price and a paragraph a person might watch. ".repeat(12);
const picture = (() => { // a 1000 x 700 picture of noise, uncompressed, so it is as heavy to fetch as it is to draw
  const w = 1000, h = 700, b = Buffer.alloc(54 + w * h * 3, 0);
  b.write("BM"); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(w * h * 3, 34);
  for (let i = 54; i < b.length; i++) b[i] = (i * 2654435761) >>> 24;
  return b;
})();
const page = (title, body) => `<!doctype html><meta charset=utf-8><title>${title}</title><h1>${title}</h1><p id=price>24.00</p>${body}`;
const PAGES = {
  "/front": page("front", "<p>The page the person is looking at."),
  "/quiet": page("quiet", `<p>${words}</p>`.repeat(30)),
  // Never at rest: it draws every frame, changes ten times a second and asks its server every second.
  "/busy": page("busy", `<canvas id=c width=600 height=300></canvas><ul id=l></ul><script>
const x=c.getContext('2d');let n=0;(function f(t){x.fillStyle='hsl('+t/10%360+',70%,50%)';x.fillRect(0,0,600,300);requestAnimationFrame(f)})(0);
setInterval(()=>{const e=document.createElement('li');e.textContent='row '+n++;l.prepend(e);if(l.children.length>50)l.lastChild.remove()},100);
setInterval(()=>fetch('/tick').catch(()=>{}),1000)</script>`),
  // A big web app: 20,000 elements, 40 MB of its own data and two large pictures.
  "/heavy": page("heavy", `<img src=/p1><img src=/p2><div id=d></div><script>
d.innerHTML=Array.from({length:20000},(_,i)=>'<span>item '+i+' </span>').join('');
window.keep=Array.from({length:40},(_,i)=>new Uint8Array(1e6).fill(i+1))</script>`),
};
/** Chromium lets a closed page's process go after about 25 seconds, so "closed" is read later than that. */
const GONE = 32_000;
const KINDS = ["/quiet", "/busy", "/heavy"];
let asked = 0;
const web = createServer((q, r) => {
  const path = q.url.split("?")[0];
  const body = PAGES[path] ?? (path.startsWith("/p") ? picture : "ok");
  r.setHeader("content-type", PAGES[path] ? "text/html" : path.startsWith("/p") ? "image/bmp" : "text/plain");
  r.setHeader("cache-control", "no-store");
  asked++;
  r.end(body);
});
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
// Every background page is a site of its own, as watched pages are: pages of one site may share a process.
let sites = 0;
const url = (path, own = false) => `http://${own ? `w${++sites}.` : ""}localhost:${web.address().port}${path}`;

const report = { engine: BUILT_IN ? "built-in" : "chromium", windowMs: WINDOW, limits: BACKGROUND_LIMITS, pages: {}, platform: process.platform };
let host;
try {
  host = await startHost({ desktop: BUILT_IN });
  report.build = host.build;
  const instance = "background";
  const token = (await host.api("POST", "/api/v1/apps/dev.mini.browser/token", { instance })).body?.token;
  assert.ok(token, "Browser token required");
  const call = async (op, args) => {
    const r = await host.api("POST", `/api/v1/cap/host.webview/${op}`, { viewInstance: instance, ...args }, token);
    assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.body).slice(0, 300)}`);
    return r.body;
  };
  const open = async (path, visible = false, more = {}) => (await call("create", { url: url(path, !visible), visible, bounds: { x: 0, y: 0, w: 1280, h: 800 }, ...more })).id;
  const text = async (id) => (await call("eval", { id, script: "document.readyState==='complete'&&location.protocol!=='about:'?document.getElementById('price')?.textContent:null" })).result;
  const loaded = async (id) => { for (let i = 0; i < 300; i++) { const t = await text(id).catch(() => null); if (t) return t; /* no answer while the first document gives way */ await sleep(100); } throw new Error("page did not load"); };
  const take = () => sample(host.host.pid, host.tmp);
  const cpu = (a) => a.hostCpuS + a.engineCpuS;
  const memory = (a) => a.treePssMiB ?? a.hostRssMB + a.engineRssMB;
  report.memoryIs = take().treePssMiB == null ? "RSS, shared pages counted more than once" : "PSS";
  /** What everything costs over WINDOW while nothing is asked of it. */
  const watch = async () => {
    const a = take(), from = asked, at = performance.now();
    await sleep(WINDOW);
    const b = take(), s = (performance.now() - at) / 1000;
    return { memoryMiB: memory(b), cpuPct: +(100 * (cpu(b) - cpu(a)) / s).toFixed(1), requestsPerMin: Math.round((asked - from) / s * 60), procs: b.engineProcs };
  };
  const less = (a, b) => ({ memoryMiB: a.memoryMiB - b.memoryMiB, cpuPct: +(a.cpuPct - b.cpuPct).toFixed(1), requestsPerMin: a.requestsPerMin - b.requestsPerMin, procs: a.procs - b.procs });
  const say = (what, v) => console.log(what.padEnd(28), JSON.stringify(v));

  // The first page also starts Chromium itself; the person's own page stays in front all along.
  await loaded(await open("/front", true));
  // Warm-up: the first background page makes Chromium start helpers that stay for its lifetime.
  const first = await open("/quiet"); await loaded(first); await call("close", { id: first });
  await sleep(GONE);
  const rest = await watch();
  report.rest = rest;
  say("one page in front", rest);

  for (const path of KINDS) {
    const id = await open(path);
    await loaded(id); await sleep(BACKGROUND_LIMITS.settleMs);
    const kept = less(await watch(), rest);
    await call("close", { id });
    await sleep(4000);
    const justClosed = less(await watch(), rest);
    await sleep(GONE - WINDOW);
    const after = less(await watch(), rest);
    report.pages[path.slice(1)] = { kept, justClosed, after };
    for (const [when, v] of Object.entries({ "kept open": kept, "just closed": justClosed, "half a minute later": after })) say(`${path.slice(1)}, ${when}`, v);
  }

  const ids = [];
  for (let i = 0; i < HELD; i++) { const id = await open(KINDS[i % 3]); ids.push(id); await loaded(id); }
  await sleep(BACKGROUND_LIMITS.settleMs);
  report.held = { count: HELD, ...less(await watch(), rest) };
  say(`${HELD} kept open`, report.held);
  for (const id of ids) await call("close", { id });
  await sleep(GONE);
  assert.equal((await call("list", {})).webviews.length, 1, "only the person's page is left open");
} catch (e) {
  report.error = String(e);
  throw e;
} finally {
  web.closeAllConnections(); web.close();
  const out = process.env.OUT ?? join(tmpdir(), "mini-browser-background.json");
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(out);
  await host?.stop();
}
