// Prompt 37: move one project between two real disposable Portals, without moving either Portal.
//
// Two disposable `mini portal` processes (own MINI_HOME and data dir each), nothing else:
//   Source "Alpha": the operator owns project "Launch" in workspace "Eng"; Rahul (lead, assignee) and Priya (assignee)
//                   work on it; Olga is in the org but in no workspace; a stranger has an account but no org.
//   Destination "Beta": its own operator (Bea) with workspaces "Imports" and "Archive"; Dee is in Imports;
//                   Vic is in the org but in no workspace. None of the source people exist here.
// Every call goes straight to a portal's HTTP API as the person making it (the Portal app makes the same calls).
// The bundle is parsed, the identity map built and the receipt summarised with apps/portal/src/projectmove.ts,
// the pure helpers the export/import dialogs use, bundled from their TypeScript source.
//
//   node tools/e2e/project-move.e2e.mjs [--binary target/debug/mini] [--out dir]
// Add --ui-bun <absolute Bun path> to also drive the rendered import dialog.
// Use --mapped-member to run the separate positive Team Board continuation with two synthetic Portals.
// Add --threaded-roundtrip to that mode for a nested reply from the second teammate and a fresh assignee read.
// The Team Board source is rendered in happy-dom; native Mini and installed packages are not used.
// Exit code: 0 all ok, 1 a check failed.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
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
const uiBun = val("--ui-bun", null);
const mappedMember = process.argv.includes("--mapped-member");
const threadedRoundtrip = process.argv.includes("--threaded-roundtrip");
if (threadedRoundtrip && !mappedMember) throw new Error("--threaded-roundtrip requires --mapped-member.");
const run = Date.now().toString(36);
const say = (m) => console.log(`[move-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
  catch (e) { checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ?? null }); say(`FAIL ${name}: ${redact(e.message).slice(0, 500)}`); }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 30000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await new Promise((r) => setTimeout(r, step)); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-move-e2e-"));
const stop = async (p) => { if (!p?.proc || p.proc.exitCode !== null || p.proc.signalCode) return; p.proc.kill("SIGTERM"); await new Promise((r) => { p.proc.once("exit", r); setTimeout(r, 4000); }); };
const asJson = async (r) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };

/** One disposable portal: its own home and data dir; returns { url, setupCode, call, ok }. */
async function startPortal(label) {
  const home = join(tmpRoot, `${label}-home`); mkdirSync(home, { recursive: true });
  const port = await freePort();
  const p = { label, log: "", proc: null };
  const inherited = mappedMember ? { HOME: home, PATH: process.env.PATH ?? "/usr/bin:/bin" } : process.env;
  p.proc = spawn(binary, ["portal", "--data", join(tmpRoot, `${label}-data`), "--listen", `127.0.0.1:${port}`], { env: { ...inherited, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  await until(`${label} portal to start`, () => { if (p.proc.exitCode !== null) throw new Error(`${label} portal exited early:\n${redact(p.log).slice(-1500)}`); return /Mini portal running at/.test(p.log); });
  const url = `http://127.0.0.1:${port}`;
  const setupCode = secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(p.log)?.[1] ?? null);
  const call = async (method, path, token, body) => {
    const r = await fetch(`${url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
      ...(mappedMember ? { redirect: "error", signal: AbortSignal.timeout(5000) } : {}) });
    return { status: r.status, json: await asJson(r) };
  };
  const ok = async (method, path, token, body) => { const r = await call(method, path, token, body); must(r.status < 300, `${label} ${method} ${path}: ${r.status} ${redact(r.json).slice(0, 300)}`); return r.json; };
  /** Registers a person (the first one with the setup code, everyone else with an invite or none); returns { token, id }. */
  const register = async (email, name, inviteToken) => {
    const v = await ok("POST", "/auth/register", null, { email, name, password: secret(randomBytes(12).toString("base64url")), inviteToken, setupCode });
    return { token: secret(v.token), id: v.user?.id ?? (await ok("GET", "/me", v.token)).user.id };
  };
  return { url, setupCode, call, ok, register };
}
const code = (r) => r.json?.error?.detail?.code ?? r.json?.error?.code ?? null;
const denied = (s) => s === 403 || s === 404;
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
/** Compact JSON with object keys sorted at every level: the form the manifest's payloadSha256 is taken over. */
const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v);
/** Opens a snapshot link (a path or a full URL) on `portal` as `token`. */
const openLink = async (portal, link, token) => {
  const path = link.replace(/^https?:\/\/[^/]+/, "");
  const r = await fetch(`${portal.url}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, json: await asJson(r) };
};

