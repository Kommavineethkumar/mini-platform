// Prompt 25: evidence review of a research packet, from clean profiles, against a real disposable Portal.
//
// One disposable `mini portal`, four clean `mini serve` profiles (own MINI_HOME and --profile each) and a local
// fixture web server (no live internet):
//   Alice — sender, in the "Review" workspace with project "Atlas": shares a packet with a quote, an Agent summary,
//           an unverified claim, and pages that later go missing, change, or need a login;
//   Carol, Ben — teammates in the workspace: reopen each cited page in their OWN browser (a plain fetch: no
//           cookie, no Authorization, nothing crawled for them) and verify / dispute entries;
//   Dana  — in the org but in no workspace; plus a stranger and nobody (no session): see nothing.
//
// Pieces under test are the shipped ones (bundled from source): browser core/evidence.ts + core/review.ts + core/share.ts,
// portalShare.ts sendPacket(), and the Portal's collab.ts reviewsByEntry()/entryStatus().
// A review is its own `note` snapshot by the reviewer; the packet snapshot is never rewritten (byte-identical check).
//
//   node tools/e2e/evidence.e2e.mjs [--binary target/debug/mini] [--out dir]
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
const say = (m) => console.log(`[evidence-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-evidence-e2e-"));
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

// ---- the Browser's share piece, bundled from its TypeScript source (the same function the app ships)
async function loadShare() {
  const req = createRequire(createRequire(join(root, "package.json")).resolve("vite"));
  const built = await req("esbuild").build({ stdin: { contents: `export * from "./apps/browser/src/core/share.ts"; export * from "./apps/browser/src/portalShare.ts"; export * from "./apps/browser/src/core/evidence.ts"; export * from "./apps/browser/src/core/review.ts"; export { entryStatus, reviewsByEntry, packetOf, snapshotMetaOf } from "./apps/portal/src/collab.ts";`, resolveDir: root, loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
  const file = join(tmpRoot, "evidence-bundle.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}


// ---- local fixture web: no live internet. Records every request header so we can prove nothing was forwarded.
const seen = [];
const fixture = { version: 1 };
const PLAN_V1 = "Plan A costs 45 euros a month and includes support. Plan B costs 60 euros.";
const PLAN_V2 = "Plan A now costs 55 euros a month. Support is billed separately. Plan B costs 60 euros.";
const web = createServer((req, res) => {
  seen.push({ path: req.url, authorization: req.headers.authorization ?? null, cookie: req.headers.cookie ?? null });
  const text = (code, body) => { res.writeHead(code, { "content-type": "text/plain" }); res.end(body); };
  if (req.url === "/pricing") return text(200, fixture.version === 1 ? PLAN_V1 : PLAN_V2);
  if (req.url === "/stable") return text(200, "Atlas runs on a single node. Backups are nightly.");
  if (req.url === "/members-only") return text(401, "sign in");
  return text(404, "gone");
});
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
const WEB = `http://127.0.0.1:${web.address().port}`;
/** What a reviewer sees reopening a cited page in their OWN browser: a plain GET, no session, no crawl. */
const reopen = async (url) => {
  try {
    const r = await fetch(url);
    if (!r.ok) return { status: "unavailable", reason: String(r.status) };
    return { status: "ok", text: await r.text() };
  } catch (e) { return { status: "unavailable", reason: "unreachable" }; }
};

const { packetShare, projectChoices, sendPacket, pageFingerprint, checkOriginal, buildReview, entryStatus, reviewsByEntry, packetOf, snapshotMetaOf } = await loadShare();
const people = {}, hosts = {};
let ORG, WS, PROJ, NOW = Date.now();
const sent = {};
const CANDIDATES = [
  { url: `${WEB}/pricing`, title: "Pricing", kind: "quote", excerpt: "Plan A costs 45 euros a month", note: "Cost of Plan A", addedAt: NOW - 5000 },
  { url: `${WEB}/pricing`, title: "Pricing (summary)", kind: "summary", by: "Agent Mira", excerpt: "Plan A is the cheapest and includes support.", pageHash: pageFingerprint(PLAN_V1), note: "Agent's reading", addedAt: NOW - 4000 },
  { url: `${WEB}/stable`, title: "Architecture", kind: "claim", note: "Nobody has checked this", addedAt: NOW - 3000 },
  { url: `${WEB}/stable`, title: "Architecture (quote)", kind: "quote", excerpt: "Backups are nightly", addedAt: NOW - 2500 },
  { url: `${WEB}/removed`, title: "Removed page", kind: "quote", excerpt: "Support is free forever", addedAt: NOW - 2000 },
  { url: `${WEB}/members-only`, title: "Members-only page", kind: "quote", excerpt: "internal numbers", addedAt: NOW - 1000 },
];
const api = (h) => ({ request: async (account, method, path, body) => { const r = await h.portal(method, path, body, account); if (r.status >= 300) { const e = new Error(`${method} ${path}: ${r.status}`); e.status = r.status; throw e; } return r.json; } });
/** Every review of a packet, the way the Portal reads them: the project's note snapshots, latest per reviewer and entry. */
const readReviews = async (h, packetId) => {
  const list = await h.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
  const notes = [];
  for (const m of list.snapshots.map(snapshotMetaOf).filter((s) => s.kind === "note")) {
    const s = await h.pok("GET", `/snapshots/${enc(m.id)}`);
    notes.push({ id: m.id, authorId: m.authorId, authorName: m.authorName, createdAt: m.createdAt, body: s.content });
  }
  return reviewsByEntry(packetId, notes);
};
try {
  await check("setup: disposable portal, org, Review workspace, project Atlas, four clean profiles", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = { email: `operator-${run}@evidence-e2e.test`, password: secret(randomBytes(12).toString("base64url")) };
    const opToken = secret((await pok("POST", "/auth/register", null, { email: op.email, name: "Operator", password: op.password, setupCode: code })).token);
    ORG = (await pok("POST", "/orgs", opToken, { name: "Evidence E2E", slug: `evidence-${run}` })).org.id;
    WS = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Review" })).workspace.id;
    PROJ = (await pok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Atlas", slug: "atlas" })).project.id;
    for (const [key, name, ws] of [["alice", "Alice", [WS]], ["carol", "Carol", [WS]], ["ben", "Ben", [WS]], ["dana", "Dana", []]]) {
      const email = `${key}-${run}@evidence-e2e.test`;
      const invite = secret((await pok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: ws })).token);
      people[key] = { email, name, password: secret(randomBytes(12).toString("base64url")), invite };
    }
    const keys = ["alice", "carol", "ben", "dana"];
    const started = await Promise.all(keys.map((k) => startHost(k)));
    keys.forEach((k, i) => { hosts[k] = started[i]; });
    for (const k of keys) await joinByInvite(hosts[k], people[k]);
    must(new Set(Object.values(hosts).map((h) => h.profile)).size === 4 && new Set(Object.values(hosts).map((h) => h.userId)).size === 4, "profiles or accounts are shared");
    return { org: ORG, workspace: WS, project: PROJ };
  });

  await check("share: Alice sends a packet with a quote, an Agent summary, an unverified claim and pages that will change", async () => {
    const atlas = (await projectChoices(api(hosts.alice), hosts.alice.acct)).find((c) => c.projectId === PROJ);
    must(atlas, "Atlas not offered to Alice");
    const plan = packetShare(CANDIDATES, atlas, { title: "Plan comparison", now: NOW });
    must(plan && plan.packet.entries.length === 6, "packet does not hold all six cited pages", plan?.excluded);
    sent.atlas = atlas;
    sent.plan = plan;
    sent.snap = await sendPacket(api(hosts.alice), hosts.alice.acct, ORG, plan.request);
    sent.snapId = sent.snap.id;
    sent.bytes = (await hosts.alice.pok("GET", `/snapshots/${enc(sent.snapId)}`)).content;
    must(sent.bytes === plan.request.content, "the stored citation differs from what was sent");
    return { id: sent.snapId, entries: plan.packet.entries.length };
  });

  await check("each entry kind is distinguished and keeps its source, capture time and exact saved text (Carol, a project viewer)", async () => {
    const open = await hosts.carol.portal("GET", `/snapshots/${enc(sent.snapId)}`);
    must(open.status === 200 && open.json.readOnly === true, `Carol cannot open it: ${open.status}`);
    const view = packetOf(open.json.content);
    must(view && view.entries.length === 6, "not a six-entry packet", view);
    const e = view.entries;
    must(e[0].evidence === "quote" && e[0].excerpt === "Plan A costs 45 euros a month" && e[0].url === `${WEB}/pricing` && e[0].capturedAt === NOW, "quote entry lost its text, source or capture time", e[0]);
    must(e[1].evidence === "summary" && e[1].by === "Agent Mira", "Agent summary is not attributed", e[1]);
    must(e[2].evidence === "claim" && !e[2].excerpt, "claim is not an unverified claim", e[2]);
    must(new Set(e.slice(0, 3).map((x) => x.evidence)).size === 3, "the three kinds are not distinct");
    return e.map((x) => `${x.evidence}:${x.title}`);
  });

  await check("reopen: unchanged, original unavailable (404 / login wall), and — after the page changes — changed", async () => {
    const entries = sent.plan.packet.entries;
    const run1 = [];
    for (const e of entries) run1.push(checkOriginal(e, await reopen(e.url)));
    must(run1.join() === "unchanged,unchanged,unchecked,unchanged,unavailable,unavailable", `before the change: ${run1.join()}`, run1);
    fixture.version = 2; // the cited page now reads differently
    const run2 = [];
    for (const e of entries) run2.push(checkOriginal(e, await reopen(e.url)));
    must(run2.join() === "changed,changed,unchecked,unchanged,unavailable,unavailable", `after the change: ${run2.join()}`, run2);
    sent.checks = run2;
    return { before: run1, after: run2 };
  });

  await check("no crawl, no sender session: the fixture only ever saw plain requests (no Authorization, no cookie)", async () => {
    must(seen.length > 0, "the fixture was never reopened");
    must(seen.every((s) => s.authorization === null && s.cookie === null), "a reopen carried credentials", seen.filter((s) => s.authorization || s.cookie));
    must(!seen.some((s) => !["/pricing", "/stable", "/removed", "/members-only"].includes(s.path)), "pages beyond the cited ones were requested", seen.map((s) => s.path));
    return { requests: seen.length };
  });

  await check("Carol verifies and Ben disputes the same entry; the packet snapshot stays byte-identical", async () => {
    const target = { projectId: PROJ, projectName: "Atlas", packetId: sent.snapId };
    const entry = sent.plan.packet.entries[0];
    const ra = buildReview(target, entry, 0, "verified", "Matches my notes from the vendor call.", "unchanged", NOW + 10);
    const rb = buildReview(target, entry, 0, "disputed", "Page now says 55 euros.", "changed", NOW + 20);
    const rc = buildReview(target, sent.plan.packet.entries[1], 1, "disputed", "The summary no longer matches the page.", "changed", NOW + 30);
    await sendPacket(api(hosts.carol), hosts.carol.acct, ORG, ra.request);
    await sendPacket(api(hosts.ben), hosts.ben.acct, ORG, rb.request);
    await sendPacket(api(hosts.ben), hosts.ben.acct, ORG, rc.request);
    for (const r of [ra, rb, rc]) must(!r.request.content.includes(entry.excerpt) && !r.request.content.includes("Agent Mira"), "a review carries the citation text");
    for (const h of [hosts.alice, hosts.carol, hosts.ben]) {
      const now = await h.pok("GET", `/snapshots/${enc(sent.snapId)}`);
      must(now.content === sent.bytes, `${h.label} sees a different packet after the reviews`);
    }
    const list = await hosts.alice.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    must(list.snapshots.filter((s) => s.kind === "report").length === 1 && list.snapshots.filter((s) => s.kind === "note").length === 3, "unexpected snapshot set", list.snapshots.map((s) => s.kind));
    return { packetBytes: sent.bytes.length };
  });

  await check("two teammates read the comparison: which conclusions have usable sources, which changed, who verified", async () => {
    for (const reader of [hosts.carol, hosts.ben, hosts.alice]) {
      const reviews = await readReviews(reader, sent.snapId);
      const status = (i) => entryStatus(reviews.get(i) ?? []);
      must(status(0) === "contested", `${reader.label}: entry 0 is ${status(0)}`, [...reviews.entries()]);
      must(status(1) === "disputed", `${reader.label}: entry 1 is ${status(1)}`);
      must(status(2) === "unreviewed" && status(3) === "unreviewed", `${reader.label}: untouched entries are not unreviewed`);
      const e0 = reviews.get(0);
      must(e0.find((r) => r.verdict === "verified")?.reviewerName === "Carol" && e0.find((r) => r.verdict === "disputed")?.reviewerName === "Ben", `${reader.label}: reviewers are not named correctly`, e0);
      must(e0.find((r) => r.reviewerName === "Ben").check === "changed" && e0.find((r) => r.reviewerName === "Carol").check === "unchanged", `${reader.label}: review checks differ`, e0);
    }
    // usable source = checks that held (or no reopen needed) and nobody disputing it
    const reviews = await readReviews(hosts.carol, sent.snapId);
    const summary = sent.plan.packet.entries.map((e, i) => ({
      conclusion: e.title, kind: e.kind, reopen: sent.checks[i], status: entryStatus(reviews.get(i) ?? []),
      verifiedBy: (reviews.get(i) ?? []).filter((r) => r.verdict === "verified").map((r) => r.reviewerName),
      usable: sent.checks[i] === "unchanged" && entryStatus(reviews.get(i) ?? []) !== "disputed" && entryStatus(reviews.get(i) ?? []) !== "contested",
    }));
    must(summary.find((s) => s.conclusion === "Architecture (quote)").usable, "the stable quote is not usable", summary);
    must(!summary[0].usable && !summary[1].usable && !summary[4].usable && !summary[5].usable, "a changed/unavailable/disputed source is called usable", summary);
    return summary;
  });

  await check("a changed mind is a new review, never an edit: Ben re-reviews and the latest wins; the packet is still byte-identical", async () => {
    const target = { projectId: PROJ, projectName: "Atlas", packetId: sent.snapId };
    const again = buildReview(target, sent.plan.packet.entries[0], 0, "verified", "Checked the changelog; 55 is a new tier.", "changed", NOW + 40);
    await sendPacket(api(hosts.ben), hosts.ben.acct, ORG, again.request);
    const reviews = await readReviews(hosts.carol, sent.snapId);
    const e0 = reviews.get(0);
    must(e0.length === 2 && e0.every((r) => r.verdict === "verified") && entryStatus(e0) === "verified", "latest review per reviewer did not win", e0);
    must((await hosts.carol.pok("GET", `/snapshots/${enc(sent.snapId)}`)).content === sent.bytes, "the packet changed");
    return { entry0: entryStatus(e0) };
  });

  await check("old packets without evidence fields still render (backward compatible)", async () => {
    const old = { type: "research-packet", version: 1, title: "Old packet", revision: 1, entries: [{ url: `${WEB}/stable`, title: "Old entry", note: "n", excerpt: "Backups are nightly", addedAt: NOW }] };
    const r = await sendPacket(api(hosts.alice), hosts.alice.acct, ORG, { kind: "report", title: "Old packet", visibility: "org", projectId: PROJ, content: JSON.stringify(old) });
    const open = await hosts.carol.pok("GET", `/snapshots/${enc(r.id)}`);
    const view = packetOf(open.content);
    must(view && view.entries.length === 1 && view.entries[0].evidence === null && view.entries[0].capturedAt === null && view.entries[0].excerpt === "Backups are nightly", "old packet no longer renders", view);
    must(checkOriginal(old.entries[0], await reopen(old.entries[0].url)) === "unchanged", "an unlabelled entry with an excerpt is not checked like a quote");
    return { entries: view.entries.length };
  });

  await check("non-members see nothing: Dana (org, no workspace), a stranger, nobody — neither the packet nor any review", async () => {
    const list = await hosts.alice.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    const ids = list.snapshots.map((s) => s.id);
    must(ids.length >= 4, "expected packet, reviews and the old packet", ids);
    const dlist = await hosts.dana.portal("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    must(dlist.status >= 400 || !(dlist.json.snapshots ?? []).length, "Dana lists project snapshots", dlist.json);
    for (const id of ids) { const r = await hosts.dana.portal("GET", `/snapshots/${enc(id)}`); must(r.status === 404 || r.status === 403, `Dana opened ${id}: ${r.status}`); }
    const reg = await pcall("POST", "/auth/register", null, { email: `stranger-${run}@else.test`, name: "Stranger", password: secret(randomBytes(12).toString("base64url")) });
    let stranger = "registration closed";
    if (reg.status < 300 && reg.json.token) {
      secret(reg.json.token);
      for (const id of ids) { const r = await pcall("GET", `/snapshots/${enc(id)}`, reg.json.token); must(r.status === 404 || r.status === 403, `a stranger opened ${id}: ${r.status}`); }
      stranger = "none opened";
    }
    for (const id of ids) { const r = await pcall("GET", `/snapshots/${enc(id)}`, null); must(r.status === 404 || r.status === 401, `nobody opened ${id}: ${r.status}`); }
    const dr = await hosts.dana.portal("POST", `/orgs/${ORG}/snapshots`, { kind: "note", title: "Review: verified", visibility: "org", projectId: PROJ, content: "{}" });
    must(dr.status >= 400, `Dana wrote into the project: ${dr.status}`);
    return { snapshots: ids.length, stranger };
  });
} finally {
  web.close();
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
