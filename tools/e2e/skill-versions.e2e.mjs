// Prompt 18: skill versions a run can name, by the run's own workspace and project.
//
// One disposable `mini portal` and one clean `mini serve` profile (Alice, a member of workspace "Team" only).
// The operator publishes skills at three scopes:
//   org      triage  (v1, then v2)            — everyone in the org
//   Team     style   (v1)                     — workspace "Team"
//   Team/A   weekly  (v1)                     — project A of Team
//   Team/B   secret  (v1)                     — project B of Team (Alice can see B, but a run in A must not inherit it)
//   Other    hidden  (v1)                     — workspace "Other", which Alice is not in
// Alice's host syncs them and lists them per run context (`GET /api/v1/skills?workspace=&project=`), closest scope
// wins. A "run" in Team/A then records what governed it with the Agent's own code (apps/agent/src/core/skillUse.ts,
// bundled from source); triage is republished (v3) and weekly retracted, and the record still says v2 / v1 and is
// shown as superseded / retracted against the live listing. The model turn itself is not run: the record is built
// from the real host listing the way the loop builds it.
//
//   node tools/e2e/skill-versions.e2e.mjs [--binary target/debug/mini] [--out dir]
// Exit code: 0 all ok, 1 a check failed.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
const say = (m) => console.log(`[skills-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// ---- credentials are registered and scrubbed from anything printed or written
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
  catch (e) { checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ?? null }); say(`FAIL ${name}: ${redact(e.message).slice(0, 500)}`); if (e.detail) say(`     ${redact(e.detail).slice(0, 800)}`); }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 30000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-skills-e2e-"));
function spawnMini(label, args, home) {
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const stop = async (p) => { if (!p?.proc || p.proc.exitCode !== null || p.proc.signalCode) return; p.proc.kill("SIGTERM"); await new Promise((r) => { p.proc.once("exit", r); setTimeout(r, 4000); }); };
const asJson = async (r) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };

// ---- portal (operator setup straight against it)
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

// ---- Alice's host: a clean profile; her portal calls go through it
async function startHost(label) {
  const dir = join(tmpRoot, `host-${label}`), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini(`host-${label}`, ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await until(`mini serve ${label} to start`, () => { if (p.proc.exitCode !== null) throw new Error(`mini serve ${label} exited early:\n${redact(p.log).slice(-1500)}`); return /Mini host running/.test(p.log); });
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const h = { label, url, acct: null };
  h.call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await asJson(r) };
  };
  h.portal = (method, path, body) => h.call(method, `/api/v1/portal/${enc(h.acct)}/${path.replace(/^\//, "")}`, body);
  return h;
}

// ---- the Agent's skill code, bundled from its TypeScript source (the same functions the app ships)
async function loadAgentSkills() {
  const req = createRequire(createRequire(join(root, "package.json")).resolve("vite"));
  const entry = join(tmpRoot, "agent-skills-entry.ts");
  writeFileSync(entry, `export * from ${JSON.stringify(join(root, "apps/agent/src/core/skillUse.ts"))};\nexport { asSkills, usable, sourceLabel } from ${JSON.stringify(join(root, "apps/agent/src/core/skills.ts"))};\n`);
  const built = await req("esbuild").build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
  const file = join(tmpRoot, "agent-skills.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

// ---- the run
const agent = await loadAgentSkills();
let ORG, TEAM, OTHER, PA, PB, opToken, alice;
const list = async (q) => {
  const r = await alice.call("GET", `/api/v1/skills?${new URLSearchParams(q)}`);
  return r;
};
const ctxA = () => ({ workspace: `${alice.acct}/${TEAM}`, project: PA });
const ctxB = () => ({ workspace: `${alice.acct}/${TEAM}`, project: PB });
const refresh = async () => { const r = await alice.call("POST", "/api/v1/policy/refresh", {}); must(r.status === 200, `refresh: ${r.status}`, r.json); };
const publish = (path, name, body, description = "") => pok("POST", `${path}/skills`, opToken, { name, description, body });
let record; // the run's skills, as the Agent records them

try {
  await check("setup: disposable portal, org with Team (projects A, B) and Other, skills at three scopes, Alice joined by invite", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = { email: `operator-${run}@skills-e2e.test`, password: secret(randomBytes(12).toString("base64url")) };
    opToken = secret((await pok("POST", "/auth/register", null, { email: op.email, name: "Operator", password: op.password, setupCode: code })).token);
    ORG = (await pok("POST", "/orgs", opToken, { name: "Skills E2E", slug: `skills-${run}` })).org.id;
    TEAM = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Team" })).workspace.id;
    OTHER = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Other" })).workspace.id;
    PA = (await pok("POST", `/workspaces/${TEAM}/projects`, opToken, { name: "A" })).project.id;
    PB = (await pok("POST", `/workspaces/${TEAM}/projects`, opToken, { name: "B" })).project.id;
    const t1 = await publish(`/orgs/${ORG}`, "triage", "Triage v1: sort by sender.", "Sort the inbox");
    const t2 = await publish(`/orgs/${ORG}`, "triage", "Triage v2: sort by urgency.", "Sort the inbox");
    must(t1.skill.version === 1 && t2.skill.version === 2, "org versions", [t1.skill.version, t2.skill.version]);
    await publish(`/workspaces/${TEAM}`, "style", "Team style: short sentences.");
    await publish(`/projects/${PA}`, "weekly", "Project A weekly report steps.");
    await publish(`/projects/${PB}`, "secret", "Project B only.");
    await publish(`/projects/${PB}`, "style", "Project B's own style.");
    await publish(`/workspaces/${OTHER}`, "hidden", "Other workspace only.");
    const email = `alice-${run}@skills-e2e.test`;
    const invite = secret((await pok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: [TEAM] })).token);
    alice = await startHost("alice");
    const r = await alice.call("POST", "/api/v1/accounts", { portalUrl: portal.url, email, password: secret(randomBytes(12).toString("base64url")), name: "Alice", inviteToken: invite });
    must(r.status < 300, `joining by invite: ${r.status}`, r.json);
    alice.acct = r.json.id;
    await refresh();
    return { org: ORG, team: TEAM, other: OTHER, projectA: PA, projectB: PB };
  });

  await check("a run in Team/A lists org, workspace and its own project's skills, with version and scope; never project B's", async () => {
    const r = await until("Team/A skills to sync", async () => { const r = await list(ctxA()); return r.status === 200 && r.json.skills?.some((s) => s.name === "weekly") ? r : null; }, 15000, 250);
    const skills = agent.asSkills(r.json);
    const by = Object.fromEntries(agent.usable(skills).filter((s) => s.source.startsWith("team:")).map((s) => [s.name, s]));
    must(by.triage?.version === 2 && by.triage.scope === "org", "org triage at v2", by.triage);
    must(by.style?.scope === "workspace" && by.style.scopeId === TEAM && by.style.version === 1, "Team style", by.style);
    must(by.weekly?.scope === "project" && by.weekly.scopeId === PA && by.weekly.version === 1, "project A weekly", by.weekly);
    must(!skills.some((s) => s.name === "secret" || s.name === "hidden"), "another project's or workspace's skill leaked into Team/A", skills.map((s) => s.id));
    must(agent.sourceLabel(by.weekly.source, by.weekly.scope).length > 0, "no source label");
    return { ids: skills.map((s) => `${s.id}@${s.version ?? "-"}`) };
  });

  await check("project B gets its own skills and its own style wins over the workspace's; A's weekly is not there", async () => {
    const r = await list(ctxB());
    must(r.status === 200, `list B: ${r.status}`, r.json);
    const live = agent.usable(agent.asSkills(r.json));
    const style = live.find((s) => s.name === "style");
    must(style?.scope === "project" && style.scopeId === PB, "the closest scope wins", style);
    must(live.some((s) => s.name === "secret") && !live.some((s) => s.name === "weekly"), "B's listing", live.map((s) => s.id));
    const body = await alice.call("GET", `/api/v1/skills/read?${new URLSearchParams({ id: style.id, ...ctxB() })}`);
    must(body.status === 200 && body.json.body === "Project B's own style.", "reading B's style", body.json);
    // Team/A cannot read project B's skill by id either
    const leak = await alice.call("GET", `/api/v1/skills/read?${new URLSearchParams({ id: live.find((s) => s.name === "secret").id, ...ctxA() })}`);
    must(leak.status === 404, `Team/A read project B's skill: ${leak.status}`, leak.json);
  });

  await check("a workspace Alice is not in is refused, at the host and at the portal", async () => {
    const host = await list({ workspace: `${alice.acct}/${OTHER}` });
    must(host.status === 403 || (host.status === 200 && !host.json.skills.some((s) => s.name === "hidden")), `host listed Other: ${host.status}`, host.json);
    const viaPortal = await alice.portal("GET", `/orgs/${ORG}/skills?workspace=${OTHER}`);
    must(viaPortal.status === 403 || viaPortal.status === 404, `portal listed Other for Alice: ${viaPortal.status}`, viaPortal.json);
    return { host: host.status, portal: viaPortal.status };
  });

  await check("the run records the skills that governed it, with the version and scope it used", async () => {
    const skills = agent.asSkills((await list(ctxA())).json);
    const runRec = { skills: [] };
    for (const s of agent.usable(skills)) agent.noteSkill(runRec, s, "listed");
    const weekly = skills.find((s) => s.name === "weekly");
    const read = await alice.call("GET", `/api/v1/skills/read?${new URLSearchParams({ id: weekly.id, ...ctxA() })}`);
    must(read.status === 200 && read.json.body === "Project A weekly report steps.", "reading weekly", read.json);
    const ref = agent.skillFromReadOutput(read.json, skills);
    must(ref?.id === weekly.id && ref.version === 1, "the read output names the skill and its version", ref);
    agent.noteSkill(runRec, ref, "read");
    agent.noteSkill(runRec, skills.find((s) => s.name === "triage"), "invoked");
    record = JSON.parse(JSON.stringify(runRec.skills)); // what is persisted with the run
    const triage = record.find((s) => s.name === "triage"), wk = record.find((s) => s.name === "weekly");
    must(triage.version === 2 && triage.scope === "org" && triage.uses.includes("invoked"), "triage record", triage);
    must(wk.version === 1 && wk.scope === "project" && wk.scopeId === PA && wk.uses.includes("read"), "weekly record", wk);
    must(record.every((s) => agent.runSkillStatus(s, skills) === "current" || s.version === undefined), "all current right after the run", record);
    return { record: agent.sortedRunSkills(record).map((s) => `${s.id}@${s.version ?? "-"}:${s.uses.join("+")}`) };
  });

  await check("after republish and retract, the past run still says v2 / v1 and shows superseded / retracted", async () => {
    const t3 = await publish(`/orgs/${ORG}`, "triage", "Triage v3: sort by project.", "Sort the inbox");
    must(t3.skill.version === 3, "triage v3", t3.skill);
    await pok("DELETE", `/projects/${PA}/skills/weekly`, opToken);
    await refresh();
    const now = await until("the republish and retract to sync", async () => {
      const s = agent.asSkills((await list(ctxA())).json);
      return s.find((x) => x.name === "triage")?.version === 3 && !s.some((x) => x.name === "weekly") ? s : null;
    }, 15000, 250);
    const triage = record.find((s) => s.name === "triage"), wk = record.find((s) => s.name === "weekly");
    must(triage.version === 2 && wk.version === 1, "the record was rewritten", record);
    must(agent.runSkillStatus(triage, now) === "superseded", "triage is superseded", agent.runSkillStatus(triage, now));
    must(agent.runSkillStatus(wk, now) === "retracted", "weekly is retracted, not replaced", agent.runSkillStatus(wk, now));
    // the version the past run used is still the one the portal kept for that number
    const v2 = await pok("GET", `/orgs/${ORG}/skills/triage?version=2`, opToken);
    must(v2.skill.version === 2 && v2.skill.body === "Triage v2: sort by urgency.", "portal kept triage v2", v2.skill);
    return { triage: agent.runSkillStatus(triage, now), weekly: agent.runSkillStatus(wk, now) };
  });
} finally {
  await Promise.all(procs.map(stop));
  const failed = checks.filter((c) => c.status !== "ok");
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, "checks.json"), redact(JSON.stringify({ checks, finishedAt: new Date().toISOString() }, null, 2))); }
  if (failed.length) for (const p of procs) say(`--- ${p.label} log tail ---\n${redact(p.log).slice(-1500)}`);
  rmSync(tmpRoot, { recursive: true, force: true });
  say(`${checks.length - failed.length}/${checks.length} checks ok`);
  process.exit(failed.length ? 1 : 0);
}
