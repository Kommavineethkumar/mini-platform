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
//   Add --versioned-packets to exercise Portal-backed sends. With --browser-package <Browser .minipkg>, also verify
//   the Browser's guarded app storage, private draft and read-only receipt checking across an actual host restart.
//   Add --dashboard-check-views with Dashboard, Agent and Browser in the same bundled catalog to prove exact recovery navigation.
//   Also pass --dashboard-playbook-view available or missing to check the installed Agent’s exact Playbook pane compatibility.
//   Add --packet-check-presence with trusted Browser and Dashboard in the bundled catalog for the private status projection.
//   Add --dashboard-old-host when using a pre-openHere binary, to verify it rejects the new request without opening.
//   Use a test-only Mini binary with local provider discovery disabled.
//   Optional --browser-release-test <mini-host test executable> performs the private signed rollout on the same stopped author profile.
//   Add --browser-candidate <unsigned .minipkg> to exercise a real separate build instead of the synthetic patch.
//   Add --installed-packet-composer with --managed-packet-closure to run the rendered composer across a lost prepare reply.
//   Combine it with --packet-check-presence to check Dashboard's private preparation status and Browser's read-only recovery.
//   Add --restore-before-preparation or --restore-before-publication with --installed-packet-composer
//   to restore a real backup before checking the corresponding lost reply.
//   Add --managed-packet-closure with --versioned-packets and a Browser package to rehearse the current Portal closure protocol.
//   Add --receipt-through-rollback to roll back while an exact send is still waiting for confirmation.
//   Add --managed-receipt-through-rollback (committed, lost reply) or --managed-missing-through-rollback (not delivered)
//   to use Portal's managed reservation and outcome check.
//   With a closure-capable bundled Browser, add --close-managed-after-rollback to the missing-outcome case.
//   Optional --portal-binary supplies a newer disposable server while the signed Browser host stays pinned.
// Exit code: 0 all ok, 1 a check failed.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const portalBinary = resolve(val("--portal-binary",binary));
const out = val("--out", null);
const browserPackage = val("--browser-package", null);
const releaseTest = val("--browser-release-test", null);
const browserCandidate = val("--browser-candidate", null);
if (process.argv.includes("--browser-candidate") && (!browserCandidate || !releaseTest || !browserPackage)) {
  throw new Error("A Browser candidate requires an unsigned package path, --browser-release-test and --browser-package.");
}
const managedMissingRollback = process.argv.includes("--managed-missing-through-rollback");
const managedReceiptRollback = managedMissingRollback || process.argv.includes("--managed-receipt-through-rollback");
if (managedMissingRollback && process.argv.includes("--managed-receipt-through-rollback")) {
  throw new Error("Choose one managed rollback outcome to rehearse.");
}
const closeManagedAfterRollback = process.argv.includes("--close-managed-after-rollback");
if (closeManagedAfterRollback && (!managedMissingRollback || !browserPackage)) {
  throw new Error("Closure after rollback requires --managed-missing-through-rollback and a closure-capable Browser package.");
}
const receiptRollback = managedReceiptRollback || process.argv.includes("--receipt-through-rollback");
if (receiptRollback && (!releaseTest || !process.argv.includes("--versioned-packets"))) {
  throw new Error("Receipt rollback requires --browser-release-test and --versioned-packets.");
}
const managedClosure = process.argv.includes("--managed-packet-closure");
if (managedClosure && (!browserPackage || !process.argv.includes("--versioned-packets") || releaseTest)) {
  throw new Error("Managed packet closure requires --versioned-packets and --browser-package without a signed rollout.");
}
const installedComposer = process.argv.includes("--installed-packet-composer");
if (installedComposer && !managedClosure) throw new Error("Installed composer requires --managed-packet-closure.");
const restoreBeforePreparation = process.argv.includes("--restore-before-preparation");
const restoreBeforePublication = process.argv.includes("--restore-before-publication");
if (((restoreBeforePreparation || restoreBeforePublication) && !installedComposer) || (restoreBeforePreparation && restoreBeforePublication)) {
  throw new Error("Choose at most one restore boundary with --installed-packet-composer.");
}
const presenceTest = process.argv.includes("--packet-check-presence");
const dashboardPlaybook = val("--dashboard-playbook-view", null);
if (process.argv.includes("--dashboard-playbook-view") && (!["available", "missing"].includes(dashboardPlaybook) ||
  !process.argv.includes("--dashboard-check-views") || process.argv.includes("--dashboard-old-host"))) {
  throw new Error("Set --dashboard-playbook-view to available or missing with --dashboard-check-views and a host supporting openHere.");
}
if (presenceTest && !browserPackage) throw new Error("Presence requires the exact first-party Browser fixture.");
if (releaseTest && !browserPackage) throw new Error("The signed rollback case requires the exact Browser test package.");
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
const metrics = { meta: { binary, portalBinary, node: process.version, startedAt: new Date().toISOString() }, scenarios: {} };
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); }
  catch (e) { checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ?? null }); say(`FAIL ${name}: ${redact(e.message).slice(0, 500)}`); }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 30000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const sockets = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-packet-e2e-"));
