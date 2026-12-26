#!/usr/bin/env node
// How long a website's API takes to answer, beside a new browser that opens the page for each call (docs/design/website-apis.md, "How fast").
// Both in WebKitGTK, against the made-up shop with every answer 40 ms away: node tools/perf/website-apis/speed.mjs
// The new browser is already signed in when its time starts, which favours it. Neither is Pomerado: that is not run here.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pages } from "./webkit.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "../../.."), app = join(root, "apps/browser/src/siteApi");
const req = createRequire(join(root, "ui/kit/package.json")), { build } = createRequire(req.resolve("vite/package.json"))("esbuild");
const out = await build({ entryPoints: [join(app, "core/pageScript.ts")], bundle: true, write: false, format: "esm", logLevel: "error" });
const { runner } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`), { shop } = await import(join(app, "shop.fixture.mjs"));
const s = shop(), site = await s.listen(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), median = (xs) => Math.round([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]);
const until = async (p, js) => { while (!(await p.eval(js))) await wait(4); };
const signIn = async (p) => { await p.open(`${site}/signin`); await p.eval(`(document.querySelector("[name=user]").value="ada",document.querySelector("form").submit(),true)`); await until(p, `location.pathname==="/account"&&/1041/.test(document.getElementById("orders").textContent)`); };
const send = { method: "GET", origin: site, path: ["api", "v1", "orders"], query: [["page", "1"]], headers: [], cookies: "same-origin" };
const call = async (p) => { const key = `__s${Math.random().toString(36).slice(2)}`; await p.eval(runner.run(key, { origin: site, page: `${site}/account`, send, at: {}, before: [], input: {}, ms: 8000, max: 1_500_000 })); for (;;) { const r = await p.eval(runner.result(key)); if (r.done || r.gone || r.moved) { if (r.status !== 200) throw new Error(JSON.stringify(r)); return; } await wait(4); } };
const timed = async (f) => { const n = s.log.length, at = performance.now(); await f(); return [performance.now() - at, s.log.length - n]; };
s.wait = 40;
const all = { "a new browser each time": [], "with its start": [], "Mini, first call": [], "Mini, next call": [] }, asked = {};
const put = (name, [ms, n], more = 0) => { all[name].push(ms + more); asked[name] = n; };
for (let i = 0; i < 5; i++) {
  const from = performance.now(), b = await pages({ display: `:${170 + i}` });
  try {
    await b.page("start").eval("1"); const start = performance.now() - from - 700; // the screen's own wait
    await signIn(b.page("in"));
    const opened = await timed(async () => { const p = b.page("read"); await p.open(`${site}/account`); await until(p, `/1041/.test(document.getElementById("orders").textContent)`); });
    put("a new browser each time", opened); put("with its start", opened, start);
    const light = b.page("light");
    put("Mini, first call", await timed(async () => { await light.open(`${site}/robots.txt`); await call(light); }));
    for (let j = 0; j < 4; j++) put("Mini, next call", await timed(() => call(light)));
  } finally { b.close(); }
}
await s.close();
console.log(JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { ms: median(v), ...(asked[k] ? { requests: asked[k] } : {}) }])), null, 2));
