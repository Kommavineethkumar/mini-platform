// Partner review across two real Portals (Prompt 40, docs/design/partner-review.md), driven through Portal's UI.
//
//   node tools/e2e/partner-review.e2e.mjs [--binary target/debug/mini] [--pkg packages/.local/dev.mini.portal.minipkg] [--out dir]
//
// Two disposable Portals on this machine with --federation --federation-insecure-local (loopback only, no real network
// targets), each with one disposable person and their own org, and one `mini serve --dev` host per person with Portal
// installed. Chrome (playwright-core) drives each person's Portal:
//   Alice (portal A, org acme) turns the pilot on, opens a project snapshot, previews the share to Bob and sends it;
//   Bob (portal B, org beta) opens the reference from the direct message, reads the snapshot read-only and answers with
//   his review from the composer; Alice's team sees the sharing record (opened once), revokes, and Bob's next open is
//   refused. Along the way: Bob never sees Alice's other workspace, a made-up reference is refused, and Bob has no
//   account, org or workspace on portal A.
// Credentials are generated per run and redacted from every printed line. Exit code 0 = all ok.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const pkg = resolve(val("--pkg", join(root, "packages/.local/dev.mini.portal.minipkg")));
const out = resolve(val("--out", join(tmpdir(), `mini-partner-review-e2e/run-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PORTAL = "dev.mini.portal";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
const say = (m) => console.log(`[partner-review-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// ---- secrets never reach the output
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
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); return true; }
  catch (e) {
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ? JSON.parse(redact(e.detail)) : null });
    say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`);
    return false;
  }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 150) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-partner-review-e2e-"));
function spawnMini(label, args, home, env = {}) {
  mkdirSync(home, { recursive: true });
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const started = (p, what, re) => until(what, async () => { if (p.proc.exitCode !== null) throw Object.assign(new Error(`${what}: exited early\n${redact(p.log).slice(-1500)}`), { fatal: true }); return re.test(p.log); }, 60000);
async function stopAll() {
  await Promise.all(procs.map((p) => new Promise((r) => { if (p.proc.exitCode !== null || p.proc.signalCode) return r(); p.proc.once("exit", r); p.proc.kill("SIGTERM"); setTimeout(r, 4000); })));
}

/** A disposable Portal with federation on loopback; its operator registers with the printed setup code. */
async function startPortal(label) {
  const port = await freePort();
  const fp = { label, host: `127.0.0.1:${port}`, url: `http://127.0.0.1:${port}` };
  fp.p = spawnMini(`portal-${label}`, ["portal", "--data", join(tmpRoot, `portal-${label}-data`), "--listen", fp.host, "--federation", "--federation-insecure-local"],
    join(tmpRoot, `portal-${label}-home`), { MINI_PORTAL_FEDERATION_RETRY_MS: "500", MINI_PORTAL_RATE_LIMIT: "off" });
  await started(fp.p, `portal ${label}`, /Mini portal running at/);
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(fp.p.log)?.[1];
  if (code) {
    secret(code);
    await pcall(fp, "POST", "/auth/register", null, { email: `op-${label}-${run}@partner-e2e.test`, name: "Operator", password: secret(randomBytes(12).toString("base64url")), setupCode: code });
  }
  return fp;
}
async function pcall(fp, method, path, token, body, allow = []) {
  const r = await fetch(`${fp.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok && !allow.includes(r.status)) throw new Error(`portal ${fp.label} ${method} ${path.split("?")[0]}: ${r.status} ${redact(text).slice(0, 300)}`);
  return { status: r.status, json };
}
/** A disposable person on `fp` with their own org, a workspace and the org's federation policy allowing `allow`. */
async function person(fp, key, allow) {
  const email = `${key}-${run}@partner-e2e.test`, password = secret(randomBytes(12).toString("base64url"));
  const reg = (await pcall(fp, "POST", "/auth/register", null, { email, name: key[0].toUpperCase() + key.slice(1), password })).json;
  const token = secret(reg.token);
  const slug = `${key === "alice" ? "acme" : "beta"}-${run}`;
  const org = (await pcall(fp, "POST", "/orgs", token, { name: slug, slug })).json.org.id;
  await pcall(fp, "PUT", `/orgs/${org}/federation`, token, { enabled: true, allow, deny: [] });
  return { key, name: reg.user.name ?? key, email, password, token, user: reg.user.id, org, slug, fp };
}

/** `mini serve --dev` connected to `who`'s account, in workspace `ws` of their org, with Portal installed. */
async function startHost(who, ws) {
  const dir = join(tmpRoot, `host-${who.key}`), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini(`host-${who.key}`, ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await started(p, `host ${who.key}`, /Mini host running/);
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`host ${who.key} ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
    return json;
  };
  const acct = await call("POST", "/api/v1/accounts", { portalUrl: who.fp.url, email: who.email, password: who.password, name: who.name });
  const wsId = `${acct.id}/${ws}`;
  await until(`${who.key}'s account online with workspace`, async () => {
    const ctx = await call("GET", "/api/v1/contexts");
    const a = ctx.accounts.find((x) => x.id === acct.id);
    return a?.status === "online" && a.orgs.some((o) => o.id === who.org && o.workspaces.some((w) => w.id === wsId));
  }, 30000, 300);
  await call("PUT", "/api/v1/contexts/active", { account: acct.id, org: who.org, workspace: wsId });
  const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: pkg } });
  if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return { url, call, acct: acct.id, p };
}

