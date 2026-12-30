// Prompt 10: the first teammate review from a clean profile.
//
// One disposable `mini portal` and three clean `mini serve` profiles (own MINI_HOME and --profile each):
//   Alice — the sender, joins by invite into the "Review" workspace;
//   Carol — the teammate, joins by invite into the same workspace;
//   Dana  — in the org, joined by invite, but not in "Review" (a non-recipient who could plausibly guess);
// plus a stranger from another org, straight against the portal, and nobody at all (no session).
//
// The fixture is one harmless Browser reference: a page on a local "live source" that can be open, ask for its
// own sign-in, or be down. The share goes through the existing pieces only, no second sharing system:
//   apps/browser/src/core/share.ts teammateShare()  → what is sent, to whom, saved vs live (shown before sending)
//   POST /orgs/{org}/snapshots  {kind: note, visibility: org, workspaceId}   (the saved part: link + excerpt)
//   POST /orgs/{org}/conversations {kind: dm} + /messages                     (hands Carol the snapshot path)
//   GET  /snapshots/{token}                                                   (Carol opens it from her own profile)
// Every portal call is made through that person's own host (`/api/v1/portal/{account}/…`), so a profile can only
// ever use its own portal session. Credentials are never printed or written (redact()).
//
//   node tools/e2e/share-review.e2e.mjs [--binary target/debug/mini] [--out dir]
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
const say = (m) => console.log(`[share-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-share-e2e-"));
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

// ---- the live source: one harmless page that can be open, need its own sign-in, or be down
const live = { mode: "open", url: "", server: null, hits: [] };
async function startLiveSource() {
  const port = await freePort();
  live.server = createServer((req, res) => {
    const signedIn = /(?:^|;\s*)fixture_session=alice-browser/.test(req.headers.cookie ?? "");
    live.hits.push({ path: req.url, signedIn, mode: live.mode });
    if (live.mode === "signin" && !signedIn) { res.writeHead(401, { "www-authenticate": 'Cookie realm="fixture"', "content-type": "text/html" }); return res.end("<title>Sign in</title><p>Sign in to Fixture Docs</p>"); }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<title>Setup guide</title><h1>Setup guide</h1><p>Install the tool, then sign in with your own account.</p>`);
  });
  await new Promise((r) => live.server.listen(port, "127.0.0.1", r));
  live.url = `http://127.0.0.1:${port}/guide`;
}
/** What a browser would get: `cookie` is the sender's own browser session, never passed to anyone else. */
async function visit(url, cookie) {
  try { const r = await fetch(url, { headers: cookie ? { cookie } : {} }); const html = await r.text(); return { status: r.status, title: /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? null }; }
  catch (e) { return { status: 0, error: e.cause?.code ?? e.message }; }
}

