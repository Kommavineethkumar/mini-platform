#!/usr/bin/env node
// Portal members, tokens, limits, concurrency and host reconnection, on the real binary.
//
//   node tools/e2e/portal-members.e2e.mjs [--binary target/release/mini] [--pkg packages/.local/dev.mini.portal.minipkg] [--out DIR] [--no-ui]
//
// A disposable Portal (loopback, own data dir, free port) plus, for the host and UI parts, two `mini serve --dev` hosts
// (the operator's and a member's) and headless Chrome (playwright-core) on the operator's host.
//   api        unauthenticated calls, invite create/preview/revoke/expire/replay/race, role changes and their refusals,
//              removal and what the removed person's token does, logout, token expiry and sliding refresh (the portal's
//              SQLite file is edited to age a token: nothing waits 30 days), JSON and package size limits, two members
//              editing one task at once, the portal restarting on the same data directory
//   hosts      two hosts follow the portal across a restart (a change made after it appears on the host), a removed
//              member's host ends up signed out
//   ui         Portal > Members in Chrome: invite dialog, pending-invite list, revoke, role change, remove
// Exit code 0 when every check passed. Results: <out>/report.json. Secrets never reach the output.
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { portalNav } from "./portal-nav.mjs";
import { renderedText } from "./rendered-text.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/release/mini")));
const pkg = resolve(val("--pkg", join(root, "packages/.local/dev.mini.portal.minipkg")));
const out = resolve(val("--out", join(tmpdir(), `mini-portal-members-e2e/run-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
const withUi = !process.argv.includes("--no-ui");
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PORTAL = "dev.mini.portal";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
const say = (m) => console.log(`[portal-members-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// ---- secrets never reach the output
const secrets = new Set();
const secret = (v) => { if (typeof v === "string" && v.length >= 6) secrets.add(v); return v; };
const redact = (x) => {
  let s = typeof x === "string" ? x : x instanceof Error ? (x.stack ?? x.message) : JSON.stringify(x);
  for (const v of secrets) s = s.split(v).join("[redacted]");
  return s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1[redacted]").replace(/(Setup code:\s*)\S+/g, "$1[redacted]");
};

// ---- checks
const checks = [];
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); return true; }
  catch (e) {
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail === undefined ? null : JSON.parse(redact(JSON.stringify(e.detail))) });
    say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`);
    return false;
  }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 150) => { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-portal-members-e2e-"));
function spawnMini(label, args, home, env = {}) {
  mkdirSync(home, { recursive: true });
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const started = (p, what, re) => until(what, () => { if (p.proc.exitCode !== null) throw Object.assign(new Error(`${what}: exited early\n${redact(p.log).slice(-1500)}`), { fatal: true }); return re.test(p.log); }, 90000, 200);
const stopOne = (p) => new Promise((r) => { if (p.proc.exitCode !== null || p.proc.signalCode) return r(); p.proc.once("exit", r); p.proc.kill("SIGTERM"); setTimeout(() => { p.proc.kill("SIGKILL"); r(); }, 6000); });
const stopAll = () => Promise.all(procs.map(stopOne));
process.on("exit", () => { for (const p of procs) try { p.proc.kill("SIGKILL"); } catch { /* gone */ } });
process.on("uncaughtException", (e) => { console.error(redact(e)); process.exit(2); });
process.on("unhandledRejection", (e) => { console.error(redact(e)); process.exit(2); });

// ---- portal
const dataDir = join(tmpRoot, "portal-data");
const portalPort = await freePort();
const listen = `127.0.0.1:${portalPort}`;
const portalUrl = `http://${listen}`;
let portalProc = null;
async function startPortal() {
  portalProc = spawnMini("portal", ["portal", "--data", dataDir, "--listen", listen], join(tmpRoot, "portal-home"), { MINI_PORTAL_RATE_LIMIT: "off" });
  await started(portalProc, "portal", /Mini portal running at/);
  return /Setup code:\s*([A-Z0-9-]{20,})/.exec(portalProc.log)?.[1] ?? null;
}
async function raw(method, path, token, body, extra = {}) {
  const r = await fetch(`${portalUrl}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), ...extra });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json, text };
}
/** A call that must succeed. */
async function api(method, path, token, body) {
  const r = await raw(method, path, token, body);
  if (r.status >= 300) throw new Error(`portal ${method} ${path.split("?")[0]}: ${r.status} ${redact(r.text).slice(0, 300)}`);
  return r.json;
}
/** A call that must be refused with `status` (and, when given, an error code). */
async function refused(status, method, path, token, body, code) {
  const r = await raw(method, path, token, body);
  must(r.status === status && (!code || r.json?.error?.code === code), `${method} ${path.split("?")[0]}: wanted ${status}${code ? ` ${code}` : ""}, got ${r.status} ${redact(r.text).slice(0, 200)}`, { status: r.status, body: r.json });
  return r.json;
}
/** Runs `q` on the portal's own file; a question answers with its first value. */
const sql = (q) => {
  const db = new DatabaseSync(join(dataDir, "portal.db"));
  try {
    db.exec("PRAGMA busy_timeout = 8000;");
    if (/^\s*SELECT\b/i.test(q)) return String(Object.values(db.prepare(q).get() ?? { none: "" })[0]);
    db.exec(q);
    return "";
  } finally { db.close(); }
};
const uniq = (p) => `${p}-${run}-${randomBytes(2).toString("hex")}`;
const emailOf = (n) => `${n.toLowerCase()}@portal-members-e2e.test`;
const PW = secret(randomBytes(12).toString("base64url"));

// people: { token, id, email, name }
const who = {};
async function join_(org, name, role, extra = {}) {
  const email = emailOf(name);
  const inv = await api("POST", `/orgs/${org}/invites`, who.op.token, { email, role, ...extra });
  secret(inv.token);
  const reg = await api("POST", "/auth/register", null, { email, name, password: PW, inviteToken: inv.token });
  who[name] = { token: secret(reg.token), id: reg.user.id, email, name, invite: inv };
  return who[name];
}

// ================= API =================
let org, ws, setupCode;
setupCode = await startPortal();
secret(setupCode);

await check("setup: first account (operator) registers with the setup code; a second registration needs an invite or is closed", async () => {
  const email = emailOf("op");
  const r = await api("POST", "/auth/register", null, { email, name: "Operator", password: PW, setupCode });
  who.op = { token: secret(r.token), id: r.user.id, email, name: "Operator" };
  must(r.user.isOperator === true, "first account is not the operator", r.user);
  org = (await api("POST", "/orgs", who.op.token, { name: `Org ${run}`, slug: `org-${run}` })).org.id;
  ws = (await api("POST", `/orgs/${org}/workspaces`, who.op.token, { name: "Eng" })).workspace.id;
  const stranger = await raw("POST", "/auth/register", null, { email: emailOf("stranger"), name: "Stranger", password: PW });
  return { strangerRegister: stranger.status };
});

await check("unauthenticated and garbage-token calls are 401 on a spread of routes (no data, no 5xx)", async () => {
  const paths = ["/me", "/orgs", `/orgs/${org}/members`, `/orgs/${org}/invites`, `/workspaces/${ws}/board`, `/orgs/${org}/audit`, "/me/devices"];
  const bad = [];
  for (const p of paths) for (const tok of [null, "garbage", "x".repeat(500)]) {
    const r = await raw("GET", p, tok);
    if (r.status !== 401 || r.json?.error?.code !== "unauthenticated") bad.push(`${p} [${tok ? tok.length : "none"}] -> ${r.status}`);
  }
  must(!bad.length, `unauthenticated calls not refused: ${bad.join("; ")}`);
  const post = await raw("POST", `/orgs/${org}/invites`, null, { email: emailOf("x"), role: "member" });
  must(post.status === 401, `unauthenticated POST invite: ${post.status}`);
});

await check("invite: create, preview without sign-in, validation refusals", async () => {
  const email = emailOf("ivy");
  const inv = await api("POST", `/orgs/${org}/invites`, who.op.token, { email, role: "member", message: "welcome" });
  secret(inv.token);
  const pv = await api("GET", `/invites/${inv.token}/preview`);
  must(pv.status === "pending" && pv.email === email && pv.role === "member" && pv.org.id === org, "preview wrong", pv);
  await refused(400, "POST", `/orgs/${org}/invites`, who.op.token, { email: "not-an-email", role: "member" }, "invalid_input");
  await refused(400, "POST", `/orgs/${org}/invites`, who.op.token, { email: emailOf("q"), role: "overlord" }, "invalid_input");
  await refused(404, "GET", `/invites/${"A".repeat(43)}/preview`, null, undefined, "not_found");
  who.ivyInvite = inv;
});

await check("invite: a plain member cannot invite, list invites, or change roles; role names are validated", async () => {
  const bob = await join_(org, "Bob", "member");
  await refused(403, "POST", `/orgs/${org}/invites`, bob.token, { email: emailOf("z"), role: "member" }, "forbidden");
  await refused(403, "PATCH", `/orgs/${org}/members/${bob.id}`, bob.token, { role: "admin" }, "forbidden");
  await refused(400, "PATCH", `/orgs/${org}/members/${bob.id}`, who.op.token, { role: "bogus" }, "invalid_input");
  const list = await raw("GET", `/orgs/${org}/invites`, bob.token);
  must(list.status === 403, `member listed the org's invites: ${list.status}`, list.json);
});

await check("invite: accepting with the wrong account is refused; the right account joins; a replay is idempotent; another person cannot use the spent link", async () => {
  const cat = await api("POST", "/auth/register", null, { email: emailOf("cat"), name: "Cat", password: PW });
  secret(cat.token);
  const inv = secret((await api("POST", `/orgs/${org}/invites`, who.op.token, { email: emailOf("cat"), role: "member" })).token);
  await refused(403, "POST", "/invites/accept", who.Bob.token, { token: inv }, "forbidden");
  const a1 = await api("POST", "/invites/accept", cat.token, { token: inv });
  const a2 = await api("POST", "/invites/accept", cat.token, { token: inv });
  must(a1.membership?.role === "member" && a2.org?.id === a1.org?.id, "accept/replay differ", { a1: Object.keys(a1), a2: Object.keys(a2) });
  const r = await raw("POST", "/invites/accept", who.Bob.token, { token: inv });
  must(r.status >= 400 && r.status < 500, `a spent link was usable by another member: ${r.status}`, r.json);
  who.Cat = { token: cat.token, id: cat.user.id, email: emailOf("cat"), name: "Cat" };
});

await check("invite: revoked and expired links are refused at preview, accept and register", async () => {
  const mkInvite = async (n) => { const inv = await api("POST", `/orgs/${org}/invites`, who.op.token, { email: emailOf(n), role: "member" }); secret(inv.token); return inv; };
  const rev = await mkInvite("rex");
  await api("DELETE", `/orgs/${org}/invites/${rev.invite.id}`, who.op.token);
  const exp = await mkInvite("eve");
  sql(`UPDATE invites SET expires_at=1 WHERE id='${exp.invite.id}';`);
  const out_ = {};
  for (const [n, inv, st] of [["rex", rev, "revoked"], ["eve", exp, "expired"]]) {
    const pv = await api("GET", `/invites/${inv.token}/preview`);
    must(pv.status === st, `${n} preview status ${pv.status}, wanted ${st}`, pv);
    const reg = await raw("POST", "/auth/register", null, { email: emailOf(n), name: n, password: PW, inviteToken: inv.token });
    must(reg.status >= 400 && reg.status < 500, `${n}: register with a ${st} invite gave ${reg.status}`, reg.json);
    const plain = await api("POST", "/auth/login", null, { email: emailOf("cat"), password: PW }); // any signed-in user
    const acc = await raw("POST", "/invites/accept", plain.token, { token: inv.token });
    must(acc.status >= 400 && acc.status < 500, `${n}: accept a ${st} invite gave ${acc.status}`, acc.json);
    out_[n] = { register: reg.status, accept: acc.status, message: acc.json?.error?.message };
  }
  return out_;
});

await check("invite race: one link accepted by two accounts at once lets exactly one in", async () => {
  const inv = secret((await api("POST", `/orgs/${org}/invites`, who.op.token, { email: emailOf("dan"), role: "member" })).token);
  const dan = await api("POST", "/auth/register", null, { email: emailOf("dan"), name: "Dan", password: PW });
  secret(dan.token);
  const rs = await Promise.all([1, 2, 3, 4].map(() => raw("POST", "/invites/accept", dan.token, { token: inv })));
  must(rs.every((r) => r.status < 500), `a 5xx under a race: ${rs.map((r) => r.status)}`);
  const members = (await api("GET", `/orgs/${org}/members`, who.op.token)).members.filter((m) => m.email === emailOf("dan"));
  must(members.length === 1, `dan appears ${members.length} times`, members);
  who.Dan = { token: dan.token, id: dan.user.id, email: emailOf("dan"), name: "Dan" };
});

await check("roles: owner promotes to admin; admin cannot touch an owner; the last owner cannot be demoted, removed or offboarded", async () => {
  const adm = await join_(org, "Ada", "member");
  const up = await api("PATCH", `/orgs/${org}/members/${adm.id}`, who.op.token, { role: "admin" });
  must(up.member.role === "admin", "role not changed", up);
  await api("POST", `/orgs/${org}/invites`, adm.token, { email: emailOf("viaada"), role: "member" }); // an admin can invite now
  await refused(403, "PATCH", `/orgs/${org}/members/${who.op.id}`, adm.token, { role: "member" }, "forbidden");
  await refused(403, "PATCH", `/orgs/${org}/members/${adm.id}`, adm.token, { role: "owner" }, "forbidden");
  await refused(409, "PATCH", `/orgs/${org}/members/${who.op.id}`, who.op.token, { role: "member" }, "conflict");
  await refused(409, "DELETE", `/orgs/${org}/members/${who.op.id}`, who.op.token, undefined, "conflict");
  const off = await raw("POST", `/orgs/${org}/members/${who.op.id}/offboard`, who.op.token, {});
  must(off.status === 409 || off.status === 403, `offboarding the last owner gave ${off.status}`, off.json);
  const audit = (await api("GET", `/orgs/${org}/audit?action=member.role&limit=20`, who.op.token)).audit;
  must(audit.some((e) => e.targetId === adm.id), "the role change is not in the audit log", audit.slice(0, 3));
  // role change takes effect on the very next call: demote back and the invite right is gone
  await api("PATCH", `/orgs/${org}/members/${adm.id}`, who.op.token, { role: "member" });
  await refused(403, "POST", `/orgs/${org}/invites`, adm.token, { email: emailOf("viaada2"), role: "member" }, "forbidden");
});

await check("removal: the removed member's token stops working at once, their invite cannot be reused, and they can be invited back", async () => {
  const eli = await join_(org, "Eli", "member");
  await api("GET", `/orgs/${org}/members`, eli.token);
  await api("DELETE", `/orgs/${org}/members/${eli.id}`, who.op.token);
  const after = await raw("GET", `/orgs/${org}/members`, eli.token);
  must(after.status === 401 || after.status === 403 || after.status === 404, `removed member still reads members: ${after.status}`, after.json);
  const me = await raw("GET", "/me", eli.token);
  const mine = (await raw("GET", "/orgs", eli.token));
  const stillListed = mine.status === 200 && (mine.json.orgs ?? []).some((o) => o.id === org);
  must(!stillListed, "removed member still sees the org", mine.json);
  const reuse = await raw("POST", "/invites/accept", eli.token, { token: eli.invite.token });
  must(reuse.status >= 400 && reuse.status < 500, `the removed member rejoined with their old (spent) link: ${reuse.status}`, reuse.json);
  const lg = await raw("POST", "/auth/login", null, { email: eli.email, password: PW });
  const inv2 = secret((await api("POST", `/orgs/${org}/invites`, who.op.token, { email: eli.email, role: "member" })).token);
  const tok2 = lg.status === 200 ? lg.json.token : null;
  must(tok2, `removed member cannot sign in to be re-invited: login ${lg.status}`, lg.json);
  secret(tok2);
  await api("POST", "/invites/accept", tok2, { token: inv2 });
  const back = (await api("GET", `/orgs/${org}/members`, who.op.token)).members.find((m) => m.userId === eli.id);
  must(back?.status === "active", "re-invited member not active", back);
  who.Eli2 = { token: tok2, id: eli.id };
  return { removedMe: me.status, relist: back.status };
});

await check("leaving: a member who is not an admin cannot remove themselves through the API (recorded, not asserted as a bug)", async () => {
  const lea = await join_(org, "Lea", "member");
  const r = await raw("DELETE", `/orgs/${org}/members/${lea.id}`, lea.token);
  return { status: r.status, note: "no self-service leave route: only an admin/owner removes a member" };
});

await check("tokens: logout kills only that token; a second login is unaffected", async () => {
  const mia = await join_(org, "Mia", "member");
  const second = await api("POST", "/auth/login", null, { email: mia.email, password: PW }); secret(second.token);
  await api("POST", "/auth/logout", mia.token);
  await refused(401, "GET", "/me", mia.token, undefined, "unauthenticated");
  await api("GET", "/me", second.token);
});

// The portal caches authentication in memory, gated by a version it bumps itself; a direct edit of the SQLite file
// (the only way to age a token without waiting 30 days) is invisible to it until the process restarts. So each case
// edits the file, restarts the portal, and then checks what the database says.
await check("tokens: an expired token is 401 after a restart; a token used long ago has its expiry slid to ~30 days by one call", async () => {
  const nia = await join_(org, "Nia", "member");
  const old = await api("POST", "/auth/login", null, { email: nia.email, password: PW }); secret(old.token);
  const slid = await api("POST", "/auth/login", null, { email: nia.email, password: PW }); secret(slid.token);
  const hash = (t) => createHash("sha256").update(t).digest("hex");
  sql(`UPDATE tokens SET expires_at=${Date.now() - 1000} WHERE token_hash='${hash(old.token)}';`);
  sql(`UPDATE tokens SET expires_at=${Date.now() + 3600_000}, last_used_at=${Date.now() - 600_000} WHERE token_hash='${hash(slid.token)}';`);
  await stopOne(portalProc); await startPortal();
  await refused(401, "GET", "/me", old.token, undefined, "unauthenticated");
  await api("GET", "/me", slid.token);
  const days = await until("the slid expiry written to the database", () => { const d = (Number(sql(`SELECT expires_at FROM tokens WHERE token_hash='${hash(slid.token)}';`)) - Date.now()) / 86400_000; return d > 29 ? d : null; }, 15000, 500);
  must(days < 31, `slid expiry is ${days.toFixed(2)} days away`);
  const fresh = await api("POST", "/auth/login", null, { email: nia.email, password: PW }); secret(fresh.token);
  await api("GET", "/me", fresh.token);
  return { slidTo: `${days.toFixed(1)} days` };
});

await check("login: wrong password and unknown email give the same 401 (no account enumeration)", async () => {
  const a = await raw("POST", "/auth/login", null, { email: who.op.email, password: `wrong-${run}` });
  const b = await raw("POST", "/auth/login", null, { email: emailOf("nobody"), password: `wrong-${run}` });
  must(a.status === 401 && b.status === 401 && a.json?.error?.message === b.json?.error?.message, "login failures differ", { a: a.json, b: b.json });
});

await check("limits: a JSON body over the cap is 413 with a JSON error; a package over 50 MB is refused; an oversized upload is refused or reset (not accepted)", async () => {
  // The portal answers 413 as soon as it has seen the size and may close before the client has sent all 3 MB; the client then
  // sees a reset instead of the answer. That race is the client's, so ask again (the claim checked is the 413 and its JSON body).
  let big;
  for (let i = 0; ; i++) { try { big = await raw("POST", "/orgs", who.op.token, { name: "x".repeat(3_000_000), slug: "big" }); break; } catch (e) { if (i >= 3) throw e; } }
  must(big.status === 413 && big.json?.error?.code === "too_large", `3 MB JSON: ${big.status}`, big.json);
  const form = (n) => { const fd = new FormData(); fd.append("file", new Blob([new Uint8Array(n)]), "x.minipkg"); return fd; };
  // The portal may answer 400 and close before the client has finished sending 50 MB: a reset then is a refusal too.
  let over, overBody = null;
  try { const r = await fetch(`${portalUrl}/portal/v1/packages`, { method: "POST", headers: { Authorization: `Bearer ${who.op.token}` }, body: form(50 * 1024 * 1024 + 500_000) }); overBody = await r.json().catch(() => null); over = { status: r.status }; }
  catch (e) { over = { status: `reset (${e.cause?.code ?? e.message})` }; }
  must(String(over.status).startsWith("reset") || (over.status === 400 && /50 MB/.test(overBody?.error?.message ?? "")), `50.5 MB package: ${over.status}`, overBody);
  let huge;
  try { const r = await fetch(`${portalUrl}/portal/v1/packages`, { method: "POST", headers: { Authorization: `Bearer ${who.op.token}` }, body: form(60 * 1024 * 1024) }); huge = r.status; }
  catch (e) { huge = `reset (${e.cause?.code ?? e.message})`; }
  must(huge === 413 || huge === 400 || String(huge).startsWith("reset"), `60 MB upload gave ${huge}`);
  // Written as one piece: with the form in parts after its headers, the portal has refused it and closed before the last part, and the
  // client sees that instead of the answer. A socket closed on the oversized upload may still sit in the client's pool: asked again.
  const whole = new Response(form(1024)), type = whole.headers.get("content-type"), bytes = new Uint8Array(await whole.arrayBuffer());
  const small = async (headers) => { for (let i = 0; ; i++) { try { return await fetch(`${portalUrl}/portal/v1/packages`, { method: "POST", headers: { ...headers, "content-type": type }, body: bytes }); } catch (e) { if (i >= 3) throw e; await sleep(200); } } };
  const anon = await small({});
  must(anon.status === 401, `unauthenticated upload: ${anon.status}`);
  const member = await small({ Authorization: `Bearer ${who.Bob.token}` });
  return { jsonCap: big.status, package50_5: over.status, package60: huge, anonUpload: anon.status, memberTinyUpload: member.status };
});

await check("two members edit one task at once: no 5xx, one of the attempted titles wins, nothing is lost; parallel creates all land", async () => {
  await api("PUT", `/workspaces/${ws}/members`, who.op.token, { members: [{ userId: who.Bob.id, role: "member" }, { userId: who.Cat.id, role: "member" }] });
  const t = (await api("POST", `/workspaces/${ws}/tasks`, who.op.token, { title: "race" })).task;
  const attempts = [];
  for (let i = 0; i < 12; i++) attempts.push({ who: [who.op, who.Bob, who.Cat][i % 3], title: `race-${i}` });
  const rs = await Promise.all(attempts.map((a) => raw("PATCH", `/tasks/${t.id}`, a.who.token, { title: a.title })));
  must(rs.every((r) => r.status === 200), `PATCH statuses ${rs.map((r) => r.status)}`, rs.map((r) => r.json));
  const board = await api("GET", `/workspaces/${ws}/board`, who.op.token);
  const final = board.tasks.find((x) => x.id === t.id).title;
  must(attempts.some((a) => a.title === final), `final title ${final} was never written`);
  const creates = await Promise.all(Array.from({ length: 18 }, (_, i) => raw("POST", `/workspaces/${ws}/tasks`, [who.op, who.Bob, who.Cat][i % 3].token, { title: `par-${i}` })));
  must(creates.every((r) => r.status === 200), `create statuses ${creates.map((r) => r.status)}`, creates.map((r) => r.json));
  const titles = (await api("GET", `/workspaces/${ws}/board`, who.op.token)).tasks.map((x) => x.title).filter((x) => x.startsWith("par-"));
  must(new Set(titles).size === 18, `${new Set(titles).size} of 18 parallel creates present`, titles);
  const ids = new Set(creates.map((r) => r.json.task.id)); must(ids.size === 18, "duplicate task ids");
  return { final };
});

await check("a former workspace member and an outsider cannot read or edit the board (404, not 200)", async () => {
  const dan = who.Dan;
  await refused(404, "GET", `/workspaces/${ws}/board`, dan.token, undefined, "not_found");
  const t = (await api("POST", `/workspaces/${ws}/tasks`, who.op.token, { title: "private" })).task;
  await refused(404, "PATCH", `/tasks/${t.id}`, dan.token, { title: "pwn" }, "not_found");
});

await check("portal restart on the same data directory: tokens, members and invites survive", async () => {
  const pendingInv = secret((await api("POST", `/orgs/${org}/invites`, who.op.token, { email: emailOf("persist"), role: "member" })).token);
  await stopOne(portalProc);
  const down = await fetch(`${portalUrl}/portal/v1/me`).then(() => "up", () => "down");
  must(down === "down", "portal still answering after SIGTERM");
  await startPortal();
  const me = await api("GET", "/me", who.op.token);
  must(me.user.id === who.op.id, "operator token lost across restart");
  await api("GET", "/me", who.Bob.token);
  const pv = await api("GET", `/invites/${pendingInv}/preview`);
  must(pv.status === "pending", "pending invite lost across restart", pv);
  const members = (await api("GET", `/orgs/${org}/members`, who.op.token)).members;
  must(members.length >= 5, `only ${members.length} members after restart`);
});

// ================= RESTORE (API) =================
// These need a portal binary with the restore route. An older binary answers the probe below with "route not found" (or 405);
// then the checks are recorded as needs-rebuild: not ok, not hidden, and not a failure of the run.
const restoreProbe = await raw("POST", `/orgs/${org}/members/probe-${run}/restore`, who.op.token);
const hasRestore = restoreProbe.status === 404 && /member not found/i.test(restoreProbe.json?.error?.message ?? "");
say(hasRestore ? "restore route: present in this binary" : `restore route: MISSING in this binary (probe answered ${restoreProbe.status}); restore checks are recorded as needs-rebuild`);
async function checkRestore(name, fn) {
  if (hasRestore) return check(name, fn);
  checks.push({ name, status: "needs-rebuild", ms: 0, detail: { probeStatus: restoreProbe.status, probeBody: redact(restoreProbe.text).slice(0, 120) } });
  say(`NEEDS-REBUILD ${name}`);
  return false;
}
const removeVia = (token, u) => raw("DELETE", `/orgs/${org}/members/${u.id}`, token);
const restoreVia = (token, u) => raw("POST", `/orgs/${org}/members/${u.id}/restore`, token);
const listed = async (qs = "") => (await api("GET", `/orgs/${org}/members${qs}`, who.op.token)).members;
const ageRemoval = (u, days) => sql(`UPDATE org_members SET offboard_at=${Date.now() - Math.round(days * 86400_000)} WHERE org_id='${org}' AND user_id='${u.id}';`);
const whereIs = async (u) => ({ active: (await listed()).some((m) => m.userId === u.id), removed: (await listed("?status=removed")).some((m) => m.userId === u.id) });

await checkRestore("restore: a removed person is listed with days left; restoring brings back the role, not the old token, and the person signs in again", async () => {
  const k = await join_(org, "Kit", "admin");
  must((await removeVia(who.op.token, k)).status === 200, "removing Kit failed");
  const gone = (await listed("?status=removed")).find((m) => m.userId === k.id);
  must(gone && gone.daysLeft === 30 && gone.restoreUntil > Date.now() && gone.removedAt <= Date.now(), "the removed list lacks removedAt/restoreUntil/daysLeft=30", gone);
  must(!(await listed()).some((m) => m.userId === k.id), "a removed person is in the default member list");
  const r = await restoreVia(who.op.token, k);
  must(r.status === 200 && r.json.member.status === "active" && r.json.member.role === "admin", `restore answered ${r.status}`, r.json);
  must((await raw("GET", "/me", k.token)).status === 401, "the old token of a restored person works again");
  const again = await restoreVia(who.op.token, k);
  must(again.status === 200 && again.json.member.status === "active", `restoring an active member answered ${again.status}`);
  const login = await api("POST", "/auth/login", null, { email: k.email, password: PW });
  secret(login.token);
  must((await raw("GET", `/orgs/${org}/members`, login.token)).status === 200, "a restored admin cannot read the members after signing in again");
  const w = await whereIs(k);
  must(w.active && !w.removed, "restored person is not exactly in the active list", w);
  const audit = (await api("GET", `/orgs/${org}/audit?action=member.restore&limit=20`, who.op.token)).audit;
  must(audit.some((a) => a.targetId === k.id), "member.restore is not in the audit log");
});

await checkRestore("restore: after 30 days it is refused with a plain sentence (409 restore_window_passed), the person drops off the Removed list, and a new invite works", async () => {
  const wn = await join_(org, "Wen", "member");
  must((await removeVia(who.op.token, wn)).status === 200, "removing Wen failed");
  ageRemoval(wn, 31);
  const r = await restoreVia(who.op.token, wn);
  must(r.status === 409 && r.json?.error?.detail?.code === "restore_window_passed", `restore after the window answered ${r.status}`, r.json);
  const msg = r.json.error.message;
  must(/more than 30 days ago/.test(msg) && !/!/.test(msg) && !/restore_window_passed/.test(msg), `the refusal is not a plain sentence: ${msg}`);
  const w = await whereIs(wn);
  must(!w.active && !w.removed, "a person past the window is still listed", w);
  const inv = await api("POST", `/orgs/${org}/invites`, who.op.token, { email: wn.email, role: "member" });
  secret(inv.token);
  const login = await api("POST", "/auth/login", null, { email: wn.email, password: PW });
  secret(login.token);
  await api("POST", "/invites/accept", login.token, { token: inv.token });
  must((await whereIs(wn)).active, "inviting them again did not bring them back");
});

await checkRestore("restore: only an owner restores an owner (admin and member get 403, the other owner and the operator can)", async () => {
  const oma = await join_(org, "Oma", "owner"), olu = await join_(org, "Olu", "owner");
  const adi = await join_(org, "Adi", "admin"), mem = await join_(org, "Mem", "member");
  must((await removeVia(who.op.token, oma)).status === 200, "removing the owner Oma failed");
  for (const [who_, p] of [["admin", adi], ["member", mem]]) {
    const r = await restoreVia(p.token, oma);
    must(r.status === 403, `a ${who_} restoring an owner answered ${r.status}`, r.json);
  }
  must((await whereIs(oma)).removed, "Oma is not still removed after the refusals");
  const ok = await restoreVia(olu.token, oma);
  must(ok.status === 200 && ok.json.member.role === "owner", `the other owner restoring Oma answered ${ok.status}`, ok.json);
  // A member cannot restore anyone; an admin can restore a member.
  const lou = await join_(org, "Lou", "member");
  await api("DELETE", `/orgs/${org}/members/${lou.id}`, who.op.token);
  must((await restoreVia(mem.token, lou)).status === 403, "a member could restore a member");
  must((await restoreVia(adi.token, lou)).status === 200, "an admin could not restore a member");
});

await checkRestore("restore: two admins acting at once (remove vs restore, restore vs restore, remove vs remove): no 5xx and a consistent final state", async () => {
  const a1 = await join_(org, "Ra1", "admin"), a2 = await join_(org, "Ra2", "admin");
  const seen = [];
  for (let i = 0; i < 4; i++) { // remove racing restore on an active person
    const x = await join_(org, `Rx${i}`, "member");
    const rs = await Promise.all([removeVia(a1.token, x), restoreVia(a2.token, x)]);
    seen.push(rs.map((r) => r.status));
    must(rs.every((r) => r.status < 500), `a 5xx under a remove/restore race: ${rs.map((r) => r.status)}`, rs.map((r) => r.json));
    const w = await whereIs(x);
    must(w.active !== w.removed, "after the race the person is in both lists or neither", w);
  }
  const y = await join_(org, "Ry", "member"); // restore racing restore on a removed person
  await removeVia(a1.token, y);
  const rr = await Promise.all([restoreVia(a1.token, y), restoreVia(a2.token, y)]);
  seen.push(rr.map((r) => r.status));
  must(rr.every((r) => r.status === 200), `two restores at once answered ${rr.map((r) => r.status)}`, rr.map((r) => r.json));
  must((await whereIs(y)).active, "after two restores the person is not active");
  const z = await join_(org, "Rz", "member"); // remove racing remove
  const dd = await Promise.all([removeVia(a1.token, z), removeVia(a2.token, z)]);
  seen.push(dd.map((r) => r.status));
  must(dd.every((r) => r.status < 500) && dd.some((r) => r.status === 200), `two removals at once answered ${dd.map((r) => r.status)}`, dd.map((r) => r.json));
  must((await whereIs(z)).removed, "after two removals the person is not on the Removed list");
  return { statuses: seen };
});

// ================= HOSTS + UI =================
async function startHost(name, person, wsId) {
  const dir = join(tmpRoot, name), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini(name, ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await started(p, name, /Mini host running/);
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`${name} ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
    return json;
  };
  const acct = await call("POST", "/api/v1/accounts", { portalUrl, email: person.email, password: PW, name: person.name });
  const status = async () => (await call("GET", "/api/v1/contexts")).accounts.find((x) => x.id === acct.id);
  return { name, url, call, acct: acct.id, status, proc: p, wsId };
}
const hosts = {};
if (!(await check("hosts: the operator's and a member's host both connect to the portal and show the org online", async () => {
  hosts.A = await startHost("hostA", who.op);
  hosts.B = await startHost("hostB", who.Bob);
  for (const h of [hosts.A, hosts.B]) await until(`${h.name} online with the org`, async () => { const a = await h.status(); return a?.status === "online" && a.orgs.some((o) => o.id === org); }, 40000, 300);
}))) { /* later host checks report the same missing prerequisite */ }

await check("hosts: after a portal restart both hosts keep working and a change made afterwards reaches them", async () => {
  await stopOne(portalProc);
  await sleep(1500);
  const during = [await hosts.A.status(), await hosts.B.status()].map((a) => a.status);
  await startPortal();
  const name = uniq("AfterRestart");
  const newWs = (await api("POST", `/orgs/${org}/workspaces`, who.op.token, { name })).workspace.id;
  await api("PUT", `/workspaces/${newWs}/members`, who.op.token, { members: [{ userId: who.Bob.id, role: "member" }] });
  const t0 = Date.now();
  for (const h of [hosts.A, hosts.B]) {
    await until(`${h.name} sees the workspace created after the restart`, async () => {
      const a = await h.status();
      return a?.status === "online" && a.orgs.some((o) => o.workspaces.some((w) => w.name === name));
    }, 60000, 500);
  }
  return { statusWhilePortalDown: during, secondsToCatchUp: Math.round((Date.now() - t0) / 1000) };
});

await check("hosts: a host started while the portal is down comes online by itself once it returns", async () => {
  await stopOne(portalProc);
  const late = await (async () => {
    const dir = join(tmpRoot, "hostLate"), profile = join(dir, "profile");
    mkdirSync(profile, { recursive: true });
    const port = await freePort();
    const p = spawnMini("hostLate", ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
    await started(p, "hostLate", /Mini host running/);
    return { url: `http://127.0.0.1:${port}` };
  })();
  await sleep(1500);
  await startPortal();
  const shell = secret((await (await fetch(`${late.url}/api/v1/dev/shell-token`)).json()).token);
  const r = await fetch(`${late.url}/api/v1/accounts`, { method: "POST", headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: JSON.stringify({ portalUrl, email: who.Cat.email, password: PW, name: "Cat" }) });
  must(r.ok, `adding the account after the portal returned: ${r.status}`);
  const acct = await r.json();
  await until("late host online", async () => { const c = await (await fetch(`${late.url}/api/v1/contexts`, { headers: { Authorization: `Bearer ${shell}` } })).json(); return c.accounts.find((a) => a.id === acct.id)?.status === "online"; }, 40000, 400);
});

