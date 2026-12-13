// SPIKE ONLY. Runs the scripted session (session.mjs) over the BUILT transport instead of a prototype, and writes
// the measurements in run.mjs's JSON shape so summarize.mjs can put them beside the spike's columns.
//
//   node tools/spike/client-transport/real.mjs --binary PATH --client PATH --link home|poor [--out FILE]
//        [--packages-dir DIR] [--idle-ms N] [--cloudflared PATH] [--headed]
//
// Chrome ─ loopback ─▶ the client's endpoint (env_window: the real environments Manager, link client and endpoint)
//        ─ the link (one multiplexed, compressed WebSocket) ─▶ a real Cloudflare quick tunnel ─▶ cloudflared
//        ─ link.mjs (the simulated link: shaping and byte counts) ─▶ the server's Relay gateway (`mini serve`).
//
// Differences from run.mjs, all forced by the client being a native program that trusts only public TLS roots:
// - The link crosses the real internet through Cloudflare, so times include that path on top of the shaping.
// - The simulated link sits between cloudflared and the gateway (plain HTTP/1.1 carrying the WebSocket), not in
//   front of the browser, so the counted bytes have no TLS records (the spike's include its local TLS edge's).
// - A real quick tunnel run here (not by the server) carries the traffic, so the simulated link can sit behind it.
//   The server's Relay runs with the stand-in connector announcing that tunnel's address as its public origin,
//   so pairing links, the gateway's Host guard and the headers the endpoint rewrites all name the real address.
// - Chrome plays the desktop window: it loads the endpoint with the endpoint's window token injected as
//   `window.__MINI__`, the way the desktop injects it.
import { spawn } from "node:child_process";
import { Resolver } from "node:dns/promises";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { freePort, startHost, until } from "./host.mjs";
import { LINKS, startLink } from "./link.mjs";
import { MODEL_ID, startMockModel } from "./mock-model.mjs";
import { runSession } from "./session.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const flag = (name) => process.argv.includes(`--${name}`);
const say = (m) => console.log(`[real ${new Date().toISOString().slice(11, 19)}] ${m}`);

const APPS = [
  { id: "dev.mini.notes", name: "Notes", ready: "body *" },
  { id: "dev.mini.files", name: "Files", ready: "body *" },
  { id: "dev.mini.terminal", name: "Terminal", ready: ".srow" },
  { id: "dev.mini.agent", name: "Agent", ready: "#ag-input" },
];

const binary = resolve(arg("binary", "target/release/mini"));
const client = resolve(arg("client", "target/release/examples/env_window"));
const cloudflared = arg("cloudflared", "/opt/homebrew/bin/cloudflared");
const packagesDir = resolve(arg("packages-dir", "packages/.local"));
const linkName = arg("link", "home");
const idleMs = Number(arg("idle-ms", "30000"));
const out = arg("out", null);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
for (const f of [binary, client, cloudflared]) if (!existsSync(f)) throw new Error(`not found: ${f}`);
if (!LINKS[linkName]) throw new Error(`unknown link: ${linkName}`);

/** A real quick tunnel to `port`. Resolves once its name answers (with anything, even an origin error). */
async function startTunnel(port) {
  let log = "";
  const proc = spawn(cloudflared, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (d) => { log += d; }); proc.stderr.on("data", (d) => { log += d; });
  const close = () => { proc.kill("SIGTERM"); };
  try {
    const url = await until("the quick tunnel's address", () => {
      if (proc.exitCode !== null) throw new Error(`cloudflared exited:\n${log.slice(-1500)}`);
      return log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    }, 60000, 200);
    await until("the tunnel to register", () => /Registered tunnel connection/.test(log), 60000, 200);
    // Ask a public resolver first, so the system resolver is never asked early and caches a miss.
    const dns = new Resolver(); dns.setServers(["1.1.1.1", "8.8.8.8"]);
    const host = new URL(url).hostname;
    await until("the tunnel's name to resolve", () => dns.resolve4(host).then((a) => a.length > 0, () => false), 120000, 2000);
    await until("the tunnel to answer", () => fetch(`${url}/`, { signal: AbortSignal.timeout(5000) }).then((r) => r.status < 520, () => false), 120000, 2000);
    return { url, close, log: () => log };
  } catch (e) { close(); throw e; }
}

/** The client: adds the environment from `pairLink` on a fresh profile and opens it. */
async function startClient(pairLink) {
  const workDir = mkdtempSync(join(tmpdir(), "mini-real-client-")), profile = join(workDir, "profile");
  let log = "";
  const proc = spawn(client, [profile, pairLink], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, RUST_LOG: process.env.RUST_LOG ?? "warn" } });
  proc.stdout.on("data", (d) => { log += d; }); proc.stderr.on("data", (d) => { log += d; });
  const opened = await until("the client to open the environment", () => {
    if (proc.exitCode !== null) throw new Error(`env_window exited:\n${log.slice(-1500)}`);
    const line = log.split("\n").find((l) => l.startsWith("{"));
    return line && JSON.parse(line);
  }, 60000, 100);
  const exited = new Promise((ok) => proc.once("exit", ok));
  const close = async () => {
    proc.stdin.end();
    await Promise.race([exited, new Promise((ok) => setTimeout(ok, 5000))]);
    if (proc.exitCode === null) proc.kill("SIGKILL");
    rmSync(workDir, { recursive: true, force: true });
  };
  return { ...opened, log: () => log, close };
}

