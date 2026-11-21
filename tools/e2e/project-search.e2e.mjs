// Prompt 24: "Search this project" against a real disposable Portal.
//
// One disposable `mini portal` (temp MINI_HOME and data dir, random port) and, straight against it:
//   Rahul  — a member of the Engineering workspace, which holds a project "Atlas";
//   Sam    — a member of the Support workspace, which holds a second project, also named "Atlas";
//   Tess   — in Support, added to Engineering's Atlas as a project member, then removed (a newly revoked membership);
//   Dana   — in the org but in no workspace (not a member of either project);
// plus a stranger from nowhere (registered without an invite, when the portal allows it) and nobody (no session).
//
// Results go through the same code the Portal app ships, bundled from its TypeScript source:
//   apps/portal/src/projectsearch.ts normSearch()/recheck()/agentHandoff()  what is listed, rechecked, handed to the Agent
//   GET /projects/{p}/search, GET /snapshots/{id}, GET /tasks/{id}           the server is the authority on every call
//
//   node tools/e2e/project-search.e2e.mjs [--binary target/debug/mini] [--out dir]
// Exit code: 0 all ok, 1 a check failed.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = val("--out", null);
const run = Date.now().toString(36);
const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[project-search-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// ---- credentials: every secret the harness handles is registered and scrubbed from anything printed or written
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
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); }
  catch (e) { checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ?? null }); say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`); }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 30000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- the portal process
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-project-search-e2e-"));
function spawnMini(label, args, home) {
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const stop = async (p) => { if (!p?.proc || p.proc.exitCode !== null || p.proc.signalCode) return; p.proc.kill("SIGTERM"); await new Promise((r) => { p.proc.once("exit", r); setTimeout(r, 4000); }); };
const asJson = async (r) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };

const portal = { url: "" };
async function startPortal() {
  const home = join(tmpRoot, "portal-home"); mkdirSync(home, { recursive: true });
  const port = await freePort();
  portal.url = `http://127.0.0.1:${port}`;
  const p = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${port}`], home);
  await until("mini portal to start", () => { if (p.proc.exitCode !== null) throw new Error(`mini portal exited early:\n${redact(p.log).slice(-1500)}`); return /Mini portal running at/.test(p.log); });
  return secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(p.log)?.[1] ?? null);
}
async function pcall(method, path, token, body) {
  const r = await fetch(`${portal.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await asJson(r) };
}
const pok = async (...a) => { const r = await pcall(...a); must(r.status < 300, `portal ${a[0]} ${a[1]}: ${r.status} ${redact(r.json).slice(0, 300)}`); return r.json; };