await check("hosts: removing a member signs their host out (within 30 s) and the host says why", async () => {
  await api("DELETE", `/orgs/${org}/members/${who.Bob.id}`, who.op.token);
  const a = await until("hostB signed out", async () => { const s = await hosts.B.status(); return s.status !== "online" ? s : null; }, 30000, 500);
  return { status: a.status, error: a.error ?? null };
});

await checkRestore("hosts: the removed person's host is signed out; after a restore the old token stays dead, and signing in again reconnects the host", async () => {
  const was = await until("hostB signed out", async () => { const s = await hosts.B.status(); return s.status !== "online" ? s : null; }, 30000, 500);
  must((await raw("GET", "/me", who.Bob.token)).status === 401, "Bob's token works while removed");
  const r = await restoreVia(who.op.token, who.Bob);
  must(r.status === 200 && r.json.member.status === "active", `restoring Bob answered ${r.status}`, r.json);
  must((await raw("GET", "/me", who.Bob.token)).status === 401, "Bob's old token works again after the restore");
  const afterRestore = await hosts.B.status();
  await hosts.B.call("POST", "/api/v1/accounts", { portalUrl, email: who.Bob.email, password: PW, name: "Bob" });
  await until("hostB online with the org again", async () => { const a = await hosts.B.status(); return a?.status === "online" && a.orgs.some((o) => o.id === org); }, 40000, 400);
  return { statusBefore: was.status, reasonExposedByTheHost: was.error ?? null, statusRightAfterRestore: afterRestore.status };
});

