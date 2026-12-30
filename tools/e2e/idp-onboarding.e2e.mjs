// Prompt 47: identity-provider group onboarding against one disposable, real `mini portal` (HTTP only).
//
// A person who signed in through the org's identity provider starts with no workspace access. The provider's groups are mapped to a
// workspace role; a preview shows what would change and writes nothing; an apply grants access; a replayed event
// changes nothing; a provider outage removes nobody; leaving the group revokes access and the preview says that
// what the person wrote is kept. A workspace member (not an admin) cannot run any of it.
//
//   node tools/e2e/idp-onboarding.e2e.mjs [--binary target/debug/mini]
// Exit code: 0 all ok, 1 a check failed. Credentials are scrubbed from everything printed.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[idp-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

const secrets = new Set();
const secret = (v) => { if (typeof v === "string" && v.length >= 6) secrets.add(v); return v; };
const redact = (x) => { let s = typeof x === "string" ? x : x instanceof Error ? (x.stack ?? x.message) : JSON.stringify(x); for (const v of secrets) s = s.split(v).join("[redacted]"); return s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1[redacted]").replace(/(Setup code:\s*)\S+/g, "$1[redacted]"); };

let failed = 0;
async function check(name, fn) {
  try { const detail = await fn(); say(`PASS ${name}${detail ? ` ${redact(detail)}` : ""}`); }
  catch (e) { failed++; say(`FAIL ${name}: ${redact(e).slice(0, 600)}`); }
}
const must = (cond, msg, extra) => { if (!cond) throw new Error(extra === undefined ? msg : `${msg} ${JSON.stringify(extra)}`); };

const tmpRoot = mkdtempSync(join(tmpdir(), "mini-idp-e2e-"));
let proc = null, log = "", base = "";
async function startPortal() {
  const home = join(tmpRoot, "home"); mkdirSync(home, { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}/portal/v1`;
  proc = spawn(binary, ["portal", "--data", join(tmpRoot, "data"), "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [proc.stdout, proc.stderr]) s.on("data", (d) => { log += d; });
  for (let i = 0; i < 120 && !/Mini portal running at/.test(log); i++) { if (proc.exitCode !== null) throw new Error(`mini portal exited early:\n${redact(log).slice(-1500)}`); await sleep(250); }
  must(/Mini portal running at/.test(log), "mini portal did not start in time");
  return secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1] ?? null);
}
async function call(method, path, token, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}
const ok = async (...a) => { const r = await call(...a); must(r.status < 300, `${a[0]} ${a[1]} answered ${r.status}`, r.json); return r.json; };

async function main() {
  let op, ORG, SLUG = `idp-${run}`, WS, maya, lead;
  const pw = () => secret(randomBytes(12).toString("base64url"));
  // The Portal has no provider sign-in today (docs/PORTAL_API.md, Enterprise governance), so a first sign-in is played here: the
  // person joins the org as a guest through its real doors, and the link to their provider subject, which only a checked
  // provider answer may write, is put in the Portal's own table, as crates/mini-portal/tests/integration/idp_onboarding.rs does.
  const signIn = async (sub, email, name) => {
    const inviteToken = secret((await ok("POST", `/orgs/${ORG}/invites`, op, { email, role: "guest", workspaceIds: [] })).token);
    const token = secret((await ok("POST", "/auth/register", null, { email, name, password: pw(), inviteToken })).token);
    const { user } = await ok("GET", "/me", token);
    const db = new DatabaseSync(join(tmpRoot, "data", "portal.db"), { timeout: 5000 });
    try { db.prepare("INSERT INTO user_identities(org_id, provider_issuer, subject, user_id, email, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(ORG, "https://idp.idp-e2e.test", sub, user.id, email, Date.now()); }
    finally { db.close(); }
    return token;
  };
  const access = async (token) => (await call("GET", `/workspaces/${WS}`, token)).status;

  await check("setup: portal, org, workspace, single sign-on, one workspace member who is not an admin", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    op = secret((await ok("POST", "/auth/register", null, { email: `op-${run}@idp-e2e.test`, name: "Operator", password: pw(), setupCode: code })).token);
    ORG = (await ok("POST", "/orgs", op, { name: "IdP E2E", slug: SLUG })).org.id;
    WS = (await ok("POST", `/orgs/${ORG}/workspaces`, op, { name: "Engineering" })).workspace.id;
    await ok("PUT", `/orgs/${ORG}/sso`, op, { enabled: true, issuer: "https://idp.idp-e2e.test", authorizationEndpoint: "https://idp.idp-e2e.test/a", tokenEndpoint: "https://idp.idp-e2e.test/t", clientId: "x", clientSecret: "s", defaultRole: "guest", jitProvisioning: true });
    const invite = secret((await ok("POST", `/orgs/${ORG}/invites`, op, { email: `lead-${run}@idp-e2e.test`, role: "member", workspaceIds: [WS] })).token);
    lead = secret((await ok("POST", "/auth/register", null, { email: `lead-${run}@idp-e2e.test`, name: "Lead", password: pw(), inviteToken: invite })).token);
    await ok("PUT", `/orgs/${ORG}/idp/mappings`, op, { mappings: [{ group: "eng", workspaceId: WS, role: "member" }] });
  });

  await check("a first sign-in gives no workspace access until the group is applied", async () => {
    maya = await signIn("sub-maya", `maya-${run}@idp-e2e.test`, "Maya Lin");
    must((await access(maya)) !== 200, "Maya could open the workspace before any grant");
  });

  await check("nobody gets in by saying who the provider says they are", async () => {
    for (const step of ["start", "exchange"]) {
      const r = await call("POST", `/auth/oidc/${SLUG}/${step}`, null, { subject: "sub-maya", email: `maya-${run}@idp-e2e.test`, emailVerified: true });
      must(r.status === 404, `${step} answered ${r.status}`, r.json);
    }
  });

  const groups = { eng: ["sub-maya", "sub-not-yet"] };
  const idp = (p) => `/orgs/${ORG}/idp/${p}`;
  await check("preview shows the gain, names who has not signed in, and changes nothing", async () => {
    const pv = await ok("POST", idp("preview"), op, { groups });
    must(pv.applied === false && pv.gain.length === 1, "preview did not show one gain", pv);
    must(pv.pendingSignIn.length === 1, "the person who has not signed in was not named", pv);
    must((await access(maya)) !== 200, "preview changed access");
  });

  await check("apply grants access; a replayed event changes nothing", async () => {
    const a = await ok("POST", idp("apply"), op, { eventId: `e1-${run}`, groups });
    must(a.applied === true, "apply did not apply", a);
    must((await access(maya)) === 200, "Maya cannot open the workspace after apply");
    const d = await ok("POST", idp("apply"), op, { eventId: `e1-${run}`, groups: { eng: [] } });
    must(d.duplicate === true && (await access(maya)) === 200, "a replayed event changed access", d);
  });

  await check("a provider outage and a group route call with no member list remove nobody", async () => {
    const o = await ok("POST", idp("apply"), op, { eventId: `e2-${run}` });
    must(o.applied === false, "an outage applied", o);
    const g = await ok("PUT", idp("groups/eng"), op, { eventId: `e3-${run}` });
    must(g.applied === false && (await access(maya)) === 200, "a missing member list removed someone", g);
  });

  await check("leaving the group revokes access, and the preview says the person's work is kept", async () => {
    const pv = await ok("PUT", idp("groups/eng"), op, { eventId: `e4-${run}`, members: [], dryRun: true });
    must(pv.lose.length === 1 && /keep/i.test(pv.removalEffects?.keeps ?? ""), "the removal preview did not state what is kept", pv);
    must((await access(maya)) === 200, "the dry run revoked access");
    const a = await ok("PUT", idp("groups/eng"), op, { eventId: `e5-${run}`, members: [] });
    must(a.applied === true && (await access(maya)) !== 200, "leaving the group did not revoke access", a);
  });

  await check("a team of five joins through one group; each person's reason is clear; the whole group goes in one step", async () => {
    const PWS = (await ok("POST", `/orgs/${ORG}/workspaces`, op, { name: "Platform" })).workspace.id;
    const cur = (await ok("GET", idp("mappings"), op)).mappings;
    await ok("PUT", idp("mappings"), op, { mappings: [...cur, { group: "platform", workspaceId: PWS, role: "member" }] });
    const team = ["ana", "ben", "cy", "dee"].map((n) => ({ n, sub: `sub-${n}`, email: `${n}-${run}@idp-e2e.test` }));
    const tokens = {};
    for (const t of team) tokens[t.n] = await signIn(t.sub, t.email, t.n.toUpperCase());
    const members = [...team.map((t) => t.sub), "sub-erin-not-yet"];
    const pv = await ok("POST", idp("preview"), op, { groups: { platform: members } });
    must(pv.gain.length === 4, "the preview did not show four gains", pv);
    const erin = pv.pendingSignIn.find((x) => x.subject === "sub-erin-not-yet");
    must(erin && /first sign-in/.test(erin.reason), "the person who has not signed in has no explanation", pv.pendingSignIn);
    await ok("POST", idp("apply"), op, { eventId: `t1-${run}`, groups: { platform: members } });
    const why = async () => (await ok("GET", idp("grants"), op)).grants.filter((g) => g.workspaceId === PWS);
    let grants = await why();
    for (const t of team) {
      const g = grants.find((x) => x.email === t.email);
      must(g && g.group === "platform" && g.role === "member" && /platform/.test(g.reason), `no clear reason for ${t.n}`, g);
      must((await call("GET", `/workspaces/${PWS}`, tokens[t.n])).status === 200, `${t.n} cannot open the workspace`);
    }
    const eToken = await signIn("sub-erin-not-yet", `erin-${run}@idp-e2e.test`, "Erin");
    must((await call("GET", `/workspaces/${PWS}`, eToken)).status !== 200, "Erin had access before the next reconcile");
    await ok("POST", idp("apply"), op, { eventId: `t2-${run}`, groups: { platform: members } });
    grants = await why();
    must(grants.length === 5 && grants.every((g) => g.group === "platform"), "the fifth person has no reason after signing in", grants);
    must((await call("GET", `/workspaces/${PWS}`, eToken)).status === 200, "Erin has no access after the reconcile");
    const gone = await ok("PUT", idp("groups/platform"), op, { eventId: `t3-${run}`, members: [] });
    must(gone.applied === true && gone.lose.length === 5, "one step did not remove all five", gone);
    for (const [n, tk] of [...Object.entries(tokens), ["erin", eToken]]) must((await call("GET", `/workspaces/${PWS}`, tk)).status !== 200, `${n} still has access`);
    must((await ok("GET", idp("grants"), op)).grants.filter((g) => g.workspaceId === PWS).length === 0, "grants remain after removal");
    return `${gone.lose.length} removed in one step`;
  });

  await check("a workspace member who is not an org admin is refused", async () => {
    for (const [m, p, b] of [["PUT", "idp/mappings", { mappings: [] }], ["POST", "idp/preview", { groups }], ["POST", "idp/apply", { eventId: "x", groups }], ["PUT", "idp/groups/eng", { eventId: "y", members: [] }]]) {
      const r = await call(m, `/orgs/${ORG}/${p}`, lead, b);
      must(r.status === 403, `${m} ${p} answered ${r.status} for a non-admin`);
    }
  });
}

try { await main(); }
catch (e) { failed++; say(`FAIL harness: ${redact(e).slice(0, 600)}`); }
finally { try { proc?.kill("SIGTERM"); } catch {} await sleep(300); rmSync(tmpRoot, { recursive: true, force: true }); }
say(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
