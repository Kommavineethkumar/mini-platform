// Prompt 21: a project's shared home, from clean profiles, against a real disposable Portal.
//
// One disposable `mini portal` and three clean `mini serve` profiles (own MINI_HOME and --profile each):
//   Alice — manager of project "Atlas" in the "Team" workspace;
//   Carol — a member of Atlas;
//   Dana  — in the org, but in no workspace and no project;
// plus a stranger from nowhere (registered straight against the portal).
//
// The home is not a second record: it is the Portal's own model, bundled from its TypeScript source,
// fed by the same two reads the Projects sheet makes through each person's own host:
//   GET /orgs/{org}/tasks                     the project's tasks (next up, reviews waiting)
//   GET /orgs/{org}/snapshots?project={p}     the project's shared snapshots (pinned evidence)
//   POST /orgs/{org}/snapshots/{id}/pin       pin one to the project's home (sharer or project manager)
// and each item carries the workspace, project and task (or snapshot) id it opens with.
//
//   node tools/e2e/projecthome.e2e.mjs [--binary target/debug/mini] [--out dir]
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
const say = (m) => console.log(`[home-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
const metrics = { meta: { binary, node: process.version, startedAt: new Date().toISOString() }, scenarios: {} };
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); }
  catch (e) { checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ?? null }); say(`FAIL ${name}: ${redact(e.message).slice(0, 500)}`); }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 30000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-home-e2e-"));
function spawnMini(label, args, home) {
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const stop = async (p) => { if (!p?.proc || p.proc.exitCode !== null || p.proc.signalCode) return; p.proc.kill("SIGTERM"); await new Promise((r) => { p.proc.once("exit", r); setTimeout(r, 4000); }); };
const asJson = async (r) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };

// ---- portal
const portal = { url: "" };
async function startPortal() {
  const home = join(tmpRoot, "portal-home"); mkdirSync(home, { recursive: true });
  const port = await freePort();
  portal.url = `http://127.0.0.1:${port}`;
  const p = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${port}`], home);
  await until("mini portal to start", () => { if (p.proc.exitCode !== null) throw new Error(`mini portal exited early:\n${redact(p.log).slice(-1500)}`); return /Mini portal running at/.test(p.log); });
  return secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(p.log)?.[1] ?? null);
}
/** Straight to the portal (operator setup, the stranger and the anonymous caller only). */
async function pcall(method, path, token, body) {
  const r = await fetch(`${portal.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await asJson(r) };
}
const pok = async (...a) => { const r = await pcall(...a); must(r.status < 300, `portal ${a[0]} ${a[1]}: ${r.status} ${redact(r.json).slice(0, 300)}`); return r.json; };

// ---- hosts: one clean profile per person; their portal calls go through their own host and session
async function startHost(label) {
  const dir = join(tmpRoot, `host-${label}`), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini(`host-${label}`, ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await until(`mini serve ${label} to start`, () => { if (p.proc.exitCode !== null) throw new Error(`mini serve ${label} exited early:\n${redact(p.log).slice(-1500)}`); return /Mini host running/.test(p.log); });
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const h = { label, url, profile, acct: null, userId: null };
  h.call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await asJson(r) };
  };
  /** A portal call as this profile's own account (the host adds its own session; the caller never holds a portal token). */
  h.portal = (method, path, body, account = h.acct) => h.call(method, `/api/v1/portal/${enc(account)}/${path.replace(/^\//, "")}`, body);
  h.pok = async (method, path, body) => { const r = await h.portal(method, path, body); must(r.status < 300, `${label} ${method} ${path}: ${r.status} ${redact(r.json).slice(0, 300)}`); return r.json; };
  return h;
}
async function joinByInvite(h, who) {
  const r = await h.call("POST", "/api/v1/accounts", { portalUrl: portal.url, email: who.email, password: who.password, name: who.name, inviteToken: who.invite });
  must(r.status < 300, `${h.label} joining by invite: ${r.status} ${redact(r.json).slice(0, 300)}`);
  h.acct = r.json.id;
  h.userId = (await h.pok("GET", "/me")).user.id;
}

