// SPIKE ONLY. Runs the scripted session over one transport prototype and one simulated link,
// and writes the measurements as JSON. Nothing leaves this machine.
//
//   node tools/spike/client-transport/run.mjs --binary PATH --transport direct|proxy --link lan|home|poor
//        [--packages-dir DIR] [--idle-ms N] [--out FILE] [--headed]
//
// direct: Chrome -> link -> TLS edge (stands in for Cloudflare) -> the server's Relay gateway
// proxy:  Chrome -> loopback proxy on the "client" -> link -> one multiplexed connection -> the server's Relay gateway
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright-core";
import { selfSigned, startEdge } from "./edge.mjs";
import { PUBLIC_HOST, startHost } from "./host.mjs";
import { startLink } from "./link.mjs";
import { MODEL_ID, startMockModel } from "./mock-model.mjs";
import { runSession } from "./session.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const flag = (name) => process.argv.includes(`--${name}`);
const say = (m) => console.log(`[spike ${new Date().toISOString().slice(11, 19)}] ${m}`);

export const LINKS = {
  lan: { rttMs: 5, mbit: 0, lossPct: 0 },
  home: { rttMs: 40, mbit: 20, lossPct: 0 },
  poor: { rttMs: 150, mbit: 2, lossPct: 1 },
};
const APPS = [
  { id: "dev.mini.notes", name: "Notes", ready: "body *" },
  { id: "dev.mini.files", name: "Files", ready: "body *" },
  { id: "dev.mini.terminal", name: "Terminal", ready: ".srow" },
  { id: "dev.mini.agent", name: "Agent", ready: "#ag-input" },
];

const binary = resolve(arg("binary", "target/release/mini"));
const packagesDir = resolve(arg("packages-dir", "packages"));
const transport = arg("transport", "direct");
const linkName = arg("link", "home");
const idleMs = Number(arg("idle-ms", "30000"));
const out = arg("out", null);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(binary)) throw new Error(`binary not found: ${binary}`);
if (!LINKS[linkName]) throw new Error(`unknown link: ${linkName}`);

