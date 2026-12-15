#!/usr/bin/env node
// Portal live refresh on every Portal screen (wave 2, Task 8), on the real binary.
//
//   node tools/e2e/portal-live.e2e.mjs [--binary target/debug/mini] [--pkg packages/.local/dev.mini.portal.minipkg] [--out DIR]
//
// A disposable Portal (loopback) with Alice, her org and two workspaces; `mini serve --dev` connected to her account
// with Portal installed; Chrome (playwright-core) opens Portal in the host's shell (session 1). Each screen case opens
// one screen, makes one change through Alice's Portal API token (session 2), and checks what session 1 shows:
//   live              the change appears within LIVE_MS with no page or frame navigation
//   after-navigation  the change is NOT shown within LIVE_MS (the Portal never sends this change to the host, see
//                     docs/release/open-items.md), and appears once the person navigates away and back
// Three more cases on the Shared screen: a hidden tab catches up when shown again, an offline page catches up when the
// network returns, and a change in another scope (a task) sends no snapshots GET.
// System Chrome is sent SIGTERM about 30 s after launch on this Mac (EVIDENCE.md SH-28), so each case gets its own
// Chrome. Exit code 0 when every check passed. Results: <out>/report.json.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LIVE_MS = 3000; // the brief's bound for a live change
const NAV_MS = 10000; // after a navigation, or after the tab or the network returns
const QUIET_MS = 2000; // no Portal GET for this long: the screen has settled

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const pkg = resolve(val("--pkg", join(root, "packages/.local/dev.mini.portal.minipkg")));
const out = resolve(val("--out", join(tmpdir(), `mini-portal-live-e2e/run-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PORTAL = "dev.mini.portal";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
const say = (m) => console.log(`[portal-live-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ? JSON.parse(redact(JSON.stringify(e.detail))) : null });
    say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`);
    return false;
  }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 150) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-portal-live-e2e-"));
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

async function startPortal() {
  const port = await freePort();
  const fp = { host: `127.0.0.1:${port}`, url: `http://127.0.0.1:${port}` };
  fp.p = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", fp.host], join(tmpRoot, "portal-home"), { MINI_PORTAL_RATE_LIMIT: "off" });
  await started(fp.p, "portal", /Mini portal running at/);
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(fp.p.log)?.[1];
  if (code) {
    secret(code);
    await pcall(fp, "POST", "/auth/register", null, { email: `op-${run}@portal-live-e2e.test`, name: "Operator", password: secret(randomBytes(12).toString("base64url")), setupCode: code });
  }
  return fp;
}
async function pcall(fp, method, path, token, body) {
  const r = await fetch(`${fp.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok) throw new Error(`portal ${method} ${path.split("?")[0]}: ${r.status} ${redact(text).slice(0, 300)}`);
  return json;
}

/** `mini serve --dev` connected to `who`'s account, in workspace `ws` of their org, with Portal installed. */
async function startHost(fp, who, ws) {
  const dir = join(tmpRoot, "host"), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini("host", ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await started(p, "host", /Mini host running/);
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`host ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
    return json;
  };
  const acct = await call("POST", "/api/v1/accounts", { portalUrl: fp.url, email: who.email, password: who.password, name: who.name });
  const wsId = `${acct.id}/${ws}`;
  await until("Alice's account online with workspace", async () => {
    const ctx = await call("GET", "/api/v1/contexts");
    const a = ctx.accounts.find((x) => x.id === acct.id);
    return a?.status === "online" && a.orgs.some((o) => o.id === who.org && o.workspaces.some((w) => w.id === wsId));
  }, 30000, 300);
  await call("PUT", "/api/v1/contexts/active", { account: acct.id, org: who.org, workspace: wsId });
  const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: pkg } });
  if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return { url, acct: acct.id };
}

