// Prompt 50: a portfolio lead over two projects, on one real `mini portal` (a disposable data dir and port).
//   Admin (operator and portfolio lead), Rahul (lead of the API project), Olga (a listed viewer, not in Engineering),
//   Stranger (an org member who was never listed).
// Proves, over the portal's real HTTP API: cross-project dependencies and the cycle check (through a milestone's tasks, and for a
// plain task dependency added after cross-project links), "changed since the last review", at-risk reasons with the decision owner,
// and that the limited viewer, the stranger and an unauthenticated caller learn nothing they should not (no notes, unshared
// titles, counts, review mark, risk or owner, in the body or in a refusal). It does not open the Team board in a browser: the view
// is covered by apps/teamboard/test/portfolio.test.ts against a fake portal.
//
//   node tools/e2e/portfolio.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Exit code: 0 all ok, 1 a check failed. Credentials (setup code, passwords, tokens) are never printed or written: redact() scrubs
// every value the harness saw, and a last check greps --out for each one.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = val("--out", null);
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[portfolio-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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

// ---- the portal
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-portfolio-e2e-"));
const portal = { url: "", proc: null, log: "" };
const stop = async (p) => { if (!p || p.exitCode !== null || p.signalCode) return; p.kill("SIGTERM"); await new Promise((r) => { p.once("exit", r); setTimeout(r, 4000); }); };
async function startPortal() {
  const home = join(tmpRoot, "portal-home"); mkdirSync(home, { recursive: true });
  const port = await freePort();
  portal.url = `http://127.0.0.1:${port}`;
  const p = spawn(binary, ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${port}`], {
    env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"],
  });
  portal.proc = p;
  p.stdout.on("data", (d) => { portal.log += d; }); p.stderr.on("data", (d) => { portal.log += d; });
  procs.push(p);
  await until("mini portal to start", () => { if (p.exitCode !== null) throw new Error(`mini portal exited early:\n${redact(portal.log).slice(-1500)}`); return /Mini portal running at/.test(portal.log); });
  return secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.log)?.[1] ?? null);
}
const asJson = async (r) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };
async function call(method, path, token, body) {
  const r = await fetch(`${portal.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await asJson(r) };
}
const ok = async (...a) => { const r = await call(...a); must(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${redact(r.json).slice(0, 300)}`); return r.json; };
const isCycle = (r) => r.status === 400 && r.json?.error?.detail?.reason === "dependency_cycle";

// ---- the fixture: two projects, four people, a portfolio
const NOTE = `secret-note-${run}`, DETAIL = `secret-detail-${run}`, HIDDEN = `Hidden-title-${run}`, INTERNAL = `Internal-cleanup-${run}`;
const password = secret(`pw-${run}-${Math.random().toString(36).slice(2)}`);
const who = {};
let ORG, ENG, SUP, API, BILL, PF;
const id = (v, k) => v[k].id;
async function fixture() {
  const code = await startPortal();
  must(code, "the fresh portal printed no setup code");
  const reg = async (name, email, extra = {}) => { const r = await ok("POST", "/auth/register", null, { email, name, password, ...extra }); secret(r.token); return { token: r.token, id: r.user.id, name }; };
  who.admin = await reg("Admin", "admin@acme.test", { setupCode: code });
  ORG = id(await ok("POST", "/orgs", who.admin.token, { name: "Acme", slug: "acme" }), "org");
  ENG = id(await ok("POST", `/orgs/${ORG}/workspaces`, who.admin.token, { name: "Engineering" }), "workspace");
  SUP = id(await ok("POST", `/orgs/${ORG}/workspaces`, who.admin.token, { name: "Support" }), "workspace");
  API = id(await ok("POST", `/workspaces/${ENG}/projects`, who.admin.token, { name: "API" }), "project");
  BILL = id(await ok("POST", `/workspaces/${ENG}/projects`, who.admin.token, { name: "Billing" }), "project");
  const join = async (name, email, workspaceIds) => {
    const inv = await ok("POST", `/orgs/${ORG}/invites`, who.admin.token, { email, role: "member", workspaceIds });
    return reg(name, email, { inviteToken: inv.token });
  };
  who.rahul = await join("Rahul", "rahul@acme.test", [ENG]);
  who.olga = await join("Olga", "olga@acme.test", [SUP]);
  who.stranger = await join("Stranger", "stranger@acme.test", [SUP]);
  await ok("PATCH", `/projects/${API}`, who.admin.token, { leadUserId: who.rahul.id });
  PF = id(await ok("POST", `/orgs/${ORG}/portfolios`, who.admin.token, { name: "Q3 delivery", projectIds: [API, BILL], viewerUserIds: [who.olga.id] }), "portfolio");
}
const A = (...a) => ok(a[0], a[1], who.admin.token, a[2]);
const milestone = async (project, title, dueDate) => id(await A("POST", `/projects/${project}/milestones`, { title, description: DETAIL, dueDate }), "milestone");
const task = async (project, title, milestoneId = null) => id(await A("POST", `/projects/${project}/tasks`, { title, notes: NOTE, milestoneId }), "task");
const share = async (kind, itemId) => id(await A("POST", `/portfolios/${PF}/shares`, { kind, itemId }), "share");
const depend = (kind, itemId, shareId) => call("POST", `/portfolios/${PF}/dependencies`, who.admin.token, { dependentKind: kind, dependentId: itemId, shareId });
const lead = () => A("GET", `/portfolios/${PF}`);
const viewer = () => ok("GET", `/portfolios/${PF}`, who.olga.token);
const item = (v, itemId) => v.items.find((i) => i.itemId === itemId);

try {
  await fixture();
  say(`portal up, ${Object.keys(who).length} people, portfolio ${PF}`);
  const ms = {}, tk = {}, sh = {};

  await check("setup: milestones and tasks in both projects, shared into the portfolio", async () => {
    ms.api = await milestone(API, "Ship API", "2030-06-01");
    ms.bill = await milestone(BILL, "Launch billing", "2030-03-01");
    tk.api = await task(API, "API task", ms.api);
    tk.bill = await task(BILL, "Billing task", ms.bill);
    tk.hidden = await task(API, HIDDEN, ms.api);
    await milestone(API, INTERNAL, "2030-01-01");
    sh.api = await share("milestone", ms.api);
    sh.bill = await share("milestone", ms.bill);
    sh.tapi = await share("task", tk.api);
    sh.tbill = await share("task", tk.bill);
    const v = await lead();
    must(v.view === "lead" && v.items.length === 4, `lead sees ${v.items?.length} items`, v);
    return { items: v.items.length };
  });

  await check("cycle: through a milestone's tasks, and a task dependency added after cross-project links", async () => {
    must((await depend("task", tk.api, sh.bill)).status === 200, "API task waits on the Billing milestone");
    const loop = await depend("task", tk.bill, sh.api);
    must(isCycle(loop), `Billing task waiting on the API milestone should close a loop: ${loop.status} ${redact(loop.json).slice(0, 200)}`);
    // a second chain on tasks with no milestone: y waits on x1, x2 waits on y; an in-project x1 -> x2 would close x1 -> x2 -> y -> x1
    const [x1, x2, y] = [await task(API, "X1"), await task(API, "X2"), await task(BILL, "Y")];
    const [sx1, sy] = [await share("task", x1), await share("task", y)];
    must((await depend("task", y, sx1)).status === 200, "Y waits on X1");
    must((await depend("task", x2, sy)).status === 200, "X2 waits on Y");
    const inProject = await call("POST", `/tasks/${x1}/dependencies`, who.admin.token, { dependsOnTaskId: x2 });
    must(isCycle(inProject), `an in-project task dependency closed a loop: ${inProject.status} ${redact(inProject.json).slice(0, 200)}`);
    const reverse = await call("POST", `/tasks/${x2}/dependencies`, who.admin.token, { dependsOnTaskId: x1 });
    must(reverse.status === 200, `the harmless direction was refused: ${reverse.status}`);
    return { milestoneLoop: loop.status, inProjectLoop: inProject.status };
  });

  await check("review: nothing is marked until the lead reviews, then only what changed", async () => {
    const before = await lead();
    must(before.review === null && item(before, ms.api).changes === undefined, "marks before any review", before.review);
    const reviewed = await A("POST", `/portfolios/${PF}/reviews`, { reviewVersion: before.reviewVersion });
    must(reviewed.review.id?.startsWith("pfr_"), "no review id");
    const quiet = await lead();
    must(quiet.items.every((i) => i.changes.length === 0), "something is marked right after a review");
    await A("PATCH", `/milestones/${ms.bill}`, { dueDate: "2030-07-01" });
    const stale = await call("POST", `/portfolios/${PF}/reviews`, who.admin.token, { reviewVersion: quiet.reviewVersion });
    must(stale.status === 409 && stale.json?.error?.detail?.reason === "portfolio_review_stale", "the old view marked a newer date reviewed");
    const added = await milestone(BILL, "Pricing page", "2030-08-01");
    await share("milestone", added);
    const v = await lead();
    must(v.review.id === reviewed.review.id, "a refused review changed the review baseline");
    must(JSON.stringify(item(v, ms.bill).changes) === '["due_changed"]' && item(v, ms.bill).previousDue === "2030-03-01", "moved date not marked", item(v, ms.bill));
    must(JSON.stringify(item(v, added).changes) === '["added"]', "new item not marked");
    return { changed: v.items.filter((i) => i.changes.length).length };
  });

  await check("risk: a reopened blocker and a blocker due after its dependent, each with its reason and the blocker project's lead as owner", async () => {
    // a fresh pair with no tasks, so no other edge is involved
    ms.ra = await milestone(API, "Platform ready", "2030-06-01");
    ms.rb = await milestone(BILL, "Billing live", "2030-03-01");
    sh.ra = await share("milestone", ms.ra);
    await share("milestone", ms.rb);
    await A("PATCH", `/milestones/${ms.ra}`, { status: "closed" });
    const dep = await depend("milestone", ms.rb, sh.ra);
    must(dep.status === 200, `milestone dependency refused: ${dep.status} ${redact(dep.json).slice(0, 200)}`);
    await A("POST", `/portfolios/${PF}/reviews`, { reviewVersion: (await lead()).reviewVersion });
    must(!(await lead()).risks.some((r) => r.blockerItemId === ms.ra), "a finished blocker is at risk");
    await A("PATCH", `/milestones/${ms.ra}`, { status: "open" });
    const v = await lead();
    const mine = v.risks.find((r) => r.blockerItemId === ms.ra && r.dependentItemId === ms.rb);
    must(mine, "no risk for the reopened blocker", v.risks);
    must(mine.reasons.includes("reopened_blocker") && mine.reasons.includes("blocker_due_after_dependent"), `reasons ${JSON.stringify(mine.reasons)}`);
    must(mine.decisionOwner.userId === who.rahul.id && mine.decisionOwner.source === "project_lead", "the owner is not the API project's lead", mine.decisionOwner);
    must(v.atRisk.includes(mine.dependencyId), "atRisk lacks the dependency");
    must(JSON.stringify(item(v, ms.ra).changes) === '["reopened"]', "reopened item not marked", item(v, ms.ra));
    await A("PATCH", `/milestones/${ms.ra}`, { status: "closed" });
    must(!(await lead()).risks.some((r) => r.blockerItemId === ms.ra), "a finished blocker is still at risk");
    await A("PATCH", `/milestones/${ms.ra}`, { status: "open" });
    return { reasons: mine.reasons, owner: mine.decisionOwner.source };
  });

  await check("limited viewer: shared items only, no notes, unshared titles, counts, review mark, risk or owner", async () => {
    const v = await viewer();
    const text = JSON.stringify(v);
    const leaks = [NOTE, DETAIL, HIDDEN, INTERNAL, "totalTasks", "doneTasks", "atRisk", "risks", "review", "removedSince", "withdrawn", "changes", "previousDue", "decisionOwner", "reviewedAt", who.rahul.id].filter((s) => text.includes(s));
    must(v.view === "limited" && leaks.length === 0, `the viewer's body carries ${leaks.join(", ")}`, { keys: Object.keys(v) });
    must(v.items.length === (await lead()).items.length && v.items.every((i) => ["shareId", "projectId", "kind", "itemId", "title", "due", "done", "late"].every((k) => k in i) && Object.keys(i).length === 8), "item fields differ from the allowed eight");
    const mark = await call("POST", `/portfolios/${PF}/reviews`, who.olga.token, {});
    must(mark.status === 403, `a viewer marked the portfolio reviewed: ${mark.status}`);
    const listed = await ok("GET", `/orgs/${ORG}/portfolios`, who.olga.token);
    must(listed.portfolios.length === 1 && Object.keys(listed.portfolios[0]).length === 3 && listed.portfolios[0].role === "viewer", "viewer's list shape", listed);
    return { viewerKeys: Object.keys(v), items: v.items.length };
  });

  await check("strangers: not listed, not found, not leaked in a refusal", async () => {
    const s = who.stranger.token;
    const list = await ok("GET", `/orgs/${ORG}/portfolios`, s);
    const read = await call("GET", `/portfolios/${PF}`, s);
    const review = await call("POST", `/portfolios/${PF}/reviews`, s, {});
    const anon = await call("GET", `/portfolios/${PF}`, null);
    must(list.portfolios.length === 0, "the stranger's list is not empty");
    must(read.status === 404 && review.status === 404 && anon.status === 401, `statuses ${read.status}/${review.status}/${anon.status}`);
    const refusals = JSON.stringify([read.json, review.json, anon.json]);
    const leaks = ["Q3 delivery", "Ship API", NOTE, DETAIL, HIDDEN, PF].filter((x) => refusals.includes(x));
    must(leaks.length === 0, `a refusal carried ${leaks.join(", ")}`);
    return { read: read.status, review: review.status, anonymous: anon.status };
  });

  await check("the lead can still see everything the viewer cannot, and withdrawn sharing leaves the viewer's page", async () => {
    const v = await lead();
    must(item(v, tk.hidden) === undefined, "an unshared task appears as an item");
    must(v.risks.length >= 1 && v.review && v.view === "lead", "the lead lost risks or the review mark");
    await A("DELETE", `/portfolios/${PF}/shares/${sh.bill}`);
    const after = await viewer();
    must(!after.items.some((i) => i.itemId === ms.bill), "withdrawn commitment still on the viewer's page");
    must((await lead()).withdrawn.length === 1, "the lead lost the withdrawn record");
    return { viewerItemsAfterWithdraw: after.items.length };
  });
} finally {
  await Promise.all(procs.map(stop));
  const failed = checks.filter((c) => c.status !== "ok");
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "checks.json"), redact(JSON.stringify(checks, null, 2)));
    writeFileSync(join(out, "metrics.json"), redact(JSON.stringify({ ...metrics, meta: { ...metrics.meta, finishedAt: new Date().toISOString() } }, null, 2)));
    writeFileSync(join(out, "portal.log"), redact(portal.log));
    const leaked = readdirSync(out).filter((f) => { const t = readFileSync(join(out, f), "utf8"); return [...secrets].some((v) => t.includes(v)); });
    if (leaked.length) { say(`FAIL credentials found in ${leaked.join(", ")}`); failed.push({ name: "no credentials in --out" }); }
  }
  if (!failed.length) rmSync(tmpRoot, { recursive: true, force: true });
  say(`${checks.length - failed.length}/${checks.length} ok${failed.length ? ` — kept ${tmpRoot}` : ""}`);
  process.exit(failed.length ? 1 : 0);
}