/** Open Portal in the host's shell and go to a section by its nav label; returns the Portal frame. */
async function openPortal(page, host, section) {
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
  if (await fav.count()) await fav.click({ timeout: 15000 });
  else { await page.getByRole("button", { name: /All apps/ }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Portal", exact: true }).first().click({ timeout: 15000 }); }
  const f = await until("the Portal frame", async () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes(`/apps/${PORTAL}/`)).at(-1), 30000, 100);
  await go(f, section);
  return f;
}
/** Click a nav entry until it says it is the current page (a click made while the pane settles can be lost). */
async function go(f, section) {
  // What waits is counted beside the name ("Messages1").
  const nav = f.getByRole("button", { name: new RegExp(`^${section}\\s*\\d*$`) }).first();
  for (let i = 0; (await nav.getAttribute("aria-current", { timeout: 30000 })) !== "page"; i++) {
    must(i < 5, `Portal's ${section} section did not open after 5 clicks`);
    if (i) await sleep(300 * i);
    await nav.click({ timeout: 15000 }).catch(() => {});
    await sleep(300);
  }
}

async function main() {
  mkdirSync(out, { recursive: true });
  const ok = await check("preflight: binary, Portal package, Chrome", async () => {
    must(existsSync(binary), `no binary at ${binary} (cargo build -p mini)`);
    must(existsSync(pkg), `no Portal package at ${pkg} (node tools/pack-apps.mjs --apps portal)`);
    must(existsSync(CHROME), `Chrome not found at ${CHROME} (set CHROME=)`);
  });
  if (!ok) return;
  const { chromium } = await import("playwright-core");
  const shots = [];
  const shot = async (page, name) => { await sleep(500); await page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" }); shots.push(`${name}.png`); };

  let A, B, alice, bob, hostA, hostB, project, snapshot, browser, pa, pb, fa, fb, share, reference;
  const title = `Launch review ${run}`, body = `Launch plan for review ${run}: section 2 needs the Q3 numbers.`;
  const PRIVATE = `Budget 2027 ${run}`, PRIVATE_BODY = `salary bands ${run}`;

  if (!(await check("setup: two Portals with federation, Alice and Bob in their own orgs, a host each with Portal", async () => {
    A = await startPortal("A"); B = await startPortal("B");
    alice = await person(A, "alice", [B.host]);
    bob = await person(B, "bob", [`${A.host}/acme-${run}`]);
    const ws = (await pcall(A, "POST", `/orgs/${alice.org}/workspaces`, alice.token, { name: "Research" })).json.workspace.id;
    project = (await pcall(A, "POST", `/workspaces/${ws}/projects`, alice.token, { name: "Launch" })).json.project.id;
    snapshot = (await pcall(A, "POST", `/orgs/${alice.org}/snapshots`, alice.token, { title, kind: "report", content: body, projectId: project })).json.snapshot.id;
    // Alice's broader workspace: another workspace, project and snapshot that never leave portal A.
    const fin = (await pcall(A, "POST", `/orgs/${alice.org}/workspaces`, alice.token, { name: "Finance" })).json.workspace.id;
    const budget = (await pcall(A, "POST", `/workspaces/${fin}/projects`, alice.token, { name: "Budget" })).json.project.id;
    await pcall(A, "POST", `/orgs/${alice.org}/snapshots`, alice.token, { title: PRIVATE, kind: "report", content: PRIVATE_BODY, projectId: budget });
    const wsB = (await pcall(B, "POST", `/orgs/${bob.org}/workspaces`, bob.token, { name: "Reviews" })).json.workspace.id;
    hostA = await startHost(alice, ws);
    hostB = await startHost(bob, wsB);
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    pa = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    pb = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    return { portalA: A.host, portalB: B.host };
  }))) return { browser, shots };

  const bobAddress = `user:${bob.user}@${B.host}`;

  if (!(await check("Alice turns the pilot on in Portal (Library → Shared → Partner review)", async () => {
    fa = await openPortal(pa, hostA, "Library");
    await fa.getByRole("tab", { name: "Partner review" }).click();
    const sw = fa.getByRole("switch", { name: "Partner review for this organisation" });
    await sw.waitFor({ timeout: 15000 });
    const pilotOn = async () => (await pcall(A, "GET", `/orgs/${alice.org}/partner-shares`, alice.token)).json.pilot.enabled;
    must(await pilotOn() === false, "a fresh organisation must start with partner review off");
    await sw.click();
    const confirm = fa.getByRole("dialog", { name: "Turn on partner review for this organisation?" });
    await confirm.waitFor({ timeout: 10000 });
    must(await pilotOn() === false, "opening a confirmation must not enable partner review");
    await confirm.getByRole("button", { name: "Turn on", exact: true }).click();
    await until("pilot on in the API", pilotOn, 10000);
    await shot(pa, "1-origin-pilot-on");
  }))) return { browser, shots };

  if (!(await check("Alice previews the recipient and exactly what leaves, then shares read-only", async () => {
    await fa.getByRole("tab", { name: "Shared snapshots" }).click();
    await fa.getByRole("button", { name: new RegExp(`^${title}`) }).first().click({ timeout: 15000 });
    // Sending it to a teammate is the main button here, so a partner is under More.
    await fa.getByRole("button", { name: `More for ${title}` }).click({ timeout: 15000 });
    await fa.getByRole("menuitem", { name: "Share with a partner" }).click();
    const dlg = fa.getByRole("dialog", { name: "Share with a partner" });
    await dlg.getByRole("textbox", { name: "Partner" }).fill(bobAddress);
    await dlg.getByRole("textbox", { name: "Note" }).fill("Please check section 2");
    await dlg.getByRole("button", { name: "Preview", exact: true }).click();
    const what = dlg.getByRole("region", { name: "What will leave" }).or(dlg.locator('[aria-label="What will leave"]'));
    await what.first().waitFor({ timeout: 15000 });
    const text = await what.first().innerText();
    must(text.includes(bobAddress) && text.includes(B.host), "the preview does not name the approved recipient and their portal", { text });
    must(/Leaves now/.test(text) && /mini-share:/.test(text) && text.includes("Please check section 2"), "the preview does not show the message that leaves now", { text });
    must(/Leaves on each open/.test(text) && text.includes(title), "the preview does not show what leaves on each open", { text });
    must(/Stays here/.test(text) && !text.includes(PRIVATE) && !text.includes(body), "the preview should list what stays and not put the content in the message", { text });
    must(/cannot be recalled/i.test(text), "the preview does not explain what cannot be recalled", { text });
    await shot(pa, "2-origin-preview");
    await dlg.getByRole("button", { name: "Share", exact: true }).click();
    await fa.getByRole("button", { name: "Share read-only" }).click({ timeout: 10000 });
    share = await until("the share on the record", async () => (await pcall(A, "GET", `/orgs/${alice.org}/partner-shares`, alice.token)).json.shares.find((s) => s.snapshotId === snapshot), 10000);
    must(share.recipient === bobAddress && share.state === "live", "the record does not hold the live share to Bob", share);
    await fa.getByRole("dialog", { name: title }).getByRole("button", { name: "Close", exact: true }).click(); // the snapshot's own sheet is still open
    return { share: share.id };
  }))) return { browser, shots };

  if (!(await check("the reference reaches Bob's portal as a direct message, delivered once", async () => {
    const rec = await until("delivered", async () => { const s = (await pcall(A, "GET", `/orgs/${alice.org}/partner-shares`, alice.token)).json.shares.find((x) => x.id === share.id); return s.delivery.state === "delivered" && s; }, 20000, 300);
    const convs = (await pcall(B, "GET", `/orgs/${bob.org}/conversations?kind=dm`, bob.token)).json.conversations;
    must(convs.length === 1, "Bob should have exactly one direct message", convs.length);
    const msgs = (await pcall(B, "GET", `/orgs/${bob.org}/conversations/${convs[0].id}/messages`, bob.token)).json.messages;
    must(msgs.length === 1, "the reference should arrive once", msgs.length);
    reference = /mini-share:\S+/.exec(msgs[0].body)?.[0];
    must(reference && reference.includes(share.id) && !msgs[0].body.includes(body), "the message should carry the reference and not the content", { body: msgs[0].body });
    return { delivery: rec.delivery.state };
  }))) return { browser, shots };

  if (!(await check("Bob opens the share from the message in his Portal: read-only, nothing else of Alice's", async () => {
    fb = await openPortal(pb, hostB, "Messages");
    await fb.getByRole("button", { name: /^Direct message/ }).first().click({ timeout: 20000 });
    await fb.getByRole("button", { name: "Open shared artifact (read-only)" }).click({ timeout: 20000 });
    await fb.getByText(body).waitFor({ timeout: 20000 });
    const view = await fb.locator("main").or(fb.locator("body")).first().innerText();
    must(view.includes(title) && /Read-only and shared with you alone/.test(view), "Bob's view is not the read-only share", { view: view.slice(0, 800) });
    must(/cannot recall|cannot be recalled|theirs to keep|is yours to keep/i.test(view), "Bob's view does not show the cannot-be-recalled text", { view: view.slice(0, 800) });
    for (const leak of [PRIVATE, PRIVATE_BODY, "Finance", "Budget"]) must(!view.includes(leak), `Bob's view shows "${leak}" from Alice's wider workspace`);
    await shot(pb, "3-recipient-open");
    const rec = (await pcall(A, "GET", `/orgs/${alice.org}/partner-shares`, alice.token)).json.shares.find((x) => x.id === share.id);
    must(rec.openCount === 1 && rec.lastOpenedAt, "the origin should count the open", rec);
  }))) return { browser, shots };

  await check("Bob has no way into Alice's org: no account on portal A, nothing of acme on portal B or his host", async () => {
    const r1 = await pcall(A, "GET", `/orgs/${alice.org}/workspaces`, bob.token, null, [401, 403, 404]);
    must(r1.status === 401, "portal A should not accept Bob's portal B session", r1.status);
    const r2 = await pcall(A, "GET", `/orgs/${alice.org}/snapshots`, bob.token, null, [401, 403, 404]);
    must(r2.status === 401, "Alice's snapshot list should be closed to Bob", r2.status);
    const orgs = (await pcall(B, "GET", "/me", bob.token)).json;
    must(!JSON.stringify(orgs).includes(alice.org), "Bob's portal B session should know nothing of Alice's org", orgs);
    const ctx = await hostB.call("GET", "/api/v1/contexts");
    const all = JSON.stringify(ctx);
    must(!all.includes(alice.org) && !all.includes("Research") && !all.includes("Finance"), "Bob's host should hold none of Alice's orgs or workspaces");
    // A made-up reference to Alice's portal is refused like an unknown one.
    await fb.getByRole("textbox", { name: "Share reference" }).fill(`mini-share:${A.host}/psh_doesnotexist${run}`);
    await fb.getByRole("button", { name: /^Open/ }).first().click();
    await fb.getByText(/not available to you/).waitFor({ timeout: 15000 });
    await shot(pb, "4-recipient-made-up-reference");
  });

  await check("Bob completes his review: answers in the direct message from the composer, Alice receives it", async () => {
    await go(fb, "Messages");
    await fb.getByRole("button", { name: /^Direct message/ }).first().click({ timeout: 20000 });
    const review = `Reviewed ${run}: section 2 numbers look right, the timeline in section 3 needs a date.`;
    const box = fb.getByRole("combobox", { name: "Message" });
    await box.fill(review);
    await box.press("Enter");
    await shot(pb, "5-recipient-review-sent");
    const got = await until("Bob's review on portal A", async () => {
      const convs = (await pcall(A, "GET", `/orgs/${alice.org}/conversations?kind=dm`, alice.token)).json.conversations;
      for (const c of convs) {
        const msgs = (await pcall(A, "GET", `/orgs/${alice.org}/conversations/${c.id}/messages`, alice.token)).json.messages;
        const m = msgs.find((x) => x.body === review);
        if (m) return m;
      }
      return null;
    }, 30000, 500);
    must(got.from === bobAddress, "the review should come from Bob's address", got.from);
  });

  await check("the origin team sees the sharing record and revokes; Bob's next open is refused", async () => {
    await go(fa, "Library");
    await fa.getByRole("tab", { name: "Partner review" }).click();
    const list = fa.getByRole("list", { name: "Partner shares" });
    const row = list.getByRole("listitem").filter({ hasText: title });
    await row.waitFor({ timeout: 15000 });
    const text = await row.innerText();
    must(text.includes(bobAddress) && /opened once/.test(text), "the record row should show the recipient and one open", { text });
    must(await fa.getByText(/cannot be recalled/i).count(), "the record should explain what cannot be recalled");
    await shot(pa, "6-origin-record");
    await row.getByRole("button", { name: "Revoke" }).click();
    await fa.getByRole("dialog").getByRole("button", { name: "Revoke" }).click({ timeout: 10000 });
    await row.getByText("Revoked", { exact: true }).waitFor({ timeout: 15000 });
    await shot(pa, "7-origin-revoked");
    await go(fb, "Library");
    await fb.getByRole("tab", { name: "Partner review" }).click();
    await fb.getByRole("textbox", { name: "Share reference" }).fill(reference);
    await fb.getByRole("button", { name: /^Open/ }).first().click();
    await fb.getByText(/stopped access to this share/).waitFor({ timeout: 15000 });
    must(!(await fb.getByText(body).count()), "the revoked content should not be shown");
    await shot(pb, "8-recipient-after-revoke");
    const rec = (await pcall(A, "GET", `/orgs/${alice.org}/partner-shares`, alice.token)).json.shares.find((x) => x.id === share.id);
    must(rec.state === "revoked" && rec.openCount === 1 && rec.revokedBy, "the record should show the revoke and still one open", rec);
    const audit = (await pcall(A, "GET", `/orgs/${alice.org}/audit?action=partner_share&limit=50`, alice.token)).json;
    const actions = (audit.entries ?? audit.events ?? audit.audit ?? []).map((e) => e.action);
    for (const want of ["partner_share.pilot", "partner_share.create", "partner_share.open", "partner_share.revoke", "partner_share.open_refused"]) must(actions.includes(want), `audit is missing ${want}`, { actions });
    return { actions };
  });

  // Task 11c: the Portal's live refresh once threw "Illegal invocation" in browsers (live.ts called setTimeout as a
  // method), so no open screen updated on a server change until a reload. Node unit tests could not see that.
  await check("a server-side change appears on Alice's open Portal Home without a reload, and no 'Illegal invocation' console error", async () => {
    const illegal = [];
    const onConsole = (m) => { if (/Illegal invocation/.test(m.text())) illegal.push(m.text().slice(0, 300)); };
    pa.on("console", onConsole);
    try {
      await go(fa, "Home");
      await fa.getByText("Your work").first().waitFor({ timeout: 30000 });
      const wsId = (await pcall(A, "GET", `/orgs/${alice.org}/workspaces`, alice.token)).json.workspaces[0].id;
      const live = `Live task ${run}`;
      await sleep(1500); // let Home's first loads settle, so only a live refresh can bring the task in
      must(!(await fa.getByText(live).count()), "the task should not be on screen before it exists");
      await pcall(A, "POST", `/workspaces/${wsId}/tasks`, alice.token, { title: live, assignee: `user:${alice.user}` });
      await fa.getByText(live).first().waitFor({ timeout: 15000 }).catch(() => {});
      must(await fa.getByText(live).count(), "the new task should appear on the open Home screen without a reload (live refresh)", { illegal });
      must(!illegal.length, "the Portal should log no 'Illegal invocation' console error", illegal);
    } finally { pa.off("console", onConsole); }
  });

  return { browser, shots };
}

let result = {};
try { result = (await main()) ?? {}; }
catch (e) { checks.push({ name: "harness", status: "fail", message: redact(e.stack ?? String(e)) }); say(`FAIL harness: ${redact(e.message)}`); }
finally {
  await result.browser?.close().catch(() => {});
  await stopAll();
  const failed = checks.filter((c) => c.status !== "ok");
  writeFileSync(join(out, "report.json"), JSON.stringify({ run, checks, screenshots: result.shots ?? [] }, null, 2));
  if (failed.length) for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
  say(`${checks.length - failed.length}/${checks.length} checks ok; report in ${out}`);
  rmSync(tmpRoot, { recursive: true, force: true });
  process.exitCode = failed.length ? 1 : 0;
}
