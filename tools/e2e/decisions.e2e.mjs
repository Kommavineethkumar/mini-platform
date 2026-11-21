// Prompt 38: decision records next to the work they affect, against a real disposable Portal.
//
// One throwaway `mini portal` in a temp dir, five accounts made through real invites:
//   Rahul  - workspace member, owner of the decision
//   Priya  - workspace member and project manager (may approve any decision in the project)
//   Bob    - workspace member, neither owner nor manager (may suggest, may not approve)
//   Lena   - workspace member but a project viewer (read-only)
//   Olga   - in the org, in no workspace (cannot see the project at all)
//
// Fixture (docs/PORTAL_API.md "Decision records"): the "Storage engine" decision is approved
// as v1, two tasks are reviewed under it, then Priya supersedes it with v2. Every call goes
// over HTTP to the Portal; nothing is seeded behind its back.
//
//   node tools/e2e/decisions.e2e.mjs [--binary target/debug/mini] [--out dir]
//
// Exit code is 0 only if every check passes. --out gets checks.json and the portal log,
// with every credential redacted (and the run fails if one leaks).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = val("--out", null);
const run = Date.now().toString(36);
const tmpRoot = mkdtempSync(join(tmpdir(), "decisions-e2e-"));
const enc = encodeURIComponent;

// ---- credentials: every secret is registered and scrubbed from anything written
const secrets = new Set();
const secret = (v) => { if (typeof v === "string" && v.length >= 6) secrets.add(v); return v; };
const redact = (x) => {
  let s = typeof x === "string" ? x : JSON.stringify(x);
  for (const v of secrets) s = s.split(v).join("[redacted]");
  return s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1[redacted]");
};