function spawnMini(label, args, home, executable = binary) {
  const p = { label, log: "", proc: null };
  p.proc = spawn(executable, args, { env: { PATH: "/usr/bin:/bin", HOME: home, MINI_SHELL_ENV: "0", MINI_KEYSTORE: "keyfile",
    MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data") }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const stop = async (p) => { if (!p?.proc || p.proc.exitCode !== null || p.proc.signalCode) return; p.proc.kill("SIGTERM"); await new Promise((r) => { p.proc.once("exit", r); setTimeout(r, 4000); }); };
const asJson = async (r) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };

// ---- portal
const portal = { url: "" };
async function startPortal(port) {
  const home = join(tmpRoot, "portal-home"); mkdirSync(home, { recursive: true });
  port ??= await freePort();
  portal.url = `http://127.0.0.1:${port}`;
  const p = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${port}`], home, portalBinary);
  portal.process = p;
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
  const h = { label, url, profile, process: p, acct: null, userId: null };
  h.call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await asJson(r) };
  };
  h.events = async (token = shell) => {
    const ws = new WebSocket(`${url.replace(/^http/, "ws")}/api/v1/events?token=${enc(token)}`);
    sockets.push(ws);
    const received = [];
    ws.addEventListener("message", e => received.push(JSON.parse(e.data)));
    await until("fixture event stream to connect", () => ws.readyState === WebSocket.OPEN);
    return received;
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
  const built = await req("esbuild").build({ stdin: { contents: `export * from "./apps/browser/src/core/share.ts"; export * from "./apps/browser/src/portalShare.ts"; export * from "./apps/browser/src/packetSendJournal.ts"; export * from "./apps/browser/src/packetRevisionLink.ts"; export * from "./apps/browser/src/packetDraftJournal.ts"; export * from "./apps/browser/src/packetChecks.ts";`, resolveDir: root, loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
  const file = join(tmpRoot, "packet.mjs"); writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

// ---- the run
const { packetShare, buildPacket, projectChoices, sendPacket, publishPacket, lookupPacket, loadPacketBase, readPacketSend, reservePacketSend, clearPacketSend,
  makePacketDraft, readPacketDraft, replacePacketDraft, resolvePacketDraft,
  reservePacketDraftSend, readPacketDraftSendHold, releasePacketDraftSend, findOwnedPacketCheck, finishOwnedPacketCheck, reserveReviewedPacket, settleOwnedPacketCheck, readDraftPreparation, lookupPacketPreparation } = await loadShare();
const people = {}, hosts = {};
let ORG, WS, PROJ, OTHER_PROJ, NOW = Date.now();
const sent = {};
const PAGES = [
  { url: "https://docs.example.test/atlas/overview", title: "Atlas overview", note: "Start here", excerpt: "Atlas is the shared research hub.", addedAt: NOW - 3000 },
  { url: "https://docs.example.test/atlas/pricing", title: "Pricing study", note: "Compare tiers", addedAt: NOW - 2000 },
  { url: "https://bank.example.test/inbox", title: "My bank inbox", note: "do not share", private: true, addedAt: NOW - 1500 },
  { url: "https://docs.example.test/export?access_token=hunter2hunter2hunter2", title: "Signed export link", addedAt: NOW - 1000 },
  { url: "https://docs.example.test/atlas/overview", title: "Atlas overview again", addedAt: NOW - 500 },
];
const api = (h) => ({ request: async (account, method, path, body) => { const r = await h.portal(method, path, body, account); if (r.status >= 300) { const e = new Error(`${method} ${path}: ${r.status}`); e.status = r.status; e.detail = r.json?.error?.detail; throw e; } return r.json; } });
try {
  await check("setup: disposable portal, org, Review workspace, project Atlas, three clean profiles", async () => {
    const code = await startPortal();
    must(code, "the fresh portal printed no setup code");
    const op = { email: `operator-${run}@packet-e2e.test`, password: secret(randomBytes(12).toString("base64url")) };
    const opToken = secret((await pok("POST", "/auth/register", null, { email: op.email, name: "Operator", password: op.password, setupCode: code })).token);
    ORG = (await pok("POST", "/orgs", opToken, { name: "Packet E2E", slug: `packet-${run}` })).org.id;
    WS = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Review" })).workspace.id;
    PROJ = (await pok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Atlas", slug: "atlas" })).project.id;
    if (browserPackage || dashboardPlaybook) OTHER_PROJ = (await pok("POST", `/workspaces/${WS}/projects`, opToken,
      { name: "Orion", slug: "orion" })).project.id;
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
    must(open.json.snapshot.packetLineage === undefined, "a legacy snapshot was unexpectedly assigned a packet history");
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

  if (process.argv.includes("--versioned-packets")) await check("versioned send: exact receipt recovers; two author devices cannot overwrite a newer review", async () => {
    const alice = hosts.alice;
    const target = (await projectChoices(api(alice), alice.acct)).find((c) => c.projectId === PROJ);
    must(target?.versionedPackets === true, "Portal does not advertise versioned packet support");
    const address = { projectId: PROJ, packetId: randomBytes(16).toString("hex"), submissionId: randomBytes(16).toString("hex"), baseRevision: 0 };
    const packet = buildPacket([PAGES[0]], { title: "Versioned packet", now: NOW }).packet;
    let receipt = null;
    let writes = 0;
    const real = api(alice);
    try {
      await publishPacket({ request: async (...args) => {
        writes++;
        receipt = (await real.request(...args)).receipt;
        throw new Error("Simulated lost Browser response");
      } }, alice.acct, address, packet);
      throw new Error("send unexpectedly got a response");
    } catch (e) {
      must(e.message === "Simulated lost Browser response", e.message);
    }
    const found = await lookupPacket(real, alice.acct, address);
    must(writes === 1 && found.snapshotId === receipt?.snapshotId && found.revision === 1, "receipt lookup did not recover the same first send");
    const history = await hosts.carol.pok("GET", `/projects/${enc(PROJ)}/research-packets/${enc(address.packetId)}`);
    const shared = await hosts.carol.pok("GET", `/snapshots/${enc(found.snapshotId)}`);
    must(history.revisions.length === 1 && JSON.parse(shared.content).entries[0].excerpt === PAGES[0].excerpt, "teammate did not open the exact single reviewed excerpt");
    must(shared.snapshot.packetLineage?.packetId === address.packetId && shared.snapshot.packetLineage.revision === 1, "the teammate's snapshot did not identify its exact Portal history");
    const secondAuthor = await startHost("alice-second-device");
    const login = await secondAuthor.call("POST", "/api/v1/accounts", { portalUrl: portal.url, email: people.alice.email, password: people.alice.password });
    must(login.status < 300, "second device could not sign into the exact author account");
    secondAuthor.acct = login.json.id;
    must((await secondAuthor.pok("GET", "/me")).user.id === alice.userId, "two author sessions did not identify the same author");
    const link = { account: alice.acct, projectId: PROJ, packetId: address.packetId, snapshotId: found.snapshotId, revision: 1 };
    const a = await loadPacketBase(real, link);
    const b = await loadPacketBase(api(secondAuthor), { ...link, account: secondAuthor.acct });
    must(JSON.stringify(a) === JSON.stringify(b) && a.entries[0].excerpt === PAGES[0].excerpt, "authors did not review the same exact base");
    let teammateRefused = false;
    try { await loadPacketBase(api(hosts.carol), { ...link, account: hosts.carol.acct }); }
    catch (e) { teammateRefused = /your saved packet/.test(e.message); }
    must(teammateRefused, "a teammate could prepare an author revision");
    const next = () => ({ ...address, submissionId: randomBytes(16).toString("hex"), baseRevision: 1 });
    const rev2 = await publishPacket(api(secondAuthor), secondAuthor.acct, next(),
      { ...b, entries: [{ ...b.entries[0], excerpt: "A revised excerpt from the same packet." }] });
    let staleRefused = false;
    try { await publishPacket(real, alice.acct, next(), { ...a, title: "Different stale submission" }); }
    catch (e) { staleRefused = e.status === 409 && e.detail?.code === "stale_packet_revision"; }
    must(staleRefused, "the second reviewed base was not explicitly refused as stale");
    const revisionTwo = await hosts.carol.pok("GET", `/snapshots/${enc(rev2.snapshotId)}`);
    must(revisionTwo.snapshot.packetLineage?.packetId === address.packetId && revisionTwo.snapshot.packetLineage.revision === 2, "the newer snapshot was not tied to the same history");
    must(JSON.parse(revisionTwo.content).entries[0].excerpt === "A revised excerpt from the same packet.", "the second revision did not contain the new excerpt");
    await alice.pok("DELETE", `/orgs/${ORG}/snapshots/${enc(rev2.snapshotId)}`);
    const afterRevoke = await hosts.carol.pok("GET", `/projects/${enc(PROJ)}/research-packets/${enc(address.packetId)}`);
    must(afterRevoke.revisions.length === 2 && !afterRevoke.revisions[0].readable && afterRevoke.revisions[1].readable, "revoking the latest snapshot hid or changed the prior revision");
    must((await hosts.carol.pok("GET", `/snapshots/${enc(found.snapshotId)}`)).content === shared.content, "the older snapshot changed");
    return { revision: found.revision, writes };
  });

  if (process.argv.includes("--dashboard-check-views")) await check("Dashboard opens only exact installed recovery views", async () => {
    const alice = hosts.alice;
    const workspace = `${alice.acct}/${WS}`;
    const expectedContext = { account: alice.acct, org: ORG, workspace, project: PROJ };
    const set = await alice.call("PUT", "/api/v1/contexts/active", expectedContext);
    must(set.status === 200, "could not select the author's workspace");
    const rows = [
      ["dev.mini.agent", "agent-send-checks"],
      ["dev.mini.browser", "packet-send-checks"],
    ];
    const playbook = ["dev.mini.agent", "playbook-checks"];
    if (dashboardPlaybook === "available") rows.push(playbook);
    const dashboard = "dev.mini.dashboard";
    for (const app of new Set([dashboard, ...rows.map(row => row[0])])) {
      const installed = await alice.call("POST", "/api/v1/apps/install", {
        source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true,
      });
      must(installed.status < 300, `could not install fixture app ${app}: ${redact(installed.json)}`);
      if (installed.json.status === "review") {
        const result = await alice.call("POST", "/api/v1/apps/install/confirm", {
          reviewId: installed.json.review.id,
          grants: installed.json.review.capabilities.filter(c => !c.autoGranted &&
            (["storage.kv", "portal.api"].includes(c.id) || (app === dashboard && c.id === "shell.views"))).map(c => c.id),
        });
        must(result.status < 300, `could not grant the fixture navigation scope for ${app}: ${redact(result.json)}`);
      }
    }
    const got = await alice.call("POST", `/api/v1/apps/${dashboard}/token`, {});
    must(got.status === 200, "could not get the fixture Dashboard app token");
    const token = secret(got.json.token);
    const open = async (appId, viewId, binding = expectedContext) => {
      const response = await fetch(`${alice.url}/api/v1/cap/shell.views/openHere`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ appId, viewId, expectedContext: binding }),
      });
      return { status: response.status, body: await asJson(response) };
    };
    const snapshots = () => hosts.carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`);
    const before = await snapshots();
    const shellEvents = await alice.events(), appEvents = await alice.events(token);
    const barrier = async () => {
      await alice.call("PUT", "/api/v1/contexts/active", expectedContext);
      await until("both streams to receive the context barrier", () =>
        shellEvents.some(e => e.type === "context.changed") && appEvents.some(e => e.type === "context.changed"), 5000);
    };
    if (process.argv.includes("--dashboard-old-host")) {
      const unsupported = await open(...rows[0]);
      must(unsupported.status === 404, "older Mini did not reject the unsupported navigation");
      await barrier();
      must(!shellEvents.some(e => e.type.startsWith("view.open")), "older Mini opened a fallback view");
      must(isDeepStrictEqual(await snapshots(), before), "unsupported navigation changed the shared snapshots");
      return { olderHostRejected: unsupported.status };
    }
    for (const [appId, viewId] of rows) {
      const result = await open(appId, viewId);
      const installed = await alice.call("GET", `/api/v1/apps/${appId}`);
      must(result.status === 200 && result.body.appId === appId && result.body.viewId === viewId && result.body.slot === "pane"
        && isDeepStrictEqual(result.body.context, expectedContext) && result.body.sha256 === installed.json.sha256
        && result.body.installedAt === installed.json.installedAt,
        `Dashboard did not get the exact recovery view: ${redact(result)}`);
    }
    const stale = await open("dev.mini.browser", "packet-send-checks", { ...expectedContext, project: "no-longer-active" });
    must(stale.status === 403, "a different project must not open or switch the pane");
    const missing = await open("dev.mini.browser", "absent-recovery-view");
    must(missing.status === 404, "a missing recovery pane must not fall back to Browser main");
    let playbookStatus;
    if (dashboardPlaybook) {
      const changedProject = await open(...playbook, { ...expectedContext, project: OTHER_PROJ });
      must(changedProject.status === 403, "Playbook checks must not open in a different known project");
      playbookStatus = dashboardPlaybook === "available" ? 200 : (await open(...playbook)).status;
      must(playbookStatus === (dashboardPlaybook === "available" ? 200 : 404),
        "an older Agent must refuse the missing Playbook pane without falling back");
    }
    await barrier();
    const events = shellEvents.slice(0, shellEvents.findIndex(e => e.type === "context.changed")).filter(e => e.type === "view.open.here");
    must(isDeepStrictEqual(events.map(e => [e.appId, e.viewId]), rows) &&
      events.every(e => isDeepStrictEqual(e.context, expectedContext)), "the shell did not receive exactly the requested scoped opens");
    must(!appEvents.some(e => e.type === "view.open.here"), "private shell routing reached an app event stream");
    must(isDeepStrictEqual(await snapshots(), before), "navigating to the recovery views changed Portal snapshots");
    return { exactViews: events.length, missingViewStatus: missing.status, staleContextStatus: stale.status, playbookStatus, shellOnly: true };
  });

  if (browserPackage) await check(receiptRollback
    ? closeManagedAfterRollback ? "installed Browser: explicit managed closure after signed rollback preserves the newer draft"
      : managedMissingRollback ? "installed Browser: missing managed receipt and newer draft survive signed rollback"
      : "installed Browser: exact send confirmation and newer private draft survive signed rollback"
    : "installed Browser: private draft and exact send address survive host restart without publishing the draft", async () => {
    const alice = hosts.alice;
    const account = alice.acct;
    const scope = { account, workspace: `${account}/${WS}` };
    const adminCall = async (host, method, path, body) => {
      const r = await host.call(method, `/api/v1${path}`, body);
      must(r.status < 300, `${method} ${path}: ${r.status} ${redact(r.json).slice(0, 250)}`);
      return r.json;
    };
    const packageDigest = createHash("sha256").update(readFileSync(resolve(browserPackage))).digest("hex");
    const candidateDigest = browserCandidate && createHash("sha256").update(readFileSync(resolve(browserCandidate))).digest("hex");
    const verifyBrowser = async (host) => {
      const installed = await adminCall(host, "GET", "/apps/dev.mini.browser");
      must(installed.enabled && installed.sha256 === packageDigest, "the installed Browser did not match the test package");
    };
    const installBrowser = async (host, binding) => {
      await adminCall(host, "PUT", "/contexts/active", { account: binding.account, workspace: binding.workspace, org: ORG });
      // File installs in dev mode do not have a rollback slot. The signed rehearsal must start from the exact bundled bytes.
      const install = await adminCall(host, "POST", "/apps/install", releaseTest || presenceTest
        ? { source: { kind: "catalog", from: "local", packageId: "dev.mini.browser" }, trustFirstParty: true }
        : { source: { kind: "file", path: resolve(browserPackage) } });
      if (install.status === "review") await adminCall(host, "POST", "/apps/install/confirm", {
        reviewId: install.review.id,
        grants: install.review.capabilities.filter((c) => !c.autoGranted && ["storage.kv", "portal.api"].includes(c.id)).map((c) => c.id),
      });
      await verifyBrowser(host);
    };
    const aliceDraftScope = { ...scope, author: alice.userId, projectId: PROJ, base: null };
    const carol = hosts.carol;
    const carolDraftScope = { account: carol.acct, workspace: `${carol.acct}/${WS}`, author: carol.userId, projectId: PROJ, base: null };
    await installBrowser(alice, aliceDraftScope);
    await installBrowser(carol, carolDraftScope);
    const dashboard = "dev.mini.dashboard";
    async function installDashboard(host) {
      const install = await adminCall(host, "POST", "/apps/install", {
        source: { kind: "catalog", from: "local", packageId: dashboard }, trustFirstParty: true,
      });
      if (install.status === "review") await adminCall(host, "POST", "/apps/install/confirm", {
        reviewId: install.review.id, grants: ["shell.views"],
      });
    }
    async function readPresence(host, project, expected, appId = dashboard) {
      const binding = { account: host.acct, org: ORG, workspace: `${host.acct}/${WS}`, project };
      await adminCall(host, "PUT", "/contexts/active", binding);
      const token = secret((await adminCall(host, "POST", `/apps/${appId}/token`, {})).token);
      const request = await fetch(`${host.url}/api/v1/cap/shell.views/readPacketCheck`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ expectedContext: binding }),
      });
      const body = await asJson(request);
      if (appId !== dashboard) must(request.status === 403, "another app could read the private presence");
      else must(request.ok && isDeepStrictEqual(body, { status: expected }), `unexpected or oversized presence: ${redact(body)}`);
    }
    if (presenceTest) {
      await installDashboard(alice);
      await installDashboard(carol);
      await readPresence(alice, PROJ, "unknown");
    }
    async function appStore(host, allowClose = false) {
      const token = secret((await adminCall(host, "POST", "/apps/dev.mini.browser/token", {})).token);
      const cap = async (op, args) => {
        const r = await fetch(`${host.url}/api/v1/cap/storage.kv/${op}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(args) });
        const body = await asJson(r);
        must(r.ok, `Browser storage ${op}: ${r.status} ${redact(body).slice(0, 250)}`);
        return body;
      };
      const wrap = (v) => v === undefined ? { present: false } : { present: true, value: v };
      const kv = {
        get: async (key, expectedWorkspace) => (await cap("getGuarded", { key, expectedWorkspace })).value ?? undefined,
        compareExchange: async (key, expected, replacement, expectedWorkspace) => (await cap("compareExchange", {
          key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace,
        })).swapped,
      };
      return { ...kv, kv, portal: { request: async (account, method, path, payload) => {
        const exactClose = allowClose && method === "POST" && /^\/projects\/[^/]+\/research-packets\/[^/]+\/submissions\/r1\.[A-Za-z0-9_-]{16,80}\/close$/.test(path);
        must(method === "GET" || exactClose, "private Browser check attempted a Portal write other than the explicit managed closure");
        const r = await fetch(`${host.url}/api/v1/portal/${enc(account)}/${path.replace(/^\//, "")}`, {
          method, headers: { Authorization: `Bearer ${token}`, ...(exactClose ? { "content-type": "application/json" } : {}) },
          body: exactClose ? JSON.stringify(payload) : undefined,
        });
        const body = await asJson(r);
        if (!r.ok) throw Object.assign(new Error("The exact Browser receipt was not confirmed."), { status: r.status });
        return body;
      } }, cap: (capability, op, args) => {
        must(capability === "storage.kv", "unexpected app capability");
        return cap(op, args);
      } };
    }
    async function expireFixtureReservation(address) {
      const previousPortal = portal.process;
      const portalPort = Number(new URL(portal.url).port);
      await stop(previousPortal);
      must(previousPortal.proc.exitCode === 0, "could not stop the disposable Portal before adjusting the fixture deadline");
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(join(tmpRoot, "portal-data", "portal.db"));
      try {
        must(db.prepare("UPDATE research_packet_reservations SET expires_at=? WHERE id=?").run(Date.now() - 1000, address.submissionId).changes === 1,
          "could not expire the one synthetic reservation");
      } finally { db.close(); }
      await startPortal(portalPort);
      must(portal.process.proc.pid !== previousPortal.proc.pid, "the disposable Portal did not restart");
    }
    async function rollBackAuthor(host, draftKey, initial, updated, updatedPages) {
      must(draftKey, "the private draft key was not captured");
      const marker = randomBytes(24).toString("hex");
      writeFileSync(join(tmpRoot, "release-rehearsal.marker"), marker, { mode: 0o600 });
      const input = join(tmpRoot, "rollout-draft-input.json"), output = join(tmpRoot, "rollout-draft-output.json");
      writeFileSync(input, JSON.stringify({ workspace: aliceDraftScope.workspace, key: draftKey, initial, updated }), { mode: 0o600 });
      const hostVersion = browserCandidate && (await adminCall(host, "GET", "/status")).version;
      const beforeRolloutPid = host.process.proc.pid;
      await stop(host.process);
      must(host.process.proc.exitCode === 0, "the connected author did not stop cleanly before the signed rehearsal");
      const name = "apps::release_activation_fixture::signed_browser_fixture_activates_and_rolls_back_without_losing_tab_data";
      const checked = spawnSync(resolve(releaseTest), ["--exact", "--ignored", name], {
        cwd: tmpRoot, timeout: 30000, encoding: "utf8",
        env: {
          PATH: "/usr/bin:/bin", HOME: tmpRoot, TMPDIR: tmpRoot, MINI_HOME: tmpRoot, MINI_SHELL_ENV: "0", MINI_KEYSTORE: "keyfile",
          MINI_TEST_BROWSER_PACKAGE: resolve(browserPackage), MINI_TEST_BROWSER_CONNECTED_PROFILE: host.profile,
          MINI_TEST_BROWSER_PROFILE_MARKER: marker, MINI_TEST_BROWSER_DRAFT_INPUT: input, MINI_TEST_BROWSER_DRAFT_OUTPUT: output,
          ...(browserCandidate && { MINI_TEST_BROWSER_CANDIDATE: resolve(browserCandidate), MINI_TEST_BROWSER_HOST_VERSION: hostVersion }),
        },
      });
      must(checked.status === 0 && checked.stdout.includes(`test ${name} ... ok`), `signed connected-author fixture failed: ${redact(checked.stdout ?? "").slice(-3000)}${redact(checked.stderr ?? "").slice(-1000)}`);
      const rolledBack = JSON.parse(readFileSync(output, "utf8"));
      must(rolledBack.beforeDigest === packageDigest && rolledBack.afterDigest !== packageDigest && rolledBack.beforeVersion !== rolledBack.afterVersion,
        "which packages participated in rollback could not be confirmed");
      if (browserCandidate) must(rolledBack.unsignedDigest === candidateDigest && rolledBack.fixtureHostVersion === hostVersion,
        "the fixture did not use the requested candidate and matching host version");
      const authorAfter = await startHost("alice");
      must(authorAfter.process.proc.pid !== beforeRolloutPid, "the connected author process did not reopen");
      authorAfter.acct = account;
      await verifyBrowser(authorAfter);
      const resumedContext = await adminCall(authorAfter, "GET", "/contexts");
      must(resumedContext.active.account === account && resumedContext.active.workspace === aliceDraftScope.workspace
        && (await authorAfter.pok("GET", "/me")).user.id === alice.userId, "rollout changed the original author, account or workspace");
      const afterHost = await appStore(authorAfter);
      const restoredDraft = await readPacketDraft(afterHost, aliceDraftScope);
      must(isDeepStrictEqual(restoredDraft, updated) && isDeepStrictEqual(restoredDraft, rolledBack.draft),
        "the actual connected author did not recover their exact newer private notes");
      const restoredPages = await resolvePacketDraft(aliceDraftScope, restoredDraft, pages);
      must(restoredPages.every(({ page, note }, i) => page?.url === updatedPages[i].url && note === updatedPages[i].note),
        "rollback changed the order or placement of the notes");
      return { host: authorAfter, evidence: {
        from: rolledBack.beforeVersion, candidate: rolledBack.afterVersion, restored: rolledBack.beforeVersion,
        originalSHA256: rolledBack.beforeDigest, candidateSHA256: rolledBack.afterDigest,
        ...(browserCandidate && { unsignedSHA256: rolledBack.unsignedDigest, contentSHA256: rolledBack.contentDigest, hostVersion }),
      } };
    }
    const recordDraftKey = (store, onKey) => ({
      get: store.get,
      compareExchange: (key, ...values) => { onKey(key); return store.compareExchange(key, ...values); },
    });
    const address = { projectId: PROJ, packetId: randomBytes(16).toString("hex"), submissionId: randomBytes(16).toString("hex"), baseRevision: 0 };
    const before = await appStore(alice);
    const reader = await appStore(carol);
    // Public-shaped documentation addresses only; the draft resolves strings, never fetches these pages.
    const pages = PAGES.slice(0, 2).map((page) => ({ ...page, url: page.url.replace("docs.example.test", "example.com") }));
    const draftTitle = "Private draft across restart";
    const draft = await makePacketDraft(aliceDraftScope, draftTitle, pages);
    const sharedBefore = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    must(await replacePacketDraft(before, aliceDraftScope, undefined, draft), "Browser could not save the private draft");
    must(await readPacketDraft(reader, carolDraftScope) === undefined, "a teammate found the author's private draft");
    const raw = JSON.stringify(await readPacketDraft(before, aliceDraftScope));
    must(raw.includes(draftTitle) && raw.includes(pages[0].note) && !raw.includes(pages[0].url) && !raw.includes(pages[0].excerpt),
      "local draft storage did not contain exactly private notes and eligible page references");
    const sharedAfterDraft = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    must(JSON.stringify(sharedAfterDraft) === JSON.stringify(sharedBefore), "saving the draft changed the shared project");
    must(await reservePacketSend(before, scope, address), "Browser could not reserve the check before sending");
    must(!await reservePacketSend(before, scope, { ...address, submissionId: randomBytes(16).toString("hex") }), "a second view could overwrite the check");
    const packet = buildPacket([PAGES[0]], { title: "Reopen packet", now: NOW }).packet;
    const saved = await publishPacket(api(alice), account, address, packet);
    // The Browser never gets the acknowledgment; a new host reads the same app storage.
    const priorPid = alice.process.proc.pid;
    await stop(alice.process);
    must(alice.process.proc.exitCode === 0, "the original disposable host did not stop cleanly");
    const reopened = await startHost("alice");
    must(reopened.process.proc.pid !== priorPid, "the original process did not restart");
    reopened.acct = account;
    await verifyBrowser(reopened);
    const after = await appStore(reopened);
    const stored = await readPacketDraft(after, aliceDraftScope);
    must(stored && isDeepStrictEqual(stored, draft), "the saved private draft did not return exactly");
    must(await readPacketDraft(after, { ...aliceDraftScope, author: carol.userId }) === undefined,
      "a changed account identity resolved a previous author's draft");
    const mapped = await resolvePacketDraft(aliceDraftScope, stored, [...pages].reverse());
    must(mapped.every((entry, i) => entry.page?.url === pages[i].url && entry.note === pages[i].note), "the restored notes changed pages or order");
    const unmatched = await resolvePacketDraft(aliceDraftScope, stored, [{ ...pages[0], url: `${pages[0].url}/changed` }, pages[1]]);
    must(unmatched[0].page === null && unmatched[0].note === pages[0].note && unmatched[1].page?.url === pages[1].url,
      "a changed page inherited a note or the original note was discarded");
    must(await readPacketDraft(reader, carolDraftScope) === undefined, "a teammate found the saved draft after the author restarted");
    const resumed = await readPacketSend(after, scope);
    must(resumed && Object.keys(resumed).length === 4 && resumed.submissionId === address.submissionId, "the saved check did not survive, or stored more than addressing metadata");
    const receipt = await lookupPacket({ request: (...args) => {
      must(args[1] === "GET", "the recovery attempted a write");
      return api(reopened).request(...args);
    } }, account, resumed);
    must(receipt.snapshotId === saved.snapshotId, "recovery reported a different snapshot");
    const history = await hosts.carol.pok("GET", `/projects/${enc(PROJ)}/research-packets/${enc(address.packetId)}`);
    const snapshot = await hosts.carol.pok("GET", `/snapshots/${enc(receipt.snapshotId)}`);
    must(history.revisions.length === 1 && JSON.parse(snapshot.content).entries[0].excerpt === PAGES[0].excerpt, "recipient did not see exactly one reviewed excerpt");
    await clearPacketSend(after, scope, resumed);
    must(await readPacketSend(after, scope) === undefined, "the acknowledged check is still present");
    must(isDeepStrictEqual(await readPacketDraft(after, aliceDraftScope), draft),
      "resolving another packet's receipt consumed the unsent draft");
    const finalShared = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    must(finalShared.length === sharedBefore.length + 1 && finalShared.some((x) => x.id === saved.snapshotId),
      "restoring the private draft or checking the receipt created another shared packet");
    // Reserve the still-private draft itself, then restart before the test dispatches any request.
    const heldAddress = { projectId: PROJ, packetId: randomBytes(16).toString("hex"), submissionId: randomBytes(16).toString("hex"), baseRevision: 0 };
    must(await reservePacketDraftSend(after, aliceDraftScope, stored, heldAddress), "the atomic draft reservation was refused");
    const differentAddress = { ...heldAddress, submissionId: randomBytes(16).toString("hex") };
    must(!await reservePacketDraftSend(after, aliceDraftScope, stored, differentAddress), "another view reserved a second draft send");
    const editedBeforeCheck = await makePacketDraft(aliceDraftScope, "Private edit while awaiting confirmation",
      pages.map((page, i) => i === 0 ? { ...page, note: "Newer private note while the original send is pending" } : page));
    must(await replacePacketDraft(after, aliceDraftScope, stored, editedBeforeCheck), "the original hold blocked a newer private save");
    const heldPid = reopened.process.proc.pid;
    await stop(reopened.process);
    must(reopened.process.proc.exitCode === 0, "the held draft host did not stop cleanly");
    const restarted = await startHost("alice");
    must(restarted.process.proc.pid !== heldPid, "the held draft did not get a new process");
    restarted.acct = account;
    await verifyBrowser(restarted);
    const retained = await appStore(restarted);
    must(isDeepStrictEqual(await readPacketSend(retained, aliceDraftScope), heldAddress)
      && (await readPacketDraftSendHold(retained, aliceDraftScope, heldAddress))?.scope.author === alice.userId
      && isDeepStrictEqual(await readPacketDraft(retained, aliceDraftScope), editedBeforeCheck), "the unfinished send lost the pending address or private notes");
    const absent = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    must(isDeepStrictEqual(absent, finalShared), "reserving a draft or reopening the host posted it");
    const receiptReads = [];
    const readOnly = { ...retained, portal: { request: (accountId, method, path) => {
      must(accountId === account && method === "GET", "checking the missing receipt attempted a write or changed accounts");
      if (path.includes("/submissions/")) receiptReads.push(path);
      return api(restarted).request(accountId, method, path);
    } } };
    const missing = await findOwnedPacketCheck(readOnly, { ...aliceDraftScope, project: PROJ }, () => true);
    must(missing?.author === alice.userId && isDeepStrictEqual(missing.address, heldAddress),
      "reopening did not find the original author's exact pending check");
    let missingStatus;
    try { await finishOwnedPacketCheck(readOnly, { ...aliceDraftScope, project: PROJ }, missing, () => true); }
    catch (error) { missingStatus = error.status; }
    must(missingStatus === 404 && isDeepStrictEqual(receiptReads, [
      `/projects/${enc(PROJ)}/research-packets/${enc(heldAddress.packetId)}/submissions/${enc(heldAddress.submissionId)}`,
    ]), "Portal did not report the exact unposted submission as absent");
    must(isDeepStrictEqual(await readPacketSend(retained, aliceDraftScope), heldAddress)
      && isDeepStrictEqual(await readPacketDraft(retained, aliceDraftScope), editedBeforeCheck),
      "the missing receipt consumed the original check or the newer private draft");
    must(isDeepStrictEqual((await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots, absent)
      && await readPacketDraft(reader, carolDraftScope) === undefined, "the missing receipt check shared private work");
    // This test knows it never dispatched. It explicitly releases the known unposted reservation, leaving the draft.
    must(await releasePacketDraftSend(retained, aliceDraftScope, heldAddress, "not-posted"), "could not release known unposted send");
    must(isDeepStrictEqual(await readPacketDraft(retained, aliceDraftScope), editedBeforeCheck), "releasing a known unposted send lost the newer draft");
    // Reset local fixture contents for the separate committed/lost-reply scenario below.
    must(await replacePacketDraft(retained, aliceDraftScope, editedBeforeCheck, stored), "could not restore the next fixture's draft");
    let competing = differentAddress;
    if (managedReceiptRollback) {
      const review = { projectId:PROJ, packetId:randomBytes(16).toString("hex"), baseRevision:0 };
      const offered = (await projectChoices(api(restarted), account)).find(p => p.projectId === PROJ);
      must(offered?.managedPacketClosure === true, "Portal does not support managed packet outcomes in this fixture");
      competing = (await reserveReviewedPacket(api(restarted),account,review)).address;
      must(competing.submissionId.startsWith("r1."), "the rollback case did not use a Portal-issued reservation");
    }
    must(await reservePacketDraftSend(retained, aliceDraftScope, stored, competing), "could not reserve a fresh explicit send");
    const reviewed = buildPacket(pages.map(({ excerpt: _excerpt, ...page }) => page), { title: draftTitle, now: NOW }).packet;
    let committed, publicationCalls = 0;
    if (!managedMissingRollback) {
      const droppedReply = new Error("Fixture withheld the committed send reply.");
      try {
        await publishPacket({ request: async (...args) => {
          publicationCalls++;
          const response = await api(restarted).request(...args);
          committed = response.receipt;
          throw droppedReply;
        } }, account, competing, reviewed);
        throw new Error("The sender unexpectedly received the publication confirmation.");
      } catch (error) {
        if (error !== droppedReply) throw error;
      }
      must(publicationCalls === 1 && committed?.snapshotId, "the local Portal never saved the exact reviewed packet once");
    }
    const afterSend = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    if (managedMissingRollback) must(publicationCalls === 0 && isDeepStrictEqual(afterSend, absent),
      "the never-delivered publication changed the teammate's shared packets");
    else must(afterSend.length === absent.length + 1 && afterSend.filter(x => x.id === committed.snapshotId).length === 1,
      "the withheld reply did not correspond to one shared snapshot");

    const newerPages = pages.map((page, i) => ({ ...page, note: i ? page.note : "Private draft note after sending" }));
    let newer = await makePacketDraft(aliceDraftScope, "New private copy after sending", newerPages);
    let draftKey;
    const recording = recordDraftKey(retained, key => { draftKey = key; });
    must(await replacePacketDraft(recording, aliceDraftScope, stored, newer), "could not save the newer private notes");
    let checkHost, connectedRollback = null;
    if (receiptRollback) {
      const updatePages = [...newerPages].reverse().map((page, i) => ({ ...page, note: i ? page.note : "Private edit during candidate install" }));
      const updated = await makePacketDraft(aliceDraftScope, "Private draft edited during update", updatePages);
      const rolled = await rollBackAuthor(restarted, draftKey, newer, updated, updatePages);
      checkHost = rolled.host;
      newer = updated;
      connectedRollback = { ...rolled.evidence, recoveredReceiptAfterRollback:!managedMissingRollback,
        managedReceipt:managedReceiptRollback, missingReceipt:managedMissingRollback, publishedDrafts:0 };
    } else {
      const beforeCheckPid = restarted.process.proc.pid;
      await stop(restarted.process);
      must(restarted.process.proc.exitCode === 0, "the held sender could not quit normally");
      checkHost = await startHost("alice");
      must(checkHost.process.proc.pid !== beforeCheckPid, "the held sender did not restart");
      checkHost.acct = account;
      await verifyBrowser(checkHost);
    }
    const beforeCheck = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    must(isDeepStrictEqual(beforeCheck, afterSend), "reopening or rolling back changed what the teammate could see");
    const checksStore = await appStore(checkHost);
    if (presenceTest) {
      const beforeLayout = await adminCall(checkHost, "GET", "/layout");
      const shellEvents = await checkHost.events();
      await readPresence(checkHost, PROJ, "pending");
      await readPresence(checkHost, OTHER_PROJ, "unknown");
      await readPresence(carol, PROJ, "unknown");
      const added = await adminCall(checkHost, "POST", "/accounts", {
        portalUrl: portal.url, email: people.carol.email, password: people.carol.password,
      });
      must(added.id !== account, "the second person reused the original account");
      try {
        checkHost.acct = added.id;
        await readPresence(checkHost, PROJ, "unknown");
      } finally { checkHost.acct = account; }
      await readPresence(checkHost, PROJ, "pending");
      await readPresence(checkHost, PROJ, undefined, "dev.mini.browser");
      await until("presence fixture's context event", () => shellEvents.some(e => e.type === "context.changed"), 5000);
      must(!shellEvents.some(e => e.type.startsWith("view.open")), "checking presence requested a pane");
      must(isDeepStrictEqual(await adminCall(checkHost, "GET", "/layout"), beforeLayout), "presence altered the Mini layout");
    }
    const selectProject = project => adminCall(checkHost, "PUT", "/contexts/active", { account, workspace: scope.workspace, org: ORG, project });
    must((await selectProject(OTHER_PROJ)).active?.project === OTHER_PROJ, "could not open a different project in the same workspace");
    const wrongProject = { ...scope, project: OTHER_PROJ };
    const noPortal = { ...checksStore, portal: { request() { throw new Error("The wrong project must not check Portal."); } } };
    must(await findOwnedPacketCheck(noPortal, wrongProject, () => true) === undefined, "a different project surfaced the private pending send");
    must(isDeepStrictEqual(await readPacketSend(checksStore, scope), competing), "the wrong project changed the pending send");
    must((await selectProject(PROJ)).active?.project === PROJ, "could not return to the reviewed project");
    const correctProject = { ...scope, project: PROJ };
    const found = await findOwnedPacketCheck(checksStore, correctProject, () => true);
    must(found && isDeepStrictEqual(found.address, competing), "Browser did not find the held check without its composer");
    must(await findOwnedPacketCheck(reader, carolDraftScope, () => true) === undefined, "the teammate found an author's private check");
    const outcomeReads = [];
    const managedReadOnly = { ...checksStore, portal:{ request: (...args) => {
      must(args[0] === account && args[1] === "GET", "the managed receipt check attempted a write or changed accounts");
      if (args[2].includes("/submissions/")) outcomeReads.push(args[2]);
      return checksStore.portal.request(...args);
    } } };
    const readExactlyOneManagedOutcome = () => outcomeReads.length === 1 &&
      outcomeReads[0].endsWith(`/submissions/${competing.submissionId}`);
    if (managedMissingRollback) {
      let status;
      try { await settleOwnedPacketCheck(managedReadOnly,correctProject,found,() => true,"check"); }
      catch (error) { status = error.status; }
      must(status === 404 && readExactlyOneManagedOutcome(),
        "checking the missing outcome did not use exactly one read of the reserved address");
      must(isDeepStrictEqual(await readPacketSend(checksStore,aliceDraftScope),competing) &&
        isDeepStrictEqual(await readPacketDraft(checksStore,aliceDraftScope),newer),
        "the missing managed outcome removed the check or the newer draft");
      must(isDeepStrictEqual((await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots,absent),
        "checking after rollback published an undispatched packet");
      const baseEvidence = { ...connectedRollback, publicationCalls, missingOutcomeReads: outcomeReads.length, heldAfterRollback: true };
      if (!closeManagedAfterRollback) return { connectedRollback: baseEvidence };

      await expireFixtureReservation(competing);
      // Checking did not close. It takes an explicit command against the exact held address.
      const latest = await findOwnedPacketCheck(checksStore, correctProject, () => true);
      must(latest?.canClose && isDeepStrictEqual(latest.address, competing), "the original managed hold could not be explicitly closed");
      const closePath = `/projects/${enc(PROJ)}/research-packets/${enc(competing.packetId)}/submissions/${enc(competing.submissionId)}/close`;
      const closing = await appStore(checkHost, true);
      const lost = new Error("Fixture withheld the post-rollback closure reply.");
      let recorded, closeCalls = 0;
      try {
        await settleOwnedPacketCheck({ ...closing, portal: { request: async (...args) => {
          must(args[0] === account, "closure used another account");
          if (args[1] === "GET" && args[2] === "/me") return closing.portal.request(...args);
          must(args[1] === "POST" && args[2] === closePath, "unexpected action while closing the saved send");
          closeCalls++;
          recorded = await closing.portal.request(...args);
          throw lost;
        } } }, correctProject, latest, () => true, "close");
        throw new Error("The closure reply reached the author.");
      } catch (error) { if (error !== lost) throw error; }
      must(closeCalls === 1 && recorded?.state === "closed_without_publication" &&
        isDeepStrictEqual(await readPacketSend(checksStore, aliceDraftScope), competing),
        "the withheld response was not one exact saved closure with a pending local check");

      outcomeReads.length = 0;
      const recovered = await settleOwnedPacketCheck(managedReadOnly, correctProject, latest, () => true, "check");
      must(recovered.state === "closed_without_publication" && recovered.closedAt === recorded.closedAt && readExactlyOneManagedOutcome(),
        "the author did not read back the exact closure without a second send");
      must(await readPacketSend(checksStore, aliceDraftScope) === undefined &&
        isDeepStrictEqual(await readPacketDraft(checksStore, aliceDraftScope), newer),
        "recovering closure did not clear just the pending check");
      let delayed;
      try { await publishPacket(api(checkHost), account, competing, reviewed); }
      catch (error) { delayed = error; }
      must(delayed?.status === 409 && delayed.detail?.code === "packet_submission_closed",
        "the delayed original delivery was not rejected as closed");
      must(isDeepStrictEqual((await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots, absent) &&
        await readPacketDraft(reader, carolDraftScope) === undefined, "the recipient gained a packet or private draft");
      return { connectedRollback: { ...baseEvidence, explicitCloseCalls: closeCalls, closureReads: outcomeReads.length,
        delayedDeliveryRefused: true, newerDraftPreserved: true } };

    }
    const confirmed = managedReceiptRollback
      ? await settleOwnedPacketCheck(managedReadOnly, correctProject, found, () => true, "check").then(outcome => {
          must(outcome.state === "published" && readExactlyOneManagedOutcome(),
            "the managed check did not recover the exact recorded publication with one read");
          return outcome.receipt;
        })
      : await finishOwnedPacketCheck(checksStore, correctProject, found, () => true);
    must(confirmed?.snapshotId === committed.snapshotId && confirmed.revision === committed.revision,
      "the explicit read did not recover the originally committed confirmation");
    if (managedReceiptRollback) connectedRollback = {...connectedRollback,publicationCalls,confirmedOutcomeReads:outcomeReads.length};
    if (presenceTest) await readPresence(checkHost, PROJ, "clear");
    const delivered = JSON.parse((await carol.pok("GET", `/snapshots/${enc(confirmed.snapshotId)}`)).content);
    must(isDeepStrictEqual(delivered, reviewed), "the recipient saw different notes or excerpts from the exact reviewed packet");
    must(isDeepStrictEqual(await readPacketDraft(checksStore, aliceDraftScope), newer) && await readPacketSend(checksStore, aliceDraftScope) === undefined,
      "the exact confirmation removed the newer private draft or left its old receipt pending");
    must(await replacePacketDraft(checksStore, aliceDraftScope, newer, undefined), "could not clean up the disposable draft");
    const afterCheck = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
    must(isDeepStrictEqual(afterCheck, afterSend) && await readPacketDraft(reader, carolDraftScope) === undefined,
      "the recovery created another shared packet or exposed newer private notes");
    if (releaseTest && !receiptRollback) {
      const beforeUpdate = await makePacketDraft(aliceDraftScope, "Unsent before Browser rollout", pages);
      const afterUpdatePages = [...pages].reverse().map((page, i) => ({ ...page, note: i ? page.note : "Private change after update" }));
      const afterUpdate = await makePacketDraft(aliceDraftScope, "Unsent after Browser rollout", afterUpdatePages);
      let draftKey;
      const recording = recordDraftKey(checksStore, key => { draftKey = key; });
      must(await replacePacketDraft(recording, aliceDraftScope, undefined, beforeUpdate), "could not create the connected author's private draft");
      must(draftKey && isDeepStrictEqual(await readPacketDraft(checksStore, aliceDraftScope), beforeUpdate),
        "connected author could not read the original private draft");
      const beforeRehearsal = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
      const { host: authorAfter, evidence } = await rollBackAuthor(checkHost, draftKey, beforeUpdate, afterUpdate, afterUpdatePages);
      const afterHost = await appStore(authorAfter);
      must(await readPacketSend(afterHost, aliceDraftScope) === undefined && await readPacketDraft(reader, carolDraftScope) === undefined,
        "rollback queued a send or exposed the draft to the teammate");
      const afterRehearsal = (await carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`)).snapshots;
      must(isDeepStrictEqual(beforeRehearsal, afterRehearsal), "Portal shared a packet without an explicit send");
      connectedRollback = { ...evidence, publishedDrafts: 0 };
    }
    let managedEvidence = null;
    if (managedClosure) {
      const current = () => true;
      const checkScope = { ...aliceDraftScope, project: PROJ };
      const readShared = () => carol.pok("GET", `/orgs/${ORG}/snapshots?project=${enc(PROJ)}`).then(value => value.snapshots);
      const beforeManaged = await readShared();
      const target = (await projectChoices(api(checkHost), account)).find(choice => choice.projectId === PROJ);
      must(target?.managedPacketClosure === true, "the real Portal did not advertise managed closure");
      const makeReservation = (host) => reserveReviewedPacket(api(host), account, {
        projectId: PROJ, packetId: randomBytes(16).toString("hex"), baseRevision: 0,
      });
      const reserved = (await makeReservation(checkHost)).address;
      const original = await makePacketDraft(aliceDraftScope, "Original review before closure", pages);
      const preserved = await makePacketDraft(aliceDraftScope, "Private notes after closure", newerPages);
      must(await replacePacketDraft(checksStore, aliceDraftScope, undefined, original)
        && await reservePacketDraftSend(checksStore, aliceDraftScope, original, reserved)
        && await replacePacketDraft(checksStore, aliceDraftScope, original, preserved), "could not stage the exact hold and newer draft");
      await expireFixtureReservation(reserved);
      const known = await findOwnedPacketCheck(checksStore, checkScope, current);
      must(known?.canClose && isDeepStrictEqual(known.address, reserved), "original author could not reopen the exact managed check");
      let committedClosure;
      const lost = new Error("Fixture withheld the closure response.");
      const closureStore = await appStore(checkHost, true);
      const transport = { ...closureStore, portal: { request: async (...args) => {
        const response = await closureStore.portal.request(...args);
        if (args[1] === "POST" && args[2].endsWith("/close")) { committedClosure = response; throw lost; }
        return response;
      } } };
      let closeError;
      try { await settleOwnedPacketCheck(transport, checkScope, known, current, "close"); }
      catch (error) { closeError = error; }
      must(closeError === lost && committedClosure?.state === "closed_without_publication", "Portal did not record the exact closure before the reply was dropped");
      must(isDeepStrictEqual(await readPacketSend(checksStore, aliceDraftScope), reserved), "an unconfirmed closure cleared the check");
      const authorPID = checkHost.process.proc.pid;
      await stop(checkHost.process);
      must(checkHost.process.proc.exitCode === 0, "managed sender could not quit cleanly");
      const recoveryHost = await startHost("alice");
      must(recoveryHost.process.proc.pid !== authorPID, "managed sender did not restart");
      recoveryHost.acct = account;
      await verifyBrowser(recoveryHost);
      const recoveryStore = await appStore(recoveryHost, true);
      const reopened = await findOwnedPacketCheck(recoveryStore, checkScope, current);
      must(reopened?.author === alice.userId && isDeepStrictEqual(reopened.address, reserved), "sender did not recover the exact managed check");
      const reads = [];
      const readOnly = { ...recoveryStore, portal: { request: (...args) => {
        must(args[0] === account && args[1] === "GET", "closure recovery attempted an external write or switched accounts");
        if (args[2].includes("/submissions/")) reads.push(args[2]);
        return recoveryStore.portal.request(...args);
      } } };
      const recovered = await settleOwnedPacketCheck(readOnly, checkScope, reopened, current, "check");
      must(recovered.state === "closed_without_publication" && recovered.closedAt === committedClosure.closedAt
        && reads.length === 1 && reads[0].endsWith(`/submissions/${reserved.submissionId}`), "receipt check did not recover the matching closure with one read");
      must(await readPacketSend(recoveryStore, aliceDraftScope) === undefined
        && isDeepStrictEqual(await readPacketDraft(recoveryStore, aliceDraftScope), preserved)
        && await readPacketDraft(reader, carolDraftScope) === undefined
        && isDeepStrictEqual(await readShared(), beforeManaged), "closed attempt lost a draft or shared a packet");
      const winning = (await makeReservation(recoveryHost)).address;
      must(await reservePacketDraftSend(recoveryStore, aliceDraftScope, preserved, winning), "could not hold the separately reviewed next attempt");
      const alreadyPublished = await publishPacket(api(recoveryHost), account, winning,
        buildPacket(newerPages.map(({ excerpt: _excerpt, ...page }) => page), { title: preserved.title, now: NOW }).packet);
      const pending = await findOwnedPacketCheck(recoveryStore, checkScope, current);
      const result = await settleOwnedPacketCheck(recoveryStore, checkScope, pending, current, "close");
      must(result.state === "published" && result.receipt.snapshotId === alreadyPublished.snapshotId,
        "closing a committed attempt did not preserve the original saved receipt");
      must((await readShared()).length === beforeManaged.length + 1
        && await readPacketDraft(recoveryStore, aliceDraftScope) === undefined, "closing a committed attempt duplicated the result or left the exact sent draft");
      managedEvidence = { restartedPortal: true, restartedAuthor: true, closedWithoutPublishing: true, oneReceiptRead: true,
        newerDraftPreserved: true, committedFirstStillShared: true };
      if (installedComposer) {
        const runComposer = async (host, phase) => {
          await adminCall(host, "PUT", "/contexts/active", { account, workspace: scope.workspace, org: ORG, project: PROJ });
          const token = secret((await adminCall(host, "POST", "/apps/dev.mini.browser/token", {})).token);
          const command = ["pnpm", "--filter", "@mini-app/browser", "exec", "vitest", "run", "src/ui/PacketDialog.test.tsx",
            "-t", "uses the installed Browser composer for the real preparation boundary"];
          const result = spawnSync("corepack", command, { cwd: root, encoding: "utf8", timeout: 45_000, env: {
            ...process.env, MINI_P121_COMPOSER_PHASE: phase, MINI_P121_HOST: host.url, MINI_P121_TOKEN: token,
            MINI_P121_ACCOUNT: account, MINI_P121_WORKSPACE: scope.workspace, MINI_P121_ORG: ORG, MINI_P121_PROJECT: PROJ,
          } });
          const log = redact((result.stdout ?? "") + (result.stderr ?? ""));
          if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `composer-${phase}.log`), log); }
          must(result.status === 0 && /1 passed/.test(log), `rendered composer ${phase}: ${log.slice(-550)}`);
        };
        const beforeComposer = await readShared();
        const dataDir = join(tmpRoot, "portal-data");
        const pointInTime = join(tmpRoot, restoreBeforePublication ? "before-publication-backup" : "before-preparation-backup");
        const takeBackup = () => {
          const result = spawnSync("python3", ["-B", join(root, "tools/portal-drill/backup.py"), "--online", dataDir, pointInTime], {
            encoding: "utf8", timeout: 15000,
          });
          must(result.status === 0, `fixture backup failed: ${redact(result.stderr ?? "")}`);
          const identity = JSON.parse(readFileSync(join(pointInTime, "backup-manifest.json"), "utf8"));
          must(typeof identity.backupId === "string" && /^[a-f0-9]{64}$/.test(identity.contentSha256), "the actual backup did not record its identity");
        }
        if (restoreBeforePreparation) takeBackup();
        await runComposer(recoveryHost, "prepare");
        const prepared = await readDraftPreparation(recoveryStore, aliceDraftScope);
        const stagedDraft = await readPacketDraft(recoveryStore, aliceDraftScope);
        must(prepared && stagedDraft && await readPacketSend(recoveryStore, aliceDraftScope) === undefined
          && isDeepStrictEqual(await readShared(), beforeComposer), "prepare committed a send or failed to save the recovery marker");
        const edited = await makePacketDraft(aliceDraftScope, "Newer rendered composer draft", [
          { url: "https://example.com/a", note: "This exact newer note needed a fresh review" },
        ]);
        if (presenceTest) {
          await readPresence(recoveryHost, PROJ, "preparation");
          await readPresence(carol, PROJ, "unknown");
        }
        let held, sentHold, originalSnapshot;
        if (restoreBeforePreparation || restoreBeforePublication) {
          const committed = await lookupPacketPreparation(api(recoveryHost), account, prepared.request);
          must(committed.prepareKey === prepared.request.prepareKey, "the original Portal did not commit preparation");
          if (restoreBeforePublication) {
            takeBackup();
            await runComposer(recoveryHost, "drop_publication");
            held = await readPacketSend(recoveryStore, aliceDraftScope);
            must(held && isDeepStrictEqual(held, committed.address), "the original send did not preserve the exact prepared address");
            sentHold = await readPacketDraftSendHold(recoveryStore, aliceDraftScope, held);
            must(sentHold && await readDraftPreparation(recoveryStore, aliceDraftScope) === undefined
              && isDeepStrictEqual(await readPacketDraft(recoveryStore, aliceDraftScope), stagedDraft), "the unconfirmed send did not hold the reviewed draft");
            const receipt = await lookupPacket(api(recoveryHost), account, held);
            originalSnapshot = receipt.snapshotId;
            const shared = await readShared();
            must(shared.length === beforeComposer.length + 1 && shared.some(row => row.id === originalSnapshot),
              "the separately authenticated reader did not see the exact pre-restore publication");
          }
        }
        must(await replacePacketDraft(recoveryStore, aliceDraftScope, stagedDraft, edited), "could not save newer private text before restart");
        const preparePid = recoveryHost.process.proc.pid;
        await stop(recoveryHost.process);
        must(recoveryHost.process.proc.exitCode === 0, "composer author did not stop normally");
        if (restoreBeforePreparation || restoreBeforePublication) {
          // The successful server-side operation being checked did not exist in the backup.
          const previousPortal = portal.process;
          const port = Number(new URL(portal.url).port);
          await stop(previousPortal);
          must(previousPortal.proc.exitCode === 0, "could not stop the disposable Portal before restore");
          // Keep the newer disposable database separate; boot the verified backup at the same origin.
          renameSync(dataDir, join(tmpRoot, "portal-before-restore"));
          cpSync(pointInTime, dataDir, { recursive: true });
          await startPortal(port);
          must(portal.process.proc.pid !== previousPortal.proc.pid && isDeepStrictEqual(await readShared(), beforeComposer),
            "the restored Portal did not preserve the backup's shared snapshot list");
        }
        const finalHost = await startHost("alice");
        finalHost.acct = account;
        must(finalHost.process.proc.pid !== preparePid, "composer author did not restart");
        await verifyBrowser(finalHost);
        const finalStore = await appStore(finalHost);
        must(isDeepStrictEqual(await readDraftPreparation(finalStore, aliceDraftScope), restoreBeforePublication ? undefined : prepared)
          && isDeepStrictEqual(await readPacketDraft(finalStore, aliceDraftScope), edited)
          && await readDraftPreparation(reader, carolDraftScope) === undefined, "preparation did not reopen privately with exact original identity");
        if (presenceTest && !restoreBeforePreparation && !restoreBeforePublication) {
          await readPresence(finalHost, PROJ, "preparation");
          await readPresence(carol, PROJ, "unknown");
          await runComposer(finalHost, "check_preparation");
          must(isDeepStrictEqual(await readShared(), beforeComposer)
            && isDeepStrictEqual(await readPacketDraft(finalStore, aliceDraftScope), edited)
            && isDeepStrictEqual(await readDraftPreparation(finalStore, aliceDraftScope), prepared)
            && await readPacketSend(finalStore, aliceDraftScope) === undefined,
          "read-only Browser check changed the shared history or the original private state");
          managedEvidence.readOnlyPreparationCheck = { reopenedAuthor: true, teammateHidden: true, exactReceipt: true, noWrites: true };
        }
        if (restoreBeforePublication) {
          const recoveredPreparation = await lookupPacketPreparation(api(finalHost), account, prepared.request);
          must(isDeepStrictEqual(recoveredPreparation.address, held), "the backup did not retain the original preparation");
          await runComposer(finalHost, "restore_publication");
          must(isDeepStrictEqual(await readPacketSend(finalStore, aliceDraftScope), held)
            && isDeepStrictEqual(await readPacketDraftSendHold(finalStore, aliceDraftScope, held), sentHold)
            && isDeepStrictEqual(await readPacketDraft(finalStore, aliceDraftScope), edited)
            && await readPacketSend(reader, carolDraftScope) === undefined
            && await readPacketDraft(reader, carolDraftScope) === undefined
            && isDeepStrictEqual(await readShared(), beforeComposer)
            && (await carol.portal("GET", `/snapshots/${enc(originalSnapshot)}`)).status === 404,
            "the read-only check changed the hold, private draft or restored recipient history");
          managedEvidence.preBackupPublicationCheck = { retainedPreparation: true, exactMissingReceipt: true, privateDraftPreserved: true, noWrites: true };
        } else if (restoreBeforePreparation) {
          await runComposer(finalHost, "restore_missing");
          must(isDeepStrictEqual(await readDraftPreparation(finalStore, aliceDraftScope), prepared)
            && isDeepStrictEqual(await readPacketDraft(finalStore, aliceDraftScope), edited)
            && await readPacketSend(finalStore, aliceDraftScope) === undefined
            && await readDraftPreparation(reader, carolDraftScope) === undefined
            && isDeepStrictEqual(await readShared(), beforeComposer), "checking after restore changed the private journal, draft or shared list");
          managedEvidence.preBackupPreparationCheck = { exactMissingReceipt: true, privateDraftPreserved: true, noWrites: true };
        } else {
          await runComposer(finalHost, "recover");
          const sharedAfterComposer = await readShared();
          const publishedByComposer = sharedAfterComposer.filter(row => !beforeComposer.some(old => old.id === row.id));
          must(publishedByComposer.length === 1 && await readDraftPreparation(finalStore, aliceDraftScope) === undefined
            && await readPacketSend(finalStore, aliceDraftScope) === undefined, "the explicit fresh review did not publish exactly one settled packet");
          const result = JSON.parse((await carol.pok("GET", `/snapshots/${enc(publishedByComposer[0].id)}`)).content);
          must(result.title === edited.title && result.entries[0].note === "This exact newer note needed a fresh review",
            "the recipient did not see the exact newly reviewed note");
          if (presenceTest) await readPresence(finalHost, PROJ, "clear");
          managedEvidence.renderedComposerRecoverAfterRestart = true;
        }
      }
    }
    return { revision: receipt.revision, writes: 2, privateDraftRestored: true, atomicHoldRecovered: true,
      unpostedCheckPreservedNewerDraft: true, connectedRollback, managedEvidence };
  });
} finally {
  for (const ws of sockets) ws.close();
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
