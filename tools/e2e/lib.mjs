// Shared helpers for the headless-Chrome checks: start the dev host, open an app in the fake shell, drive and screenshot it.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { startDevHost } from "../dev-host/server.mjs";

export const shots = process.env.MINI_SHOTS ?? "/tmp/mini-sdk-shots";
mkdirSync(shots, { recursive: true });
const CHROME = chromePath();

const here = dirname(fileURLToPath(import.meta.url));
/** The host to run: `--binary <path>`, else MINI_E2E_BINARY. */
export const argBinary = () => { const i = process.argv.indexOf("--binary"); return i > 0 ? process.argv[i + 1] : process.env.MINI_E2E_BINARY; };
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/**
 * The real Rust host: `mini serve --dev` on a temporary profile and workspace folder (both removed on close). Same shape as
 * startDevHost ({ url, shellToken, workspace, workspaceId, close, install }), so a check runs unchanged against either.
 * Packages are installed on first use from the supplied staging directory (default packages/.local/).
 * `stop()` sends SIGTERM, keeps the profile and resolves only once the process has exited (it throws if the host is still
 * running after STOP_WAIT_MS; the host handles SIGTERM in crates/mini/src/main.rs). `restart()` refuses while the old process
 * is alive, otherwise starts the host again on the same profile and port (as quitting and reopening Mini does) and updates
 * `shellToken` on this object. `close()` removes both folders only after the current process has exited.
 */
