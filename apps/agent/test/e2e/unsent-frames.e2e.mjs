#!/usr/bin/env node
// Two Agent views in production-style sandboxed frames hear each other's unsent-message writes through the host.
//
//   node apps/agent/test/e2e/unsent-frames.e2e.mjs [path/to/mini]      (default target/debug/mini; env CHROME=…)
//
// Starts the real Rust host (`mini serve --dev`, fresh profile), links a development folder that carries the Agent's own
// manifest (so the same id, capabilities and app CSP) and a harness page bundled from the Agent's real `unsent.ts` and
// `platform/ui.ts` storage. A host-origin page then frames it twice exactly as the shell's AppFrame does: the same
// `sandbox`, `allow` and `referrerpolicy`, the host's own asset URL, and one pane view token per frame minted with the
// shell token and AppFrame's body (`{id, instance}`). It checks:
//   1. both frames run with an opaque origin, under the host's app CSP (sandbox directive, connect-src to the host only),
//      which is enforced (a request elsewhere is a CSP violation and never leaves the page);
//   2. a BroadcastChannel between the two frames delivers nothing (why the host must carry the announcement);
//   3. a view token may `POST /api/v1/app-events` from the opaque origin (CORS preflight with `Origin: null`);
//   4. view B stops offering a record view A claimed well before its safety refresh (5 s), with an `app.event` on each
//      frame's own event socket; a store in B that listens on the BroadcastChannel only still offers it (control);
//      when A lets go of it, B offers it again;
//   5. another app's event socket never sees the Agent's `app.event`.
import { cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startRealHost } from "../../../../tools/e2e/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const BIN = resolve(process.argv[2] ?? process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini"));
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
/** AppFrame.tsx: the iframe attributes every app view runs under. */
const SANDBOX = "allow-scripts allow-forms allow-popups allow-modals allow-downloads";
const ALLOW = "clipboard-read; clipboard-write; microphone";
const REFRESH_MIN_MS = 5_000;
const APP = "dev.mini.agent";
const OTHER = "dev.mini.notes";

