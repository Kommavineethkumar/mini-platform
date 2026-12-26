// Prompt 4: the independent app release lifecycle, end to end, on a DISPOSABLE profile and a DISPOSABLE local portal.
// Extends tools/app-release-pilot.mjs (install, upgrade, rollback, refusals) with what that pilot leaves out:
//   * an upgrade whose verification fails (empty background code) is refused and the installed version stays;
//   * an upgrade that adds a permission installs nothing until the review is confirmed, and grants carry across versions;
//   * the minHost and maxHost range at its edges (older, equal, the final release of this prerelease, far newer), a range that is not
//     versions, and an update outside the range (refused, the installed version keeps running);
//   * placement (the saved layout), settings and data survive upgrade, rollback and a failed upgrade;
//   * a LIVE neighbour: a Terminal PTY session keeps the same id and process through the whole lifecycle;
//   * package-owned work: a PTY the pilot app spawned is killed by Stop, and by uninstall.
//   * data migration (Task 13): a higher `dataVersion` runs the app's `migrateData` before the version opens; a failed migration
//     leaves the old version and its data as they were; a rollback puts the data from before back; an older `dataVersion` is refused.
// No UI is opened; every step goes through the host API or the `mini` CLI. Nothing is published outside the scratch portal.
//
//   node tools/e2e/app-release.e2e.mjs --binary target/debug/mini [--scratch DIR] [--evidence FILE]
//
// Needs apps/notes/dist (pnpm --dir apps/notes build) and a `mini` built with dev.mini.terminal in its local catalog.
// Exit 1 when a required check fails. It has no known gaps since Task 13 turned the data-migration gap into checks; the summary
// line and the evidence file keep their `gaps` count (0) so the gate list reads them the same way.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, platform, release, arch } from "node:os";
import { join, resolve } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BIN = resolve(arg("binary", process.env.MINI_E2E_BINARY ?? "target/debug/mini"));
if (!existsSync(BIN)) { console.error(`no mini binary at ${BIN} (pass --binary)`); process.exit(2); }
if (!existsSync(resolve("apps/notes/dist/manifest.json"))) { console.error("apps/notes/dist is missing: pnpm --dir apps/notes build"); process.exit(2); }

// The scratch folder is wiped at the end, so it must be one this scenario made (fresh mkdtemp, or a marked earlier run).
const scratch = arg("scratch") ? resolve(arg("scratch")) : mkdtempSync(join(tmpdir(), "mini-release-e2e-"));
const MARKER = join(scratch, ".mini-release-e2e");
if (existsSync(scratch) && readdirSync(scratch).length > 0 && !existsSync(MARKER)) { console.error(`refusing to use ${scratch}: not empty and not marked`); process.exit(2); }
rmSync(scratch, { recursive: true, force: true });
const home = join(scratch, "profile"), pdata = join(scratch, "portal"), pk = join(scratch, "pk");
for (const d of [home, pdata, pk]) mkdirSync(d, { recursive: true });
writeFileSync(MARKER, "scratch folder for tools/e2e/app-release.e2e.mjs; safe to delete\n");
const real = join(process.env.HOME ?? "", "Library/Application Support/Mini");
if (resolve(home).startsWith(real)) { console.error("refusing to run against the real profile"); process.exit(2); }