const STOP_WAIT_MS = 15000;
export async function startRealHost(binary, packageDir = resolve(here, "../../packages/.local")) {
  const dir = mkdtempSync(join(tmpdir(), "mini-real-"));
  const workspace = join(dir, "workspace"), profile = join(dir, "profile");
  mkdirSync(workspace, { recursive: true }); mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let proc, out = "";
  const launch = async () => {
    const at = out.length;
    // The keystore is a key file in the profile, never the login Keychain: with MINI_KEYSTORE unset the host uses `auto`,
    // which on macOS adds a generic-password item (service dev.mini.Mini.seal) to the person's login keychain for every new
    // profile (crates/mini-host/src/protect.rs keystore_from_env, crates/mini-seal/src/osstore/mod.rs default_os_store).
    // A caller's own MINI_KEYSTORE still wins.
    proc = spawn(binary, ["serve", "--dev", "--port", String(port), "--profile", profile], { env: { MINI_KEYSTORE: "keyfile", ...process.env }, stdio: ["ignore", "pipe", "pipe"] });
    proc.stdout.on("data", (d) => { out += d; }); proc.stderr.on("data", (d) => { out += d; });
    let spawnError;
    proc.once("error", (error) => { spawnError = error; });
    const deadline = Date.now() + 20000;
    for (;;) {
      if (/Mini host running/.test(out.slice(at))) break;
      if (spawnError) throw new Error(`mini serve could not launch (${spawnError.code ?? "unknown error"})`, { cause: spawnError });
      if (exited()) throw new Error(`mini serve stopped during startup (${proc.signalCode ?? `exit ${proc.exitCode}`}):\n${out.slice(at)}`);
      if (Date.now() > deadline) throw new Error(`mini serve did not start within 20 seconds:\n${out.slice(at)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const response = await fetch(`${url}/api/v1/dev/shell-token`);
    if (!response.ok) throw new Error(`mini serve declined the test token request (${response.status})`);
    const value = await response.json().catch(() => null);
    if (typeof value?.token !== "string" || !value.token.trim()) throw new Error("mini serve did not return a valid test token");
    return value.token;
  };
  const exited = () => proc.exitCode !== null || proc.signalCode !== null;
  // SIGTERM, then wait for the process to be gone. A host that does not quit cleanly is a finding, so this throws rather than
  // escalating to SIGKILL; keep the profile if the process is still running.
  const end = async () => {
    if (exited()) return;
    const gone = new Promise((r) => proc.once("exit", r));
    proc.kill("SIGTERM");
    let timeout;
    try { await Promise.race([gone, new Promise((r) => { timeout = setTimeout(r, STOP_WAIT_MS); })]); }
    finally { clearTimeout(timeout); }
    if (!exited()) throw new Error(`mini serve (pid ${proc.pid}) still running ${STOP_WAIT_MS} ms after SIGTERM; it did not quit cleanly:\n${out.slice(-2000)}`);
  };
  let token, ws;
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return json;
  };
  try {
    token = await launch();
    ws = await call("POST", "/api/v1/local/workspaces", { name: "e2e", folder: workspace });
    await call("PUT", "/api/v1/contexts/active", { workspace: ws.id });
  } catch (error) {
    if (proc?.pid && !exited()) await end();
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  const installed = new Map();
  const install = (appId) => {
    const existing = installed.get(appId);
    if (existing) return existing;
    const request = (async () => {
      const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packageDir, `${appId}.minipkg`) } });
      if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    })().catch((error) => {
      installed.delete(appId);
      throw error;
    });
    installed.set(appId, request);
    return request;
  };
  const host = {
    url, shellToken: token, workspace, workspaceId: ws.id, install, binary, log: () => out,
    close: async () => {
      await end();
      rmSync(dir, { recursive: true, force: true });
    },
    stop: end,
    /** The process is gone at once, as in a crash or a power cut: nothing is written on the way out. `restart()` opens it again. */
    crash: async () => {
      const gone = new Promise((r) => proc.once("exit", r));
      if (!exited()) { proc.kill("SIGKILL"); await gone; }
    },
    restart: async () => {
      await end();
      if (!exited()) throw new Error(`restart refused: the previous mini serve (pid ${proc.pid}) is still running`);
      token = host.shellToken = undefined;
      try {
        token = await launch();
        host.shellToken = token;
        return host;
      } catch (error) {
        // The disposable profile is still useful, but this child never finished restarting.
        if (proc?.pid && !exited()) await end();
        throw error;
      }
    },
  };
  return host;
}

/** The dev host's shell page, pointed at the real workspace, or given a whole `context` (account, org, workspace) when one is passed.
 *  `settings`: the app's saved settings the shell hands the app in `init`, as Mini's shell does (the fake shell otherwise sends what it keeps).
 *  `collab`: the scope its shared rooms are in, for an app that opens some. */
export function shellPage(context, workspaceId, settings, collab) {
  let html = readFileSync(join(here, "../dev-host/shell.html"), "utf8");
  // Each swap must find its marker exactly once: a shell.html edit that moves one must fail here, not run the app unpointed.
  const swap = (marker, value) => {
    const n = html.split(marker).length - 1;
    if (n !== 1) throw new Error(`tools/dev-host/shell.html: expected the marker ${JSON.stringify(marker)} once, found it ${n} times`);
    html = html.replace(marker, value);
  };
  if (settings || collab) swap("settings: saved })", `settings: ${JSON.stringify(settings ?? {})}${collab ? `, collab: ${JSON.stringify(collab)}` : ""} })`);
  if (context) swap('context: { workspace: "local:dev" }', `context: ${JSON.stringify(context)}`);
  else swap('workspace: "local:dev"', `workspace: ${JSON.stringify(workspaceId)}`);
  return html;
}

/** Settings groups related tabs under one section in its side list. A reload can restore either the section or the tab. */
export async function openSettingsTab(page, section, name) {
  const settings = page.locator(".set-layout:visible");
  if (!(await settings.isVisible())) await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const tab = settings.getByRole("tab", { name, exact: true });
  if (!(await tab.isVisible())) {
    // In a narrow pane, the section list and the tab strip take turns.
    const back = settings.getByRole("button", { name: "Back to Settings", exact: true });
    if (await back.isVisible()) await back.click();
    await settings.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: section, exact: true }).click();
  }
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

/** Wait for the saved switch values, not the disabled placeholders. Kin is a core lab even on hosts with no apps. */
export async function openLabsTab(page) {
  await openSettingsTab(page, "Advanced", "Labs");
  await showLabsList(page);
  // The row is inside its group, closed until openLabsMore opens it, so wait for it to be there and not for it to be seen.
  await page.locator('.set-layout:visible [data-setting="lab-kin"] [role=switch]:enabled').waitFor({ state: "attached" });
  await openLabsMore(page);
}

/** Open `app` from the sidebar's All apps. Its tile is found by the app's id: the tile's name also says what the app does. */
export async function openFromAllApps(page, app) {
  await page.getByRole("button", { name: /All apps/ }).first().click();
  await page.getByRole("dialog", { name: "All apps" }).locator(`[data-app="${app}"] button.lc-open`).first().click({ timeout: 15000 });
}

/** One pane or two, by the top band's one button: it says "2 panes" while there is one, and "1 pane" while there are more. */
export async function setPanes(page, count) {
  const band = (name) => page.locator(".topband").getByRole("button", { name, exact: true });
  const [one, two] = [band("1 pane"), band("2 panes")];
  await one.or(two).first().waitFor({ state: "attached" });
  if (await one.count()) await one.click();
  if (count === 2) await two.click();
}

/** An app's button in All apps, which is open: its name may stand beside a shortcut and a line about the app. */
export const appInAllApps = (page, name) => page.getByRole("dialog").locator("button").filter({ hasText: new RegExp(`^\\s*(Ctrl\\+\\d)?\\s*${name}`) }).last();

/** Press an app's button by its `name`, as a person finds it: in the sidebar when it is pinned there, and in All apps when it is not. */
export async function pressApp(page, name) {
  const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
  if (await pinned.count()) return pinned.first().click();
  await page.getByRole("button", { name: /All apps/ }).first().click();
  await appInAllApps(page, name).click();
}

/** The frame of `app` that shows a button called `name`. An app can have two, a bar in the dock and a pane, and a press in the bar opens its dialog in the pane. */
export async function frameWithButton(page, app, name, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    for (const f of page.frames()) if (f.url().includes(`/apps/${app}/`) && (await f.getByRole("button", { name }).first().isVisible().catch(() => false))) return f;
  }
  throw new Error(`${app}: no frame shows a button called ${name}`);
}

/** Mini's own shell at `url`: click the app's button (`name`) in the sidebar, or in All apps when it is not pinned, and return
 *  the frame of its `view` (not the hidden session view the shell may also mount for it). */
async function openInShell(page, url, app, name, view) {
  await page.goto(url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
  if (await pinned.count()) await pinned.first().click({ timeout: 15000 });
  else await openFromAllApps(page, app);
  const deadline = Date.now() + 30000;
  for (;;) {
    const frame = page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${app}/`) && new URL(f.url()).searchParams.get("view") === view);
    if (frame) { await frame.waitForSelector("#app > *", { timeout: 15000 }); return frame; }
    if (Date.now() > deadline) throw new Error(`${app}: no ${view} view 30 s after clicking "${name}" in the shell; frames: ${page.frames().map((f) => f.url()).join(", ")}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** `chrome`: more switches for the browser, such as a microphone that plays a file. */
export async function setup({ packageDir, chrome = [] } = {}) {
  const binary = argBinary();
  const host = binary ? await startRealHost(binary, packageDir) : await startDevHost({ port: 0 });
  host.workspaceId ??= "local:dev";
  // The borrowed shell page (real host, or `settings`) is fulfilled by a route, which newer Chrome treats as a public page: let it reach 127.0.0.1.
  const dsf = Number(process.env.MINI_DSF ?? 1);
  const launch = () => chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", ...chrome, ...(dsf > 1 ? [`--force-device-scale-factor=${dsf}`] : []), "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
  let browser;
  try {
    browser = await launch();
  } catch (error) {
    await host.close();
    throw error;
  }
  /** Browsers launched for `fresh` views, closed with the rest. */
  const extra = [];
  const errors = [];
  /** Open app view `app` in the fake shell. Returns { page, frame }. */
  /** `context`: the whole context the app is handed ({ account, org, workspace }) instead of just the real workspace; real host only. */
  /** `fresh`: give the view its own browser, for long scripts where one shared headless Chrome may not outlive the run. */
  /** `settings`: the app's saved settings, handed to it in `init` the way Mini's shell does. */
  /** `collab`: the scope of its shared rooms, handed to it the same way. */
  /** `shell`: the name of the app's button; opens the view in Mini's own shell (the host's page) the way a person does, so
   *  what that shell mounts around it (the island, Voice's session view) is there too. Real host only. */
  async function open(app, { theme = "light", slot = "pane", w = 900, h = 580, params, view = "main", onPage, fresh = false, context, settings, collab, shell } = {}) {
    if (shell && !host.install) throw new Error(`open(${app}, { shell }) needs the real host: pass --binary`);
    if (host.install) await host.install(app);
    const owner = fresh ? await launch() : browser;
    if (fresh) extra.push(owner);
    const page = await owner.newPage({ viewport: { width: w + 40, height: h + 160 }, deviceScaleFactor: dsf });
    page.setDefaultTimeout(8000);
    onPage?.(page); // before the first request, so a check can watch everything the view asks the host for
    // The Browser asks the Dashboard for its widgets and Recipes which pages it waits for, Notes asks Terminal if it can run steps,
    // Testing asks the Browser for the checks kept there, and
    // each goes on without them when they are not installed, as in most scripts. Builder asks which website data the person saved in the
    // Browser, and has none without one. Chrome writes each such refusal to the console by itself; these are the only messages left out,
    // before or after the answer is seen here.
    const left = {}, refused = (status, said) => `[${app}] error: Failed to load resource: the server responded with a status of ${status} (${said})`;
    const optional = /"(browser\.checks\.list|dashboard\.widgets\.read|recipes\.events\.wanted|terminal\.steps\.ready)\.v1"/;
    page.on("response", (r) => {
      const missing = r.status() === 404 && r.url().endsWith("/api/v1/actions/invoke") && optional.test(r.request().postData() ?? "") ? refused(404, "Not Found")
        : r.status() === 422 && /\/api\/v1\/cap\/web\.(data|api)\/list$/.test(r.url()) ? refused(422, "Unprocessable Entity") : "";
      if (!missing) return;
      const said = errors.indexOf(missing);
      if (said >= 0) errors.splice(said, 1); else left[missing] = (left[missing] ?? 0) + 1;
    });
    page.on("console", (m) => {
      if (m.type() !== "error" && m.type() !== "warning") return;
      const line = `[${app}] ${m.type()}: ${m.text()}`;
      if (left[line] > 0) left[line]--; else errors.push(line);
    });
    page.on("pageerror", (e) => errors.push(`[${app}] pageerror: ${e.message}`));
    if (shell) return { page, frame: await openInShell(page, host.url, app, shell, view) };
    // The real host serves no fake shell: borrow the dev host's page (same bridge handshake) for it, pointed at the real workspace.
    // With `settings`, the dev host's own page is served the same way so the app gets them in `init` there too.
    if (host.install || settings || collab) await page.route(`${host.url}/shell*`, (route) => route.fulfill({ contentType: "text/html", body: shellPage(context, host.workspaceId, settings, collab) }));
    const q = new URLSearchParams({ app, theme, slot, w, h, view, ...(params ? { params: JSON.stringify(params) } : {}) });
    await page.goto(`${host.url}/shell?${q}`);
    const handle = await page.waitForSelector("#frame");
    const frame = await (await handle.elementHandle?.() ?? handle).contentFrame();
    await frame.waitForSelector("#app > *", { timeout: 8000 });
    return { page, frame };
  }
  return { host, browser, open, errors, close: async () => { for (const b of [browser, ...extra]) await b.close().catch(() => undefined); await host.close(); } };
}

// Let overlay animations finish before shooting: a screenshot taken mid-animation of a backdrop-filter overlay makes headless Chrome drop later mouse input.
export const snap = async (page, name) => { if (process.env.MINI_NOSNAP) return; await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); await page.waitForTimeout(100); };

let failed = 0;
export async function check(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.stack?.split("\n").slice(0, 4).join("\n       ") ?? e}`); }
}
export const done = (errors) => {
  if (errors?.length) { console.log("browser console problems:\n  " + [...new Set(errors)].join("\n  ")); failed++; }
  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
};

