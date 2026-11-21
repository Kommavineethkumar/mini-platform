// Prompt 17: send a research packet to a Portal project, from clean profiles, against a real disposable Portal.
//
// One disposable `mini portal` and three clean `mini serve` profiles (own MINI_HOME and --profile each):
//   Alice — the sender: in the "Review" workspace, with a project "Atlas";
//   Carol — a teammate in the same workspace (she can view Atlas);
//   Dana  — in the org, but in no workspace (cannot view Atlas);
// plus a stranger from nowhere (registered straight against the portal) and nobody (no session).
//
// The packet goes through the existing pieces, no second sharing system:
//   apps/browser/src/core/share.ts  packetShare()/buildPacket()   what is sent, to whom, what is left out
//   apps/browser/src/portalShare.ts sendPacket()/projectChoices() POST /orgs/{org}/snapshots with projectId
//   GET /snapshots/{id}                                           a project viewer opens it from the Shared list
// Every portal call is made through that person's own host (`/api/v1/portal/{account}/…`).
//
//   node tools/e2e/packet.e2e.mjs [--binary target/debug/mini] [--out dir]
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
const say = (m) => console.log(`[packet-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-packet-e2e-"));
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
  const built = await req("esbuild").build({ stdin: { contents: `export * from "./apps/browser/src/core/share.ts"; export * from "./apps/browser/src/portalShare.ts";`, resolveDir: root, loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
  const file = join(tmpRoot, "packet.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

// ---- the run
const { packetShare, buildPacket, projectChoices, sendPacket } = await loadShare();
const people = {}, hosts = {};
let ORG, WS, PROJ, NOW = Date.now();
const sent = {};
const PAGES = [
  { url: "https://docs.example.test/atlas/overview", title: "Atlas overview", note: "Start here", excerpt: "Atlas is the shared research hub.", addedAt: NOW - 3000 },
  { url: "https://docs.example.test/atlas/pricing", title: "Pricing study", note: "Compare tiers", addedAt: NOW - 2000 },
  { url: "https://bank.example.test/inbox", title: "My bank inbox", note: "do not share", private: true, addedAt: NOW - 1500 },
  { url: "https://docs.example.test/export?access_token=hunter2hunter2hunter2", title: "Signed export link", addedAt: NOW - 1000 },
  { url: "https://docs.example.test/atlas/overview", title: "Atlas overview again", addedAt: NOW - 500 },
];
const api = (h) => ({ request: async (account, method, path, body) => { const r = await h.portal(method, path, body, account); if (r.status >= 300) { const e = new Error(`${method} ${path}: ${r.status}`); e.status = r.status; throw e; } return r.json; } });
try {
  await check("setup: disposable portal, org, Review workspace, project Atlas, three clean profiles", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = { email: `operator-${run}@packet-e2e.test`, password: secret(randomBytes(12).toString("base64url")) };
    const opToken = secret((await pok("POST", "/auth/register", null, { email: op.email, name: "Operator", password: op.password, setupCode: code })).token);
    ORG = (await pok("POST", "/orgs", opToken, { name: "Packet E2E", slug: `packet-${run}` })).org.id;
    WS = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Review" })).workspace.id;
    PROJ = (await pok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Atlas", slug: "atlas" })).project.id;
    for (const [key, name, ws] of [["alice", "Alice", [WS]], ["carol", "Carol", [WS]], ["dana", "Dana", []]]) {
      const email = `${key}-${run}@packet-e2e.test`;
      const invite = secret((await pok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: ws })).token);
      people[key] = { email, name, password: secret(randomBytes(12).toString("base64url")), invite };
    }
    [hosts.alice, hosts.carol, hosts.dana] = await Promise.all(["alice", "carol", "dana"].map((k) => startHost(k)));
    for (const k of ["alice", "carol", "dana"]) await joinByInvite(hosts[k], people[k]);
    must(new Set(Object.values(hosts).map((h) => h.profile)).size === 3 && new Set(Object.values(hosts).map((h) => h.userId)).size === 3, "profiles or accounts are shared");
    return { org: ORG, workspace: WS, project: PROJ };
  });

  await check("before sending: Alice picks Atlas, sees what is sent and to whom, and what was left out", async () => {
    const choices = await projectChoices(api(hosts.alice), hosts.alice.acct);
    const atlas = choices.find((c) => c.projectId === PROJ);
    must(atlas && atlas.orgId === ORG && atlas.projectName === "Atlas", "Alice's project list does not offer Atlas", choices);
    must(!(await projectChoices(api(hosts.dana), hosts.dana.acct)).some((c) => c.projectId === PROJ), "Dana is offered a project she cannot see");
    const plan = packetShare(PAGES, atlas, { title: "Atlas research", now: NOW });
    must(plan, "nothing to send");
    sent.atlas = atlas;
    sent.plan1 = plan;
    const text = plan.confirm.join("\n");
    must(plan.packet.entries.map((e) => e.url).join() === "https://docs.example.test/atlas/overview,https://docs.example.test/atlas/pricing", "the packet is not the two public pages in order", plan.packet.entries);
    must(plan.excluded.map((e) => e.reason).sort().join() === "duplicate,private,secret", "excluded reasons differ", plan.excluded);
    must(/2 pages/.test(text) && /everyone who can view the project “Atlas”/.test(text) && /saved excerpt for 1/.test(text) && /Left out \(3\)/.test(text) && /cannot be edited/.test(text), "the confirmation does not say pages, audience, excerpts, exclusions and immutability", plan.confirm);
    must(!JSON.stringify(plan.request).includes("hunter2") && !JSON.stringify(plan.request).includes("bank.example"), "a private or secret page is in the request");
    return { shown: plan.confirm, excluded: plan.excluded };
  });

  await check("send: Alice's profile saves one project-scoped snapshot", async () => {
    const r = await sendPacket(api(hosts.alice), hosts.alice.acct, ORG, sent.plan1.request);
    sent.v1 = r;
    const list = await hosts.alice.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    const meta = list.snapshots.find((s) => s.id === r.id);
    must(meta && meta.projectId === PROJ && meta.kind === "report", "the snapshot is not scoped to Atlas", meta);
    return { id: r.id, projectId: meta.projectId };
  });

  await check("project viewer: Carol opens exactly the packet, read-only, from her own profile", async () => {
    const list = await hosts.carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    must(list.snapshots.length === 1 && list.snapshots[0].id === sent.v1.id, "Carol's Atlas list is not exactly the packet", list);
    const open = await hosts.carol.portal("GET", `/snapshots/${enc(sent.v1.id)}`);
    must(open.status === 200 && open.json.readOnly === true, `Carol cannot open it: ${open.status}`, open.json);
    const body = JSON.parse(open.json.content);
    must(JSON.stringify(body) === JSON.stringify(sent.plan1.packet), "what Carol opens is not exactly what Alice sent", body);
    must(body.entries.length === 2 && body.entries[0].note === "Start here" && body.entries[0].excerpt, "notes or excerpt missing", body);
    const raw = open.json.content;
    must(!raw.includes("bank.example") && !raw.includes("hunter2") && !raw.includes("access_token"), "a private or secret page reached Carol");
    return { entries: body.entries.map((e) => e.title) };
  });

  await check("non-project members cannot open it: Dana (org, no workspace), a stranger, nobody", async () => {
    const path = `/snapshots/${enc(sent.v1.id)}`;
    const dana = await hosts.dana.portal("GET", path);
    must(dana.status === 404 || dana.status === 403, `Dana opened it: ${dana.status}`);
    const danaList = await hosts.dana.portal("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    must(danaList.status >= 400 || !(danaList.json.snapshots ?? []).length, "Dana lists the packet", danaList.json);
    const email = `stranger-${run}@else.test`;
    const reg = await pcall("POST", "/auth/register", null, { email, name: "Stranger", password: secret(randomBytes(12).toString("base64url")) });
    let strangerStatus = "registration closed";
    if (reg.status < 300 && reg.json.token) {
      secret(reg.json.token);
      strangerStatus = (await pcall("GET", path, reg.json.token)).status;
      must(strangerStatus === 404 || strangerStatus === 403, `a stranger opened it: ${strangerStatus}`);
    }
    const nobody = await pcall("GET", path, null);
    must(nobody.status === 404 || nobody.status === 401, `nobody opened it: ${nobody.status}`);
    return { dana: dana.status, stranger: strangerStatus, nobody: nobody.status };
  });

  await check("revised packet: a new snapshot (version 2); the first one is unchanged", async () => {
    const before = (await hosts.carol.pok("GET", `/snapshots/${enc(sent.v1.id)}`)).content;
    const plan = packetShare([...PAGES, { url: "https://docs.example.test/atlas/risks", title: "Risks", note: "Added later", addedAt: NOW + 1 }], sent.atlas, { title: "Atlas research", revision: 2, now: NOW });
    must(/new snapshot \(revision 2\)/.test(plan.confirm.join("\n")), "the sender is not told this is a new snapshot", plan.confirm);
    sent.v2 = await sendPacket(api(hosts.alice), hosts.alice.acct, ORG, plan.request);
    must(sent.v2.id !== sent.v1.id, "the revision reused the snapshot id");
    const after = (await hosts.carol.pok("GET", `/snapshots/${enc(sent.v1.id)}`)).content;
    must(after === before, "the first snapshot changed");
    const v2 = JSON.parse((await hosts.carol.pok("GET", `/snapshots/${enc(sent.v2.id)}`)).content);
    must(v2.revision === 2 && v2.entries.length === 3 && v2.entries[2].title === "Risks", "version 2 is not the revised packet", v2);
    const list = await hosts.carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    must(list.snapshots.length === 2, "Carol does not see both versions", list);
    return { v1: sent.v1.id, v2: sent.v2.id };
  });

  await check("revoke: Alice withdraws version 1; Carol loses it and still opens version 2", async () => {
    await hosts.alice.pok("DELETE", `/orgs/${ORG}/snapshots/${enc(sent.v1.id)}`);
    const gone = await hosts.carol.portal("GET", `/snapshots/${enc(sent.v1.id)}`);
    must(gone.status === 404, `Carol still opens a revoked packet: ${gone.status}`);
    const still = await hosts.carol.portal("GET", `/snapshots/${enc(sent.v2.id)}`);
    must(still.status === 200, `version 2 should still open: ${still.status}`);
    return { carolAfterRevoke: gone.status };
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