// ---- checks
const checks = [];
const say = (m) => process.stdout.write(`${m}\n`);
async function check(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null });
    say(`ok   ${name}`);
  } catch (e) {
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message) });
    say(`FAIL ${name}\n     ${redact(e.message).slice(0, 600)}`);
  }
}
function must(cond, msg, detail) { if (!cond) throw new Error(detail === undefined ? msg : `${msg}: ${redact(detail).slice(0, 400)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(100); }
}
const freePort = () => new Promise((ok, no) => {
  const s = createServer(); s.once("error", no);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});

// ---- the portal
let portalProc = null, portalLog = "", portalUrl = "";
async function startPortal() {
  const home = join(tmpRoot, "portal-home"); mkdirSync(home, { recursive: true });
  const port = await freePort();
  portalUrl = `http://127.0.0.1:${port}`;
  portalProc = spawn(binary, ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${port}`], {
    env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  portalProc.stdout.on("data", (d) => { portalLog += d; }); portalProc.stderr.on("data", (d) => { portalLog += d; });
  await until("mini portal to start", () => {
    if (portalProc.exitCode !== null) throw new Error(`mini portal exited early:\n${redact(portalLog).slice(-1500)}`);
    return /Mini portal running at/.test(portalLog);
  });
  return secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(portalLog)?.[1] ?? null);
}
async function stopPortal() {
  if (!portalProc || portalProc.exitCode !== null || portalProc.signalCode) return;
  portalProc.kill("SIGTERM");
  await new Promise((r) => { portalProc.once("exit", r); setTimeout(r, 4000); });
}
async function call(method, path, token, body) {
  const r = await fetch(`${portalUrl}/portal/v1${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}
const ok = async (...a) => { const r = await call(...a); must(r.status < 300, `${a[0]} ${a[1]} -> ${r.status}`, r.json); return r.json; };
const status = async (want, ...a) => { const r = await call(...a); must(r.status === want, `${a[0]} ${a[1]} -> ${r.status}, wanted ${want}`, r.json); return r.json; };

// ---- people and the fixture
const people = {};
let ORG, WS, PROJ;
const ids = {};
const decisionPath = () => `/tasks/${enc(ids.decision)}/decision`;
const suggest = (who, body) => call("POST", `${decisionPath()}/versions`, people[who].token, body);
const decide = (who, n, verdict) => call("POST", `${decisionPath()}/versions/${n}/${verdict}`, people[who].token);
const view = (who) => call("GET", decisionPath(), people[who].token);
const task = async (who, title, labels = []) =>
  (await ok("POST", `/projects/${enc(PROJ)}/tasks`, people[who].token, { title, labels })).task.id;

try {
  await check("a disposable Portal with five people, each made through a real invite", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = secret(randomBytes(12).toString("base64url"));
    const opToken = secret((await ok("POST", "/auth/register", null, { email: `operator-${run}@decisions-e2e.test`, name: "Operator", password: op, setupCode: code })).token);
    ORG = (await ok("POST", "/orgs", opToken, { name: "Decisions E2E", slug: `decisions-${run}` })).org.id;
    WS = (await ok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Engineering" })).workspace.id;
    PROJ = (await ok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Sync", slug: "sync" })).project.id;
    for (const [key, name, inWs] of [["rahul", "Rahul", true], ["priya", "Priya", true], ["bob", "Bob", true], ["lena", "Lena", true], ["olga", "Olga", false]]) {
      const email = `${key}-${run}@decisions-e2e.test`;
      const invite = secret((await ok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: inWs ? [WS] : [] })).token);
      const password = secret(randomBytes(12).toString("base64url"));
      const r = await ok("POST", "/auth/register", null, { email, name, password, inviteToken: invite });
      people[key] = { name, token: secret(r.token), id: r.user.id };
    }
    await ok("POST", `/projects/${enc(PROJ)}/members`, opToken, { userId: people.priya.id, role: "manager" });
    await ok("POST", `/projects/${enc(PROJ)}/members`, opToken, { userId: people.lena.id, role: "viewer" });
    return { org: ORG, workspace: WS, project: PROJ };
  });

  await check("fixture: v1 approved by its owner, two tasks reviewed under it, then superseded by v2", async () => {
    ids.decision = await task("rahul", "Storage engine", ["Decision"]);
    ids.bench = await task("rahul", "Benchmark SQLite vs files");
    ids.workA = await task("rahul", "Ship sync v1");
    ids.workB = await task("rahul", "Ship export");
    const empty = await ok("GET", decisionPath(), people.rahul.token);
    must(empty.current === null && empty.versions.length === 0, "a new decision task should have no versions", empty);
    const v1 = await suggest("rahul", { ownerId: people.rahul.id, outcome: "Use SQLite", rationale: "Small and local.", evidence: [{ kind: "task", id: ids.bench }], reviewDate: "2027-01-15" });
    must(v1.status === 200 && v1.json.version.status === "suggested", "v1 should start as a suggestion", v1.json);
    must((await decide("rahul", 1, "approve")).status === 200, "the owner could not approve v1");
    for (const w of [ids.workA, ids.workB]) {
      const r = await ok("POST", `${decisionPath()}/reviews`, people.rahul.token, { kind: "task", id: w });
      must(r.review.version === 1 && r.review.added === true, "review not recorded under v1", r);
    }
    const v2 = await suggest("priya", { ownerId: people.rahul.id, outcome: "Use SQLite with WAL", rationale: "Measured.", evidence: [], baseVersion: 1 });
    must(v2.status === 200, "Priya could not suggest v2", v2.json);
    must((await decide("priya", 2, "approve")).status === 200, "the project manager could not approve v2");
    const rec = (await view("rahul")).json;
    must(rec.current?.version === 2 && rec.current.outcome === "Use SQLite with WAL", "v2 is not the current version", rec.current);
    const old = rec.versions.find((v) => v.version === 1);
    must(old?.status === "approved" && old.superseded === true && old.outcome === "Use SQLite", "v1 was edited or not marked superseded", old);
    must(rec.reviewedWork.length === 2 && rec.reviewedWork.every((w) => w.version === 1 && w.stillApplies === false), "reviewed work does not point at v1", rec.reviewedWork);
    return { current: rec.current.version, reviewed: rec.reviewedWork.map((w) => w.title) };
  });

  await check("from a task: the version that applied when it was reviewed, the current one, and whether it still applies", async () => {
    const { decisions } = await ok("GET", `/tasks/${enc(ids.workA)}/decisions`, people.lena.token);
    must(decisions.length === 1, "Ship sync v1 should list one decision", decisions);
    const [d] = decisions;
    must(d.decision.title === "Storage engine", "wrong decision", d.decision);
    must(d.reviewedUnder.version === 1 && d.reviewedUnder.outcome === "Use SQLite" && d.reviewedUnder.rationale === "Small and local.", "reviewedUnder is not v1 as written", d.reviewedUnder);
    must(d.current.version === 2 && d.stillApplies === false, "current/stillApplies wrong", { current: d.current?.version, stillApplies: d.stillApplies });
    must(d.reviewedUnder.evidence[0]?.readable === true && d.reviewedUnder.evidence[0].title === "Benchmark SQLite vs files", "v1's evidence is not readable", d.reviewedUnder.evidence);
    return { reviewedUnder: 1, current: 2, stillApplies: false };
  });

  await check("a suggestion is not the decision: Bob may suggest but not approve; owner and manager may", async () => {
    const s = await suggest("bob", { ownerId: people.rahul.id, outcome: "Use Postgres", rationale: "Bob's idea.", evidence: [], baseVersion: 2 });
    must(s.status === 200 && s.json.version.version === 3 && s.json.version.status === "suggested", "Bob's suggestion was not stored as v3", s.json);
    const rec = (await view("bob")).json;
    must(rec.current.version === 2, "a suggestion changed the current version", rec.current);
    must(rec.versions.find((v) => v.version === 3)?.canDecide === false, "Bob is offered approve on his own suggestion");
    await status(403, "POST", `${decisionPath()}/versions/3/approve`, people.bob.token);
    must((await view("rahul")).json.versions.find((v) => v.version === 3)?.canDecide === true, "the owner is not offered approve");
    must((await decide("rahul", 3, "decline")).status === 200, "the owner could not decline v3");
    const after = (await view("bob")).json;
    must(after.current.version === 2 && after.versions.find((v) => v.version === 3)?.status === "declined", "decline did not stick", after.versions);
    await status(409, "POST", `${decisionPath()}/versions/3/approve`, people.rahul.token);
    return { v3: "declined", current: 2 };
  });

  await check("concurrent edits: two suggestions against v2, the first approval wins, the stale one cannot be approved", async () => {
    const a = await suggest("rahul", { ownerId: people.rahul.id, outcome: "REST", rationale: "Simple.", evidence: [], baseVersion: 2 });
    const b = await suggest("bob", { ownerId: people.rahul.id, outcome: "GraphQL", rationale: "Flexible.", evidence: [], baseVersion: 2 });
    must(a.status === 200 && b.status === 200, "both suggestions should be stored", [a.json, b.json]);
    const [va, vb] = [a.json.version.version, b.json.version.version];
    must((await decide("priya", va, "approve")).status === 200, "the first approval failed");
    const stale = await call("POST", `${decisionPath()}/versions/${vb}/approve`, people.priya.token);
    must(stale.status === 409, `approving a stale suggestion gave ${stale.status}`, stale.json);
    const rec = (await view("priya")).json;
    must(rec.versions.find((v) => v.version === vb)?.stale === true, "the overtaken suggestion is not marked stale");
    must((await decide("priya", vb, "decline")).status === 200, "a stale suggestion could not be declined");
    const late = await suggest("bob", { ownerId: people.rahul.id, outcome: "SOAP", rationale: "Late.", evidence: [], baseVersion: 2 });
    must(late.status === 409 && late.json?.error?.detail?.currentVersion === va, "a suggestion written against an old version was accepted", late.json);
    ids.current = va;
    return { approved: va, staleDeclined: vb };
  });

  await check("read-only: a project viewer reads everything and changes nothing; a non-member cannot see it", async () => {
    const rec = await view("lena");
    must(rec.status === 200 && rec.json.current && rec.json.canSuggest === false, "Lena cannot read, or is offered suggest", rec.json);
    must(rec.json.versions.every((v) => v.canDecide === false), "Lena is offered approve/decline");
    await status(403, "POST", `${decisionPath()}/versions`, people.lena.token, { ownerId: people.rahul.id, outcome: "x", rationale: "y", evidence: [] });
    await status(403, "POST", `${decisionPath()}/versions/1/approve`, people.lena.token);
    await status(403, "POST", `${decisionPath()}/reviews`, people.lena.token, { kind: "task", id: ids.workA });
    await status(404, "GET", decisionPath(), people.olga.token);
    await status(404, "GET", `/tasks/${enc(ids.workA)}/decisions`, people.olga.token);
    return { lena: "read-only", olga: 404 };
  });

  await check("evidence a reader can no longer open: a revoked snapshot stays cited, shown as unavailable, with no title", async () => {
    const snap = await ok("POST", `/orgs/${ORG}/snapshots`, people.priya.token, { title: "Usage report Q3", kind: "report", content: "numbers", visibility: "org", projectId: PROJ });
    const snapId = snap.snapshot.id;
    const s = await suggest("rahul", { ownerId: people.rahul.id, outcome: "Keep 30 days", rationale: "Usage.", evidence: [{ kind: "snapshot", id: snapId }], baseVersion: ids.current });
    must(s.status === 200 && s.json.version.evidence[0]?.readable === true, "the snapshot was not readable as evidence", s.json);
    const n = s.json.version.version;
    await status(200, "DELETE", `/orgs/${ORG}/snapshots/${enc(snapId)}`, people.priya.token);
    const rec = (await view("lena")).json;
    const ev = rec.versions.find((v) => v.version === n)?.evidence ?? [];
    must(ev.length === 1 && ev[0].readable === false && ev[0].title === undefined && ev[0].id === snapId, "revoked evidence is not shown as unavailable", ev);
    must(!JSON.stringify(rec).includes("Usage report Q3"), "the revoked snapshot's title leaked");
    const cite = await suggest("rahul", { ownerId: people.rahul.id, outcome: "x", rationale: "y", evidence: [{ kind: "snapshot", id: snapId }], baseVersion: ids.current });
    must(cite.status === 400, `citing evidence the writer cannot open gave ${cite.status}`, cite.json);
    return { evidence: ev[0] };
  });

  await check("history is kept: a decision with versions cannot be deleted; reviewed work can, and its link reads as unavailable", async () => {
    await status(409, "DELETE", `/tasks/${enc(ids.decision)}`, people.rahul.token);
    await status(200, "DELETE", `/tasks/${enc(ids.workB)}`, people.rahul.token);
    const rec = (await view("rahul")).json;
    must(rec.versions.some((v) => v.version === 1 && v.outcome === "Use SQLite"), "history was lost");
    const gone = rec.reviewedWork.find((w) => w.id === ids.workB);
    must(!gone || gone.title == null, "a deleted task still shows its title", gone);
    return { versions: rec.versions.length, reviewedWork: rec.reviewedWork.length };
  });
} finally {
  await stopPortal();
  const failed = checks.filter((c) => c.status !== "ok");
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "checks.json"), redact(JSON.stringify(checks, null, 2)));
    writeFileSync(join(out, "portal.log"), redact(portalLog));
    const leaked = readdirSync(out).filter((f) => { const t = readFileSync(join(out, f), "utf8"); return [...secrets].some((v) => t.includes(v)); });
    if (leaked.length) { say(`FAIL credentials found in ${leaked.join(", ")}`); failed.push({ name: "no credentials in --out" }); }
  }
  if (!failed.length) rmSync(tmpRoot, { recursive: true, force: true });
  say(`${checks.length - failed.length}/${checks.length} ok${failed.length ? ` — kept ${tmpRoot}` : ""}`);
  process.exit(failed.length ? 1 : 0);
}