async function openPortalHome(page, host) {
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
  if (await fav.count()) await fav.click({ timeout: 15000 });
  else { await page.getByRole("button", { name: /All apps/ }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Portal", exact: true }).first().click({ timeout: 15000 }); }
  const f = await until("the Portal frame", async () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes(`/apps/${PORTAL}/`)).at(-1), 30000, 100);
  const nav = f.getByRole("button", { name: "Home", exact: true }).first();
  for (let i = 0; (await nav.getAttribute("aria-current", { timeout: 30000 })) !== "page"; i++) {
    must(i < 5, "Portal's Home section did not open after 5 clicks");
    if (i) await sleep(300 * i);
    await nav.click({ timeout: 15000 }).catch(() => {});
    await sleep(300);
  }
  await f.getByText("Your work").first().waitFor({ timeout: 30000 });
  return f;
}

// ---- request log
/** Every GET the page and its frames send: { t, path } with the account id replaced by {account}. */
const gets = [];
const ids = []; // [value, placeholder]: the account, org and workspace ids, so paths read the same on every run
const norm = (u) => { const x = new URL(u); let p = x.pathname + x.search; for (const [v, name] of ids) p = p.split(encodeURIComponent(v)).join(name).split(v).join(name); return p; };
const isPortalApi = (p) => p.startsWith("/api/v1/portal/");
const between = (a, b) => gets.filter((g) => g.t >= a && g.t < b);
const tally = (list) => { const m = new Map(); for (const g of list) m.set(g.path, (m.get(g.path) ?? 0) + 1); return Object.fromEntries([...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))); };
/** Waits until no Portal API GET has been sent for QUIET_MS (gives up after 30 s). The shell's own polls do not count. */
const quiet = () => until(`${QUIET_MS} ms without a Portal GET`, async () => Date.now() - (gets.filter((g) => isPortalApi(g.path)).at(-1)?.t ?? 0) >= QUIET_MS, 30000, 100);

/** Opens a section from the Portal's nav (clicks until it is the current page). Admin and operator pages sit in the
 * folded "Admin" row, so that row is opened first when the page's button is not visible. */
async function go(f, section) {
  const nav = f.getByRole("button", { name: section, exact: true }).first();
  if (!(await nav.isVisible().catch(() => false))) {
    const admin = f.getByRole("button", { name: /^Admin\b/ }).first();
    if ((await admin.getAttribute("aria-expanded", { timeout: 30000 }).catch(() => null)) === "false") await admin.click({ timeout: 15000 });
    await nav.waitFor({ state: "visible", timeout: 15000 });
  }
  for (let i = 0; (await nav.getAttribute("aria-current", { timeout: 30000 })) !== "page"; i++) {
    must(i < 5, `Portal's ${section} section did not open after 5 clicks`);
    if (i) await sleep(300 * i);
    await nav.click({ timeout: 15000 }).catch(() => {});
    await sleep(300);
  }
}

/** Polls until the locator is visible or `ms` passes; the milliseconds it took, or null. */
async function shownWithin(loc, ms, from = Date.now()) {
  for (;;) {
    if (await loc.first().isVisible().catch(() => false)) return Date.now() - from;
    if (Date.now() - from >= ms) return null;
    await sleep(100);
  }
}

/** Fakes the page's visibility in every frame (the shell and Portal), as a hidden or shown tab does. */
async function setHidden(page, hidden) {
  for (const fr of page.frames()) {
    await fr.evaluate((h) => {
      for (const [k, v] of [["visibilityState", h ? "hidden" : "visible"], ["hidden", h]]) Object.defineProperty(document, k, { configurable: true, get: () => v });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event(h ? "blur" : "focus"));
    }, hidden).catch(() => {});
  }
}