// ---- the Portal app's pure move helpers, bundled from their TypeScript source (the same code the dialogs ship)
async function loadMove() {
  const req = createRequire(createRequire(join(root, "apps/portal/package.json")).resolve("vite"));
  const built = await req("esbuild").build({ stdin: { contents: `export * from "./apps/portal/src/projectmove.ts";`, resolveDir: root, loader: "ts" }, bundle: true, format: "esm", platform: "neutral", write: false });
  const file = join(tmpRoot, "projectmove.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

// This mode is self-contained and uses only ordinary successful actions. No role is granted after importing.
async function resumeMappedAssignment(move) {
  const source = await startPortal("source"), dest = await startPortal("dest");
  const original = await source.register(`original-${run}@alpha.test`, "Source owner");
  const importer = await dest.register(`importer-${run}@beta.test`, "Destination importer");
  const org = async (p, owner, name) => (await p.ok("POST", "/orgs", owner.token, { name, slug: `${name}-${run}` })).org.id;
  const workspace = async (p, owner, org, name) => (await p.ok("POST", `/orgs/${org}/workspaces`, owner.token, { name })).workspace.id;
  const project = async (p, owner, workspace, name) => (await p.ok("POST", `/workspaces/${workspace}/projects`, owner.token, { name })).project.id;
  const member = async (p, owner, org, workspaces, name) => {
    const email = `${name.toLowerCase().replaceAll(" ", "-")}-${run}@fixture.test`;
    const invite = secret((await p.ok("POST", `/orgs/${org}/invites`, owner.token, { email, role: "member", workspaceIds: workspaces })).token);
    return { name, ...await p.register(email, name, invite) };
  };
  const alpha = await org(source, original, "alpha");
  const srcWs = await workspace(source, original, alpha, "Source workspace");
  const srcProject = await project(source, original, srcWs, "Imported launch");
  const srcAssignee = await member(source, original, alpha, [srcWs], "Source assignee");
  const beta = await org(dest, importer, "beta");
  const destWs = await workspace(dest, importer, beta, "Imported work");
  const startWs = await workspace(dest, importer, beta, "Current work");
  const startProject = await project(dest, importer, startWs, "Current launch");
  const mapped = await member(dest, importer, beta, [destWs, startWs], "Mapped teammate");
  const peer = await member(dest, importer, beta, [destWs], "Review teammate");
  // Distinct destination lead, not the importer whose credentials are never passed to the renderer.
  await source.ok("PATCH", `/projects/${srcProject}`, original.token, { leadUserId: original.id });
  const title = "Draft spec";
  const create = async (p, owner, scope, assignee) => (await p.ok("POST", `/projects/${scope}/tasks`, owner.token,
    { title, assignee: { kind: "user", id: assignee.id } })).task.id;
  const srcTask = await create(source, original, srcProject, srcAssignee);
  const decoy = await create(dest, importer, startProject, mapped);
  const comments = (task) => `/tasks/${task}/comments`;
  const originalText = "Source-only review marker";
  await source.ok("POST", comments(srcTask), srcAssignee.token, { body: originalText });
  const taskState = (p, who, id) => p.ok("GET", `/tasks/${id}`, who.token);
  const sourceBefore = await taskState(source, srcAssignee, srcTask);
  const decoyBefore = await taskState(dest, mapped, decoy);
  const bundle = (await source.ok("POST", `/projects/${srcProject}/export`, original.token, { artifactIds: [] }));
  const mapping = move.identityMap(bundle.manifest.identities, { [srcAssignee.id]: mapped.id, [original.id]: peer.id });
  must(mapping?.[srcAssignee.id] === mapped.id && mapping[original.id] === peer.id, "Expected a complete source-assignee and lead map");
  const imported = await dest.ok("POST", `/workspaces/${destWs}/project-imports`, importer.token, { bundle, identityMap: mapping });
  must(imported.grantsCarried === false && imported.moved.tasks === 1 && imported.lead?.mappedTo === peer.id && imported.lead?.applied === true,
    "Expected exactly one mapped task and a separate destination lead without carried grants");
  const targetProject = imported.project.id;
  const task = (await dest.ok("GET", `/projects/${targetProject}/board`, peer.token)).tasks.find(row => row.title === title);
  must(task?.id && task.assignee === `user:${mapped.id}`, "Expected one exact destination assignment for the ordinary member");
  must(new Set([srcTask, decoy, task.id]).size === 3, "Expected distinct task identities");
  must((await dest.ok("GET", comments(task.id), peer.token)).comments.length === 0, "Source-only comments must not travel");
  const posted = "Destination-only continuation marker";
  const reply = threadedRoundtrip ? "Destination lead reviewed the imported work" : undefined;
  const fixture = { base: dest.url, org: beta, workspace: destWs, project: targetProject, projectName: imported.project.name,
    startWs, startProject, decoy, task: task.id, title, mapped, peer, posted, reply };
  const teamBoard = join(root, "apps/teamboard");
  const ui = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "test/project-move-continuation.test.tsx", "--maxWorkers=1"], {
    cwd: teamBoard, stdio: ["ignore", "pipe", "pipe"], timeout: 22000,
    env: { HOME: tmpRoot, PATH: process.env.PATH ?? "/usr/bin:/bin", MINI_PROJECT_MOVE_MEMBER_FIXTURE: JSON.stringify(fixture) },
  });
  let trace = "";
  for (const stream of [ui.stdout, ui.stderr]) stream.on("data", chunk => { trace = (trace + chunk).slice(-7500); });
  const result = await new Promise((ok, no) => { ui.once("error", no); ui.once("exit", ok); });
  must(result === 0, redact(trace.slice(-5000)));
  const after = (await dest.ok("GET", comments(task.id), peer.token)).comments;
  const rootComment = after.find(row => row.body === posted);
  must(after.length === (threadedRoundtrip ? 2 : 1) && rootComment?.id && rootComment.author?.id === mapped.id && rootComment.taskId === task.id &&
    rootComment.thread?.parentId == null, "Expected one exact mapped-member destination root comment");
  const nested = threadedRoundtrip ? after.find(row => row.body === reply) : undefined;
  if (threadedRoundtrip) {
    must(nested?.id && nested.id !== rootComment.id && nested.author?.id === peer.id && nested.taskId === task.id &&
      nested.thread?.parentId === rootComment.id, "Expected one exact peer reply under the mapped member's comment");
    const fromAssignee = (await dest.ok("GET", comments(task.id), mapped.token)).comments;
    const key = row => [row.id, row.taskId, row.body, row.author?.id, row.thread?.parentId ?? null].join("|");
    must(JSON.stringify(fromAssignee.map(key).sort()) === JSON.stringify(after.map(key).sort()),
      "Both destination teammates must see the same exact comment and reply");
  }
  must(JSON.stringify(await taskState(dest, mapped, decoy)) === JSON.stringify(decoyBefore), "The same-title destination decoy changed");
  const sourceAfter = await taskState(source, srcAssignee, srcTask);
  must(JSON.stringify(sourceAfter) === JSON.stringify(sourceBefore) && sourceAfter.comments.length === 1 && sourceAfter.comments[0].body === originalText,
    "The source task comment changed");
  return { source: { workspace: srcWs, project: srcProject, task: srcTask },
    destination: { workspace: destWs, project: targetProject, task: task.id, mapped: mapped.id, lead: peer.id, decoy, comment: rootComment.id,
      ...(nested ? { reply: nested.id, parent: nested.thread.parentId } : {}) },
    rendered: "Team Board source via fixture Shell bridge; not installed or native", writes: threadedRoundtrip ? 2 : 1 };
}