const results = [];
let failed = 0;
const check = (area, name, ok, detail = "") => {
  detail = String(detail ?? "").replaceAll(scratch, "<scratch>");
  results.push({ area, name, kind: "check", ok: !!ok, detail });
  console.log(`${ok ? "  ok  " : "  FAIL"} [${area}] ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) failed++;
  return !!ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const mini = (args) => spawnSync(BIN, args, { env: { ...process.env, MINI_HOME: home }, encoding: "utf8" });
const procs = [];
const strays = new Set();
const cleanup = () => { for (const p of procs) p.kill(); for (const pid of strays) { try { process.kill(pid, "SIGKILL"); } catch {} } };
process.on("exit", cleanup);

const HOST_VERSION = (mini(["--version"]).stdout.match(/(\d+\.\d+\.\d+[\w.-]*)/) ?? [])[1] ?? "unknown";
const APP = "com.pilot.notes";

// ------------------------------------------------------------------ packages
/** One version of Notes under a third-party id. `edit(manifest, dir)` changes the copy before it is packed. */
function stage(tag, version, edit) {
  const d = join(pk, `d-${tag}`);
  cpSync(resolve("apps/notes/dist"), d, { recursive: true });
  const m = JSON.parse(readFileSync(join(d, "manifest.json"), "utf8"));
  Object.assign(m, { id: APP, name: "Notes Pilot", version, publisher: { id: "pilot", name: "Pilot" } });
  // host.pty lets the pilot own a long-running process, so uninstall/stop can be shown to end package-owned work.
  m.capabilities = [...m.capabilities.filter((c) => c.id !== "host.pty"), { id: "host.pty", reason: "Pilot: own a background process" }];
  edit?.(m, d);
  writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
  const out = join(pk, `${tag}.minipkg`);
  const r = mini(["app", "pack", d, "--out", out]);
  if (r.status !== 0) return { file: out, packErr: (r.stderr || r.stdout).trim() };
  return { file: out, sha: /sha256 ([0-9a-f]{64})/.exec(r.stdout)?.[1] };
}

/** A one-screen package with no actions, so several can sit beside the pilot without claiming its action ids. */
function stageMinimal(tag, id, extra) {
  const d = join(pk, `d-${tag}`);
  mkdirSync(join(d, "ui"), { recursive: true });
  writeFileSync(join(d, "ui/index.html"), "<!doctype html><title>compat</title><div id=app>compat</div>");
  const m = { schema: "mini.app/v1", id, name: `Compat ${tag}`, version: "1.0.0", publisher: { id: "pilot", name: "Pilot" }, description: "Release pilot compatibility probe.",
    entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Compat", slots: ["pane"], default: "pane" }], capabilities: [] };
  Object.assign(m, extra);
  writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
  const out = join(pk, `${tag}.minipkg`);
  const r = mini(["app", "pack", d, "--out", out]);
  return r.status === 0 ? { file: out, sha: /sha256 ([0-9a-f]{64})/.exec(r.stdout)?.[1] } : { file: out, packErr: (r.stderr || r.stdout).trim() };
}

// ------------------------------------------------------------------ host + portal
let HP, PORTAL, hp;
const rt = () => JSON.parse(readFileSync(join(home, "runtime.json"), "utf8"));
async function req(base, method, path, body, token, form) {
  const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(form ? {} : { "content-type": "application/json" }) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
const host = (m, p, b, tok) => req(`http://127.0.0.1:${HP}/api/v1`, m, p, b, tok ?? rt().shellToken);
const portal = (m, p, b, tok, form) => req(`${PORTAL}/portal/v1`, m, p, b, tok, form);
async function waitFor(fn, what) { for (let i = 0; i < 80; i++) { try { if (await fn()) return; } catch {} await sleep(250); } throw new Error("timeout: " + what); }
const appRow = async (id) => { const r = (await host("GET", "/apps")).body; return (r.apps ?? r).find((a) => a.id === id); };
/** The shell's startup report: the host accepts it only for the exact installation (scope, sha256, installedAt), as ui/shell's api.started sends it. */
const started = async (id, ok, error) => {
  const a = await appRow(id);
  return host("POST", `/apps/${id}/started`, { scope: a?.scope, sha256: a?.sha256, installedAt: a?.installedAt, ok, error });
};
const appToken = async (id) => (await host("POST", `/apps/${id}/token`, {})).body.token;
const spawnPty = async (tok, name) => host("POST", "/cap/host.pty/spawn", { shell: "/bin/sleep", args: ["600"], name, cwd: home }, tok);
/** Key-order-independent JSON (the host stores objects with sorted keys). */
const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const noteCount = () => (mini(["call", "notes.list.v1", "{}"]).stdout.match(/"id": "n_/g) ?? []).length;

async function main() {
  console.log(`host ${HOST_VERSION} on ${platform()} ${release()} ${arch()}; scratch ${scratch}`);
  // Staged versions. Every one is built from the same dist; only the manifest (and, for the broken one, a file) differ.
  const v100 = stage("v100", "1.0.0");
  const v110 = stage("v110", "1.1.0");
  const v120 = stage("v120-broken", "1.2.0", (_m, d) => writeFileSync(join(d, "worker.js"), "")); // passes the archive check, fails start
  const v130 = stage("v130-perm", "1.3.0", (m) => m.capabilities.push({ id: "net.fetch", reason: "Pilot: a new permission", constraints: { hosts: ["example.test"] } }));
  for (const [t, p] of Object.entries({ v100, v110, v120, v130 })) check("package", `pack ${t}`, p.sha, p.packErr);

  HP = await freePort(); const PP = await freePort(); PORTAL = `http://127.0.0.1:${PP}`;
  let pout = "";
  const pp = spawn(BIN, ["portal", "--data", pdata, "--listen", `127.0.0.1:${PP}`]); procs.push(pp);
  pp.stdout.on("data", (d) => (pout += d)); pp.stderr.on("data", (d) => (pout += d));
  await waitFor(() => /Setup code: ([\w-]+)/.test(pout), "portal start");
  // The keystore is a key file in the profile, never the login Keychain (a caller's own MINI_KEYSTORE still wins; see lib.mjs).
  hp = spawn(BIN, ["serve", "--port", String(HP), "--profile", home], { stdio: "ignore", env: { MINI_KEYSTORE: "keyfile", ...process.env, MINI_HOME: home } }); procs.push(hp);
  await waitFor(() => existsSync(join(home, "runtime.json")) && host("GET", "/apps").then((r) => r.status === 200), "host start");
  const hostPid = hp.pid;

  const creds = { email: "pilot@example.test", password: "pilot-pass-1234" };
  await portal("POST", "/auth/register", { ...creds, name: "Pilot", setupCode: /Setup code: ([\w-]+)/.exec(pout)[1] });
  const ptok = (await portal("POST", "/auth/login", creds)).body.token;
  const publish = async (p) => { const fd = new FormData(); fd.set("file", new Blob([readFileSync(p.file)]), "x.minipkg"); fd.set("scopeKind", "user"); return portal("POST", "/packages", null, ptok, fd); };
  const acct = (await host("POST", "/accounts", { portalUrl: PORTAL, ...creds })).body.id;
  check("setup", "host connected to the scratch portal (no production catalog)", acct && PORTAL.startsWith("http://127.0.0.1:"));

  // ---------------------------------------------------------------- neighbour: a live Terminal session
  await host("POST", "/apps/install", { source: { kind: "catalog", packageId: "dev.mini.terminal", from: "local" }, trustFirstParty: true });
  const t0 = await appRow("dev.mini.terminal");
  check("neighbour", "Terminal installed from the bundled catalog", t0);
  const nb = await spawnPty(await appToken("dev.mini.terminal"), "neighbour");
  const nbId = nb.body?.id, nbPid = nb.body?.pid;
  if (nbPid) strays.add(nbPid);
  check("neighbour", "Terminal session open (PTY running)", nbId && nbPid && alive(nbPid), nb.body?.error?.message ?? `session ${nbId}`);

  // ---------------------------------------------------------------- install v1
  check("trust", "publish 1.0.0 to the scratch portal", (await publish(v100)).status === 200);
  const src = (v, sha) => ({ source: { kind: "catalog", packageId: APP, from: acct, version: v, sha256: sha } });
  const bad = await host("POST", "/apps/install", src("1.0.0", "00".repeat(32)));
  check("trust", "install with a wrong checksum is refused", bad.status === 409, bad.body?.error?.message);
  const rv = await host("POST", "/apps/install", src("1.0.0", v100.sha));
  const asked = rv.body.review?.capabilities?.map((c) => c.id) ?? [];
  check("permissions", "install opens a permission review listing host.pty", rv.body.status === "review" && asked.includes("host.pty"), asked.join(","));
  const ok1 = await host("POST", "/apps/install/confirm", { reviewId: rv.body.review.id, grants: ["host.pty"] });
  check("install", "1.0.0 installed after the review", ok1.body.status === "installed" && ok1.body.app.version === "1.0.0");

  // State: data written by a headless action, a setting, and a placement in the saved layout.
  const made = mini(["call", "notes.create.v1", JSON.stringify({ text: "pilot note\n#pilot" })]);
  check("headless", "notes.create.v1 runs through `mini call` with no UI open", made.status === 0 && made.stdout.includes("n_"), made.stderr.trim());
  check("state", "setting saved", (await host("PUT", `/apps/${APP}/settings`, { sort: "title" })).status === 200);
  const layout = { mode: "2", panes: [{ app: APP, view: "main", slot: "pane" }, { app: "dev.mini.terminal", view: "main", slot: "pane", session: nbId }] };
  check("state", "placement saved (layout with the pilot beside the terminal)", (await host("PUT", "/layout", layout)).status === 200);
  const same = async () => canon((await host("GET", "/layout")).body) === canon(layout);
  const settingsKept = async () => (await host("GET", `/apps/${APP}/settings`)).body.sort === "title";
  const notes0 = noteCount();
  check("state", "one note stored", notes0 === 1, `count ${notes0}`);

  // ---------------------------------------------------------------- upgrade in place
  check("upgrade", "publish 1.1.0", (await publish(v110)).status === 200);
  const offers = (await host("GET", "/updates")).body;
  check("upgrade", "1.1.0 is offered as an update", offers.updates?.some((u) => u.appId === APP && u.version === "1.1.0"));
  const up = await host("POST", `/apps/${APP}/update`, {});
  check("upgrade", "upgrade in place to 1.1.0 (no review: no permission added)", up.body.status === "updated" && up.body.app?.version === "1.1.0", JSON.stringify(up.body).slice(0, 160));
  check("upgrade", "data survived", noteCount() === notes0);
  check("upgrade", "settings survived", await settingsKept());
  check("upgrade", "placement survived", await same());
  check("upgrade", "1.1.0 is on probation (old version kept on disk)", (await host("GET", "/updates")).body.probation?.some((p) => p.appId === APP));
  mini(["call", "notes.create.v1", JSON.stringify({ text: "written by 1.1.0" })]);
  const notes1 = noteCount();

  // ---------------------------------------------------------------- rollback
  const rb = await started(APP, false, "pilot: screen blank");
  check("rollback", "a failed start on probation rolls back to 1.0.0", rb.body.rolledBack === true && rb.body.version === "1.0.0");
  check("rollback", "data survived, including the note 1.1.0 wrote", noteCount() === notes1 && notes1 === notes0 + 1, `count ${noteCount()}`);
  check("rollback", "settings survived", await settingsKept());
  check("rollback", "placement survived", await same());
  const g1 = (await host("GET", `/apps/${APP}`)).body;
  const pty1 = (g1.grants ?? []).find((g) => g.capability === "host.pty")?.decision;
  check("rollback", "host.pty grant restored with 1.0.0", pty1 === "allow", `host.pty=${pty1}`);
  const hist = (await host("GET", `/apps/${APP}`)).body;
  check("rollback", "update history records the rollback", JSON.stringify(hist).includes("rolled-back"));

  // ---------------------------------------------------------------- failed verification on upgrade
  check("recovery", "publish 1.2.0 (empty worker.js)", (await publish(v120)).status === 200);
  const br = await host("POST", `/apps/${APP}/update`, { version: "1.2.0" });
  check("recovery", "1.2.0 is refused by the start check", br.status === 409 && br.body?.error?.detail?.reason === "update_failed", br.body?.error?.message);
  check("recovery", "1.0.0 is still installed and runs", (await appRow(APP))?.version === "1.0.0" && noteCount() === notes1);
  check("recovery", "settings and placement untouched by the failed upgrade", (await settingsKept()) && (await same()));

  // ---------------------------------------------------------------- upgrade that adds a permission
  check("permissions", "publish 1.3.0 (adds net.fetch)", (await publish(v130)).status === 200);
  const pr = await host("POST", `/apps/${APP}/update`, { version: "1.3.0" });
  check("permissions", "1.3.0 opens a review instead of installing", pr.body.status === "review", JSON.stringify(pr.body).slice(0, 160));
  check("permissions", "nothing installed while the review is open", (await appRow(APP))?.version === "1.0.0");
  const addedIds = JSON.stringify(pr.body.review ?? {});
  check("permissions", "the review names the added permission", addedIds.includes("net.fetch"));
  const conf = await host("POST", "/apps/install/confirm", { reviewId: pr.body.review?.id, grants: ["host.pty"] });
  check("permissions", "confirming the review installs 1.3.0", conf.body.status === "installed" && conf.body.app?.version === "1.3.0", JSON.stringify(conf.body).slice(0, 160));
  const g3 = (await host("GET", `/apps/${APP}`)).body.grants ?? [];
  const dec = (cap) => g3.find((g) => g.capability === cap)?.decision;
  check("permissions", "after the review: host.pty allowed, net.fetch denied", dec("host.pty") === "allow" && dec("net.fetch") === "deny", `host.pty=${dec("host.pty")} net.fetch=${dec("net.fetch")}`);
  check("permissions", "data, settings and placement survive the reviewed upgrade", noteCount() === notes1 && (await settingsKept()) && (await same()));

  // ---------------------------------------------------------------- compatibility: minHost range
  const compat = [
    ["absent", undefined, true],
    ["older 0.1.0", "0.1.0", true],
    [`equal ${HOST_VERSION}`, HOST_VERSION, true],
    ["final 0.1.1 (newer than this prerelease)", "0.1.1", false],
    ["far newer 99.0.0", "99.0.0", false],
  ];
  const matrix = [];
  for (const [label, minHost, accept] of compat) {
    const id = `com.pilot.compat${matrix.length}`;
    const p = stageMinimal(`compat${matrix.length}`, id, minHost ? { minHost } : {});
    const r = p.sha ? mini(["app", "install", p.file, "--yes"]) : { status: 1, stderr: p.packErr };
    const got = r.status === 0;
    matrix.push({ minHost: minHost ?? "(none)", host: HOST_VERSION, installed: got, message: (r.stderr || "").trim() });
    check("compat", `minHost ${label} → ${accept ? "installs" : "refused"}`, got === accept, (r.stderr || "").trim());
    if (!accept) check("compat", `minHost ${label}: the refusal reads "needs Mini ${minHost} or newer ... Update Mini first, then install or update this app."`, (r.stderr || "").includes(`needs Mini ${minHost} or newer (it declares Mini ${minHost} or newer), and this is Mini ${HOST_VERSION}. Update Mini first, then install or update this app.`), (r.stderr || "").trim().slice(0, 300));
    if (got) await host("DELETE", `/apps/${id}?purge=1`);
  }
  // maxHost is the inclusive upper bound; minHost and maxHost together make the range an app declares.
  const ranges = [
    ["maxHost 0.1.0 (below this host)", { maxHost: "0.1.0" }, false, /0\.1\.0/],
    ["maxHost 0.0.1 (far below)", { maxHost: "0.0.1" }, false, /0\.0\.1/],
    [`maxHost equal ${HOST_VERSION}`, { maxHost: HOST_VERSION }, true],
    ["maxHost 99.0.0 (above this host)", { maxHost: "99.0.0" }, true],
    ["minHost 0.1.0 + maxHost 99.0.0 (inside)", { minHost: "0.1.0", maxHost: "99.0.0" }, true],
    ["minHost 0.0.1 + maxHost 0.0.9 (below)", { minHost: "0.0.1", maxHost: "0.0.9" }, false, /0\.0\.1 to 0\.0\.9/],
    ["minHost 2.0.0 + maxHost 1.0.0 (backwards)", { minHost: "2.0.0", maxHost: "1.0.0" }, false, /minHost/],
    ["maxHost banana (not a version)", { maxHost: "banana" }, false, /maxHost/],
  ];
  const noUnknown = [];
  for (const [label, extra, accept, message] of ranges) {
    const id = `com.pilot.range${matrix.length}`;
    const p = stageMinimal(`range${matrix.length}`, id, extra);
    const r = p.sha ? mini(["app", "install", p.file, "--yes"]) : { status: 1, stderr: p.packErr };
    const got = r.status === 0;
    const err = (r.stderr || "").trim();
    matrix.push({ ...extra, host: HOST_VERSION, installed: got, message: err });
    check("compat", `${label} → ${accept ? "installs" : "refused"}`, got === accept, err);
    if (message) check("compat", `${label}: the refusal names the range and this host`, message.test(err) && (extra.maxHost === "banana" || extra.minHost === "2.0.0" || err.includes(HOST_VERSION)), err);
    if (!got) check("compat", `${label}: nothing registered`, !(await appRow(id)));
    if (got) await host("DELETE", `/apps/${id}?purge=1`);
    noUnknown.push(/unknown/i.test(err));
  }
  check("compat", "maxHost is a known manifest field (no unknown-field warning)", !noUnknown.some(Boolean));

  // An update outside the declared range is refused and the installed version keeps working.
  const v140 = stage("v140-range", "1.4.0", (m) => { m.minHost = "0.1.0"; m.maxHost = "0.1.0"; });
  check("compat-update", "publish 1.4.0 (declares maxHost 0.1.0)", (await publish(v140)).status === 200);
  const before = await appRow(APP);
  const notesBefore = noteCount();
  const refused = await host("POST", `/apps/${APP}/update`, { version: "1.4.0" });
  const badMsg = JSON.stringify(refused.body);
  check("compat-update", "an update outside the range is refused with the range and this host", refused.status >= 400 && /0\.1\.0/.test(badMsg) && badMsg.includes(HOST_VERSION), badMsg.slice(0, 200));
  const refusedText = String(refused.body?.error?.message ?? "");
  check("compat-update", "the refusal text is exactly the host_too_new wording", refusedText.endsWith(`(it declares Mini 0.1.0 to 0.1.0), and this is Mini ${HOST_VERSION}. Install a version of the app made for this Mini, or use an older Mini.`) && refused.body?.error?.detail?.reason === "host_too_new", refusedText.slice(0, 300));
  const after = await appRow(APP);
  check("compat-update", "the installed version stays in place and enabled", after?.version === before?.version && after?.enabled === before?.enabled, `${before?.version} -> ${after?.version}`);
  check("compat-update", "it still runs: a call reaches it and its data is all there", mini(["call", "notes.list.v1", "{}"]).status === 0 && noteCount() === notesBefore && notesBefore > 0, `count ${noteCount()} (was ${notesBefore})`);

  // ---------------------------------------------------------------- package-owned work
  let ptok2 = await appToken(APP);
  const w1 = await spawnPty(ptok2, "pilot-owned-1");
  if (w1.body?.pid) strays.add(w1.body.pid);
  check("owned-work", "pilot app spawns its own PTY process (granted host.pty)", w1.body?.pid && alive(w1.body.pid), w1.body?.error?.message ?? `session ${w1.body?.id}`);
  const st = await host("POST", `/apps/${APP}/stop`, {});
  await sleep(500);
  check("owned-work", "Stop ends the pilot's PTY process", w1.body?.pid && !alive(w1.body.pid), JSON.stringify(st.body).slice(0, 120));
  check("neighbour", "Stop of the pilot did not touch the Terminal session", alive(nbPid));

  ptok2 = await appToken(APP);
  const w2 = await spawnPty(ptok2, "pilot-owned-2");
  if (w2.body?.pid) strays.add(w2.body.pid);
  check("owned-work", "pilot app spawns a second PTY process", w2.body?.pid && alive(w2.body.pid));
  const un = await host("DELETE", `/apps/${APP}`);
  check("uninstall", "uninstall (keep data)", un.status === 200 && un.body.purged === false);
  // No sleep: uninstall returns only once the terminal has exited (a shell that ignores hang-up is killed first).
  check("owned-work", "uninstall ends the PTY the pilot spawned", w2.body?.pid && !alive(w2.body.pid), "uninstall runs the same stop as Stop before removing anything");
  check("neighbour", "uninstall of the pilot did not touch the Terminal session", alive(nbPid));
  const gone = mini(["call", "notes.list.v1", "{}", "--no-wait"]);
  check("uninstall", "its actions are gone after uninstall", gone.status !== 0 || /not_found|No installed app/.test(gone.stdout + gone.stderr));
  check("uninstall", "its app token no longer works", (await host("POST", "/cap/host.pty/list", {}, ptok2)).status >= 400);

  // Reinstall: data kept by a non-purging uninstall comes back (the safe way back after a bad removal).
  const rv2 = await host("POST", "/apps/install", src("1.0.0", v100.sha));
  if (rv2.body.status === "review") await host("POST", "/apps/install/confirm", { reviewId: rv2.body.review.id, grants: [] });
  check("uninstall", "reinstalling 1.0.0 finds the kept notes", noteCount() === notes1, `count ${noteCount()}`);

  // ---------------------------------------------------------------- data migration (Task 13)
  // A version with a higher `dataVersion` exports `migrateData`; the host runs it before the version opens. This one appends
  // " [v2 <from>><to>]" to every note's text through storage.kv, as a real data migration would; `fail` makes it throw after the
  // first note; `reach` first calls another capability the app is granted (shell.views), which a migration may not use.
  const migrating = (tag, version, dataVersion, fail, reach = false) => stage(tag, version, (m, d) => {
    m.dataVersion = dataVersion;
    const w = join(d, "worker.js");
    writeFileSync(w, `${readFileSync(w, "utf8")}
export async function migrateData(input, ctx) {
  ${reach ? 'await ctx.cap("shell.views", "open", { app: "dev.mini.notes" });' : ""}
  const r = await ctx.cap("storage.kv", "list", { prefix: "note:" });
  for (const key of r?.keys ?? []) {
    const n = (await ctx.cap("storage.kv", "get", { key }))?.value;
    if (!n) continue;
    await ctx.cap("storage.kv", "set", { key, value: { ...n, text: n.text + " [v2 " + input.from + ">" + input.to + "]" } });
    ${fail ? 'throw new Error("pilot: the notes could not be converted");' : ""}
  }
  return { from: input.from, to: input.to };
}
`);
  });
  const texts = () => [...mini(["call", "notes.list.v1", "{}"]).stdout.matchAll(/"text": "((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
  const moved = () => texts().filter((t) => /\[v2 \d+>\d+\]$/.test(t)).length;
  const textsV1 = texts();
  check("migration", "the notes to migrate are there (dataVersion 0)", textsV1.length === notes1 && notes1 > 0 && moved() === 0, `texts ${textsV1.length}, notes ${notes1}`);

  const v150 = migrating("v150-migrate-fails", "1.5.0", 2, true);
  check("migration", "publish 1.5.0 (dataVersion 2, its migrateData fails after one note)", (await publish(v150)).status === 200, v150.packErr);
  const mf = await host("POST", `/apps/${APP}/update`, { version: "1.5.0" });
  check("migration", "a failed migration refuses the update (migration_failed) and names the app's error", mf.status === 409 && mf.body?.error?.detail?.reason === "migration_failed" && /could not be converted/.test(mf.body?.error?.message ?? ""), JSON.stringify(mf.body).slice(0, 200));
  check("migration", "after a failed migration 1.0.0 stays and its data is exactly as it was", (await appRow(APP))?.version === "1.0.0" && JSON.stringify(texts()) === JSON.stringify(textsV1), `moved ${moved()}`);
  const v151 = migrating("v151-migrate-reaches", "1.5.1", 2, false, true);
  check("migration", "publish 1.5.1 (dataVersion 2, its migrateData calls shell.views, which the app is granted)", (await publish(v151)).status === 200, v151.packErr);
  const mreach = await host("POST", `/apps/${APP}/update`, { version: "1.5.1" });
  check("migration", "a migration that reaches past its own storage.kv is refused (migration_failed) and says so", mreach.status === 409 && mreach.body?.error?.detail?.reason === "migration_failed" && /data migration can use only the app's own storage\.kv/.test(mreach.body?.error?.message ?? ""), JSON.stringify(mreach.body).slice(0, 240));
  check("migration", "after that refusal 1.0.0 stays and its data is exactly as it was", (await appRow(APP))?.version === "1.0.0" && JSON.stringify(texts()) === JSON.stringify(textsV1), `moved ${moved()}`);

  const v160 = migrating("v160-migrate", "1.6.0", 2, false);
  check("migration", "publish 1.6.0 (dataVersion 2 with a working migrateData)", (await publish(v160)).status === 200, v160.packErr);
  const mu = await host("POST", `/apps/${APP}/update`, { version: "1.6.0" });
  check("migration", "the update runs the migration before 1.6.0 opens", mu.status === 200 && mu.body?.status === "updated" && (await appRow(APP))?.version === "1.6.0", JSON.stringify(mu.body).slice(0, 200));
  check("migration", "every note has the new shape when 1.6.0 first reads it", moved() === notes1 && texts().length === notes1, `moved ${moved()} of ${notes1}`);
  check("migration", "the jump from data version 0 to 2 is one call with { from: 0, to: 2 }", texts().filter((t) => t.endsWith(" [v2 0>2]")).length === notes1 && texts().every((t) => !/\[v2 .*\[v2 /.test(t)), JSON.stringify(texts()).slice(0, 200));
  const mr = await started(APP, false, "pilot: screen blank");
  check("migration", "a failed start on probation rolls back to 1.0.0", mr.body?.rolledBack === true && mr.body?.version === "1.0.0", JSON.stringify(mr.body).slice(0, 200));
  check("migration", "the rollback puts the data from before the migration back, exactly", JSON.stringify(texts()) === JSON.stringify(textsV1), `moved ${moved()}`);

  const mu2 = await host("POST", `/apps/${APP}/update`, { version: "1.6.0" });
  const ok2 = await started(APP, true);
  check("migration", "1.6.0 again: migrated and kept once it starts", mu2.status === 200 && ok2.status === 200 && moved() === notes1 && (await appRow(APP))?.version === "1.6.0", `moved ${moved()}`);
  const v170 = migrating("v170-older-data", "1.7.0", 1, false);
  check("migration", "publish 1.7.0 (dataVersion 1, older than the installed data)", (await publish(v170)).status === 200, v170.packErr);
  const mo = await host("POST", `/apps/${APP}/update`, { version: "1.7.0" });
  check("migration", "a version that reads older data is refused (data_too_new) and 1.6.0 keeps its data", mo.status === 409 && mo.body?.error?.detail?.reason === "data_too_new" && (await appRow(APP))?.version === "1.6.0" && moved() === notes1, JSON.stringify(mo.body).slice(0, 200));
  // The data under app:<id>: is shared by every scope, so its version is recorded per app: a copy of 1.0.0 (dataVersion 0) in the
  // workspace scope would read data 1.6.0 already moved to version 2, and is refused there too (fix round 2, item 1).
  const ws = await host("POST", "/apps/install", { ...src("1.0.0", v100.sha), scope: { kind: "workspace" } });
  const wsDone = ws.body?.status === "review" ? await host("POST", "/apps/install/confirm", { reviewId: ws.body.review?.id, grants: ["host.pty"] }) : ws;
  const wsRows = ((await host("GET", `/apps/${APP}`)).body?.installs ?? []).filter((i) => i.scope?.kind === "workspace");
  check("migration", "an older copy in a second scope is refused (data_too_new); the data is not moved again", wsDone.status === 409 && wsDone.body?.error?.detail?.reason === "data_too_new" && wsRows.length === 0 && (await appRow(APP))?.version === "1.6.0" && moved() === notes1 && texts().every((t) => !/\[v2 .*\[v2 /.test(t)), JSON.stringify(wsDone.body).slice(0, 200));
  const pu = await host("DELETE", `/apps/${APP}?purge=1`);
  check("uninstall", "uninstall with purge", pu.status === 200 && pu.body.purged === true);

  // ---------------------------------------------------------------- neighbour and host never restarted
  const t1 = await appRow("dev.mini.terminal");
  check("neighbour", "Terminal install record unchanged (installedAt, version)", t1?.installedAt === t0?.installedAt && t1?.version === t0?.version);
  const sess = (await host("GET", "/sessions")).body;
  check("neighbour", "the same Terminal session id and process are still running", alive(nbPid) && JSON.stringify(sess).includes(nbId));
  check("host", "host process never restarted (no rebuild, same pid)", hp.exitCode === null && hp.pid === hostPid);

  return matrix;
}

const evidenceFile = arg("evidence");
main().then(
  (matrix) => finish(matrix),
  (e) => { check("run", "scenario completed", false, e.message); finish([]); },
);
function finish(matrix) {
  const checks = results.filter((r) => r.kind === "check");
  const summary = { host: HOST_VERSION, os: `${platform()} ${release()} ${arch()}`, at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed, gaps: results.filter((r) => r.kind === "gap"), compat: matrix, results };
  if (evidenceFile) writeFileSync(resolve(evidenceFile), JSON.stringify(summary, null, 2) + "\n");
  cleanup();
  rmSync(scratch, { recursive: true, force: true });
  console.log(`\n${summary.passed}/${checks.length} checks passed, ${summary.gaps.length} known gaps${summary.gaps.some((g) => g.changed) ? " (some CHANGED)" : ""}`);
  process.exit(failed ? 1 : 0);
}
