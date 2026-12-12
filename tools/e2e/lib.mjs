// Shared helpers for the headless-Chrome checks: start the dev host, open an app in the fake shell, drive and screenshot it.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { startDevHost } from "../dev-host/server.mjs";

export const shots = process.env.MINI_SHOTS ?? "/tmp/mini-sdk-shots";
mkdirSync(shots, { recursive: true });
const CHROME = chromePath();

const here = dirname(fileURLToPath(import.meta.url));
const argBinary = () => { const i = process.argv.indexOf("--binary"); return i > 0 ? process.argv[i + 1] : process.env.MINI_E2E_BINARY; };
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/**
 * The real Rust host: `mini serve --dev` on a temporary profile and workspace folder (both removed on close). Same shape as
 * startDevHost ({ url, shellToken, workspace, workspaceId, close, install }), so a check runs unchanged against either.
 * Packages are installed on first use from the supplied staging directory (default packages/).
 * `stop()` sends SIGTERM, keeps the profile and resolves only once the process has exited (it throws if the host is still
 * running after STOP_WAIT_MS; the host handles SIGTERM in crates/mini/src/main.rs). `restart()` refuses while the old process
 * is alive, otherwise starts the host again on the same profile and port (as quitting and reopening Mini does) and updates
 * `shellToken` on this object. `close()` removes both folders only after the current process has exited.
 */
const STOP_WAIT_MS = 15000;
export async function startRealHost(binary, packageDir = resolve(here, "../../packages")) {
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
 *  `settings`: the app's saved settings the shell hands the app in `init`, as Mini's shell does (the fake shell otherwise sends `{}`). */
export function shellPage(context, workspaceId, settings) {
  let html = readFileSync(join(here, "../dev-host/shell.html"), "utf8");
  // Each swap must find its marker exactly once: a shell.html edit that moves one must fail here, not run the app unpointed.
  const swap = (marker, value) => {
    const n = html.split(marker).length - 1;
    if (n !== 1) throw new Error(`tools/dev-host/shell.html: expected the marker ${JSON.stringify(marker)} once, found it ${n} times`);
    html = html.replace(marker, value);
  };
  if (settings) swap("settings: {} })", `settings: ${JSON.stringify(settings)} })`);
  if (context) swap('context: { workspace: "local:dev" }', `context: ${JSON.stringify(context)}`);
  else swap('workspace: "local:dev"', `workspace: ${JSON.stringify(workspaceId)}`);
  return html;
}

/** Mini's own shell at `url`: click the app's button (`name`) in the sidebar, or in All apps when it is not pinned, and return
 *  the frame of its `view` (not the hidden session view the shell may also mount for it). */
async function openInShell(page, url, app, name, view) {
  await page.goto(url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
  if (await pinned.count()) await pinned.first().click({ timeout: 15000 });
  else {
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click({ timeout: 15000 });
  }
  const deadline = Date.now() + 30000;
  for (;;) {
    const frame = page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${app}/`) && new URL(f.url()).searchParams.get("view") === view);
    if (frame) { await frame.waitForSelector("#app > *", { timeout: 15000 }); return frame; }
    if (Date.now() > deadline) throw new Error(`${app}: no ${view} view 30 s after clicking "${name}" in the shell; frames: ${page.frames().map((f) => f.url()).join(", ")}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function setup({ packageDir } = {}) {
  const binary = argBinary();
  const host = binary ? await startRealHost(binary, packageDir) : await startDevHost({ port: 0 });
  host.workspaceId ??= "local:dev";
  // The borrowed shell page (real host) is fulfilled by a route, which newer Chrome treats as a public page: let it reach 127.0.0.1.
  const dsf = Number(process.env.MINI_DSF ?? 1);
  const launch = () => chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", ...(dsf > 1 ? [`--force-device-scale-factor=${dsf}`] : []), ...(binary ? ["--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] : [])] });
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
  /** `shell`: the name of the app's button; opens the view in Mini's own shell (the host's page) the way a person does, so
   *  what that shell mounts around it (the island, Voice's session view) is there too. Real host only. */
  async function open(app, { theme = "light", slot = "pane", w = 900, h = 580, params, view = "main", onPage, fresh = false, context, settings, shell } = {}) {
    if (shell && !host.install) throw new Error(`open(${app}, { shell }) needs the real host: pass --binary`);
    if (host.install) await host.install(app);
    const owner = fresh ? await launch() : browser;
    if (fresh) extra.push(owner);
    const page = await owner.newPage({ viewport: { width: w + 40, height: h + 160 }, deviceScaleFactor: dsf });
    page.setDefaultTimeout(8000);
    onPage?.(page); // before the first request, so a check can watch everything the view asks the host for
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`[${app}] ${m.type()}: ${m.text()}`); });
    page.on("pageerror", (e) => errors.push(`[${app}] pageerror: ${e.message}`));
    if (shell) return { page, frame: await openInShell(page, host.url, app, shell, view) };
    // The real host serves no fake shell: borrow the dev host's page (same bridge handshake) for it, pointed at the real workspace.
    // With `settings`, the dev host's own page is served the same way so the app gets them in `init` there too.
    if (host.install || settings) await page.route(`${host.url}/shell*`, (route) => route.fulfill({ contentType: "text/html", body: shellPage(context, host.workspaceId, settings) }));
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