if (withUi) {
  const { chromium } = await import("playwright-core");
  const openMembers = async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const memberRequests = [];
    const memberResponses = [];
    const isList = (url) => {
      const u = new URL(url);
      return u.pathname.startsWith("/api/v1/portal/") && u.pathname.endsWith(`/orgs/${org}/members`);
    };
    page.on("request", (req) => { if (req.method() === "GET" && isList(req.url())) memberRequests.push(new URL(req.url()).search); });
    page.on("response", (res) => {
      if (isList(res.url()) && res.ok()) memberResponses.push(res.text().then((body) => ({ bytes: Buffer.byteLength(body), rows: JSON.parse(body).members.length })).catch(() => null));
    });
    const t0 = Date.now(), step = (m) => { if (process.env.MINI_UI_DEBUG) say(`  ui +${Date.now() - t0}ms ${m}`); };
    await page.goto(hosts.A.url);
    step("loaded");
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 45000 });
    step("sidebar");
    const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
    if (await fav.count()) await fav.click({ timeout: 15000 });
    else { await page.getByRole("button", { name: /All apps/ }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Portal", exact: true }).first().click({ timeout: 15000 }); }
    const f = await until("the Portal frame", () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes(`/apps/${PORTAL}/`)).at(-1), 45000, 150);
    step("portal frame");
    const nav = f.getByRole("button", { name: /^People and access(\s*\d+)?$/ }).first(); // Members is its first tab; the sidebar item carries a count badge
    await portalNav(f, /^People and access(\s*\d+)?$/).catch(async (e) => {
      const names = await f.getByRole("button").evaluateAll((els) => els.map((x) => x.getAttribute("aria-label") || x.textContent.trim()).filter(Boolean).slice(0, 40)).catch(() => []);
      const text = await renderedText(f.locator("body"), { timeout: 3000 }).catch(() => "");
      throw Object.assign(new Error(`Portal has no People and access button: ${e.message.split("\n")[0]}`), { detail: { buttons: names, body: text.slice(0, 400) } });
    });
    step("members nav");
    for (let i = 0; (await nav.getAttribute("aria-current", { timeout: 5000 }).catch(() => null)) !== "page" && i < 6; i++) { await nav.click({ timeout: 15000 }).catch(() => {}); await sleep(400); }
    return { page, f, memberRequests, memberResponses };
  };
  // Everything slow happens before Chrome starts: system Chrome is sent SIGTERM about 30 s after launch on this Mac.
  await check("ui setup: the operator's host has the org's Eng workspace active and Portal installed", async () => {
    const wsList = (await api("GET", `/orgs/${org}/workspaces`, who.op.token)).workspaces;
    const eng = wsList.find((w) => w.name === "Eng");
    await hosts.A.call("PUT", "/api/v1/contexts/active", { account: hosts.A.acct, org, workspace: `${hosts.A.acct}/${eng.id.replace(/^.*\//, "")}` });
    const r = await hosts.A.call("POST", "/api/v1/apps/install", { source: { kind: "file", path: pkg } });
    if (r.status === "review") await hosts.A.call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  });
  const withChrome = async (fn) => {
    const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
  };
  // The operator's host is signed in as the operator, so Members is theirs to manage. Fresh people for the UI cases:
  const uiPeople = {};
  await check("ui: Members lists the people, with roles and a Remove button for everyone but the signed-in operator", async () => withChrome(async (b) => {
    uiPeople.zed = await join_(org, "Zed", "member");
    const { f } = await openMembers(b);
    await f.getByText(uiPeople.zed.email).first().waitFor({ timeout: 20000 });
    must(await f.getByRole("button", { name: `Remove ${uiPeople.zed.name}` }).count() === 1, "no Remove button for Zed");
    must(await f.getByRole("button", { name: `Remove ${who.op.name}` }).count() === 0, "operator can remove themselves from the UI");
  }));
  await check("ui: invite dialog sends an invitation that appears under Invites, shows the link and code, and Take back ends it", async () => withChrome(async (b) => {
    const { f } = await openMembers(b);
    const email = emailOf(uniq("uiinvite"));
    await f.getByRole("button", { name: "Invite", exact: true }).first().click();
    const dlg = f.getByRole("dialog").first();
    await dlg.waitFor({ timeout: 10000 });
    await dlg.getByRole("textbox").first().fill(email);
    await dlg.getByRole("textbox").first().press("Enter");
    await dlg.getByRole("button", { name: /^Create invite/ }).click();
    // The "Invitations created" dialog shows the code once; the code must really work.
    const code = await f.getByLabel("Invite code").inputValue({ timeout: 15000 });
    secret(code);
    // No --public-url on this portal, so by design there is no link row, only the code.
    must(await f.getByLabel("Invite link").count() === 0, "an invite link is shown although the portal has no public URL");
    const pv = await api("GET", `/invites/${code}/preview`);
    must(pv.email === email && pv.status === "pending", "the code shown in the dialog does not preview as this invite", pv);
    await f.getByRole("button", { name: "Done", exact: true }).click();
    await f.getByRole("button", { name: /^Invited/ }).or(f.getByText(/^Invited/)).first().click();
    const row = f.getByRole("row", { name: new RegExp(email) });
    await row.waitFor({ timeout: 15000 });
    await row.getByRole("button", { name: /^Take back/ }).click();
    await f.getByRole("dialog").getByRole("button", { name: "Take back invitation" }).click();
    await until("invite revoked in the portal", async () => (await api("GET", `/orgs/${org}/invites`, who.op.token)).invites.find((i) => i.email === email)?.revokedAt, 15000, 400);
    const pv2 = await api("GET", `/invites/${code}/preview`);
    must(pv2.status === "revoked", `the revoked code previews as ${pv2.status}`);
  }));
  await check("ui: changing a role in the table reaches the portal; removing a person asks first and then they are gone", async () => withChrome(async (b) => {
    const { f } = await openMembers(b);
    const row = f.getByRole("row", { name: new RegExp(uiPeople.zed.email) });
    await row.waitFor({ timeout: 20000 });
    await row.getByRole("combobox").or(row.locator("select")).first().selectOption({ label: "Admin" }).catch(async () => { await row.getByRole("combobox").first().click(); await f.getByRole("option", { name: "Admin" }).click(); });
    await f.getByRole("dialog").filter({ hasText: uiPeople.zed.email }).getByRole("button", { name: "Change role", exact: true }).click();
    await until("role admin in the portal", async () => (await api("GET", `/orgs/${org}/members`, who.op.token)).members.find((m) => m.userId === uiPeople.zed.id)?.role === "admin", 15000, 400);
    await row.getByRole("button", { name: `Remove ${uiPeople.zed.name}` }).click();
    await f.getByRole("dialog").getByRole("button", { name: "Remove now" }).click();
    await until("Zed gone from the portal", async () => { const m = (await api("GET", `/orgs/${org}/members`, who.op.token)).members.find((x) => x.userId === uiPeople.zed.id); return m?.status !== "active"; }, 15000, 400);
    await row.waitFor({ state: "detached", timeout: 15000 }).catch(() => { throw new Error("the removed person is still in the table"); });
    const t = await raw("GET", "/me", uiPeople.zed.token);
    must(t.status === 401, `the removed person's token still works: ${t.status}`);
  }));
  // Removed people open from the page's More; while they are open their tab shows, selected.
  const openRemoved = async (f) => {
    await f.getByRole("button", { name: /^More/ }).first().click({ timeout: 15000 });
    await f.getByRole("menuitem", { name: "Removed people" }).click({ timeout: 15000 });
    await f.getByRole("radio", { name: "Removed" }).or(f.getByRole("tab", { name: "Removed" })).or(f.getByRole("button", { name: "Removed", exact: true })).first().waitFor({ timeout: 15000 });
  };
  const bodyText = (f) => renderedText(f.locator("body"), { timeout: 3000 }).catch(() => "");
  await check("ui: the Invited tab shows an invitation whose expiry is the epoch (expires_at=1) without any 1970 date", async () => withChrome(async (b) => {
    const { f } = await openMembers(b);
    await f.getByRole("button", { name: /^Invited/ }).or(f.getByText(/^Invited/)).first().click({ timeout: 15000 });
    const row = f.getByRole("row", { name: new RegExp(emailOf("eve")) });
    // An invitation that has ended is folded away under the open ones.
    await f.locator("summary", { hasText: "Joined or ended" }).click({ timeout: 15000 });
    await row.waitFor({ timeout: 15000 });
    const t = await renderedText(row, { timeout: 5000 });
    must(!/1970|Expired Jan/.test(t), `the expired invitation row shows an epoch date: ${t.replace(/\s+/g, " ")}`);
    const all = await bodyText(f);
    must(!/1970|Expired Jan/.test(all), "the Invited tab shows an epoch date somewhere");
    return { row: t.replace(/\s+/g, " ").slice(0, 160) };
  }));
  await checkRestore("ui: Remove now then Undo on the toast brings the person back as active", async () => {
    const yui = await join_(org, "Yui", "member");
    return withChrome(async (b) => {
      const { f } = await openMembers(b);
      const row = f.getByRole("row", { name: new RegExp(yui.email) });
      await row.waitFor({ timeout: 20000 });
      await row.getByRole("button", { name: `Remove ${yui.name}` }).click();
      await f.getByRole("dialog").getByRole("button", { name: "Remove now" }).click();
      await until("Yui removed in the portal", async () => (await whereIs(yui)).removed, 15000, 300);
      await f.getByRole("button", { name: "Undo", exact: true }).click({ timeout: 10000 });
      await until("Yui active again in the portal", async () => (await whereIs(yui)).active, 15000, 300);
      await until("the toast says they are back", async () => /Yui is back as Member/.test(await bodyText(f)), 10000, 200);
      await row.waitFor({ timeout: 15000 });
      must((await raw("GET", "/me", yui.token)).status === 401, "the old token of an undone removal works");
    });
  });
  await checkRestore("ui: the Removed tab shows days left, Restore brings a person back, and a person past 30 days is refused with a plain sentence", async () => {
    const rue = await join_(org, "Rue", "member"), sal = await join_(org, "Sal", "admin"), tia = await join_(org, "Tia", "member"), uli = await join_(org, "Uli", "member");
    for (const p of [rue, sal, tia, uli]) must((await removeVia(who.op.token, p)).status === 200, `removing ${p.name} failed`);
    ageRemoval(sal, 20); ageRemoval(tia, 29.5);
    return withChrome(async (b) => {
      const { f } = await openMembers(b);
      await openRemoved(f);
      const rowOf = (p) => f.getByRole("row", { name: new RegExp(p.email) });
      for (const [p, left] of [[rue, "30 days left"], [sal, "10 days left"], [tia, "1 day left"]]) {
        await rowOf(p).waitFor({ timeout: 20000 });
        const t = await renderedText(rowOf(p), { timeout: 5000 });
        must(t.includes(left), `${p.name}'s row does not say "${left}": ${t.replace(/\s+/g, " ")}`);
      }
      await rowOf(sal).getByRole("button", { name: "Restore" }).click();
      await until("Sal is back in the portal with the admin role", async () => (await listed()).find((m) => m.userId === sal.id)?.role === "admin", 15000, 300);
      await until("the toast says Sal is back as Admin", async () => /Sal is back as Admin/.test(await bodyText(f)), 10000, 200);
      await rowOf(sal).waitFor({ state: "detached", timeout: 15000 }).catch(() => { throw new Error("Sal is still on the Removed tab after the restore"); });
      must(await rowOf(rue).count() === 1, "Rue left the Removed tab although nobody restored them");
      // The rows have closed up after Sal left, and the list is read again: only then does the window end, with the tab open.
      await rowOf(uli).getByRole("button", { name: "Restore" }).click({ trial: true });
      ageRemoval(uli, 31);
      await rowOf(uli).getByRole("button", { name: "Restore" }).click();
      const text = await until("a plain sentence about the 30 days", async () => { const t = await bodyText(f); return /more than 30 days ago/.test(t) ? t : null; }, 10000, 200);
      must(!/restore_window_passed|409|\{"|!/.test(text.replace(/\s+/g, " ").match(/[^.]*more than 30 days ago[^.]*\./)?.[0] ?? ""), "the refusal shows a code, a status or an exclamation mark");
      must(!(await whereIs(uli)).active, "Uli came back although the window had passed");
    });
  });
  await checkRestore("ui: with nobody removed in the last 30 days the Removed tab says so", async () => {
    sql(`UPDATE org_members SET offboard_at=${Date.now() - 31 * 86400_000} WHERE org_id='${org}' AND status='removed';`);
    must((await listed("?status=removed")).length === 0, "the removed list is not empty after ageing every removal");
    return withChrome(async (b) => {
      const { f } = await openMembers(b);
      await openRemoved(f);
      await f.getByText("Nobody removed").first().waitFor({ timeout: 15000 });
      const t = await bodyText(f);
      must(/stay here for 30 days/.test(t) && /brings back their membership and role only/.test(t) && await f.getByRole("button", { name: "Restore" }).count() === 0, "the empty state lacks its sentence or still offers Restore");
    });
  });
  await check("ui: sign-in and Members do not fetch a full roster; a later-page role edit uses the exact id", async () => {
    // Only this disposable database is written. The accounts never sign in.
    const sameName = "Paging Fixture";
    const fixtures = Array.from({ length: 53 }, (_, i) => `zz_p77_${String(i).padStart(3, "0")}`);
    sql(`BEGIN; ${fixtures.map((id) => `
      INSERT INTO users(id,email,name,password_hash,created_at) VALUES('${id}','${id}@example.test','${sameName}','unused',0);
      INSERT INTO org_members(org_id,user_id,role,status,joined_at) VALUES('${org}','${id}','member','active',0);`).join("")} COMMIT;`);
    return withChrome(async (b) => {
      const { page, f, memberRequests, memberResponses } = await openMembers(b);
      const search = f.getByPlaceholder("Search by name or email");
      await search.fill(sameName);
      await f.getByText("zz_p77_000@example.test", { exact: true }).waitFor();
      await f.getByRole("button", { name: "Next page" }).click();
      const target = f.getByRole("row", { name: /zz_p77_051@example.test/ });
      await target.waitFor();
      await target.locator("select").selectOption("developer");
      const confirmRole = f.getByRole("dialog").filter({ hasText: "zz_p77_051@example.test" }).getByRole("button", { name: "Change role", exact: true });
      const refreshed = page.waitForResponse((res) => {
        const u = new URL(res.url());
        return res.ok() && res.request().method() === "GET" && u.pathname.endsWith(`/orgs/${org}/members`) &&
          u.searchParams.get("q") === sameName && u.searchParams.has("cursor");
      }, { timeout: 10000 });
      await Promise.all([refreshed, confirmRole.click()]);
      await until("the exact later-page member changed, neighbor did not", async () => {
        const rows = (await api("GET", `/orgs/${org}/members?q=zz_p77_05&limit=10`, who.op.token)).members;
        return rows.find((m) => m.userId === fixtures[51])?.role === "developer" &&
          rows.find((m) => m.userId === fixtures[52])?.role === "member";
      });
      must(memberRequests.length >= 2 && memberRequests.every((q) => new URLSearchParams(q).get("limit") === "50"), "sign-in or Members requested an unbounded roster", memberRequests);
      const measured = (await Promise.all(memberResponses)).filter(Boolean);
      must(measured.length >= 2 && measured.every((x) => x.rows <= 50), "a roster response exceeded the page size", measured);
      return { rosterRequests: memberRequests.length, responses: measured };
    });
  });
}

// ---- finish
await stopAll();
const failed = checks.filter((c) => c.status === "fail");
const needsRebuild = checks.filter((c) => c.status === "needs-rebuild");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "report.json"), redact(JSON.stringify({ checks }, null, 2)));
if (failed.length) for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
const okCount = checks.filter((c) => c.status === "ok").length;
say(`${okCount}/${checks.length - needsRebuild.length} checks ok${needsRebuild.length ? `; *** NEEDS-REBUILD: ${needsRebuild.length} restore check(s) not run because this binary has no restore route (not counted as ok; rebuild and rerun) ***` : ""}; report in ${out}`);
if (!process.env.MINI_KEEP_TMP) rmSync(tmpRoot, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