const stops = [];
const result = { meta: { transport: "built", link: linkName, linkShape: LINKS[linkName], idleMs, startedAt: new Date().toISOString(), node: process.version, path: "client endpoint -> link -> Cloudflare quick tunnel -> simulated link -> Relay gateway" } };
let failed = false;
try {
  const model = await startMockModel(); stops.push(() => model.close());
  // Outside in: the gateway's port is chosen first so the link and the tunnel can be put in front of it.
  const gatewayPort = await freePort();
  const link = await startLink({ target: { port: gatewayPort }, ...LINKS[linkName] }); stops.push(() => link.close());
  const tunnel = await startTunnel(link.port); stops.push(() => tunnel.close());
  const server = await startHost({ binary, packagesDir, apps: APPS.map((a) => a.id), publicUrl: tunnel.url }); stops.push(() => server.stop());
  await server.owner("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: [MODEL_ID], default: true });
  await server.startRelay(gatewayPort);
  say(`server ${server.local}, gateway ${gatewayPort}, link ${link.port}, tunnel up`);
  // An environment is a remembered device: a pairing that is not remembered is refused by `add`.
  const { json: pair } = await server.owner("POST", "/api/v1/relay/pair", { scope: "full", remember: true });
  const pairLink = pair.url;
  const before = link.stats();
  const env = await startClient(pairLink); stops.push(() => env.close());
  const pairing = link.stats();
  result.pairing = { upBytes: pairing.up - before.up, downBytes: pairing.down - before.down, newConns: pairing.conns - before.conns };
  say(`client endpoint ${env.url}`);

  const browser = await chromium.launch({ executablePath: CHROME, headless: !flag("headed"), args: ["--no-sandbox", "--no-proxy-server", "--disable-gpu"] }); stops.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // What the desktop injects into a remote window: the endpoint's address and its window token.
  await context.addInitScript(({ token, hostUrl }) => { if (window.top === window.self) window.__MINI__ = Object.freeze({ token, hostUrl }); }, { token: env.token, hostUrl: env.url });
  const page = await context.newPage();
  const problems = [];
  const t0 = Date.now(), life = (what) => { problems.push(`${what} at +${Date.now() - t0} ms`); say(`${what} at +${Date.now() - t0} ms`); };
  page.on("close", () => life("page closed")); page.on("crash", () => life("page crashed"));
  browser.on("disconnected", () => life("browser disconnected"));
  context.on("page", (p) => life(`new page ${p.url().slice(0, 80)}`));
  page.on("dialog", (d) => life(`dialog ${d.type()} ${d.message().slice(0, 80)}`));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) life(`navigated to ${new URL(f.url()).pathname.slice(0, 60)}`); });
  // App icons are plain <img> loads with no token; the endpoint answers them 401 (counted, not listed).
  let iconRefusals = 0;
  page.on("response", (r) => { if (r.status() === 401 && /\/icon$/.test(new URL(r.url()).pathname)) { iconRefusals++; return; } if (r.status() >= 400) problems.push(`http ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.slice(0, 80)} at +${Date.now() - t0} ms`); });
  page.on("websocket", (ws) => {
    const p = new URL(ws.url()).pathname.slice(0, 60);
    problems.push(`ws open ${p} at +${Date.now() - t0} ms`);
    ws.on("close", () => problems.push(`ws close ${p} at +${Date.now() - t0} ms`));
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${String(e.message).slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(`console: ${m.text().slice(0, 200)}`); });
  page.on("requestfailed", (r) => problems.push(`requestfailed: ${r.method()} ${new URL(r.url()).pathname.slice(0, 80)} ${r.failure()?.errorText ?? ""}`));

  const enter = async (p) => { await p.goto(env.url, { waitUntil: "load", timeout: 60000 }); };
  Object.assign(result, await runSession({ page, enter, link, apps: APPS, idleMs, say, onFail: (name) => page.screenshot({ path: `${out ?? "/tmp/mini-real"}.${name.replace(/[^a-z0-9]+/gi, "-")}.png` }) }));
  result.model = model.calls.map((c) => ({ firstChunkAfterMs: c.firstChunkAt && c.firstChunkAt - c.at, doneAfterMs: c.doneAt && c.doneAt - c.at }));
  result.problems = problems.slice(0, 60);
  result.iconRefusals = iconRefusals;
  result.clientLog = env.log().split("\n").filter((l) => l && !l.startsWith("{")).slice(-15);
  if (result.errors.length) failed = true;
} catch (e) {
  failed = true; result.fatal = String(e?.stack ?? e).slice(0, 1500); say(`FATAL ${result.fatal}`);
} finally {
  for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(() => {});
}
if (out) { mkdirSync(dirname(resolve(out)), { recursive: true }); writeFileSync(resolve(out), JSON.stringify(result, null, 2)); say(`wrote ${out}`); }
else console.log(JSON.stringify(result, null, 2));
process.exit(failed ? 1 : 0);
