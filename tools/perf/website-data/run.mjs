#!/usr/bin/env node
// How long website data takes to read, beside opening the page (docs/design/website-data.md, "How fast"). About a minute, on Linux with
// WebKitGTK: node tools/perf/website-data/run.mjs [--release] (with it Mini is as fast as the one people install; the first build takes minutes)
//
// Both ask the same made-up site (site.mjs), 40 ms away. "a new browser" is a fresh engine for each read that loads the site's front page
// and then the page; "an open browser" loads only the page. Neither is Pomerado: that is not run here.
import { execFileSync, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../../.."), PORT = 18433, site = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, [join(here, "site.mjs"), String(PORT)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));
const env = { ...process.env, MINI_SPEED_SITE: site };
const count = async () => (await fetch(`${site}/count`, { headers: { connection: "close" } })).json();
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const screen = spawn("Xvfb", [":187", "-screen", "0", "1280x900x24"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 700));
const page = (how, times, path) => JSON.parse(execFileSync(process.env.PYTHON ?? "/usr/bin/python3", [join(here, "page.py"), site, how, String(times), path], { env: { ...env, DISPLAY: ":187" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").at(-1));
try {
  const out = {};
  for (const path of ["/today", "/live"]) {
    await count();
    const cold = [], whole = [];
    for (let i = 0; i < 5; i++) { const at = performance.now(); cold.push(...page("cold", 1, path)); whole.push(performance.now() - at); }
    const c = await count(), warm = page("warm", 6, path).slice(1), w = await count();
    out[path] = { "a new browser each time": Math.round(median(cold)), "with its start": Math.round(median(whole)), requests: c.n / 5, "an open browser": Math.round(median(warm)), "requests then": w.n / 6, kB: Math.round(w.bytes / 6 / 1024) };
  }
  await count();
  const said = execFileSync("cargo", ["test", ...(process.argv.includes("--release") ? ["--release", "--config", "profile.release.debug-assertions=true"] : []), "-p", "mini-host", "--test", "integration", "webdata::speed", "--", "--ignored", "--nocapture"], { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  out.mini = JSON.parse(/SPEED (.*)/.exec(said)[1]);
  out["mini's requests"] = await count();
  console.log(JSON.stringify(out, null, 2));
} finally { server.kill(); screen.kill(); }