let failures = 0;
const check = (cond, what, detail) => {
  console.log(`${cond ? "ok  " : "FAIL"}  ${what}${cond || detail === undefined ? "" : `\n      ${JSON.stringify(detail).slice(0, 900)}`}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The harness: the Agent's real unsent store and UI storage adapter, on the real SDK, bundled into one inline module. */
async function harnessHtml() {
  const vite = createRequire(join(root, "apps/agent/package.json")).resolve("vite");
  const { build } = createRequire(vite)("esbuild");
  const entry = `
    import { mini } from "@mini/sdk";
    import { UnsentStore, UNSENT_KEY, bothSignals, broadcastSignal, hostSignal } from "./ui/unsent";
    import { createUiPlatform } from "./platform/ui";
    const h = (window.__h = { origin: self.origin, violations: [], appEvents: [], bcHeard: 0, changes: { host: [], bc: [] } });
    addEventListener("securitypolicyviolation", (e) => h.violations.push({ directive: e.effectiveDirective, uri: e.blockedURI }));
    const probe = new BroadcastChannel("e2e.probe");
    probe.onmessage = () => { h.bcHeard++; };
    h.bcPost = () => probe.postMessage(1);
    h.ready = (async () => {
      const init = await mini.ready();
      const kv = createUiPlatform({ mini, token: init.token, hostUrl: init.hostUrl, onEvent() {}, onBudget: async () => "stop" }).store;
      const signals = { request: (m, p, b) => mini.request(m, p, b), on: (t, cb) => mini.on(t, cb) };
      mini.on("app.event", (e) => h.appEvents.push({ name: e.name, at: Date.now() }));
      const owned = new Map();
      const make = (tag, signal) => {
        const store = new UnsentStore(kv, {
          owned: () => owned,
          changed: () => h.changes[tag].push({ at: Date.now(), offered: store.offered().map((r) => r.id) }),
          failed: (m) => h.changes[tag].push({ at: Date.now(), failed: m }),
          lost: () => undefined,
        }, Date.now, signal);
        return store;
      };
      // As the Agent's controller wires it: through the host and a BroadcastChannel together.
      h.store = make("host", bothSignals(hostSignal(signals), broadcastSignal()));
      // Control: the same store hearing only the BroadcastChannel (all a same-origin page would need).
      h.bcOnly = make("bc", broadcastSignal());
      h.seed = (rec) => kv.set(UNSENT_KEY, [rec]);
      h.offered = (tag) => (tag === "bc" ? h.bcOnly : h.store).offered().map((r) => r.id);
      h.load = () => Promise.all([h.store.load(), h.bcOnly.load()]);
      h.claim = async (id) => { const at = Date.now(); const r = await h.store.claim(id); if ("rec" in r) owned.set(id, { kind: r.rec.kind, text: r.rec.text, attachments: r.rec.attachments }); return { ...r, at }; };
      h.release = async (id) => { const at = Date.now(); const c = owned.get(id); owned.delete(id); h.store.release(id, c); await h.store.flush(); return at; };
      h.socketOpen = () => mini.eventsConnected;
      h.tryElsewhere = async () => { try { await fetch("https://example.com/"); return "reached"; } catch { return "blocked"; } };
      return true;
    })();
  `;
  const out = await build({
    stdin: { contents: entry, resolveDir: join(root, "apps/agent/src"), loader: "js" },
    bundle: true, format: "esm", target: "es2022", write: false, logLevel: "silent",
  });
  const js = out.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><meta charset="utf-8"><title>unsent harness</title><div id="app">harness</div><script type="module">${js}</script>`;
}

/** The host-origin page: frames the view twice the way AppFrame does and answers each frame's `hello` with its own init. */
function shellHtml({ url, workspaceId, version, frames }) {
  const iframes = frames.map((f) => `<iframe id="${f.id}" sandbox="${SANDBOX}" allow="${ALLOW}" referrerpolicy="no-referrer" src="${url}/apps/${APP}/${version}/ui/index.html" style="width:420px;height:200px"></iframe>`).join("\n");
  return `<!doctype html><meta charset="utf-8"><title>shell</title>${iframes}<script>
    const cfg = ${JSON.stringify({ url, workspaceId, version, frames })};
    addEventListener("message", (e) => {
      const m = e.data; if (!m || m.mini !== 1) return;
      const f = cfg.frames.find((x) => document.getElementById(x.id).contentWindow === e.source); if (!f) return;
      if (m.type === "hello") e.source.postMessage({ mini: 1, type: "init", hostUrl: cfg.url, token: f.token, app: { id: "${APP}", version: cfg.version },
        view: { id: "main", instance: f.instance, slot: "pane" }, context: { workspace: cfg.workspaceId }, theme: "light", settings: {} }, "*");
      else if (m.type === "requestRect") { const r = document.getElementById(f.id).getBoundingClientRect(); e.source.postMessage({ mini: 1, type: "rect", x: r.x, y: r.y, w: r.width, h: r.height, re: m.id }, "*"); }
    });
  </script>`;
}

async function main() {
  const host = await startRealHost(BIN);
  const dir = mkdtempSync(join(tmpdir(), "mini-unsent-frames-"));
  let browser;
  try {
    const shellCall = async (method, path, body, token = host.shellToken) => {
      const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      let json; try { json = JSON.parse(text); } catch { json = text; }
      return { status: r.status, json };
    };
    // The development folder: the Agent's manifest, and the harness as its UI entry.
    mkdirSync(join(dir, "ui"), { recursive: true });
    cpSync(join(root, "apps/agent/manifest.json"), join(dir, "manifest.json"));
    writeFileSync(join(dir, "ui/index.html"), await harnessHtml());
    const linked = await shellCall("POST", "/api/v1/dev/link", { path: dir });
    check(linked.status === 200, "the Agent manifest links as a development folder", linked);
    const version = linked.json.app.version;

    // One pane view token per frame, minted as AppFrame mints them (no surface: the app's full view token).
    const frames = [];
    for (const id of ["a", "b"]) {
      const r = await shellCall("POST", `/api/v1/apps/${APP}/token`, { id: "main", instance: `pane-${id}` });
      check(r.status === 200 && typeof r.json.token === "string", `view token for frame ${id}`, r);
      frames.push({ id, instance: `pane-${id}`, token: r.json.token });
    }

    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const docs = [], posts = [], sockets = [], external = [];
    page.on("response", async (res) => {
      const u = res.url();
      if (u.includes(`/apps/${APP}/${version}/ui/index.html`)) docs.push({ csp: res.headers()["content-security-policy"] ?? "", status: res.status() });
      if (u.endsWith("/api/v1/app-events") && res.request().method() === "POST") posts.push({ status: res.status(), origin: res.request().headers()["origin"], body: await res.text().catch(() => "") });
    });
    page.on("request", (req) => { if (req.url().startsWith("https://example.com")) external.push(req.url()); });
    page.on("websocket", (ws) => {
      const s = { url: ws.url(), frames: [] };
      sockets.push(s);
      ws.on("framereceived", (f) => { try { s.frames.push(JSON.parse(String(f.payload))); } catch { /* binary */ } });
    });
    await page.route(`${host.url}/__e2e/unsent-shell`, (route) => route.fulfill({ contentType: "text/html", body: shellHtml({ url: host.url, workspaceId: host.workspaceId, version, frames }) }));
    await page.goto(`${host.url}/__e2e/unsent-shell`);

    const frameOf = async (id) => (await page.waitForSelector(`#${id}`)).contentFrame();
    const [A, B] = [await frameOf("a"), await frameOf("b")];
    for (const f of [A, B]) {
      await f.waitForFunction(() => !!window.__h);
      await f.evaluate(() => window.__h.ready);
    }

    // 1. Opaque origins under the host's app CSP.
    const origins = [await A.evaluate(() => window.__h.origin), await B.evaluate(() => window.__h.origin)];
    check(origins.every((o) => o === "null"), "both frames run with an opaque origin", origins);
    const port = new URL(host.url).port;
    check(docs.length === 2 && docs.every((d) => d.status === 200), "both frames load the app document from the host", docs);
    const csp = docs[0]?.csp ?? "";
    check(/;\s*sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads$/.test(csp), "the app CSP carries the sandbox directive (opaque even when opened directly)", csp);
    const connect = (csp.match(/connect-src ([^;]+)/) ?? [])[1] ?? "";
    check(connect.split(/\s+/).sort().join(" ") === [`http://127.0.0.1:${port}`, `ws://127.0.0.1:${port}`, `http://localhost:${port}`, `ws://localhost:${port}`].sort().join(" "),
      "connect-src names only this host (http and ws)", connect);
    check(await A.evaluate(() => window.__h.tryElsewhere()) === "blocked", "a request outside connect-src fails inside the frame");
    const violations = await A.evaluate(() => window.__h.violations);
    check(violations.some((v) => v.directive === "connect-src" && v.uri.startsWith("https://example.com")), "…as a connect-src CSP violation", violations);
    check(external.length === 0, "…and never reaches the network", external);

    // 2. BroadcastChannel does not cross opaque-origin frames.
    await A.evaluate(() => window.__h.bcPost());
    await sleep(500);
    check(await B.evaluate(() => window.__h.bcHeard) === 0, "a BroadcastChannel message from frame A never reaches frame B");

    // Each frame holds its own event socket, on its own view token.
    await A.waitForFunction(() => window.__h.socketOpen());
    await B.waitForFunction(() => window.__h.socketOpen());
    const evSockets = sockets.filter((s) => s.url.includes("/api/v1/events?"));
    const tokens = evSockets.map((s) => new URL(s.url).searchParams.get("token"));
    check(evSockets.length === 2 && frames.every((f) => tokens.includes(f.token)), "each frame opens the host event socket with its own view token", evSockets.map((s) => s.url.replace(/token=[^&]+/, "token=…")));
    check(evSockets.every((s) => s.frames.some((m) => m.type === "hello")), "each socket is accepted (host hello)", evSockets.map((s) => s.frames[0]));

    // A different app's socket, to see the Agent's events do not leak to it.
    await host.install(OTHER);
    const other = await shellCall("POST", `/api/v1/apps/${OTHER}/token`, { id: "main", instance: "other" });
    const otherSeen = [];
    const otherWs = new WebSocket(`${host.url.replace("http", "ws")}/api/v1/events?token=${encodeURIComponent(other.json.token)}`);
    otherWs.onmessage = (m) => { try { otherSeen.push(JSON.parse(m.data)); } catch { /* binary */ } };
    await new Promise((ok, no) => { otherWs.onopen = ok; otherWs.onerror = no; });

    // 4. Host-mediated invalidation of an unsent record.
    const rec = { id: "e2e_rec_1", kind: "draft", text: "Plan for Friday", attachments: [], at: Date.now() };
    await A.evaluate((r) => window.__h.seed(r), rec);
    await B.evaluate(() => window.__h.load());
    await A.evaluate(() => window.__h.store.load());
    check(JSON.stringify(await B.evaluate(() => window.__h.offered("host"))) === JSON.stringify([rec.id]), "frame B offers the unowned record", await B.evaluate(() => window.__h.offered("host")));
    check(JSON.stringify(await B.evaluate(() => window.__h.offered("bc"))) === JSON.stringify([rec.id]), "…in its BroadcastChannel-only control store too");
    const beforeClaim = await B.evaluate(() => window.__h.changes.host.length);

    const claimed = await A.evaluate((id) => window.__h.claim(id), rec.id);
    check(!!claimed.rec, "frame A claims the record", claimed);
    await B.waitForFunction((n) => window.__h.changes.host.slice(n).some((c) => c.offered && c.offered.length === 0), beforeClaim, { timeout: REFRESH_MIN_MS - 500 });
    const dropAt = await B.evaluate((n) => window.__h.changes.host.slice(n).find((c) => c.offered && c.offered.length === 0).at, beforeClaim);
    const latency = dropAt - claimed.at;
    check(latency >= 0 && latency < 2_000, `frame B stops offering it ${latency} ms after A starts its claim (safety refresh is ${REFRESH_MIN_MS} ms)`, { latency });
    check(posts.length > 0 && posts.every((p) => p.status === 200 && p.origin === "null"), "the view token's POST /api/v1/app-events from the opaque origin is accepted", posts);
    check(posts.every((p) => /"sent":\s*true/.test(p.body)), "…and the host answers sent", posts.map((p) => p.body));
    const bEvents = await B.evaluate(() => window.__h.appEvents);
    check(bEvents.some((e) => e.name === "agent.unsent"), "frame B's own socket delivered app.event agent.unsent", bEvents);
    check(evSockets.every((s) => s.frames.some((m) => m.type === "app.event" && m.name === "agent.unsent" && m.appId === APP)), "both frames' sockets carried it, addressed to the Agent", evSockets.map((s) => s.frames.map((m) => m.type)));
    check(JSON.stringify(await B.evaluate(() => window.__h.offered("bc"))) === JSON.stringify([rec.id]), "control: the BroadcastChannel-only store in B still offers the claimed record (it heard nothing)", await B.evaluate(() => window.__h.offered("bc")));

    // A lets go: B offers it again, through the host again.
    const beforeRelease = await B.evaluate(() => window.__h.changes.host.length);
    const releasedAt = await A.evaluate((id) => window.__h.release(id), rec.id);
    await B.waitForFunction(([n, id]) => window.__h.changes.host.slice(n).some((c) => c.offered && c.offered.includes(id)), [beforeRelease, rec.id], { timeout: REFRESH_MIN_MS - 500 });
    const backAt = await B.evaluate(([n, id]) => window.__h.changes.host.slice(n).find((c) => c.offered && c.offered.includes(id)).at, [beforeRelease, rec.id]);
    check(backAt - releasedAt < 2_000, `frame B offers it again ${backAt - releasedAt} ms after A lets go`);

    // 5. Another app never sees it.
    await sleep(300);
    otherWs.close();
    check(!otherSeen.some((m) => m.type === "app.event"), "another app's event socket never received the Agent's app.event", otherSeen.map((m) => m.type));

    // Negative: the shell token is not an app, so it cannot send an app event (the route stays app-only).
    const shellPost = await shellCall("POST", "/api/v1/app-events", { name: "agent.unsent" });
    check(shellPost.status === 403, "the shell token is refused on POST /api/v1/app-events", shellPost);
    check(errors.length === 0, "no page errors", errors);
  } finally {
    await browser?.close().catch(() => undefined);
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