// ---- the Browser's share piece, bundled from its TypeScript source (the same function the app ships)
async function loadShare() {
  const req = createRequire(createRequire(join(root, "package.json")).resolve("vite"));
  const built = await req("esbuild").build({ entryPoints: [join(root, "apps/browser/src/core/share.ts")], bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
  const file = join(tmpRoot, "share.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

// ---- the run
const { teammateShare } = await loadShare();
const people = {}, hosts = {};
let ORG, WS, shared;
try {
  await check("setup: disposable portal, org, Review workspace, three clean profiles joined by invite", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = { email: `operator-${run}@share-e2e.test`, password: secret(randomBytes(12).toString("base64url")) };
    const opToken = secret((await pok("POST", "/auth/register", null, { email: op.email, name: "Operator", password: op.password, setupCode: code })).token);
    ORG = (await pok("POST", "/orgs", opToken, { name: "Share E2E", slug: `share-${run}` })).org.id;
    WS = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Review" })).workspace.id;
    for (const [key, name, ws] of [["alice", "Alice", [WS]], ["carol", "Carol", [WS]], ["dana", "Dana", []]]) {
      const email = `${key}-${run}@share-e2e.test`;
      const invite = secret((await pok("POST", `/orgs/${ORG}/invites`, opToken, { email, role: "member", workspaceIds: ws })).token);
      people[key] = { email, name, password: secret(randomBytes(12).toString("base64url")), invite };
    }
    [hosts.alice, hosts.carol, hosts.dana] = await Promise.all(["alice", "carol", "dana"].map((k) => startHost(k)));
    for (const k of ["alice", "carol", "dana"]) await joinByInvite(hosts[k], people[k]);
    must(new Set(Object.values(hosts).map((h) => h.profile)).size === 3 && new Set(Object.values(hosts).map((h) => h.userId)).size === 3, "profiles or accounts are shared");
    // Carol's profile only knows Carol: it cannot even address Alice's account
    const borrow = await hosts.carol.portal("GET", "/me", undefined, hosts.alice.acct);
    must(borrow.status >= 400, `Carol's host answered for Alice's account: ${borrow.status}`, borrow.json);
    await startLiveSource();
    return { org: ORG, workspace: WS, borrowAliceAccountFromCarolsHost: borrow.status };
  });

  await check("before sending: Alice sees what is sent, to whom, and that it is a link to a live page plus a saved excerpt", async () => {
    const page = await visit(live.url, "fixture_session=alice-browser");
    must(page.status === 200 && page.title === "Setup guide", "the live source is not up", page);
    const ws = (await hosts.alice.pok("GET", "/me")).orgs.find((o) => o.id === ORG).workspaces.find((w) => w.id === WS);
    must(ws?.name === "Review", "Alice cannot see Review", ws);
    const members = (await hosts.alice.pok("GET", `/orgs/${ORG}/people`)).people ?? [];
    shared = teammateShare({ url: live.url, title: page.title, excerpt: "Install the tool, then sign in with your own account." },
      { name: "Carol", workspaceId: WS, workspaceName: ws.name, members: ["Alice", "Carol"] });
    must(shared, "teammateShare refused a web page");
    must(shared.confirm[0].startsWith("Sending: a link to the live page “Setup guide” (127.0.0.1:") && shared.confirm[0].endsWith("with a saved excerpt of what you saw."), "the summary does not say what is sent", shared.confirm);
    must(shared.confirm[1] === "To: Carol — the snapshot opens only for members of Review (Alice, Carol).", "the summary does not say to whom", shared.confirm);
    must(/not copied/.test(shared.confirm[2]), "the summary does not say the page is live, not saved", shared.confirm);
    must(!JSON.stringify(shared.request).includes("alice-browser"), "the sender's browser session would be sent");
    metrics.scenarios.confirm = { lines: shared.confirm, request: shared.request, peopleListed: members.length || null };
    return metrics.scenarios.confirm;
  });

  await check("send: Alice's profile saves a Review-scoped snapshot and DMs Carol its path", async () => {
    const made = await hosts.alice.pok("POST", `/orgs/${ORG}/snapshots`, shared.request);
    must(made.snapshot.workspaceId === WS && made.snapshot.visibility === "org" && made.redactions === 0, "the snapshot is not scoped as summarised", made.snapshot);
    shared.token = secret(made.token); shared.path = made.path; shared.id = made.snapshot.id;
    const dm = (await hosts.alice.pok("POST", `/orgs/${ORG}/conversations`, { kind: "dm", members: [`user:${hosts.carol.userId}`] })).conversation;
    must(dm.members.includes(`user:${hosts.carol.userId}`) && !dm.members.includes(`user:${hosts.dana.userId}`), "the DM is not just Alice and Carol", dm.members);
    shared.dm = dm.id;
    await hosts.alice.pok("POST", `/orgs/${ORG}/conversations/${enc(dm.id)}/messages`, { body: shared.message(shared.path) });
    metrics.scenarios.send = { snapshotId: shared.id, kind: made.snapshot.kind, workspaceId: made.snapshot.workspaceId, expiresInDays: Math.round((made.snapshot.expiresAt - made.snapshot.createdAt) / 86400000), dm: dm.id };
    return metrics.scenarios.send;
  });

  await check("receive: Carol, from her own profile, finds the message and opens exactly that item", async () => {
    const convs = (await hosts.carol.pok("GET", `/orgs/${ORG}/conversations`)).conversations;
    must(convs.some((c) => c.id === shared.dm), "the DM is not in Carol's list", convs.map((c) => c.id));
    const msgs = (await hosts.carol.pok("GET", `/orgs/${ORG}/conversations/${enc(shared.dm)}/messages`)).messages;
    const last = msgs.at(-1);
    must(last?.from === `user:${hosts.alice.userId}`, "the message is not from Alice", last);
    const path = /\/portal\/v1\/snapshots\/\S+/.exec(last.body)?.[0];
    must(path === shared.path, "the message does not carry the snapshot path");
    const opened = await hosts.carol.pok("GET", path.replace(/^\/portal\/v1/, ""));
    must(opened.readOnly === true && opened.content === shared.request.content && opened.snapshot.title === "Setup guide" && opened.snapshot.createdBy?.name === "Alice", "Carol did not get exactly what Alice sent", opened);
    const link = /^Link to a live page \(not a copy\): (\S+)$/m.exec(opened.content)?.[1];
    must(link === live.url, "the saved item does not lead to the live source", link);
    const page = await visit(link); // Carol's own browser: no cookie of Alice's
    must(page.status === 200 && page.title === "Setup guide", "Carol could not open the live page", page);
    metrics.scenarios.receive = { messageFrom: "Alice", openedThrough: "Carol's host /api/v1/portal/{carol}/snapshots/{token}", livePage: page };
    return metrics.scenarios.receive;
  });

  await check("live source needs its own sign-in: Carol keeps the saved item and is asked to sign in, not let in as Alice", async () => {
    live.mode = "signin";
    const asAlice = await visit(live.url, "fixture_session=alice-browser");
    const asCarol = await visit(live.url);
    const saved = await hosts.carol.portal("GET", shared.path.replace(/^\/portal\/v1/, ""));
    must(asAlice.status === 200, "the fixture does not model a signed-in sender", asAlice);
    must(asCarol.status === 401 && asCarol.title === "Sign in", `Carol got ${asCarol.status} from a source she is not signed in to`, asCarol);
    must(saved.status === 200 && /Saved excerpt, as shared:\nInstall the tool/.test(saved.json.content), "the saved excerpt is gone when the source asks for sign-in", saved.status);
    metrics.scenarios.signin = { alice: asAlice.status, carol: asCarol.status, savedItem: saved.status };
    return metrics.scenarios.signin;
  });

  await check("live source unavailable: the link fails plainly, the saved item still opens", async () => {
    const closed = new Promise((r) => live.server.close(r)); live.server.closeAllConnections(); await closed;
    const page = await visit(live.url);
    const saved = await hosts.carol.portal("GET", shared.path.replace(/^\/portal\/v1/, ""));
    // No HTTP answer at all: refused, or a pooled keep-alive socket reset or closed by the stop (Node's fetch calls a closed one
    // UND_ERR_SOCKET). Each is "unavailable".
    must(page.status === 0 && ["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET"].includes(page.error), `the stopped source gave status ${page.status} (${page.error ?? page.title})`, page);
    must(saved.status === 200 && saved.json.content === shared.request.content, "the saved item depends on the live source", saved.status);
    metrics.scenarios.unavailable = { live: page.error, savedItem: saved.status };
    return metrics.scenarios.unavailable;
  });

  await check("non-recipients cannot open it: Dana (org, not Review), a stranger, nobody", async () => {
    const sub = shared.path.replace(/^\/portal\/v1/, "");
    const dana = await hosts.dana.portal("GET", sub);
    const danaList = (await hosts.dana.pok("GET", `/orgs/${ORG}/snapshots`)).snapshots;
    const danaDm = await hosts.dana.portal("GET", `/orgs/${ORG}/conversations/${enc(shared.dm)}/messages`);
    const s = { email: `stranger-${run}@else.test`, password: secret(randomBytes(12).toString("base64url")) };
    const reg = await pcall("POST", "/auth/register", null, { email: s.email, name: "Stranger", password: s.password });
    const strangerToken = reg.status < 300 ? secret(reg.json.token) : null;
    const stranger = strangerToken ? await pcall("GET", sub, strangerToken) : { status: reg.status };
    const nobody = await pcall("GET", sub, null);
    const leaks = [dana, danaDm, stranger, nobody].map((r) => JSON.stringify(r.json ?? "")).filter((t) => t.includes("Setup guide") || t.includes(live.url));
    const m = { dana: dana.status, danaListed: danaList.some((x) => x.id === shared.id), danaDm: danaDm.status, strangerRegister: reg.status, stranger: stranger.status, nobody: nobody.status, leaks: leaks.length };
    metrics.scenarios.nonRecipients = m;
    must(dana.status === 404 && !m.danaListed && danaDm.status === 403, `Dana could reach it: ${JSON.stringify(m)}`, m);
    must(strangerToken && stranger.status === 404, `the stranger got ${stranger.status}`, m);
    must(nobody.status === 401, `nobody got ${nobody.status}`, m);
    must(leaks.length === 0, "a refusal carried the item", m);
    return m;
  });

  await check("revoke: Alice withdraws it and Carol's link stops working", async () => {
    await hosts.alice.pok("DELETE", `/orgs/${ORG}/snapshots/${enc(shared.id)}`);
    const after = await hosts.carol.portal("GET", shared.path.replace(/^\/portal\/v1/, ""));
    must(after.status === 404, `Carol still opens a revoked item: ${after.status}`);
    return { carolAfterRevoke: after.status };
  });
} finally {
  live.server?.close();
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