async function main() {
  mkdirSync(out, { recursive: true });
  const ok = await check("preflight: binary, Portal package, Chrome", async () => {
    must(existsSync(binary), `no binary at ${binary} (cargo build -p mini)`);
    must(existsSync(pkg), `no Portal package at ${pkg} (node tools/pack-apps.mjs --apps portal)`);
    must(existsSync(CHROME), `Chrome not found at ${CHROME} (set CHROME=)`);
  });
  if (!ok) return {};
  const { chromium } = await import("playwright-core");

  let fp, alice, ws, ops, proj, host, browser, page, navs = [];
  const open = async () => {
    await browser?.close().catch(() => {});
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.on("request", (r) => { if (r.method() === "GET" && r.url().startsWith(host.url)) gets.push({ t: Date.now(), path: norm(r.url()) }); });
    page.on("framenavigated", (fr) => navs.push({ t: Date.now(), url: fr.url() }));
    const frame = await openPortalHome(page, host);
    await quiet();
    return frame;
  };
  if (!(await check("setup: a Portal, Alice with an org, two workspaces and a project, a host with Portal", async () => {
    fp = await startPortal();
    const email = `alice-${run}@portal-live-e2e.test`, password = secret(randomBytes(12).toString("base64url"));
    const reg = await pcall(fp, "POST", "/auth/register", null, { email, name: "Alice", password });
    alice = { email, password, name: "Alice", token: secret(reg.token), user: reg.user.id };
    alice.org = (await pcall(fp, "POST", "/orgs", alice.token, { name: `acme-${run}`, slug: `acme-${run}` })).org.id;
    ws = (await pcall(fp, "POST", `/orgs/${alice.org}/workspaces`, alice.token, { name: "Research" })).workspace.id;
    ops = (await pcall(fp, "POST", `/orgs/${alice.org}/workspaces`, alice.token, { name: "Ops" })).workspace.id;
    proj = (await pcall(fp, "POST", `/workspaces/${ws}/projects`, alice.token, { name: `Atlas ${run}` })).project.id;
    host = await startHost(fp, alice, ws);
    ids.push([host.acct, "{account}"], [alice.org, "{org}"], [ws, "{ws}"]);
  }))) return {};

  const A = (method, path, body) => pcall(fp, method, path, alice.token, body);
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const PROJ = `Atlas ${run}`;
  const openProject = async (f, tab) => {
    await go(f, "Projects");
    await f.getByText(PROJ, { exact: true }).first().click({ timeout: 15000 });
    await f.getByRole("tab", { name: tab }).first().click({ timeout: 15000 });
  };
  const away = async (f, back) => { await go(f, "Home"); await back(f); };
  let n = 0;
  const uniq = (what) => `${what} ${run}-${++n}`;

  /** Each case: { screen, scope, expect, open(f), change() -> text, shown(f, text) -> locator }. */
  const cases = [
    { screen: "Home", scope: "tasks", expect: "live", open: async () => {},
      change: async () => { const t = uniq("Live home task"); await A("POST", `/workspaces/${ws}/tasks`, { title: t, assignee: `user:${alice.user}` }); return t; },
      shown: (f, t) => f.getByText(t) },
    { screen: "Projects (cards)", scope: "tasks", expect: "live", open: (f) => go(f, "Projects"),
      change: async () => { await A("POST", `/projects/${proj}/tasks`, { title: uniq("Live card task"), assignee: `user:${alice.user}` }); return "1 yours"; },
      shown: (f, t) => f.getByLabel(PROJ, { exact: true }).getByText(t, { exact: true }) },
    { screen: "Projects (roadmap)", scope: "tasks", expect: "live", open: async (f) => { await go(f, "Projects"); await f.getByRole("tab", { name: "Roadmap", exact: true }).click({ timeout: 15000 }); },
      change: async () => { const t = uniq("Live roadmap milestone"); await A("POST", `/projects/${proj}/milestones`, { title: t, dueDate: day(10) }); return t; },
      shown: (f, t) => f.locator(`[aria-label*="milestone ${t},"]`) },
    { screen: "Project sheet: Milestones", scope: "tasks", expect: "live", open: (f) => openProject(f, /^Milestones/),
      change: async () => { const t = uniq("Live milestone"); await A("POST", `/projects/${proj}/milestones`, { title: t, dueDate: day(20) }); return t; },
      shown: (f, t) => f.getByText(t) },
    { screen: "Project sheet: Check-ins", scope: "tasks", expect: "live", open: (f) => openProject(f, "Check-ins"),
      change: async () => { const t = uniq("Live check-in"); await A("POST", `/projects/${proj}/updates`, { health: "on_track", title: t, body: "On track." }); return t; },
      shown: (f, t) => f.getByText(t) },
    // The project home lists pinned snapshots only, so the change is a project report that is then pinned.
    { screen: "Project sheet: Home", scope: "snapshots", expect: "live", open: (f) => openProject(f, "Home"),
      change: async () => {
        const t = uniq("Live project report");
        const snap = (await A("POST", `/orgs/${alice.org}/snapshots`, { title: t, kind: "report", content: "numbers", visibility: "org", projectId: proj })).snapshot;
        await A("POST", `/orgs/${alice.org}/snapshots/${snap.id}/pin`, { pinned: true });
        return t;
      },
      shown: (f, t) => f.getByText(t) },
    { screen: "Shared", scope: "snapshots", expect: "live", open: (f) => go(f, "Library"),
      change: async () => { const t = uniq("Live shared report"); await A("POST", `/orgs/${alice.org}/snapshots`, { title: t, kind: "report", content: "numbers", visibility: "org" }); return t; },
      shown: (f, t) => f.getByText(t) },
    // A join is an `invite.accept` event for every member of the org (crates/mini-portal/src/events.rs, ruling 20), which
    // the host maps to `members`: People shows the new member live.
    { screen: "People", scope: "members", expect: "live", open: (f) => go(f, "People"),
      change: async () => {
        const name = uniq("Bob").replace(" ", "-"), email = `${name.toLowerCase()}@portal-live-e2e.test`;
        const bob = await pcall(fp, "POST", "/auth/register", null, { email, name, password: secret(randomBytes(12).toString("base64url")) });
        const invite = secret((await A("POST", `/orgs/${alice.org}/invites`, { email, role: "member", workspaceIds: [ws] })).token);
        await pcall(fp, "POST", "/invites/accept", secret(bob.token), { token: invite });
        return name;
      },
      shown: (f, t) => f.getByText(t) },
    // A registered decision is an event for the readers of the requesting and deciding workspaces (events.rs, ruling 20),
    // which the host maps to `tasks`: the list on Approvals shows it live.
    { screen: "Approvals (blocked decisions)", scope: "tasks", expect: "live", open: (f) => go(f, "Approvals"),
      change: async () => {
        const wo = `wo-${run}-${++n}`, ref = `dec-${run}-${n}`;
        await A("PUT", `/orgs/${alice.org}/work-orders/${wo}/escalation-owners`, { requesterWorkspaceId: ws, deciderWorkspaceId: ops, primaryUserId: alice.user });
        await A("POST", `/orgs/${alice.org}/work-orders/${wo}/decisions`, { decisionRef: ref, kind: "approval", deadlineAt: Date.now() + 3600000 });
        return ref;
      },
      shown: (f, t) => f.getByText(t, { exact: true }) },
  ];
  const results = [];

  for (const c of cases) {
    await check(`${c.screen}: a ${c.scope} change ${c.expect === "live" ? `shows within ${LIVE_MS} ms without a reload` : `is not shown within ${LIVE_MS} ms and shows after a navigation`}`, async () => {
      const f = await open();
      await c.open(f);
      await quiet();
      navs = [];
      const t0 = Date.now();
      const text = await c.change();
      const live = await shownWithin(c.shown(f, text), LIVE_MS, t0);
      const reloads = navs.filter((x) => x.t >= t0).length;
      const r = { screen: c.screen, scope: c.scope, expect: c.expect, liveMs: live, framesNavigated: reloads };
      if (c.expect === "live") {
        must(live !== null, `${c.screen}: the change was not shown within ${LIVE_MS} ms`);
        must(reloads === 0, `${c.screen}: ${reloads} frame navigation(s) during the change`);
      } else {
        must(live === null, `${c.screen}: the change was shown live after ${live} ms; the case should now say "live"`);
        const t1 = Date.now();
        await away(f, c.open);
        r.afterNavigationMs = await shownWithin(c.shown(f, text), NAV_MS, t1);
        must(r.afterNavigationMs !== null, `${c.screen}: the change was not shown ${NAV_MS} ms after navigating away and back`);
      }
      results.push(r);
      return r;
    });
  }

  // ---- the four pieces the screens above do not cover: the mentions inbox and the blocked-decision list (both on Home
  // and Approvals), the session's own reloads (sidebar badges) and the island text in the shell's top bar.
  const extra = {};
  /** Watches `loc` for LIVE_MS with no change made (is it already shown?), then makes `trigger` and times it. */
  const afterTrigger = async (loc, trigger) => {
    const before = await shownWithin(loc, LIVE_MS);
    navs = [];
    const t0 = Date.now();
    await trigger();
    return { shownBeforeTrigger: before !== null, liveMs: await shownWithin(loc, LIVE_MS, t0), framesNavigated: navs.filter((x) => x.t >= t0).length };
  };
  const agentRequest = () => A("POST", `/orgs/${alice.org}/agent-requests`, { summary: uniq("Live agent request") });

  // Mentions inbox (sections/CollaborationInbox.tsx, on Home): Bob assigns Alice a task; the inbox row reads
  // "Bob … assigned you <title>". `task.assigned` reaches the host as `tasks`, which the inbox declares.
  await check(`Home, mentions inbox: a task another member assigns to Alice shows within ${LIVE_MS} ms without a reload`, async () => {
    const name = uniq("Bob").replace(" ", "-"), email = `${name.toLowerCase()}@portal-live-e2e.test`;
    const bob = await pcall(fp, "POST", "/auth/register", null, { email, name, password: secret(randomBytes(12).toString("base64url")) });
    const invite = secret((await A("POST", `/orgs/${alice.org}/invites`, { email, role: "member", workspaceIds: [ws] })).token);
    await pcall(fp, "POST", "/invites/accept", secret(bob.token), { token: invite });
    const f = await open();
    await quiet();
    navs = [];
    const t0 = Date.now();
    const title = uniq("Inbox task");
    await pcall(fp, "POST", `/workspaces/${ws}/tasks`, bob.token, { title, assignee: `user:${alice.user}` });
    const row = f.locator(".portal-row", { hasText: title }).filter({ hasText: "assigned you" });
    const live = await shownWithin(row, LIVE_MS, t0);
    extra.inbox = { liveMs: live, framesNavigated: navs.filter((x) => x.t >= t0).length };
    must(live !== null, `the inbox row for "${title}" was not shown within ${LIVE_MS} ms`);
    must(extra.inbox.framesNavigated === 0, `${extra.inbox.framesNavigated} frame navigation(s) during the change`);
    return extra.inbox;
  });

  // Blocked decisions (sections/BlockedEscalation.tsx, on Approvals and on Home): registering a decision is itself an
  // event for the readers of both workspaces (ruling 20), mapped to `tasks`, which the list declares. Nothing else
  // changes in the org: the decision must arrive on its own event, not on a task change.
  await check(`Approvals, blocked decisions: a decision shows within ${LIVE_MS} ms of being registered, with no other change`, async () => {
    const f = await open();
    await go(f, "Approvals");
    await quiet();
    const wo = `wo-${run}-${++n}`, ref = `dec-${run}-${n}`;
    await A("PUT", `/orgs/${alice.org}/work-orders/${wo}/escalation-owners`, { requesterWorkspaceId: ws, deciderWorkspaceId: ops, primaryUserId: alice.user });
    extra.blockedDecisions = await afterTrigger(f.getByText(ref, { exact: true }), () =>
      A("POST", `/orgs/${alice.org}/work-orders/${wo}/decisions`, { decisionRef: ref, kind: "approval", deadlineAt: Date.now() + 3600000 }));
    must(!extra.blockedDecisions.shownBeforeTrigger, `the decision was shown before it was registered`);
    must(extra.blockedDecisions.liveMs !== null, `the decision was not shown within ${LIVE_MS} ms of being registered`);
    must(extra.blockedDecisions.framesNavigated === 0, `${extra.blockedDecisions.framesNavigated} frame navigation(s) during the change`);
    return extra.blockedDecisions;
  });

  // Session reloads (session.tsx useBoot): on a `members` flush the session reloads the org, people and badges. The
  // sidebar's Approvals badge counts pending agent requests, and `agent_request.*` maps to `members`
  // (crates/mini-host/src/portal.rs effects_of): the request itself moves the badge, before the 60 s badge timer.
  await check(`session: a new agent request shows in the sidebar's Approvals badge within ${LIVE_MS} ms, with no other change`, async () => {
    const f = await open();
    await quiet();
    extra.session = await afterTrigger(f.getByRole("button", { name: /^Approvals\s*1$/ }), agentRequest);
    must(!extra.session.shownBeforeTrigger, `the Approvals badge read 1 before the request was made`);
    must(extra.session.liveMs !== null, `the Approvals badge did not read 1 within ${LIVE_MS} ms of the request`);
    must(extra.session.framesNavigated === 0, `${extra.session.framesNavigated} frame navigation(s) during the change`);
    return extra.session;
  });

  // The island in the shell's top bar: Portal sets its text with mini.ui.island from the same session reload. (Portal's
  // own `island` view, src/Island.tsx, is never mounted by the shell: see docs/release/open-items.md.)
  await check(`island: the shell's top-bar island shows the new approval count within ${LIVE_MS} ms, with no other change`, async () => {
    await open();
    await quiet();
    const island = page.locator("button.island", { hasText: /2 approvals/ }).or(page.locator('button.island[aria-label*="2 approvals"]'));
    extra.island = await afterTrigger(island, agentRequest);
    must(!extra.island.shownBeforeTrigger, `the island read "2 approvals" before the second request was made`);
    must(extra.island.liveMs !== null, `the island did not read "2 approvals" within ${LIVE_MS} ms of the request`);
    must(extra.island.framesNavigated === 0, `${extra.island.framesNavigated} frame navigation(s) during the change`);
    return extra.island;
  });

  const report = (t) => A("POST", `/orgs/${alice.org}/snapshots`, { title: t, kind: "report", content: "numbers", visibility: "org" });
  await check(`Shared, hidden tab: a change made while hidden shows within ${NAV_MS} ms of the tab showing again`, async () => {
    const f = await open();
    await go(f, "Library");
    await quiet();
    await setHidden(page, true);
    const t = uniq("Hidden report");
    await report(t);
    await sleep(LIVE_MS);
    const whileHidden = await f.getByText(t).first().isVisible().catch(() => false);
    const t1 = Date.now();
    await setHidden(page, false);
    const ms = await shownWithin(f.getByText(t), NAV_MS, t1);
    must(ms !== null, `not shown ${NAV_MS} ms after the tab was shown again`);
    must(navs.filter((x) => x.t >= t1 - LIVE_MS).length === 0, "the page navigated");
    return { shownWhileHidden: whileHidden, catchUpMs: ms };
  });
  await check(`Shared, offline: a change made while offline shows within ${NAV_MS} ms of the network returning`, async () => {
    const f = await open();
    await go(f, "Library");
    await quiet();
    await page.context().setOffline(true);
    const t = uniq("Offline report");
    await report(t);
    await sleep(LIVE_MS);
    const whileOffline = await f.getByText(t).first().isVisible().catch(() => false);
    const t1 = Date.now();
    await page.context().setOffline(false);
    const ms = await shownWithin(f.getByText(t), NAV_MS, t1);
    must(ms !== null, `not shown ${NAV_MS} ms after the network returned`);
    return { shownWhileOffline: whileOffline, resyncMs: ms };
  });
  await check(`Shared, another scope: a task change sends no snapshots GET within ${LIVE_MS} ms`, async () => {
    const f = await open();
    await go(f, "Library");
    await quiet();
    const t0 = Date.now();
    await A("POST", `/workspaces/${ws}/tasks`, { title: uniq("Other scope task"), assignee: `user:${alice.user}` });
    await sleep(LIVE_MS);
    const portal = between(t0, Date.now()).filter((g) => isPortalApi(g.path));
    const snaps = portal.filter((g) => g.path.includes("/snapshots"));
    must(snaps.length === 0, `snapshots fetched after a task change: ${snaps.map((g) => g.path).join(", ")}`);
    must(await f.getByRole("button", { name: "Library", exact: true }).first().isVisible(), "the Shared screen is gone");
    return { portalGets: tally(portal) };
  });
  return { browser, results, extra };
}

let result = {};
try { result = (await main()) ?? {}; } catch (e) { checks.push({ name: "harness", status: "fail", message: redact(e.stack ?? String(e)) }); say(`FAIL harness: ${redact(e.message)}`); }
finally {
  await result.browser?.close().catch(() => {});
  await stopAll();
  const failed = checks.filter((c) => c.status !== "ok");
  writeFileSync(join(out, "report.json"), JSON.stringify({ liveMs: LIVE_MS, navMs: NAV_MS, results: result.results ?? [], extra: result.extra ?? {}, checks }, null, 2));
  if (failed.length) for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
  say(`${checks.length - failed.length}/${checks.length} checks ok; report in ${out}`);
  rmSync(tmpRoot, { recursive: true, force: true });
  process.exitCode = failed.length ? 1 : 0;
}