const stops = [];
const result = { meta: { transport, link: linkName, linkShape: LINKS[linkName], idleMs, startedAt: new Date().toISOString(), node: process.version } };
let failed = false;
try {
  const model = await startMockModel(); stops.push(() => model.close());
  const server = await startHost({ binary, packagesDir, apps: APPS.map((a) => a.id) }); stops.push(() => server.stop());
  await server.owner("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: [MODEL_ID], default: true });
  const gatewayPort = await server.startRelay();
  say(`server host ${server.local}, relay gateway on ${gatewayPort}`);

  const tls = selfSigned(PUBLIC_HOST);
  let link, // --disable-gpu: without a real GPU the terminal uses its page renderer, whose text the session can read.
      chromeArgs = ["--no-sandbox", "--ignore-certificate-errors", "--no-proxy-server", "--disable-gpu"], rewrite = (url) => url, extra = () => ({});
  if (transport === "direct") {
    const edge = await startEdge({ target: { port: gatewayPort }, ...tls }); stops.push(() => edge.close());
    link = await startLink({ target: { port: edge.port }, ...LINKS[linkName] });
    chromeArgs.push(`--host-resolver-rules=MAP ${PUBLIC_HOST}:443 127.0.0.1:${link.port}`);
  } else if (transport === "proxy" || transport === "combo") {
    // combo = the proxy, with the shell's own files answered from this machine (same build on both sides).
    const { startMuxClient, startMuxServer } = await import("./mux.mjs");
    const far = await startMuxServer({ target: { port: gatewayPort }, ...tls }); stops.push(() => far.close());
    link = await startLink({ target: { port: far.port }, ...LINKS[linkName] });
    const shellLocal = transport === "combo"
      ? { local: { port: gatewayPort }, isLocal: (m, p) => (m === "GET" || m === "HEAD") && p.startsWith("/assets/") } : {};
    const near = await startMuxClient({ remote: { port: link.port }, ...tls, ...shellLocal }); stops.push(() => near.close());
    // The browser keeps the same public address as the direct case; only what crosses the link differs.
    chromeArgs.push(`--host-resolver-rules=MAP ${PUBLIC_HOST}:443 127.0.0.1:${near.port}`);
    extra = () => ({ proxy: near.stats() });
  } else if (transport === "split") {
    const { startSplit } = await import("./split.mjs");
    const edge = await startEdge({ target: { port: gatewayPort }, ...tls }); stops.push(() => edge.close());
    link = await startLink({ target: { port: edge.port }, ...LINKS[linkName] });
    const front = await startSplit({ local: { port: gatewayPort }, remote: { port: link.port }, ...tls }); stops.push(() => front.close());
    chromeArgs.push(`--host-resolver-rules=MAP ${PUBLIC_HOST}:443 127.0.0.1:${front.port}`);
    extra = () => ({ split: front.stats() });
  } else throw new Error(`unknown transport: ${transport}`);
  stops.push(() => link.close());

  const browser = await chromium.launch({ executablePath: CHROME, headless: !flag("headed"), args: chromeArgs }); stops.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const problems = [];
  const t0 = Date.now(), life = (what) => { problems.push(`${what} at +${Date.now() - t0} ms`); say(`${what} at +${Date.now() - t0} ms`); };
  page.on("close", () => life("page closed")); page.on("crash", () => life("page crashed"));
  browser.on("disconnected", () => life("browser disconnected"));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) life(`navigated to ${new URL(f.url()).pathname.slice(0, 60)}`); });
  page.on("response", (r) => { if (r.status() >= 400) problems.push(`http ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.slice(0, 80)} at +${Date.now() - t0} ms`); });
  page.on("websocket", (ws) => {
    const p = new URL(ws.url()).pathname.slice(0, 60);
    problems.push(`ws open ${p} at +${Date.now() - t0} ms`);
    ws.on("close", () => problems.push(`ws close ${p} at +${Date.now() - t0} ms`));
    ws.on("socketerror", (e) => problems.push(`ws error ${p} ${String(e).slice(0, 80)} at +${Date.now() - t0} ms`));
  });
  if (process.env.SPIKE_REQS) { result.reqs = []; context.on("request", (r) => result.reqs.push(`${r.method()} ${r.resourceType()} ${new URL(r.url()).pathname.slice(0, 90)} ${r.frame() === page.mainFrame() ? "shell" : "app"}`)); }
  page.on("pageerror", (e) => problems.push(`pageerror: ${String(e.message).slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 200)}`); });
  page.on("requestfailed", (r) => problems.push(`requestfailed: ${r.method()} ${new URL(r.url()).pathname.slice(0, 80)} ${r.failure()?.errorText ?? ""}`));

  const enter = async (p) => {
    const pair = await server.pair("full");
    await p.goto(rewrite(pair.url), { waitUntil: "load", timeout: 60000 });
    await p.waitForSelector("#connected:not([hidden])", { timeout: 60000 });
    await p.click('a:has-text("Open Full Mini")');
  };
  Object.assign(result, await runSession({ page, enter, link, apps: APPS, idleMs, say, onFail: (name) => page.screenshot({ path: `${out ?? "/tmp/mini-spike"}.${name.replace(/[^a-z0-9]+/gi, "-")}.png` }) }));
  Object.assign(result, extra());
  result.model = model.calls.map((c) => ({ firstChunkAfterMs: c.firstChunkAt && c.firstChunkAt - c.at, doneAfterMs: c.doneAt && c.doneAt - c.at }));
  result.problems = problems.slice(0, 40);
  if (result.errors.length) failed = true;
} catch (e) {
  failed = true; result.fatal = String(e?.stack ?? e).slice(0, 1500); say(`FATAL ${result.fatal}`);
} finally {
  for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(() => {});
}
if (out) { mkdirSync(dirname(resolve(out)), { recursive: true }); writeFileSync(resolve(out), JSON.stringify(result, null, 2)); say(`wrote ${out}`); }
else console.log(JSON.stringify(result, null, 2));
process.exit(failed ? 1 : 0);