// ---- TLS edge for the Relay checks. A stand-in for the deployer's HTTPS proxy / a CDN edge in front of a host: terminates
// TLS (h2 + http/1.1, no extended CONNECT so browsers open WebSockets as separate http/1.1 connections), reverse-proxies to a
// plain-HTTP origin over a keep-alive agent, brotli-compresses compressible responses, and tunnels WebSocket upgrades.
// Copied unchanged from tools/spike/client-transport/edge.mjs so the gate does not depend on the spike folder.

/** Self-signed { key, cert } PEM for `hostname` (SAN), made with the openssl CLI in a temp dir that is removed. */
export function selfSigned(hostname) {
  const dir = mkdtempSync(join(tmpdir(), "mini-spike-cert-"));
  try {
    const san = /^[\d.]+$|:/.test(hostname) ? `IP:${hostname}` : `DNS:${hostname}`;
    writeFileSync(join(dir, "c.cnf"), `[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=v3\n[dn]\nCN=${hostname}\n[v3]\nsubjectAltName=${san}\n`);
    execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", join(dir, "c.cnf"), "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem")], { stdio: "ignore" });
    return { key: readFileSync(join(dir, "k.pem"), "utf8"), cert: readFileSync(join(dir, "c.pem"), "utf8") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "proxy-authenticate", "proxy-authorization"]);
const COMPRESSIBLE = /^(text\/(?!event-stream)|application\/(javascript|x-javascript|json|xml|wasm|manifest\+json|[\w.+-]*\+(json|xml))|image\/svg\+xml)/i;
const noop = () => {};

/** Drops hop-by-hop headers (plus anything named by `connection`) and h2 pseudo headers. */
function clean(headers) {
  const named = String(headers.connection ?? "").toLowerCase().split(",").map((s) => s.trim());
  const out = {};
  for (const [k, v] of Object.entries(headers)) { if (k.startsWith(":") || HOP.has(k) || named.includes(k) || v === undefined) continue; out[k] = v; }
  return out;
}

export async function startEdge({ target: { host = "127.0.0.1", port }, key, cert }) {
  const agent = new http.Agent({ keepAlive: true });
  const server = http2.createSecureServer({ key, cert, allowHTTP1: true });
  const socks = new Set();
  const track = (s) => { socks.add(s); s.on("close", () => socks.delete(s)); s.on("error", noop); };
  server.on("connection", track); server.on("secureConnection", track);
  server.on("tlsClientError", noop); server.on("sessionError", noop); server.on("clientError", (_e, s) => s.destroy());

  server.on("request", (req, res) => {
    req.on("error", noop); res.on("error", noop);
    const headers = clean(req.headers);
    headers.host = req.headers[":authority"] ?? req.headers.host;
    const up = http.request({ host, port, method: req.method, path: req.url, headers, agent });
    up.on("error", () => {
      if (!res.headersSent) { res.writeHead(502, { "content-type": "text/plain" }); res.end("bad gateway"); } else res.destroy();
    });
    res.on("close", () => { if (!res.writableFinished) up.destroy(); });
    up.on("response", (ur) => {
      ur.on("error", () => res.destroy());
      const h = clean(ur.headers), type = String(ur.headers["content-type"] ?? "").split(";")[0].trim();
      const squeeze = !ur.headers["content-encoding"] && /\bbr\b/.test(String(req.headers["accept-encoding"] ?? "")) && COMPRESSIBLE.test(type)
        && req.method !== "HEAD" && ur.statusCode !== 204 && ur.statusCode !== 304;
      if (squeeze) {
        delete h["content-length"]; h["content-encoding"] = "br";
        h.vary = h.vary ? `${h.vary}, accept-encoding` : "accept-encoding";
      }
      res.writeHead(ur.statusCode, h);
      if (!squeeze) { ur.pipe(res); return; }
      const br = zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
      br.on("error", () => res.destroy());
      res.on("close", () => { br.destroy(); ur.destroy(); });
      ur.pipe(br).pipe(res);
    });
    req.pipe(up);
  });

  server.on("upgrade", (req, socket, head) => {
    const up = connect({ host, port });
    const kill = () => { socket.destroy(); up.destroy(); };
    socket.on("error", kill); up.on("error", kill); socket.on("close", kill); up.on("close", kill);
    up.on("connect", () => {
      up.setNoDelay(true);
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      up.write(`${raw}\r\n`); if (head?.length) up.write(head);
      socket.pipe(up); up.pipe(socket);
    });
  });

  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });
  return {
    port: server.address().port,
    async close() {
      for (const s of socks) s.destroy();
      agent.destroy();
      await new Promise((ok) => server.close(ok));
    },
  };
}

