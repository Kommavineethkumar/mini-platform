// Prompt 48: an operator of a private Portal imports a signed catalog bundle and sees, on the Catalog screen, the import
// result and where each app came from; then imports a bad bundle and sees why it was refused, with the catalog unchanged.
//
//   node tools/e2e/private-catalog.e2e.mjs --binary PATH      (or MINI_E2E_BINARY=PATH; Chrome via CHROME=)
//
// Real `mini portal` (a child process, 127.0.0.1 only), real `mini serve` host, real Portal app in headless Chrome. Everything
// lives in temporary directories; the signing key is generated here and thrown away. Nothing leaves this machine.
// The import itself is the shipped command, `mini portal import-bundle`, run on a stopped portal as an operator would.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { zipSync } = createRequire(join(root, "sdk/js/package.json"))("fflate");
const argBinary = () => {
  const i = process.argv.indexOf("--binary");
  return resolve(i > 0 ? process.argv[i + 1] : process.env.MINI_E2E_BINARY ?? "");
};
const binary = argBinary();
if (!process.argv.includes("--binary") && !process.env.MINI_E2E_BINARY) {
  console.log("pass --binary PATH (or MINI_E2E_BINARY) so a stale shared target/ binary is never used by accident");
  process.exit(2);
}
const APP = "com.acme.notes";
const OPERATOR = "ops@acme.test";
const PASSWORD = "correct horse battery";
const tmp = mkdtempSync(join(tmpdir(), "mini-private-catalog-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });

// ---- the throwaway key and the bundles --------------------------------------------------------------------------------------
const newKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { privateKey, hex: Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex") };
};
const trusted = newKey();
const stranger = newKey();

function packageBytes(version) {
  const manifest = { schema: "mini.app/v1", id: APP, name: "Private notes", version, publisher: { id: "acme", name: "Acme" }, entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Main", slots: ["pane"] }], capabilities: [] };
  const t = new Date(2020, 0, 1);
  return Buffer.from(zipSync({ "manifest.json": [Buffer.from(JSON.stringify(manifest)), { mtime: t }], "ui/index.html": [Buffer.from("<p>notes</p>"), { mtime: t }] }, { level: 9 }));
}

/** A bundle directory: bundle.json, bundle.json.sig (Ed25519 over the exact bytes of bundle.json), packages/<sha>.minipkg. */
function makeBundle(name, { bundleVersion, appVersion, signer }) {
  const dir = join(tmp, name);
  mkdirSync(join(dir, "packages"), { recursive: true });
  const bytes = packageBytes(appVersion);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(dir, "packages", `${sha256}.minipkg`), bytes);
  const raw = Buffer.from(JSON.stringify({ bundleVersion, expires: Date.now() + 30 * 86_400_000, source: "acme export", minHost: "0.0.1", packages: [{ appId: APP, version: appVersion, minHost: "0.0.1", sha256, size: bytes.length }] }));
  writeFileSync(join(dir, "bundle.json"), raw);
  writeFileSync(join(dir, "bundle.json.sig"), sign(null, raw, signer.privateKey));
  return dir;
}

// ---- the portal, as a child process ----------------------------------------------------------------------------------------------
const portalData = join(tmp, "portal-data");
mkdirSync(portalData, { recursive: true });
let portal = null;
let portalLog = "";
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const mini = (args, env = {}) => spawnSync(binary, args, { encoding: "utf8", env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: join(tmp, "mini-home"), ...env } });

async function startPortal() {
  portalLog = "";
  portal = spawn(binary, ["portal", "--data", portalData, "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: join(tmp, "mini-home"), MINI_LOG_DIR: join(tmp, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  portal.stdout.on("data", (d) => (portalLog += d));
  portal.stderr.on("data", (d) => (portalLog += d));
  for (const deadline = Date.now() + 30000; ; await sleep(150)) {
    try { if ((await fetch(`${base}/portal/v1/catalog`)).status < 500) break; } catch { /* not up yet */ }
    if (portal.exitCode != null) throw new Error(`portal exited early:\n${portalLog.slice(-1500)}`);
    if (Date.now() > deadline) throw new Error("portal did not start");
  }
}
async function stopPortal() {
  if (!portal) return;
  const p = portal;
  portal = null;
  p.kill("SIGTERM");
  await new Promise((r) => { if (p.exitCode != null) return r(); p.on("exit", r); setTimeout(() => { p.kill("SIGKILL"); r(); }, 5000); });
}
const api = async (method, path, token, body) => {
  const r = await fetch(`${base}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, json: text ? JSON.parse(text) : null };
};
/** What the portal's catalog lists, as a stable string (the "unchanged" comparison). */
const catalogShape = async (token) => {
  const r = await api("GET", "/catalog", token);
  if (r.status !== 200) throw new Error(`GET /catalog ${r.status}`);
  const rows = (r.json.listings ?? r.json.packages ?? r.json.catalog ?? Object.values(r.json).find(Array.isArray) ?? []).map((l) => `${l.packageId}@${l.version}`).sort();
  return rows;
};

let host = null;
let session = null;
try {
  // Portal app for the host: built output packed into a temporary folder, never into packages/.
  if (!existsSync(join(root, "apps/portal/dist/manifest.json"))) {
    const b = spawnSync("pnpm", ["--filter", "./apps/portal", "build"], { cwd: root, encoding: "utf8" });
    if (b.status !== 0) throw new Error(`could not build apps/portal:\n${(b.stdout + b.stderr).slice(-800)}`);
  }
  const pkgs = join(tmp, "pkgs");
  const packed = spawnSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "portal", "--out", pkgs, "--quiet"], { cwd: root, encoding: "utf8" });
  if (packed.status !== 0) throw new Error(`could not pack the Portal app:\n${packed.stdout}${packed.stderr}`);
  const portalPkg = join(pkgs, "dev.mini.portal.minipkg");

  // First run: an operator and a team on a fresh portal, then the portal is stopped, as for an offline import.
  await startPortal();
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(portalLog)?.[1];
  if (!code) throw new Error("the portal printed no setup code");
  const reg = await api("POST", "/auth/register", null, { email: OPERATOR, name: "Operator", password: PASSWORD, setupCode: code });
  if (reg.status >= 300) throw new Error(`register ${reg.status}`);
  const token = reg.json.token;
  const org = (await api("POST", "/orgs", token, { name: "Acme", slug: "acme" })).json.org.id;
  const ws = (await api("POST", `/orgs/${org}/workspaces`, token, { name: "Eng" })).json.workspace.id;
  const before = await catalogShape(token);
  await stopPortal();

  const good = makeBundle("bundle-good", { bundleVersion: 1, appVersion: "1.0.0", signer: trusted });
  const bad = makeBundle("bundle-bad", { bundleVersion: 2, appVersion: "1.1.0", signer: stranger });

  await check("importing the good bundle with the shipped command succeeds on a stopped portal", async () => {
    const r = mini(["portal", "import-bundle", good, "--trusted-key", trusted.hex, "--operator", OPERATOR, "--data", portalData]);
    if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stdout}${r.stderr}`);
  });

  await startPortal();
  const afterGood = await catalogShape(token);
  await check("the portal's catalog now lists the imported app, and everything that was there before", async () => {
    if (!afterGood.includes(`${APP}@1.0.0`)) throw new Error(`not listed: ${afterGood}`);
    for (const l of before) if (!afterGood.includes(l)) throw new Error(`${l} disappeared`);
  });

  // The operator's host, signed in to this portal, and the Portal app in the browser.
  session = await setup(); // honours --binary
  host = session.host;
  host.install = async (appId) => {
    if ((await call("GET", `/api/v1/apps/${appId}`)).status === 200) return;
    const { json: r } = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: portalPkg } });
    if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  };
  const call = async (method, path, body) => {
    const r = await fetch(`${host.url}${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  const acct = await call("POST", "/api/v1/accounts", { portalUrl: base, email: OPERATOR, password: PASSWORD });
  if (acct.status !== 200) throw new Error(`host could not sign in to the portal: ${acct.status} ${JSON.stringify(acct.json)}`);
  const ctx = await call("PUT", "/api/v1/contexts/active", { account: acct.json.id, org, workspace: `${acct.json.id}/${ws}` });
  if (ctx.status >= 300) throw new Error(`could not select the context: ${ctx.status}`);
  // The borrowed dev shell hands every app a local context; this page is the operator's portal workspace instead.
  const portalCtx = { account: acct.json.id, org, workspace: `${acct.json.id}/${ws}` };
  const shellHtml = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../dev-host/shell.html"), "utf8").replace('context: { workspace: "local:dev" }', `context: ${JSON.stringify(portalCtx)}`);
  host.workspaceId = portalCtx.workspace;
  // lib.open() installs its own /shell route after onPage runs and the later route wins, so swap the page's route() for this one URL.
  const serveOperatorShell = (pg) => {
    const route = pg.route.bind(pg);
    pg.route = (url, handler) => route(url, String(url).endsWith("/shell*") ? (r) => r.fulfill({ contentType: "text/html", body: shellHtml }) : handler);
  };

  const openCatalog = async () => {
    const { page, frame } = await session.open("dev.mini.portal", { w: 1100, h: 700, onPage: serveOperatorShell });
    await frame.getByRole("button", { name: /^Catalog/ }).first().click({ timeout: 15000 });
    await frame.getByRole("heading", { name: "Catalog" }).first().waitFor({ timeout: 15000 });
    return { page, frame };
  };

  // The Catalog screen lists what the org has been offered: the operator offers the imported app to the organisation.
  const offered = await api("POST", `/packages/${APP}/versions/1.0.0/listings`, token, { scopeKind: "org", scopeId: org });
  if (offered.status >= 300) throw new Error(`could not offer the imported app to the org: ${offered.status} ${JSON.stringify(offered.json)}`);

  let view = await openCatalog();
  await check("Catalog shows the app with an Origin column naming the bundle's source and signer", async () => {
    await view.frame.getByText("Private notes").first().waitFor({ timeout: 15000 });
    await view.frame.getByText("Origin", { exact: true }).first().waitFor({ timeout: 5000 });
    await view.frame.getByText(/Imported from acme export · signed by [0-9a-f]{12}…/).first().waitFor({ timeout: 5000 });
  });
  await check("Catalog shows the operator the result of the last import", async () => {
    const t = await view.frame.locator("body").innerText();
    if (!/accepted|imported|valid|1 app/i.test(t)) throw new Error(`no import result on the page:\n${t.slice(0, 800)}`);
  });
  await check("the portal reports the same thing over HTTP (operator sees the result, origins are recorded)", async () => {
    const r = await api("GET", "/catalog/bundle", token);
    if (r.status !== 200 || r.json.lastImport?.outcome !== "valid" || !r.json.origins?.[`${APP}@1.0.0`]) throw new Error(JSON.stringify(r));
  });
  await view.page.close();
  await stopPortal();

  await check("importing a bundle signed by a key the operator does not trust is refused, and says so", async () => {
    const r = mini(["portal", "import-bundle", bad, "--trusted-key", trusted.hex, "--operator", OPERATOR, "--data", portalData]);
    if (r.status !== 2 || !/broken_signature/.test(r.stdout)) throw new Error(`exit ${r.status}: ${r.stdout}${r.stderr}`);
  });

  await startPortal();
  await check("the catalog is unchanged after the refused import", async () => {
    const afterBad = await catalogShape(token);
    if (JSON.stringify(afterBad) !== JSON.stringify(afterGood)) throw new Error(`before ${afterGood}\nafter  ${afterBad}`);
    if (afterBad.includes(`${APP}@1.1.0`)) throw new Error("the refused version is listed");
  });
  view = await openCatalog();
  await check("Catalog tells the operator why the last import was refused", async () => {
    await view.frame.getByText(/does not verify against the key this portal trusts/).first().waitFor({ timeout: 15000 });
  });
  await check("the previously imported app and its origin are still shown", async () => {
    await view.frame.getByText("Private notes").first().waitFor({ timeout: 5000 });
    await view.frame.getByText(/Imported from acme export/).first().waitFor({ timeout: 5000 });
  });
  await check("a refused import left the portal's recorded result as a refusal over HTTP", async () => {
    const r = await api("GET", "/catalog/bundle", token);
    if (r.json.lastImport?.outcome !== "broken_signature") throw new Error(JSON.stringify(r.json));
  });
} catch (e) {
  await check("the scenario ran to the end", async () => { throw e; });
} finally {
  await session?.close().catch(() => {});
  await stopPortal();
  rmSync(tmp, { recursive: true, force: true });
}
done(session?.errors?.filter((m) => !/favicon|Failed to load resource/.test(m)));