// ---- the Portal app's search module, bundled from its TypeScript source (the same functions the app ships)
async function loadSearch() {
  const req = createRequire(createRequire(join(root, "package.json")).resolve("vite"));
  const built = await req("esbuild").build({ stdin: { contents: `export * from "./apps/portal/src/projectsearch.ts";`, resolveDir: root, loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
  const file = join(tmpRoot, "projectsearch.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}
/** What apps/portal/src/portal.ts does for one signed-in person: same paths, same shapes, errors with the HTTP status. */
function appApi(token, ps) {
  const req = async (method, path) => {
    const r = await pcall(method, path, token);
    if (r.status >= 300) throw Object.assign(new Error(`${method} ${path}: ${r.status}`), { status: r.status, code: r.json?.error?.code ?? r.json?.code });
    return r.json;
  };
  return {
    search: async (p, q = "") => ps.normSearch(await req("GET", `/projects/${enc(p)}/search?q=${enc(ps.cleanQuery(q))}`), p),
    snapshot: async (id) => { const r = await req("GET", `/snapshots/${enc(id)}`); return { ...(r?.snapshot ?? r), body: r?.content ?? r?.body }; },
    task: async (id) => { const r = await req("GET", `/tasks/${enc(id)}`); return r?.task ?? r; },
  };
}
const depsFor = (api, project, q = "") => ({ search: () => api.search(project, q), snapshot: api.snapshot, task: api.task });

// ---- the run
const ps = await loadSearch();
const people = {};
let ORG, ENG, SUP, A, B; // org, workspaces, Engineering's Atlas, Support's Atlas
const ids = {};
try {
  await check("setup: disposable portal, org, two workspaces each with a project named Atlas, four people", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const opToken = secret((await pok("POST", "/auth/register", null, { email: `operator-${run}@search-e2e.test`, name: "Operator", password: secret(randomBytes(12).toString("base64url")), setupCode: code })).token);
    people.op = { token: opToken };
    ORG = (await pok("POST", "/orgs", opToken, { name: "Search E2E", slug: `search-${run}` })).org.id;
    ENG = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Engineering" })).workspace.id;
    SUP = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Support" })).workspace.id;
    A = (await pok("POST", `/workspaces/${ENG}/projects`, opToken, { name: "Atlas" })).project.id;
    B = (await pok("POST", `/workspaces/${SUP}/projects`, opToken, { name: "Atlas" })).project.id;
    for (const [key, name, ws] of [["rahul", "Rahul", [ENG]], ["sam", "Sam", [SUP]], ["tess", "Tess", [SUP]], ["dana", "Dana", []]]) {
      const email = `${key}-${run}@search-e2e.test`;
      const invite = secret((await pok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: ws })).token);
      const reg = await pok("POST", "/auth/register", null, { email, name, password: secret(randomBytes(12).toString("base64url")), inviteToken: invite });
      people[key] = { token: secret(reg.token), id: reg.user.id, api: null };
      people[key].api = appApi(people[key].token, ps);
    }
    await pok("POST", `/projects/${A}/members`, opToken, { userId: people.tess.id, role: "member" });
    must(A !== B, "the two projects share an id");
    return { org: ORG, engineeringAtlas: A, supportAtlas: B };
  });

  await check("seed: tasks and shared notes in both projects, plus private, workspace-only and typed notes", async () => {
    const snap = async (who, body) => (await pok("POST", `/orgs/${ORG}/snapshots`, people[who].token, { visibility: "org", ...body })).snapshot.id;
    ids.taskA = (await pok("POST", `/projects/${A}/tasks`, people.rahul.token, { title: "Pick the database" })).task.id;
    ids.taskB = (await pok("POST", `/projects/${B}/tasks`, people.sam.token, { title: "Pick the database" })).task.id;
    ids.oldDecision = await snap("rahul", { title: "Database decision", kind: "note", projectId: A, content: "We will use MySQL." });
    await sleep(20);
    ids.newDecision = await snap("rahul", { title: "Database decision", kind: "note", projectId: A, content: "Superseded: we will use Postgres." });
    ids.decisionB = await snap("sam", { title: "Database decision", kind: "note", projectId: B, content: "Support picks SQLite." });
    ids.tessNote = await snap("tess", { title: "Database notes from Tess", kind: "note", projectId: A, content: "benchmarks" });
    ids.linkOnly = await snap("rahul", { title: "Database decision (link)", kind: "note", visibility: "link", projectId: A, content: "private" });
    ids.wsOnly = await snap("rahul", { title: "Database decision (workspace)", kind: "note", workspaceId: ENG, content: "workspace only" });
    // Prompt 25's evidence review: a typed JSON note that must never be a result.
    ids.review = await snap("rahul", { title: "Review: verified · entry 1", kind: "note", projectId: A, content: JSON.stringify({
      type: "evidence-review", version: 1, packetId: ids.newDecision, entry: 0, url: "https://db.example.test/postgres", textHash: "h_e2e",
      verdict: "verified", note: "database benchmark still holds", check: "unchanged", checkedAt: Date.now() }) });
    return ids;
  });

  await check("identical titles: each Atlas finds only its own task and decision; nothing private, workspace-only or typed", async () => {
    const a = await people.rahul.api.search(A, "database");
    const b = await people.sam.api.search(B, "database");
    const aIds = a.results.map((r) => r.id), bIds = b.results.map((r) => r.id);
    must(a.project.name === "Atlas" && b.project.name === "Atlas" && a.project.workspaceName === "Engineering" && b.project.workspaceName === "Support", "projects not told apart by workspace", { a: a.project, b: b.project });
    must(aIds.includes(ids.taskA) && aIds.includes(ids.newDecision) && aIds.includes(ids.oldDecision) && aIds.includes(ids.tessNote), "Engineering's Atlas misses its own results", a);
    must(![ids.taskB, ids.decisionB, ids.linkOnly, ids.wsOnly, ids.review].some((i) => aIds.includes(i)), "Engineering's Atlas lists something it must not", a);
    must(bIds.includes(ids.taskB) && bIds.includes(ids.decisionB) && ![ids.taskA, ids.newDecision, ids.oldDecision, ids.tessNote, ids.review].some((i) => bIds.includes(i)), "Support's Atlas results are wrong", b);
    must(a.results.every((r) => r.projectId === A && !r.snippet.includes('"type"')), "a row names another project or shows raw JSON", a);
    // The app's recheck keeps a picked result in its own project and refuses one from the namesake.
    const ok = await ps.recheck(a.results.filter((r) => r.id === ids.newDecision), A, depsFor(people.rahul.api, A, "database"));
    must(ok.ok.length === 1 && !ok.dropped.length, "Rahul's own decision did not survive the recheck", ok);
    // Sam cannot see Engineering's Atlas at all, even by id.
    const cross = await pcall("GET", `/projects/${A}/search?q=database`, people.sam.token);
    must(cross.status === 404, `Sam searched the other Atlas: ${cross.status}`);
    return { engineering: aIds.length, support: bIds.length, samOnOtherAtlas: cross.status };
  });

  await check("current vs superseded: the newer decision is current, the older one historical and names it, in results and hand-off", async () => {
    const all = await people.rahul.api.search(A, "database decision");
    const row = (id) => all.results.find((r) => r.id === id);
    must(row(ids.newDecision) && !row(ids.newDecision).historical && !row(ids.newDecision).supersededBy, "the newest decision is not current", all);
    must(row(ids.oldDecision)?.historical && row(ids.oldDecision).supersededBy === ids.newDecision, "the older decision is not marked as superseded by the newer", all);
    const mysql = await people.rahul.api.search(A, "mysql");
    must(mysql.results.length === 1 && mysql.results[0].supersededBy === ids.newDecision, "a match only in old context does not name the current decision", mysql);
    const picked = [row(ids.oldDecision), row(ids.newDecision)];
    const r = await ps.recheck(picked, A, depsFor(people.rahul.api, A, "database decision"));
    must(r.ok.length === 2, "recheck dropped a live decision", r);
    const h = ps.agentHandoff(r.ok, all.project, r.fresh?.results ?? all.results);
    const byId = Object.fromEntries(r.ok.map((c, i) => [c.result.id, h.attachments[i]]));
    must(/^Historical/.test(byId[ids.oldDecision].label) && /HISTORICAL/.test(byId[ids.oldDecision].text) && byId[ids.oldDecision].text.includes("MySQL"), "the old decision reaches the Agent without being marked historical", h);
    must(/CURRENT/.test(byId[ids.newDecision].text) && byId[ids.newDecision].text.includes("Postgres"), "the current decision is not marked current", h);
    must(h.attachments.every((a) => a.text.includes("Atlas") && a.text.includes("Engineering")), "an attachment does not name its project", h);
    return { labels: h.attachments.map((a) => a.label) };
  });

  await check("newly revoked membership: Tess's search and every open (note, her own note, task) fail; the app drops her picks", async () => {
    const before = await people.tess.api.search(A, "database");
    must(before.results.some((r) => r.id === ids.newDecision), "Tess could not search Atlas while a member", before);
    must((await pcall("GET", `/snapshots/${ids.newDecision}`, people.tess.token)).status === 200, "Tess could not open the decision while a member");
    await pok("DELETE", `/projects/${A}/members/${people.tess.id}`, people.op.token);
    const after = {
      search: (await pcall("GET", `/projects/${A}/search?q=database`, people.tess.token)).status,
      decision: (await pcall("GET", `/snapshots/${ids.newDecision}`, people.tess.token)).status,
      ownNote: (await pcall("GET", `/snapshots/${ids.tessNote}`, people.tess.token)).status,
      task: (await pcall("GET", `/tasks/${ids.taskA}`, people.tess.token)).status,
    };
    must(Object.values(after).every((s) => s === 404), "Tess still reaches Atlas after removal", after);
    const r = await ps.recheck(before.results, A, depsFor(people.tess.api, A, "database"));
    must(r.ok.length === 0 && r.fresh === null && r.dropped.length === before.results.length && r.dropped.every((d) => /no longer have access/.test(d.reason)), "the app would still hand Tess's picks to the Agent", r);
    must((await people.rahul.api.search(A, "database")).results.some((r) => r.id === ids.tessNote), "Rahul lost results when Tess was removed");
    return after;
  });

  await check("non-members get nothing: Dana (org, no workspace), a stranger, nobody — no results and no opens", async () => {
    const paths = [`/projects/${A}/search?q=`, `/projects/${A}/search?q=database`, `/snapshots/${ids.newDecision}`, `/tasks/${ids.taskA}`];
    const statuses = {};
    const probe = async (who, token, allowed) => {
      for (const p of paths) {
        const r = await pcall("GET", p, token);
        statuses[`${who} ${p}`] = r.status;
        must(allowed.includes(r.status), `${who} got ${r.status} for ${p}`, r.json);
        must(!JSON.stringify(r.json).includes("Postgres") && !JSON.stringify(r.json).includes("Pick the database"), `${who} saw project content at ${p}`);
      }
    };
    await probe("dana", people.dana.token, [404]);
    const reg = await pcall("POST", "/auth/register", null, { email: `stranger-${run}@else.test`, name: "Stranger", password: secret(randomBytes(12).toString("base64url")) });
    let stranger = "registration closed";
    if (reg.status < 300 && reg.json.token) { await probe("stranger", secret(reg.json.token), [403, 404]); stranger = "refused"; }
    await probe("nobody", null, [401, 404]);
    return { stranger, statuses };
  });
} finally {
  await Promise.all(procs.map(stop));
  const failed = checks.filter((c) => c.status !== "ok");
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "checks.json"), redact(JSON.stringify(checks, null, 2)));
    for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
    const leaked = readdirSync(out).filter((f) => { const t = readFileSync(join(out, f), "utf8"); return [...secrets].some((v) => t.includes(v)); });
    if (leaked.length) { say(`FAIL credentials found in ${leaked.join(", ")}`); failed.push({ name: "no credentials in --out" }); }
  }
  if (!failed.length) rmSync(tmpRoot, { recursive: true, force: true });
  say(`${checks.length - failed.length}/${checks.length} ok${failed.length ? ` — kept ${tmpRoot}` : ""}`);
  process.exit(failed.length ? 1 : 0);
}