// Strings that only exist in records that must stay behind; none may appear in a bundle or on the destination.
const NEVER = ["COMMENT-MARKER", "APPROVAL-MARKER", "TRANSCRIPT-MARKER", "REVOKED-MARKER", "UNSELECTED-MARKER", "OTHER-PROJECT-MARKER", "OTHER-TASK-MARKER", "FIELD-MARKER"];

const move = await loadMove();
const S = {}, D = {}, X = {};
async function rehearseMove() {
  await check("setup: two disposable portals; a source project with every kind of record; a destination with none of its people", async () => {
    S.p = await startPortal("source");
    D.p = await startPortal("dest");
    must(S.p.setupCode && D.p.setupCode, "a fresh portal printed no setup code");
    // source
    S.op = await S.p.register(`op-${run}@alpha.test`, "Alpha Operator");
    S.org = (await S.p.ok("POST", "/orgs", S.op.token, { name: "Alpha", slug: `alpha-${run}` })).org.id;
    S.ws = (await S.p.ok("POST", `/orgs/${S.org}/workspaces`, S.op.token, { name: "Eng" })).workspace.id;
    S.proj = (await S.p.ok("POST", `/workspaces/${S.ws}/projects`, S.op.token, { name: "Launch", description: "Ship 1.4" })).project.id;
    for (const [key, ws] of [["rahul", [S.ws]], ["priya", [S.ws]], ["olga", []]]) {
      const email = `${key}-${run}@alpha.test`;
      const invite = secret((await S.p.ok("POST", `/orgs/${S.org}/invites`, S.op.token, { email, role: "member", workspaceIds: ws })).token);
      S[key] = { email, ...(await S.p.register(email, key[0].toUpperCase() + key.slice(1), invite)) };
    }
    S.stranger = await S.p.register(`stranger-${run}@else.test`, "Stranger");
    await S.p.ok("PATCH", `/projects/${S.proj}`, S.op.token, { leadUserId: S.rahul.id });
    const ms = (await S.p.ok("POST", `/projects/${S.proj}/milestones`, S.op.token, { title: "Beta" })).milestone.id;
    const snap = async (kind, title, content) => {
      const v = await S.p.ok("POST", `/orgs/${S.org}/snapshots`, S.op.token, { title, kind, content, visibility: "org", projectId: S.proj });
      secret(v.token);
      return { id: v.snapshot.id, path: v.path, token: v.token };
    };
    S.spec = await snap("note", "Spec", "The spec body.");
    S.scratch = await snap("note", "Scratch", "UNSELECTED-MARKER notes");
    S.report = await snap("report", "Weekly report", `See the spec at ${S.spec.path} and the scratch at ${S.scratch.path}.`);
    S.revoked = await snap("note", "Old plan", "REVOKED-MARKER plan");
    await S.p.ok("DELETE", `/orgs/${S.org}/snapshots/${S.revoked.id}`, S.op.token);
    S.transcript = await snap("conversation", "Agent chat", "User: hi\nAssistant: TRANSCRIPT-MARKER");
    const task = async (body) => (await S.p.ok("POST", `/projects/${S.proj}/tasks`, S.op.token, body)).task.id;
    const t1 = await task({ title: "Draft spec", notes: `Spec: ${S.spec.path} Report: ${S.report.path}`, assignee: { kind: "user", id: S.rahul.id }, milestoneId: ms });
    S.t1 = t1;
    const t2 = await task({ title: "Scout review", assignee: { kind: "agent", name: "SCOUT-BOT" }, labels: ["review"], risk: "high" });
    const t3 = await task({ title: "Ship", assignee: { kind: "user", id: S.priya.id }, parentId: t1 });
    await S.p.ok("POST", `/tasks/${t3}/dependencies`, S.op.token, { dependsOnTaskId: t2 });
    await S.p.ok("POST", `/tasks/${t1}/comments`, S.rahul.token, { body: "COMMENT-MARKER looks right" });
    await S.p.ok("POST", `/tasks/${t2}/request-approval`, S.op.token, { note: "APPROVAL-MARKER please" });
    await S.p.ok("POST", `/projects/${S.proj}/updates`, S.op.token, { health: "on_track", title: "Week 1", body: `Spec ready: ${S.spec.path}` });
    const other = (await S.p.ok("POST", `/workspaces/${S.ws}/projects`, S.op.token, { name: "OTHER-PROJECT-MARKER" })).project.id;
    await S.p.ok("POST", `/projects/${other}/tasks`, S.op.token, { title: "OTHER-TASK-MARKER" });
    // destination
    D.op = await D.p.register(`op-${run}@beta.test`, "Bea");
    D.org = (await D.p.ok("POST", "/orgs", D.op.token, { name: "Beta", slug: `beta-${run}` })).org.id;
    D.ws = (await D.p.ok("POST", `/orgs/${D.org}/workspaces`, D.op.token, { name: "Imports" })).workspace.id;
    D.ws2 = (await D.p.ok("POST", `/orgs/${D.org}/workspaces`, D.op.token, { name: "Archive" })).workspace.id;
    for (const [key, ws] of [["dee", [D.ws]], ["vic", []]]) {
      const email = `${key}-${run}@beta.test`;
      const invite = secret((await D.p.ok("POST", `/orgs/${D.org}/invites`, D.op.token, { email, role: "member", workspaceIds: ws })).token);
      D[key] = { email, ...(await D.p.register(email, key[0].toUpperCase() + key.slice(1), invite)) };
    }
    return { source: { org: S.org, project: S.proj }, dest: { org: D.org, workspaces: [D.ws, D.ws2] } };
  });

  const exportPath = () => `/projects/${S.proj}/export`;
  await check("source: Olga (no workspace), the stranger and nobody can neither preview nor export", async () => {
    const seen = {};
    for (const [who, token] of [["olga", S.olga.token], ["stranger", S.stranger.token]]) {
      const g = await S.p.call("GET", exportPath(), token), p = await S.p.call("POST", exportPath(), token, { artifactIds: [] });
      must(denied(g.status) && denied(p.status), `${who} was not refused: preview ${g.status}, export ${p.status}`);
      seen[who] = [g.status, p.status];
    }
    const g = await S.p.call("GET", exportPath(), null), p = await S.p.call("POST", exportPath(), null, { artifactIds: [] });
    must(g.status === 401 && p.status === 401, `anonymous was not refused: ${g.status}, ${p.status}`);
    seen.anonymous = [g.status, p.status];
    return seen;
  });

  await check("preview: the owner sees what would travel, who is named, and what stays behind, before anything is created", async () => {
    const pv = await S.p.ok("GET", exportPath(), S.op.token);
    X.preview = pv;
    must(pv.format === move.BUNDLE_FORMAT && pv.version === move.BUNDLE_VERSION, "preview format/version differ from the app's", pv);
    must(pv.counts.tasks === 3 && pv.counts.milestones === 1 && pv.counts.dependencies === 1 && pv.counts.projectUpdates === 1, "preview counts are off", pv.counts);
    const whats = pv.excluded.map((e) => e.what);
    for (const w of ["Project members and their roles", "Task comments", "Conversation snapshots (agent and chat transcripts)", "Credentials, tokens, keys, gateway and webhook settings", "Email addresses", "Decision reviews of work that does not move"])
      must(whats.includes(w), `the exclusion list does not say "${w}"`, whats);
    const art = (id) => pv.artifacts.find((a) => a.id === id);
    must(art(S.spec.id)?.eligible && art(S.report.id)?.eligible && art(S.scratch.id)?.eligible, "a live shared artifact is not offered", pv.artifacts);
    must(art(S.transcript.id)?.eligible === false && art(S.revoked.id)?.eligible !== true, "a transcript or revoked artifact is offered", pv.artifacts);
    must(move.eligibleArtifacts(pv).every((a) => a.selected === false), "an artifact is selected by default");
    const named = Object.fromEntries(pv.identities.map((i) => [i.sourceUserId, [...i.usedAs].sort().join()]));
    const want = { [S.rahul.id]: "assignee,lead", [S.priya.id]: "assignee", [S.op.id]: "author" };
    must(JSON.stringify(named, Object.keys(want).sort()) === JSON.stringify(want, Object.keys(want).sort()) && Object.keys(named).length === 3,
      "the people named are not exactly the lead, the two assignees and the check-in author", pv.identities);
    must(!JSON.stringify(pv).includes("@alpha.test"), "the preview carries an email address");
    return { counts: pv.counts, excluded: pv.excluded, artifacts: pv.artifacts.map((a) => ({ title: a.title, eligible: a.eligible, reason: a.reason })), identities: pv.identities };
  });

  await check("export: a transcript cannot be picked; the bundle carries only what was previewed and picked, and nothing that must stay behind", async () => {
    const bad = await S.p.call("POST", exportPath(), S.op.token, { artifactIds: [S.report.id, S.transcript.id] });
    must(bad.status === 400 && code(bad) === "artifact_not_exportable", `a transcript was exportable: ${bad.status} ${code(bad)}`);
    const bundle = await S.p.ok("POST", exportPath(), S.op.token, { artifactIds: [S.report.id, S.spec.id] });
    X.bundle = bundle;
    X.text = JSON.stringify(bundle);
    for (const m of NEVER) must(!X.text.includes(m), `${m} is in the bundle`);
    for (const s of secrets) must(!X.text.includes(s), "a token, password, setup code or snapshot link token is in the bundle");
    must(!X.text.includes("@alpha.test") && !X.text.includes("@else.test"), "an email address is in the bundle");
    const parsed = move.parseBundle(X.text);
    must("bundle" in parsed, `the app refuses the bundle: ${parsed.error}`);
    must(sha256(canonical(bundle.payload)) === bundle.manifest.payloadSha256, "the manifest hash does not match the payload as hashed independently");
    must(bundle.manifest.counts.artifacts === 2 && bundle.manifest.unavailableLinks >= 1, "the manifest does not count 2 artifacts and the unselected link", bundle.manifest);
    return { file: move.bundleFileName(bundle.manifest), manifest: { ...bundle.manifest, identities: bundle.manifest.identities.map((i) => i.usedAs) } };
  });

  const importPath = (ws) => `/workspaces/${ws}/project-imports`;
  await check("destination: Vic (no workspace), a source account and nobody cannot import", async () => {
    const body = { bundle: X.bundle, identityMap: {} };
    const vic = await D.p.call("POST", importPath(D.ws), D.vic.token, body);
    const src = await D.p.call("POST", importPath(D.ws), S.op.token, body);
    const anon = await D.p.call("POST", importPath(D.ws), null, body);
    must(denied(vic.status) && src.status === 401 && anon.status === 401, `refusals differ: vic ${vic.status}, source token ${src.status}, anonymous ${anon.status}`);
    must((await D.p.ok("GET", `/workspaces/${D.ws}/projects`, D.op.token)).projects.length === 0, "a refused import left a project");
    return { vic: vic.status, sourceToken: src.status, anonymous: anon.status };
  });

  await check("manifest checks: another format version, a changed payload and an incomplete identity map are refused with plain reasons", async () => {
    const v2 = structuredClone(X.bundle); v2.manifest.version = move.BUNDLE_VERSION + 1;
    const tampered = structuredClone(X.bundle); tampered.payload.tasks[0].title = "Changed in transit";
    const ids = X.bundle.manifest.identities;
    const r = {
      version: await D.p.call("POST", importPath(D.ws), D.op.token, { bundle: v2, identityMap: {} }),
      tampered: await D.p.call("POST", importPath(D.ws), D.op.token, { bundle: tampered, identityMap: Object.fromEntries(ids.map((i) => [i.sourceUserId, null])) }),
      unmapped: await D.p.call("POST", importPath(D.ws), D.op.token, { bundle: X.bundle, identityMap: {} }),
      sourceId: await D.p.call("POST", importPath(D.ws), D.op.token, { bundle: X.bundle, identityMap: Object.fromEntries(ids.map((i) => [i.sourceUserId, i.sourceUserId])) }),
    };
    must(r.version.status === 400 && code(r.version) === "unsupported_manifest", `version: ${r.version.status} ${code(r.version)}`);
    must(r.tampered.status === 400 && code(r.tampered) === "integrity", `tampered: ${r.tampered.status} ${code(r.tampered)}`);
    must(r.unmapped.status === 400 && code(r.unmapped) === "identity_map", `unmapped: ${r.unmapped.status} ${code(r.unmapped)}`);
    must(r.sourceId.status === 400 && code(r.sourceId) === "identity_map", `a source id used as a destination member: ${r.sourceId.status} ${code(r.sourceId)}`);
    must(move.parseBundle(JSON.stringify(v2)).error, "the app accepts a version it cannot read");
    must(move.identityMap(ids, move.initialChoice(ids)) === null, "the app sends a map with undecided people");
    must((await D.p.ok("GET", `/workspaces/${D.ws}/projects`, D.op.token)).projects.length === 0, "a refused import left a project");
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, `${v.status} ${code(v)}: ${v.json?.error?.message ?? ""}`]));
  });

  await check("interrupted import: a bundle that fails part-way through writes nothing; the good bundle then imports once", async () => {
    const broken = structuredClone(X.bundle);
    const [a, b] = broken.payload.tasks.filter((t) => !t.parentId);
    a.parentId = b.id; b.parentId = a.id; // a cycle the importer only finds after the project and milestones exist
    broken.manifest.payloadSha256 = sha256(canonical(broken.payload));
    const ids = X.bundle.manifest.identities;
    const map = Object.fromEntries(ids.map((i) => [i.sourceUserId, null]));
    const r = await D.p.call("POST", importPath(D.ws2), D.op.token, { bundle: broken, identityMap: map });
    must(r.status >= 400 && r.status < 500, `the broken bundle was not refused: ${r.status}`);
    must((await D.p.ok("GET", `/workspaces/${D.ws2}/projects`, D.op.token)).projects.length === 0, "the interrupted import left a half-imported project");
    const first = await D.p.ok("POST", importPath(D.ws2), D.op.token, { bundle: X.bundle, identityMap: map });
    must(first.alreadyImported === false && first.moved.tasks === 3, "the good bundle did not import after the failure", first);
    return { refused: `${r.status} ${code(r)}`, thenImported: first.project.id };
  });

  await check("import: explicit identity map; no source grant travels; the receipt says what moved, what stayed and who has access", async () => {
    const ids = X.bundle.manifest.identities;
    const choice = { ...move.initialChoice(ids), [S.rahul.id]: D.dee.id, [S.priya.id]: null, [S.op.id]: D.op.id };
    const map = move.identityMap(ids, choice);
    must(map && Object.keys(map).length === ids.length, "the app could not build a complete map", map);
    const rc = await D.p.ok("POST", importPath(D.ws), D.op.token, { bundle: X.bundle, identityMap: map });
    X.receipt = rc;
    must(rc.grantsCarried === false && rc.alreadyImported === false, "the receipt does not say no grants were carried", rc);
    for (const k of ["tasks", "milestones", "dependencies", "projectUpdates", "artifacts"]) must(rc.moved[k] === rc.expected[k], `moved ${k} ${rc.moved[k]} != expected ${rc.expected[k]}`, rc);
    must(rc.lead?.mappedTo === D.dee.id && rc.lead?.applied === true, "the mapped lead was not applied though Dee can see the workspace", rc.lead);
    const members = rc.access.projectMembers;
    must(members.length === 1 && members[0].userId === D.op.id, "someone other than the importer holds a project role", members);
    const proj = rc.project.id;
    must((await D.p.call("GET", `/projects/${proj}`, D.dee.token)).status === 200, "Dee cannot see the project through her workspace");
    must(denied((await D.p.call("GET", `/projects/${proj}`, D.vic.token)).status), "Vic, in no workspace, can see the project");
    const board = (await D.p.ok("GET", `/projects/${proj}/board`, D.op.token)).tasks;
    const byTitle = Object.fromEntries(board.map((t) => [t.title, t]));
    must(JSON.stringify(byTitle["Draft spec"]?.assignee ?? null).includes(D.dee.id), "Rahul's task is not Dee's", byTitle["Draft spec"]);
    must(!JSON.stringify(board).includes(S.priya.id) && !JSON.stringify(board).includes(S.rahul.id), "a source user id is on the destination board");
    must(rc.assigneesDropped >= 1, "Priya's unmapped assignment is not reported", rc);
    const dump = JSON.stringify([board, await D.p.ok("GET", `/orgs/${D.org}/snapshots`, D.op.token), rc]);
    for (const m of NEVER) must(!dump.includes(m), `${m} reached the destination`);
    X.summary = move.receiptSummary(rc);
    must(X.summary.access.some((l) => /No access was copied/.test(l)), "the receipt summary does not say no access was copied", X.summary);
    return { summary: X.summary, lead: rc.lead, moved: rc.moved };
  });

  await check("links: imported artifacts point at each other on the destination; the unselected source is marked unavailable", async () => {
    const arts = X.receipt.artifacts;
    const report = arts.find((a) => a.title === "Weekly report"), spec = arts.find((a) => a.title === "Spec");
    must(report && spec, "the receipt does not list both artifacts", arts);
    const opened = await openLink(D.p, report.link, D.op.token);
    must(opened.status === 200, `the imported report does not open on the destination: ${opened.status}`);
    const text = JSON.stringify(opened.json);
    must(text.includes(spec.link.replace(/^https?:\/\/[^/]+/, "")), "the report does not link to the imported spec", text.slice(0, 400));
    must(!text.includes(S.spec.token) && !text.includes(S.scratch.token) && !text.includes(S.p.url), "a source link survived");
    must(text.includes("[unavailable: a shared artifact that was not part of this export]"), "the unselected scratch link is not marked unavailable", text.slice(0, 400));
    const board = (await D.p.ok("GET", `/projects/${X.receipt.project.id}/board`, D.op.token)).tasks;
    const notes = board.find((t) => t.title === "Draft spec")?.notes ?? "";
    must(notes.includes(spec.link.replace(/^https?:\/\/[^/]+/, "")) && notes.includes(report.link.replace(/^https?:\/\/[^/]+/, "")), "task notes do not link to the imported artifacts", notes);
    return { report: report.link.replace(/[A-Za-z0-9_-]{20,}/g, "…"), unavailableLinks: X.receipt.unavailableLinks };
  });

  await check("retry: importing the same bundle again returns the first receipt and creates nothing", async () => {
    const before = (await D.p.ok("GET", `/workspaces/${D.ws}/projects`, D.op.token)).projects.length;
    const tasksBefore = (await D.p.ok("GET", `/projects/${X.receipt.project.id}/board`, D.op.token)).tasks.length;
    const ids = X.bundle.manifest.identities;
    const again = await D.p.ok("POST", importPath(D.ws), D.op.token, { bundle: X.bundle, identityMap: Object.fromEntries(ids.map((i) => [i.sourceUserId, null])) });
    must(again.alreadyImported === true && again.project.id === X.receipt.project.id, "the retry was not recognised", again);
    must((await D.p.ok("GET", `/workspaces/${D.ws}/projects`, D.op.token)).projects.length === before, "the retry created a project");
    must((await D.p.ok("GET", `/projects/${X.receipt.project.id}/board`, D.op.token)).tasks.length === tasksBefore, "the retry duplicated tasks");
    return { projects: before, tasks: tasksBefore };
  });

  await check("both owners agree: the source preview and the destination receipt list the same moves and the same exclusions", async () => {
    const pv = X.preview, rc = X.receipt;
    for (const k of ["tasks", "milestones", "dependencies", "projectUpdates"]) must(pv.counts[k] === rc.moved[k], `${k}: previewed ${pv.counts[k]}, moved ${rc.moved[k]}`);
    must(rc.moved.artifacts === 2, "the two picked artifacts did not both move");
    must(JSON.stringify(pv.excluded.map((e) => e.what)) === JSON.stringify(rc.excluded.map((e) => e.what)), "the receipt's exclusions differ from the preview's");
    must(rc.exportId === X.bundle.manifest.exportId && rc.payloadSha256 === X.bundle.manifest.payloadSha256, "the receipt names a different export");
    return { exportId: rc.exportId, moved: move.countsText(rc.moved), stayed: X.summary.stayed, access: X.summary.access };
  });

  // Runs last and on its own export, so the earlier checks keep their fixture (three tasks, nobody in a decision role).
  await check("decision records: versions, history order and statuses survive the move; a decider cannot be left behind; a retry adds no versions", async () => {
    const dec = (await S.p.ok("POST", `/projects/${S.proj}/tasks`, S.op.token, { title: "Pick a database", labels: ["Decision"] })).task.id;
    const dpath = `/tasks/${dec}/decision`;
    await S.p.ok("POST", `${dpath}/versions`, S.op.token, { ownerId: S.op.id, outcome: "Use SQLite", rationale: `Small team; see ${S.spec.path}`,
      evidence: [{ kind: "task", id: S.t1 }, { kind: "snapshot", id: S.scratch.id }] });
    await S.p.ok("POST", `${dpath}/versions/1/approve`, S.op.token, {});
    await S.p.ok("POST", `${dpath}/versions`, S.op.token, { ownerId: S.op.id, outcome: "Use Postgres", rationale: "If we grow.", baseVersion: 1 });
    const bundle = await S.p.ok("POST", exportPath(), S.op.token, { artifactIds: [S.report.id, S.spec.id] });
    must(bundle.manifest.version === move.BUNDLE_VERSION && bundle.manifest.counts.decisions === 1, "the manifest does not count the decision record", bundle.manifest);
    const ids = bundle.manifest.identities;
    // Its own destination workspace: "Imports" and "Archive" already hold the project from the earlier checks.
    const ws3 = (await D.p.ok("POST", `/orgs/${D.org}/workspaces`, D.op.token, { name: "Decisions" })).workspace.id;
    const leftBehind = await D.p.call("POST", importPath(ws3), D.op.token, { bundle, identityMap: Object.fromEntries(ids.map((i) => [i.sourceUserId, null])) });
    must(leftBehind.status === 400 && code(leftBehind) === "identity_map" && JSON.stringify(leftBehind.json).includes(S.op.id),
      `leaving the decider behind was not refused: ${leftBehind.status} ${code(leftBehind)}`);
    const map = Object.fromEntries(ids.map((i) => [i.sourceUserId, i.sourceUserId === S.op.id ? D.op.id : null]));
    const rc = await D.p.ok("POST", importPath(ws3), D.op.token, { bundle, identityMap: map });
    must(rc.moved.decisions === 1 && rc.decisionVersions === 2 && rc.grantsCarried === false, "the receipt does not show the decision record", rc);
    const again = await D.p.ok("POST", importPath(ws3), D.op.token, { bundle, identityMap: map });
    must(again.alreadyImported === true, "the retry was not recognised");
    const board = (await D.p.ok("GET", `/projects/${rc.project.id}/board`, D.op.token)).tasks;
    const decTasks = board.filter((t) => t.title === "Pick a database");
    must(decTasks.length === 1, `expected one decision task, found ${decTasks.length}`);
    const view = await D.p.ok("GET", `/tasks/${decTasks[0].id}/decision`, D.op.token);
    const history = view.versions.map((v) => `${v.version}:${v.status}`).join(",");
    must(history === "2:suggested,1:approved", `history changed in transit: ${history}`);
    const v1 = view.versions[1];
    must(v1.owner?.id === D.op.id && v1.decidedBy?.id === D.op.id, "the decider was not mapped", v1);
    must(v1.evidence.length === 2 && v1.evidence[0].readable === true && v1.evidence[1].readable === false, "evidence did not resolve as expected", v1.evidence);
    must(!v1.rationale.includes(S.spec.token), "a source link token reached the destination");
    return { history, receipt: move.countsText(rc.moved) };
  });
  if (uiBun) await check("rendered import: Cancel writes nothing, then one exact import goes to the newly picked workspace", async () => {
    const target = (await D.p.ok("POST", `/orgs/${D.org}/workspaces`, D.op.token, { name: "UI import target" })).workspace.id;
    const before = (await D.p.ok("GET", `/workspaces/${D.ws}/projects`, D.op.token)).projects.map(p => p.id).sort();
    const mapping = move.identityMap(X.bundle.manifest.identities, {
      ...Object.fromEntries(X.bundle.manifest.identities.map(i => [i.sourceUserId, null])),
      [S.op.id]: D.op.id, [S.rahul.id]: D.op.id,
    });
    must(mapping, "fixture could not map the source identities");
    const ui = spawn(resolve(uiBun), ["run", "test", "src/projectmove-disposable.test.tsx"], {
      cwd: join(root, "apps/portal"), stdio: ["ignore", "pipe", "pipe"], timeout: 20000,
      env: { HOME: tmpRoot, PATH: "/opt/homebrew/bin:/usr/bin:/bin", MINI_PROJECT_MOVE_UI_FIXTURE: JSON.stringify({
        base: D.p.url, token: D.op.token, org: D.org, first: D.ws, target, bundle: X.bundle, mapping,
      }) },
    });
    let trace = "";
    for (const stream of [ui.stdout, ui.stderr]) stream.on("data", chunk => { trace = (trace + chunk).slice(-10000); });
    const code = await new Promise((resolve, reject) => {
      ui.once("error", reject);
      ui.once("exit", resolve);
    });
    must(code === 0, redact(trace));
    const after = (await D.p.ok("GET", `/workspaces/${D.ws}/projects`, D.op.token)).projects.map(p => p.id).sort();
    const imported = (await D.p.ok("GET", `/workspaces/${target}/projects`, D.op.token)).projects;
    must(JSON.stringify(before) === JSON.stringify(after), "the previous workspace gained a project");
    must(imported.length === 1 && imported[0].name === "Reviewed UI import", "target did not contain exactly one reviewed import");
    must(denied((await D.p.call("GET", `/projects/${imported[0].id}`, D.dee.token)).status), "member of the old workspace could open the new import");
    return { workspace: target, project: imported[0].id, total: imported.length };
  });
}
try {
  if (mappedMember) await check(threadedRoundtrip
    ? "mapped member resumes an imported assignment and reopens the destination lead's threaded reply"
    : "mapped member resumes an imported assignment, separate destination lead reads one comment", () => resumeMappedAssignment(move));
  else await rehearseMove();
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
  if (!failed.length || mappedMember) rmSync(tmpRoot, { recursive: true, force: true });
  say(`${checks.length - failed.length}/${checks.length} ok${failed.length && !mappedMember ? ` — kept ${tmpRoot}` : ""}`);
  process.exit(failed.length ? 1 : 0);
}