// The Library sits in the All apps launcher's footer; the sidebar footer keeps only Settings and the account.
// Opens it through the sidebar's All apps tile, or with ⌘⇧A when no app is installed yet (the tile is then absent).
export async function openLibrary(page) {
  const tile = page.locator(".sidebar .sb-allapps").first();
  if (await tile.isVisible().catch(() => false)) await tile.click();
  else await page.keyboard.press("ControlOrMeta+Shift+KeyA");
  await page.getByRole("dialog", { name: "All apps" }).getByRole("button", { name: "Library", exact: true }).click();
}

/** Settings › Labs opens on cards; every switch has its row in the list, which is what the checks press. */
export async function showLabsList(page) {
  const list = page.getByRole("radiogroup", { name: "Show experiments as" }).getByRole("radio", { name: "List", exact: true }).first();
  await list.waitFor({ timeout: 10000 });
  if ((await list.getAttribute("aria-checked")) !== "true") await list.click();
}

// Settings › Labs keeps its switches in one closed group (a `<details>`) for each app and part of Mini, and Playwright cannot
// press a switch inside a closed one. Call this after opening Labs: it waits for the page's first lab row, then opens every
// closed group on the page, the outer ones first. With none closed it does nothing.
export async function openLabsMore(page) {
  await showLabsList(page);
  await page.locator('[data-setting^="lab-"]').first().waitFor({ state: "attached", timeout: 10000 });
  const closed = page.locator("details:not([open]):has([data-setting^='lab-']) > summary");
  for (let n = await closed.count(); n > 0; n--) await closed.first().click();
}

/**
 * A row of the Browser's More menu, which is open already: `scope` is the page (the top bar's menu) or the app's frame (its own). A row
 * that is not in sight waits behind "More…", and most of those in a named group (docs/design/browser-menus.md), so each group is opened
 * in turn until the row is there. Answers undefined when the menu does not have it.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function browserMenuRow(scope, name) {
  const row = scope.getByRole("menuitem", { name }), more = scope.getByRole("menuitem", { name: "More…", exact: true });
  const there = async () => (await row.count()) > 0;
  if (await there()) return row.first();
  if (await more.count()) { await more.first().click(); await sleep(300); }
  if (await there()) return row.first();
  for (const id of await scope.locator("[data-menu-group]").evaluateAll((all) => all.map((g) => g.getAttribute("data-menu-group")))) {
    const head = scope.locator(`[data-menu-group="${id}"] > [aria-expanded]`);
    if ((await head.getAttribute("aria-expanded")) !== "true") { await head.click(); await sleep(150); }
    if (await there()) return row.first();
  }
  return undefined;
}
