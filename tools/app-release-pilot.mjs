#!/usr/bin/env node
// Pilot of an independent app release: install v1, upgrade to v2, roll back, and refuse bad packages, all
// against a DISPOSABLE host and a DISPOSABLE local portal. Nothing here touches your profile or a real catalog.
//
//   node tools/app-release-pilot.mjs --scratch DIR [--host-port 7423] [--portal-port 17423] [--bin target/debug/mini]
//
// Needs a built `mini` and apps/notes/dist (scripts/build.sh --headless). Exits 1 on the first failed check.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const scratch = resolve(arg("scratch", ""));
if (!arg("scratch")) { console.error("--scratch DIR is required (a disposable folder)"); process.exit(2); }
const HP = Number(arg("host-port", "7423")), PP = Number(arg("portal-port", "17423"));
const BIN = resolve(arg("bin", "target/debug/mini"));
const PORTAL = `http://127.0.0.1:${PP}`;
const home = join(scratch, "profile"), pdata = join(scratch, "portal"), pk = join(scratch, "pk");
// The scratch folder is wiped, so only ever wipe one this script created: it must be missing, empty, or
// carry the marker from an earlier pilot run. Anything else (the repo, $HOME, a real profile) is refused.
const MARKER = join(scratch, ".mini-release-pilot");
if (existsSync(scratch) && readdirSync(scratch).length > 0 && !existsSync(MARKER)) {
  console.error(`refusing to wipe ${scratch}: not empty and not a previous pilot scratch folder`);
  process.exit(2);
}
rmSync(scratch, { recursive: true, force: true });
for (const d of [home, pdata, pk]) mkdirSync(d, { recursive: true });
writeFileSync(MARKER, "scratch folder for tools/app-release-pilot.mjs; safe to delete\n");

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); if (!ok) throw new Error(name); };
const mini = (args) => spawnSync(BIN, args, { env: { ...process.env, MINI_HOME: home }, encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const stop = () => procs.forEach((p) => p.kill());
process.on("exit", stop);

// Two versions of Notes under a third-party id (first-party ids are reserved and never come from a portal).
function stage(v, minHost) {
  const d = join(pk, `d${v}`);
  cpSync(resolve("apps/notes/dist"), d, { recursive: true });
  const m = JSON.parse(readFileSync(join(d, "manifest.json"), "utf8"));
  Object.assign(m, { id: "com.pilot.notes", name: "Notes Pilot", version: v, publisher: { id: "pilot", name: "Pilot" } });
  if (minHost) m.minHost = minHost;
  writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
  const out = join(pk, `notes-${v}.minipkg`);
  const r = mini(["app", "pack", d, "--out", out]);
  check(`pack ${v}`, r.status === 0, r.stderr.trim());
  return { file: out, sha: /sha256 ([0-9a-f]{64})/.exec(r.stdout)[1] };
}

const rt = () => JSON.parse(readFileSync(join(home, "runtime.json"), "utf8"));
async function host(method, path, body) {
  const r = await fetch(`http://127.0.0.1:${HP}/api/v1${path}`, { method, headers: { authorization: "Bearer " + rt().shellToken, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
async function portal(method, path, body, token, form) {
  const r = await fetch(`${PORTAL}/portal/v1${path}`, { method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(form ? {} : { "content-type": "application/json" }) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
async function waitFor(fn, what) { for (let i = 0; i < 60; i++) { try { if (await fn()) return; } catch {} await sleep(500); } throw new Error("timeout: " + what); }

async function main() {
  const v1 = stage("1.0.0"), v2 = stage("1.1.0");
  const tooNew = stage("2.0.0", "99.0.0");

  // Disposable portal (prints a one-time setup code) and host.
  let portalOut = "";
  const pp = spawn(BIN, ["portal", "--data", pdata, "--listen", `127.0.0.1:${PP}`]); procs.push(pp);
  pp.stdout.on("data", (d) => (portalOut += d));
  await waitFor(() => /Setup code: ([\w-]+)/.test(portalOut), "portal start");
  const code = /Setup code: ([\w-]+)/.exec(portalOut)[1];
  const hp = spawn(BIN, ["serve", "--port", String(HP), "--profile", home], { stdio: "ignore" }); procs.push(hp);
  await waitFor(() => existsSync(join(home, "runtime.json")) && fetch(`http://127.0.0.1:${HP}/api/v1/apps`, { headers: { authorization: "Bearer " + rt().shellToken } }).then((r) => r.ok), "host start");
  const hostPid = hp.pid;

  const creds = { email: "pilot@example.test", password: "pilot-pass-1234" };
  await portal("POST", "/auth/register", { ...creds, name: "Pilot", setupCode: code });
  const token = (await portal("POST", "/auth/login", creds)).body.token;
  const publish = async (f) => { const fd = new FormData(); fd.set("file", new Blob([readFileSync(f)]), "x.minipkg"); fd.set("scopeKind", "user"); return portal("POST", "/packages", null, token, fd); };
  check("publish v1 to the disposable portal", (await publish(v1.file)).status === 200);
  const acct = (await host("POST", "/accounts", { portalUrl: PORTAL, ...creds })).body.id;
  check("host connected to the disposable portal", !!acct);

  // Neighbour: a second installed app that must be untouched by the pilot app's lifecycle.
  await host("POST", "/apps/install", { source: { kind: "catalog", packageId: "dev.mini.terminal", from: "local" }, trustFirstParty: true });
  const neighbour = () => host("GET", "/apps").then((r) => (r.body.apps ?? r.body).find((a) => a.id === "dev.mini.terminal"));
  const n0 = await neighbour();
  check("neighbour installed", !!n0);

  // Test 1: install from the portal, verified against the checksum, with a permission review.
  const src = (v, sha) => ({ source: { kind: "catalog", packageId: "com.pilot.notes", from: acct, version: v, sha256: sha } });
  const bad = await host("POST", "/apps/install", src("1.0.0", "00".repeat(32)));
  check("trust: wrong checksum refused", bad.status === 409, bad.body?.error?.message);
  const rv = await host("POST", "/apps/install", src("1.0.0", v1.sha));
  check("install asks for a permission review", rv.body.status === "review" && rv.body.review.capabilities.length > 0);
  const ok1 = await host("POST", "/apps/install/confirm", { reviewId: rv.body.review.id, grants: [] });
  check("install v1 confirmed", ok1.body.status === "installed" && ok1.body.app.version === "1.0.0");

  // State: data (headless action, no UI open) and a setting.
  const made = mini(["call", "notes.create.v1", JSON.stringify({ text: "pilot note\n#pilot" })]);
  check("headless action ran with no UI open", made.status === 0, made.stdout.includes("n_") ? "created" : made.stderr);
  check("setting saved", (await host("PUT", "/apps/com.pilot.notes/settings", { sort: "title" })).status === 200);
  const noteCount = () => (mini(["call", "notes.list.v1", "{}"]).stdout.match(/"id": "n_/g) ?? []).length;
  const before = noteCount();

  // Test 2: upgrade in place. Only a valid, newer, same-publisher package is offered.
  await publish(v2.file);
  const offers = await host("GET", "/updates");
  check("v1.1.0 is offered", offers.body.updates.some((u) => u.appId === "com.pilot.notes" && u.version === "1.1.0"));
  const up = await host("POST", "/apps/com.pilot.notes/update", {});
  check("upgrade in place", up.body.status === "updated" && up.body.app.version === "1.1.0");
  check("data survived upgrade", noteCount() === before);
  check("settings survived upgrade", (await host("GET", "/apps/com.pilot.notes/settings")).body.sort === "title");
  check("new version is on probation", (await host("GET", "/updates")).body.probation.some((p) => p.appId === "com.pilot.notes"));

  // Test 3: rollback after the shell reports the new version did not start. No rebuild, no host restart.
  const rb = await host("POST", "/apps/com.pilot.notes/started", { ok: false, error: "pilot: screen blank" });
  check("rollback to 1.0.0", rb.body.rolledBack === true && rb.body.version === "1.0.0");
  check("data survived rollback", noteCount() === before);
  check("settings survived rollback", (await host("GET", "/apps/com.pilot.notes/settings")).body.sort === "title");

  // Refusals leave the installed app alone.
  const reserved = stage("1.0.0");
  const man = join(pk, "d1.0.0", "manifest.json");
  const m = JSON.parse(readFileSync(man, "utf8")); m.id = "dev.mini.fake"; writeFileSync(man, JSON.stringify(m));
  mini(["app", "pack", join(pk, "d1.0.0"), "--out", join(pk, "res.minipkg")]);
  const r1 = mini(["app", "install", tooNew.file, "--yes"]);
  check("compat: minHost 99.0.0 refused", r1.status !== 0 && /needs Mini 99/.test(r1.stderr), r1.stderr.trim());
  const r2 = mini(["app", "install", join(pk, "res.minipkg"), "--yes"]);
  check("trust: reserved dev.mini.* id refused from a file", r2.status !== 0 && /reserved/.test(r2.stderr));
  writeFileSync(join(pk, "trunc.minipkg"), readFileSync(v2.file).subarray(0, 3000));
  const r3 = mini(["app", "install", join(pk, "trunc.minipkg"), "--yes"]);
  check("integrity: truncated archive refused", r3.status !== 0);
  const still = (await host("GET", "/apps")).body;
  check("installed version unchanged after refusals", (still.apps ?? still).find((a) => a.id === "com.pilot.notes").version === "1.0.0");

  // The neighbour never restarted: same install record, same host process.
  const n1 = await neighbour();
  check("neighbour untouched (installedAt, version)", n1.installedAt === n0.installedAt && n1.version === n0.version);
  check("host process never restarted", !hp.killed && hp.exitCode === null && hp.pid === hostPid);

  // Uninstall removes the app and its worker; data is kept unless purged.
  const un = await host("DELETE", "/apps/com.pilot.notes");
  check("uninstall", un.status === 200 && un.body.purged === false);
  const gone = mini(["call", "notes.list.v1", "{}", "--no-wait"]);
  check("its actions are gone after uninstall", gone.status !== 0 || /not_found|No installed app/.test(gone.stdout + gone.stderr));
}

main().then(() => { console.log(`\n${results.length}/${results.length} checks passed`); process.exit(0); }, (e) => { console.error("\nPILOT FAILED:", e.message); process.exit(1); });