// ---- the Portal's project-home model and task normaliser, bundled from their TypeScript source (what the sheet runs)
async function loadHome() {
  const req = createRequire(createRequire(join(root, "package.json")).resolve("vite")); // esbuild, as vite ships it
  // `@mini/sdk` is the bridge to the shell (browser only), and nothing here calls it. The app's own host.ts stays real, so a name it gains is found.
  const stubSdk = { name: "stub-sdk", setup(b) { b.onResolve({ filter: /^@mini\/sdk$/ }, () => ({ path: "sdk", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const mini = {}; export class MiniApiError extends Error {}", loader: "js" })); } };
  const built = await req("esbuild").build({ stdin: { contents: `export * from "./src/projectHome.ts"; export { normTask } from "./src/portal.ts";`, resolveDir: join(root, "apps/portal"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "error", plugins: [stubSdk] });
  const file = join(tmpRoot, "home.mjs");
  writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

// ---- the run
const { projectHome, normTask, canPin } = await loadHome();
const people = {}, hosts = {};
let ORG, WS, PROJ, OTHER, opToken;
const made = {};
const TODAY = new Date().toISOString().slice(0, 10);
const ids = (xs) => xs.map((x) => (x.task ?? x.snapshot).id);

// What a person's Projects sheet reads for Atlas, through their own host, and the home it builds.
async function homeFor(key, { manages }) {
  const h = hosts[key];
  const t = await h.portal("GET", `/orgs/${enc(ORG)}/tasks`);
  must(t.status === 200, `${key}: tasks ${t.status}`, t.json);
  const s = await h.portal("GET", `/orgs/${enc(ORG)}/snapshots?project=${enc(PROJ)}&limit=100`);
  const tasks = (t.json.tasks ?? t.json).map(normTask);
  const snapshots = s.status === 200 ? (s.json.snapshots ?? s.json) : [];
  // unfiltered on purpose: the model itself keeps only Atlas's rows
  return { status: { tasks: t.status, snapshots: s.status }, tasks, snapshots, home: projectHome({ projectId: PROJ, tasks, snapshots, meId: h.userId, today: TODAY, manages }) };
}

try {
  await check("setup: disposable portal, org, Team workspace, projects Atlas and Borealis, three clean profiles", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = { email: `operator-${run}@home-e2e.test`, password: secret(randomBytes(12).toString("base64url")) };
    opToken = secret((await pok("POST", "/auth/register", null, { email: op.email, name: "Operator", password: op.password, setupCode: code })).token);
    ORG = (await pok("POST", "/orgs", opToken, { name: "Home E2E", slug: `home-${run}` })).org.id;
    WS = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Team" })).workspace.id;
    PROJ = (await pok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Atlas", slug: "atlas" })).project.id;
    OTHER = (await pok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Borealis", slug: "borealis" })).project.id;
    for (const [key, name, ws] of [["alice", "Alice", [WS]], ["carol", "Carol", [WS]], ["dana", "Dana", []]]) {
      const email = `${key}-${run}@home-e2e.test`;
      const invite = secret((await pok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: ws })).token);
      people[key] = { email, name, password: secret(randomBytes(12).toString("base64url")), invite };
    }
    [hosts.alice, hosts.carol, hosts.dana] = await Promise.all(["alice", "carol", "dana"].map((k) => startHost(k)));
    for (const k of ["alice", "carol", "dana"]) await joinByInvite(hosts[k], people[k]);
    await pok("POST", `/projects/${PROJ}/members`, opToken, { userId: hosts.alice.userId, role: "manager" });
    await pok("POST", `/projects/${PROJ}/members`, opToken, { userId: hosts.carol.userId, role: "member" });
    must(new Set(Object.values(hosts).map((h) => h.profile)).size === 3 && new Set(Object.values(hosts).map((h) => h.userId)).size === 3, "profiles or accounts are shared");
    return { org: ORG, workspace: WS, project: PROJ };
  });

  await check("fixture: Alice plans Atlas on its board; other work and evidence exist outside the project", async () => {
    const board = await hosts.alice.pok("GET", `/projects/${enc(PROJ)}/board`);
    const cols = board.columns ?? board.board?.columns ?? [];
    const review = cols.find((c) => /review/i.test(c.name));
    must(review, "the project board has no Review column", cols);
    const task = async (path, body, h = hosts.alice) => (await h.pok("POST", path, body)).task;
    made.spec = await task(`/projects/${enc(PROJ)}/tasks`, { title: "Write the Atlas spec", assignee: `user:${hosts.carol.userId}`, due: "2026-12-01" });
    made.later = await task(`/projects/${enc(PROJ)}/tasks`, { title: "Plan the Atlas launch" });
    made.check = await task(`/projects/${enc(PROJ)}/tasks`, { title: "Check the pricing table", column: review.id, assignee: `user:${hosts.carol.userId}` });
    made.other = await task(`/projects/${enc(OTHER)}/tasks`, { title: "Borealis-only task" });
    made.loose = await task(`/workspaces/${enc(WS)}/tasks`, { title: "Workspace chore, no project" });
    const snap = async (body, h = hosts.alice) => (await h.pok("POST", `/orgs/${enc(ORG)}/snapshots`, { visibility: "org", kind: "report", ...body })).snapshot;
    made.evidence = await snap({ title: "Atlas pricing evidence", content: "Pricing table v3 — sources attached.", workspaceId: WS, projectId: PROJ });
    made.draft = await snap({ title: "Atlas notes, unpinned", content: "Loose notes.", workspaceId: WS, projectId: PROJ });
    made.orgWide = await snap({ title: "Alice's org-wide note", content: "Not about Atlas." });
    made.otherSnap = await snap({ title: "Borealis evidence", content: "Borealis only.", workspaceId: WS, projectId: OTHER });
    const pin = await hosts.alice.pok("POST", `/orgs/${enc(ORG)}/snapshots/${enc(made.evidence.id)}/pin`, { pinned: true });
    must(pin.snapshot?.pinnedAt != null, "the pin was not recorded", pin);
    // a pin on another project's home: it must never surface in Atlas's (the list it comes back in is not filtered)
    await hosts.alice.pok("POST", `/orgs/${enc(ORG)}/snapshots/${enc(made.otherSnap.id)}/pin`, { pinned: true });
    return { tasks: Object.fromEntries(["spec", "later", "check", "other", "loose"].map((k) => [k, made[k].id])) };
  });

  const view = {};
  await check("same shared context: Alice and Carol start from the same next tasks, reviews and pinned evidence", async () => {
    view.alice = await homeFor("alice", { manages: true });
    view.carol = await homeFor("carol", { manages: false });
    for (const k of ["alice", "carol"]) must(view[k].status.tasks === 200 && view[k].status.snapshots === 200, `${k} could not read the project`, view[k].status);
    const [a, c] = [view.alice.home, view.carol.home];
    must(JSON.stringify(ids(a.next).sort()) === JSON.stringify(ids(c.next).sort()), "next tasks differ between members", { a: ids(a.next), c: ids(c.next) });
    must(JSON.stringify(ids(a.reviews)) === JSON.stringify(ids(c.reviews)), "reviews differ between members", { a: ids(a.reviews), c: ids(c.reviews) });
    must(JSON.stringify(ids(a.pinned)) === JSON.stringify(ids(c.pinned)), "pinned evidence differs between members", { a: ids(a.pinned), c: ids(c.pinned) });
    must(JSON.stringify(ids(c.next).sort()) === JSON.stringify([made.spec.id, made.later.id].sort()), "next up is not exactly Atlas's open, non-review tasks", ids(c.next));
    must(JSON.stringify(ids(c.reviews)) === JSON.stringify([made.check.id]), "reviews waiting is not exactly the card in Review", ids(c.reviews));
    must(JSON.stringify(ids(c.pinned)) === JSON.stringify([made.evidence.id]) && c.pinned[0].pinned === true, "pinned evidence is not exactly the pinned snapshot", c.pinned);
    must(a.missing.length === 0 && c.missing.length === 0, "a current portal should not report missing features", { a: a.missing, c: c.missing });
    return { next: ids(c.next), reviews: ids(c.reviews), pinned: ids(c.pinned) };
  });

  await check("what needs me: Carol's own work comes first for her; only the sharer or a manager may pin", async () => {
    const c = view.carol.home, a = view.alice.home;
    must(c.next[0].task.id === made.spec.id && c.next[0].mine, "Carol's assigned task is not first for her", c.next.map((n) => [n.task.title, n.mine]));
    must(a.next.every((n) => !n.mine), "Alice has no assigned task, yet one is marked hers", a.next.map((n) => [n.task.title, n.mine]));
    // The Review card is Carol's to check (she is asked to review it) and Alice's (she handed it over) — the Prompt 14 rule.
    must(c.reviews[0].needsMe === true && a.reviews[0].needsMe === true, "the review should need both its reviewer and the person who handed it over", { carol: c.reviews[0].needsMe, alice: a.reviews[0].needsMe });
    must(canPin(made.evidence, hosts.alice.userId, true) && !canPin(made.evidence, hosts.carol.userId, false), "pin rights in the UI do not match the sharer/manager rule");
    const r = await hosts.carol.portal("POST", `/orgs/${enc(ORG)}/snapshots/${enc(made.draft.id)}/pin`, { pinned: true });
    must(r.status === 403, `Carol (member, not the sharer) pinning should be refused, got ${r.status}`, r.json);
  });

  await check("each item opens in its owning app and the right project: Team Board on the card, Shared on the snapshot", async () => {
    const c = view.carol.home;
    for (const it of [...c.next, ...c.reviews]) {
      // what openBoard() is given: the task's own workspace and project, and the card id
      must(it.task.workspaceId === WS && it.task.projectId === PROJ, `${it.task.title} would open outside Atlas`, it.task);
      const t = await hosts.carol.portal("GET", `/tasks/${enc(it.task.id)}`);
      must(t.status === 200, `Carol cannot open ${it.task.title} on the board: ${t.status}`);
    }
    const s = await hosts.carol.portal("GET", `/snapshots/${enc(c.pinned[0].snapshot.id)}`);
    must(s.status === 200 && /Pricing table v3/.test(JSON.stringify(s.json)), `Carol cannot open the pinned evidence: ${s.status}`, s.json);
  });

  await check("no second source of truth, nothing personal or foreign: the home is only Atlas's records", async () => {
    const all = [...ids(view.alice.home.next), ...ids(view.alice.home.reviews), ...ids(view.alice.home.pinned)];
    for (const k of ["other", "loose", "orgWide", "otherSnap", "draft"]) must(!all.includes(made[k].id), `${made[k].title} leaked into the Atlas home`);
    // The portal's list ignores ?project= and returns everything Alice may see; the home must still show only Atlas.
    const foreign = view.alice.snapshots.filter((s) => s.projectId !== PROJ).map((s) => s.title);
    return { portalReturnedForeignSnapshots: foreign };
  });

  await check("outsiders see none of it: Dana (org, no project), a stranger, nobody", async () => {
    const d = await homeFor("dana", { manages: false });
    const atlas = new Set([made.spec.id, made.later.id, made.check.id]);
    must(!d.tasks.some((t) => atlas.has(t.id)), "Dana's task list includes Atlas tasks", d.tasks.map((t) => t.title));
    const atlasSnaps = new Set([made.evidence.id, made.draft.id]);
    must(!d.snapshots.some((s) => atlasSnaps.has(s.id)), "Dana's snapshot list includes Atlas items", d.snapshots.map((s) => s.title));
    must(d.home.next.length === 0 && d.home.reviews.length === 0 && d.home.pinned.length === 0, "Dana's home is not empty", d.home);
    for (const id of [made.spec.id, made.check.id]) { const r = await hosts.dana.portal("GET", `/tasks/${enc(id)}`); must(r.status === 403 || r.status === 404, `Dana opened task ${id}: ${r.status}`); }
    const open = await hosts.dana.portal("GET", `/snapshots/${enc(made.evidence.id)}`);
    must(open.status === 403 || open.status === 404, `Dana opened the pinned evidence: ${open.status}`);
    const pin = await hosts.dana.portal("POST", `/orgs/${enc(ORG)}/snapshots/${enc(made.evidence.id)}/pin`, { pinned: false });
    must(pin.status === 403 || pin.status === 404, `Dana changed the pin: ${pin.status}`);
    const reg = await pcall("POST", "/auth/register", null, { email: `stranger-${run}@else.test`, name: "Stranger", password: secret(randomBytes(12).toString("base64url")) });
    const strangerToken = reg.status < 300 ? secret(reg.json.token) : null;
    for (const [who, tok] of [["stranger", strangerToken], ["nobody", null]]) {
      if (who === "stranger" && !tok) continue; // this portal refuses open registration: the stranger cannot even sign up
      for (const path of [`/orgs/${ORG}/tasks`, `/orgs/${ORG}/snapshots?project=${PROJ}`, `/snapshots/${made.evidence.id}`, `/tasks/${made.spec.id}`]) {
        const r = await pcall("GET", path, tok);
        must(r.status === 401 || r.status === 403 || r.status === 404, `${who} read ${path}: ${r.status}`, r.json);
      }
    }
    return { strangerRegistered: !!strangerToken };
  });

  await check("older deployment: the same reads without newer fields explain what is missing instead of looking empty", async () => {
    // An older portal sends the same records without `approvalStatus`/`blocked` (before Prompts 14–15) or `pinnedAt` (before 21),
    // or has no snapshots route at all. Strip the fields from the real responses to reproduce those shapes.
    const strip = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    const tasks = view.carol.tasks.filter((t) => t.projectId === PROJ).map((t) => strip(t, ["approvalStatus", "blocked", "blockedBy"]));
    const old = projectHome({ projectId: PROJ, tasks, snapshots: view.carol.snapshots.map((s) => strip(s, ["pinnedAt", "pinnedBy"])), meId: hosts.carol.userId, today: TODAY, manages: false });
    must(old.missing.some((m) => /approval/.test(m)) && old.missing.some((m) => /dependencies/.test(m)) && old.missing.some((m) => /predates pinning/.test(m)), "an older portal's gaps are not explained", old.missing);
    must(old.pinned.length === 2 && old.next.length === 2, "without pins the latest shared items should stand in", { pinned: ids(old.pinned), next: ids(old.next) });
    const none = projectHome({ projectId: PROJ, tasks, snapshots: null, meId: hosts.carol.userId, today: TODAY, manages: false });
    must(none.missing.some((m) => /cannot share snapshots/.test(m)) && none.pinned.length === 0, "a portal without snapshots is not explained", none.missing);
    return { older: old.missing, noSnapshots: none.missing.filter((m) => /snapshots/.test(m)) };
  });
} finally {
  await Promise.all(procs.map(stop));
  const failed = checks.filter((c) => c.status !== "ok");
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "checks.json"), redact(JSON.stringify(checks, null, 2)));
    writeFileSync(join(out, "metrics.json"), redact(JSON.stringify({ ...metrics, meta: { ...metrics.meta, finishedAt: new Date().toISOString() } }, null, 2)));
    for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
    const leaked = readdirSync(out).filter((f) => { const t = readFileSync(join(out, f), "utf8"); return [...secrets].some((v) => t.includes(v)); });
    if (leaked.length) { say(`FAIL credentials found in ${leaked.join(", ")}`); failed.push({ name: "no credentials in --out" }); }
  }
  if (!failed.length) rmSync(tmpRoot, { recursive: true, force: true });
  say(`${checks.length - failed.length}/${checks.length} ok${failed.length ? ` — kept ${tmpRoot}` : ""}`);
  process.exit(failed.length ? 1 : 0);
}
