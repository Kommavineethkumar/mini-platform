#!/usr/bin/env node
// What a big team costs, on the real host, Portal and shell: Asha's Mini in a workspace with many people online, a long Board, full
// lists of shared items, an inbox of 100, and an app made in Builder with thousands of records. Set-up and how to read it: README.md.
//
//   pnpm build && cargo build --release -p mini --no-default-features
//   CHROME=… MINI_E2E_BINARY=$PWD/target/release/mini node tools/performance/big-team.mjs --out /tmp/big-team.json
//
//   --people 50 --tasks 1500 --items 300 --records 5000   how big the team is
//   --only home,idle,board,inbox,made,memory              which parts to measure (all when left out)
//   --rounds 3                                            how often each opening is measured; the middle one counts
//   --check                                               a small team, in about a minute: fails when a screen asks for more, or draws
//                                                         more, than big-team.limits.json allows. It never looks at a time.
//
// Times are this computer's, so compare two builds on one computer, in turn. Requests, bytes and elements are the same everywhere.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import { loadTs } from "../team-window.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const { values: o } = parseArgs({ options: { people: { type: "string", default: "50" }, tasks: { type: "string", default: "1500" }, items: { type: "string", default: "300" }, records: { type: "string", default: "5000" }, only: { type: "string", default: "home,idle,board,inbox,made,memory" }, rounds: { type: "string", default: "3" }, out: { type: "string" }, shots: { type: "string" }, check: { type: "boolean" } } });
if (o.check) Object.assign(o, { people: "8", tasks: "200", items: "40", records: "1000", only: "home,board,inbox,made", rounds: "1" });
const PEOPLE = Number(o.people), TASKS = Number(o.tasks), ITEMS = Number(o.items), RECORDS = Number(o.records), ROUNDS = Number(o.rounds), parts = new Set(o.only.split(","));
process.env.MINI_E2E_BINARY ??= join(ROOT, "target/release/mini");
process.env.MINI_PORTAL_RATE_LIMIT ??= "off"; // everybody signs up from one address here
const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", HOME = "dev.mini.dashboard", MADE = "com.example.desk";
const MANY = ["notes", "schedule", "canvas", "tables", "checkin", "files", "editor", "people", "countdowns", "habits", "chores", "dashboard"].map((a) => `dev.mini.${a}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mid = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
/** `job` for each of `xs`, at most `n` at a time. */
const each = async (xs, n, job) => { const left = [...xs.entries()]; await Promise.all(Array.from({ length: n }, async () => { for (let x = left.shift(); x; x = left.shift()) await job(x[1], x[0]); })); };

// ---------------------------------------------------------------- processes, from /proc (Linux)
const HZ = 100;
function processes() {
  const kids = new Map(), stat = new Map();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try { const s = readFileSync(`/proc/${name}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" "); stat.set(Number(name), Number(f[11]) + Number(f[12])); kids.set(Number(f[1]), [...(kids.get(Number(f[1])) ?? []), Number(name)]); } catch { /* it ended meanwhile */ }
  }
  return { stat, under: (root) => { const out = [], next = [root]; while (next.length) { const p = next.pop(); if (stat.has(p)) out.push(p); next.push(...(kids.get(p) ?? [])); } return out; } };
}
const find = (words) => { const { under } = processes(); return under(process.pid).find((p) => { try { const c = readFileSync(`/proc/${p}/cmdline`, "utf8"); return words.every((w) => c.includes(w)); } catch { return false; } }); };
const cpuMs = (root) => { const { stat, under } = processes(); return under(root).reduce((sum, p) => sum + (stat.get(p) ?? 0), 0) * (1000 / HZ); };
const pssMb = (root) => round(processes().under(root).reduce((sum, p) => { try { return sum + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))?.[1] ?? 0); } catch { return sum; } }, 0) / 1024);

// ---------------------------------------------------------------- an app made in Builder: the ready-made request desk, as Install packs it
async function madeApp(dir) {
  const req = createRequire(join(ROOT, "apps/builder/package.json")), esbuild = createRequire(createRequire(join(ROOT, "ui/shell/package.json")).resolve("vite/package.json"))("esbuild");
  const raw = { name: "raw", setup(b) { b.onResolve({ filter: /\?raw$/ }, (a) => { const p = a.path.slice(0, -4); return { path: p.startsWith(".") ? resolve(a.resolveDir, p) : p === "@mini/sdk/team-records.iife" ? join(ROOT, "sdk/js/dist/team-records.iife.js") : req.resolve(p), namespace: "raw" }; }); b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" })); } };
  const outfile = join(ROOT, "target/team-window/made-app.mjs");
  await esbuild.build({ stdin: { contents: 'export { makeReady } from "./core/ready"; export { draftOf } from "./core/blueprints"; export { installPackage } from "./core/package";', resolveDir: join(ROOT, "apps/builder/src"), loader: "ts" }, outfile, bundle: true, platform: "node", format: "esm", logLevel: "error", plugins: [raw], jsx: "automatic", jsxImportSource: "preact", banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' } });
  const { makeReady, draftOf, installPackage } = await import(outfile), { html, header } = await makeReady("desk");
  const file = join(dir, `${MADE}.minipkg`);
  writeFileSync(file, installPackage({ ...draftOf("live"), id: MADE, name: header.name, app: { html, header, turns: [], head: 0 } }));
  return file;
}

// ---------------------------------------------------------------- the team
const FIRST = ["Priya", "Jonas", "Amara", "Mateo", "Sofia", "Liam", "Mei", "Kwame", "Elif", "Tomasz", "Noor", "Hana", "Lucas", "Fatima", "Aroha", "Ivan"], LAST = ["Nair", "Berg", "Okafor", "Silva", "Rossi", "Byrne", "Tanaka", "Mensah"];
const THINGS = ["Launch page copy", "Budget for the quarter", "Office move", "Customer survey", "New price list", "Onboarding steps", "Spring fair stand", "Supplier contract", "Holiday cover", "Printer order"];
const nameOf = (i) => `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}`, thing = (i) => `${THINGS[i % THINGS.length]} ${i + 1}`;
const APPS = [NOTES, "dev.mini.canvas", "dev.mini.tables", "dev.mini.schedule", BOARD];

async function bigTeam() {
  const [{ team, until }, { discussionEntryId, discussionTitle }, { activityId }] = await Promise.all(["tools/e2e/two-people.ts", "sdk/types/itemDiscussion.ts", "sdk/types/teamActivity.ts"].map(loadTs));
  const need = [...new Set([BOARD, NOTES, HOME, ...(parts.has("memory") ? MANY : [])])];
  const t = await team({ people: ["Asha", "Ben"], apps: need }), asha = t.of("Asha");
  await asha.call("PUT", "/settings", { onboarding: { done: true } });
  const portal = `${JSON.parse(JSON.stringify((await asha.call("GET", "/contexts")).accounts.find((a) => a.id === asha.account))).portalUrl}/portal/v1`;
  const as = async (token, method, path, body) => {
    for (let n = 0; ; n++) {
      const r = await fetch(portal + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body && JSON.stringify(body) });
      if (r.status === 429 && n < 40) { await sleep(1000 * Number(r.headers.get("retry-after") ?? 1)); continue; }
      const text = await r.text();
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
      return text ? JSON.parse(text) : null;
    }
  };
  const members = [];
  await each(Array.from({ length: PEOPLE }, (_, i) => i), 4, async (i) => {
    const email = `member${i}@e2e.test`, name = nameOf(i), invite = (await t.admin("POST", `/orgs/${t.org}/invites`, { email, role: "member", workspaceIds: [t.workspace] })).token;
    const r = await as(null, "POST", "/auth/register", { email, name, password: `pw-${i}-${Math.random().toString(36).slice(2)}aA1`, inviteToken: invite });
    members[i] = { name, id: r.user.id, token: r.token };
  });
  const room = (name, tail = "") => `/orgs/${t.org}/collab/workspace/${t.workspace}/core/${name}${tail}`;
  const put = (m, name, ops) => as(m.token, "POST", room(name, "/ops"), { session: `bt-${m.id}`, ops });
  const now = Date.now(), H = 3_600_000;
  const columns = ["backlog", "todo", "doing", "review", "done"];
  const board = await t.admin("GET", `/workspaces/${t.workspace}/board`), cols = (board.board ?? board).columns.map((c) => c.id ?? c);
  await each(Array.from({ length: TASKS }, (_, i) => i), 8, (i) => t.admin("POST", `/workspaces/${t.workspace}/tasks`, {
    title: thing(i), notes: i % 3 ? "" : "What is agreed so far, who has to say yes, and where the files are.\n\n- [x] Ask the supplier\n- [ ] Check the numbers", column: cols[i % cols.length] ?? columns[0],
    assignee: `user:${i % 15 === 0 ? asha.id : members[i % PEOPLE].id}`, ...(i % 2 ? { due: new Date(now + ((i % 60) - 20) * 24 * H).toISOString().slice(0, 10) } : {}), labels: i % 4 ? [] : ["Design", "Print", "Web"].slice(0, 1 + (i % 3)),
  }));
  // Each member's own words in Mini's rooms: what is shared and talked about, what changed, the shelf, and what they are up to.
  await each(members, 4, async (m, i) => {
    const mine = Array.from({ length: ITEMS }, (_, n) => n).filter((n) => n % PEOPLE === i), items = [], did = [];
    for (const n of mine) {
      const app = APPS[n % APPS.length], key = `thing-${n}`, title = thing(n);
      const c = (await as(m.token, "POST", `/orgs/${t.org}/conversations`, { kind: "channel", title: discussionTitle(app, key), open: true, scope: { kind: "workspace", id: t.workspace } })).conversation.id;
      const last = (await as(m.token, "POST", `/orgs/${t.org}/conversations/${c}/messages`, { body: n % 6 ? "Looks good to me. One question about the last part." : `@{user:${asha.id}} can you look at this one?`, clientId: `bt-${n}` })).message;
      items.push({ op: "set", id: discussionEntryId(app, key), value: { v: 1, app, view: "main", key, title, conversation: c, count: 1, lastSeq: last.seq, lastAt: last.at, lastBy: m.id, lastByName: m.name } });
      if (n < 180) did.push({ op: "set", id: activityId(app, key, m.id), value: { v: 1, app, view: "main", key, title, by: m.id, byName: m.name, did: ["changed the text"] } });
    }
    for (let k = 0; k < items.length; k += 40) await put(m, "items", items.slice(k, k + 40));
    if (did.length) await put(m, "activity", did);
    await put(m, "shelf", [{ op: "set", id: discussionEntryId(NOTES, `kept-${i}`), value: { v: 1, app: NOTES, view: "main", key: `kept-${i}`, title: `Kept: ${thing(i)}`, by: m.id, byName: m.name, at: now - i * H, pos: i } }]);
  });
  /** Everybody's own window says what they have open, as often as Mini's does. */
  const beats = members.map((m, i) => {
    const beat = () => void as(m.token, "POST", room("people", "/presence"), { session: `bt-${m.id}`, live: { v: 1, since: now - i * 60_000, app: APPS[i % APPS.length], view: "main", key: `thing-${i}`, title: thing(i) } }).catch(() => {});
    let timer = 0;
    beat();
    const first = setTimeout(() => { beat(); timer = setInterval(beat, BEAT_MS); }, (i / PEOPLE) * BEAT_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  });
  return { t, asha, members, as, put, until, cols, end: async () => { for (const stop of beats) stop(); await t.end(); } };
}
const BEAT_MS = Number(/presenceMs:\s*([\d_]+)/.exec(readFileSync(join(ROOT, "sdk/types/collab.ts"), "utf8"))?.[1]?.replace(/_/g, "") ?? 8000);

// ---------------------------------------------------------------- measuring
const dir = mkdtempSync(join(tmpdir(), "mini-big-team-")), report = { commit: "", people: PEOPLE, tasks: TASKS, items: ITEMS, records: RECORDS };
let team, context;
try {
  report.commit = execFileSync("git", ["-C", ROOT, "rev-parse", "--short=10", "HEAD"], { encoding: "utf8" }).trim();
  const from = performance.now();
  team = await bigTeam();
  const { asha } = team, call = asha.call, host = find(["serve", asha.home]) ?? find(["serve", join(asha.home, "profile")]), portal = find(["/portal\0--listen"]); // the team's own: everybody's Mini also starts one for their personal space
  if (parts.has("made")) {
    const r = await call("POST", "/apps/install", { source: { kind: "file", path: await madeApp(dir) } });
    if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    const { token } = await call("POST", `/apps/${MADE}/token`, { context: asha.context });
    const cap = async (op, args) => { const x = await fetch(`${asha.url}/api/v1/cap/storage.kv/${op}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(args) }); if (!x.ok) throw new Error(`${op}: ${x.status} ${await x.text()}`); };
    for (let k = 0; k < RECORDS; k += 250) await cap("setMany", { entries: Object.fromEntries(Array.from({ length: Math.min(250, RECORDS - k) }, (_, j) => { const i = k + j, at = Date.now() - i * 60_000; return [`tb:requests:r${i}`, { id: `r${i}`, request: thing(i), askedBy: nameOf(i), urgency: ["Urgent", "Normal", "Can wait"][i % 3], takenBy: i % 2 ? nameOf(i + 3) : "", status: ["New", "In progress", "Waiting", "Done"][i % 4], due: i % 5 ? new Date(Date.now() + ((i % 40) - 15) * 86_400_000).toISOString().slice(0, 10) : null, details: "", createdAt: new Date(at).toISOString(), updatedAt: new Date(at).toISOString() }]; })) });
    await cap("set", { key: "ls:app:seeded", value: "1" });
  }
  console.log(`The team is ready after ${round((performance.now() - from) / 1000)} s.`);

  const launch = async () => { context = await chromium.launchPersistentContext(join(dir, `browser-${Math.random()}`), { executablePath: process.env.CHROME, viewport: { width: 1440, height: 900 }, args: ["--no-sandbox", "--no-proxy-server"] }); };
  const shot = async (page, name) => { if (o.shots) await page.screenshot({ path: join(o.shots, `${name}.png`) }); };
  /** The shell in a new window with nothing cached, and what every request was. */
  const openShell = async () => {
    await context?.close();
    await launch();
    const page = await context.newPage(), asked = [], errors = [];
    page.on("request", (r) => asked.push({ at: performance.now(), method: r.method(), path: new URL(r.url()).pathname, r }));
    page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
    await page.addInitScript(() => { window.__long = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: true }); } catch { /* none here */ } });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const browser = find(["--user-data-dir", dir]);
    const cpu = () => ({ browser: cpuMs(browser), host: cpuMs(host), portal: cpuMs(portal) });
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    /** Nothing asked and hardly any work for `ms`: when that began, or `max` later. */
    const quiet = async (ms = 800, max = 20_000) => {
      const begun = performance.now(); let last = begun, was = cpuMs(browser);
      for (;;) {
        await sleep(100);
        const is = cpuMs(browser), t = performance.now();
        if (is - was > 30 || (asked.at(-1)?.at ?? 0) > t - 100) last = t;
        was = is;
        if (t - last > ms || t - begun > max) return last;
      }
    };
    return { page, asked, errors, cdp, browser, cpu, metrics, quiet };
  };
  const spent = (a, b) => ({ browserCpuMs: round(b.browser - a.browser), hostCpuMs: round(b.host - a.host), portalCpuMs: round(b.portal - a.portal) });
  const apiOf = (asked, since) => asked.filter((x) => x.at >= since && x.path.startsWith("/api/"));
  const byPath = (xs) => Object.fromEntries(Object.entries(xs.reduce((all, x) => { const k = `${x.method} ${x.path.replace(/^\/api\/v1/, "").replace(/(acct|org|ws|prj|usr|conv)_[A-Za-z0-9]+(%2F)?/g, "$1_…").replace(/view-[\w-]+/g, "view…")}`; all[k] = (all[k] ?? 0) + 1; return all; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 40));
  const middle = (rows) => Object.fromEntries(Object.keys(rows[0]).map((k) => [k, typeof rows[0][k] === "number" ? mid(rows.map((r) => r[k])) : rows.at(-1)[k]]));
  const say = (name, row) => { report[name] = row; const { asked: _, ...short } = row; console.log(name, JSON.stringify(short)); };
  const openView = (appId, slot = "full-page") => call("POST", "/views/open", { appId, viewId: "main", slot, newInstance: false });

  let w;
  const home = [];
  for (let i = 0; i < (parts.has("home") ? ROUNDS : 1); i++) {
    w = await openShell();
    const a = w.cpu(), t0 = performance.now();
    await w.page.goto(asha.url);
    await w.page.locator("aside.sidebar").waitFor();
    const shown = performance.now() - t0;
    // Until the faces in the top bar count everybody: each says so every BEAT_MS, and a window that has just opened heard none of it.
    const everyone = await w.page.waitForFunction((n) => parseInt(document.querySelector(".tb-presence")?.getAttribute("aria-label") ?? "0", 10) >= n, PEOPLE, { timeout: BEAT_MS + 10_000 }).then(() => performance.now() - t0, () => -1);
    const settled = (await w.quiet()) - t0, m = await w.metrics(), api = apiOf(w.asked, t0);
    const long = await w.page.evaluate(() => window.__long);
    home.push({ shownMs: round(shown), everyoneMs: round(everyone), settledMs: round(settled), scriptMs: round(m.ScriptDuration * 1000), layoutMs: round((m.LayoutDuration + m.RecalcStyleDuration) * 1000), longTasks: long.length, longestMs: Math.max(0, ...long), heapMb: round(m.JSHeapUsedSize / 1e6, 1), elements: await w.page.evaluate(() => document.querySelectorAll("*").length), requests: w.asked.length, apiRequests: api.length, ...spent(a, w.cpu()), asked: byPath(api) });
  }
  if (parts.has("home")) say("home", middle(home));
  await shot(w.page, "home");
  await sleep(3000);
  if (parts.has("home")) {
    // Teammates change tasks one after another while Home is open.
    const tasks = (await team.t.admin("GET", `/workspaces/${team.t.workspace}/board`)).tasks, b = w.cpu(), s1 = performance.now();
    for (let i = 0; i < 10; i++) { await team.t.admin("PATCH", `/tasks/${tasks[(i * 7) % tasks.length].id}`, { title: `Home sees ${i}` }); await sleep(500); }
    await sleep(2500);
    say("homeBusy", { changes: 10, ...spent(b, w.cpu()), apiRequests: apiOf(w.asked, s1).length, asked: byPath(apiOf(w.asked, s1)) });
  }
  if (parts.has("idle")) {
    const before = w.cpu(), since = performance.now(), m = await w.metrics();
    await sleep(20_000);
    const secs = (performance.now() - since) / 1000, after = w.cpu(), n = await w.metrics(), api = apiOf(w.asked, since);
    const s = spent(before, after);
    say("idle", { seconds: round(secs), browserCpuPct: round(s.browserCpuMs / secs / 10, 1), hostCpuPct: round(s.hostCpuMs / secs / 10, 1), portalCpuPct: round(s.portalCpuMs / secs / 10, 1), scriptMsPerSec: round((n.ScriptDuration - m.ScriptDuration) * 1000 / secs, 1), layoutMsPerSec: round((n.LayoutDuration + n.RecalcStyleDuration - m.LayoutDuration - m.RecalcStyleDuration) * 1000 / secs, 1), apiPerMinute: round(api.length * 60 / secs), asked: byPath(api) });
    // A busy minute: teammates change shared items one after another, and it reaches this window.
    const b = w.cpu(), s2 = performance.now(), m2 = await w.metrics();
    for (let i = 0; i < 20; i++) { const x = team.members[i % PEOPLE]; await team.put(x, "status", [{ op: "set", id: x.id, value: { v: 1, text: `On it ${i}`, at: Date.now(), by: x.id, byName: x.name } }]).catch(() => {}); await sleep(250); }
    await sleep(2500);
    const n2 = await w.metrics(), took = performance.now() - s2;
    say("busy", { changes: 20, ...spent(b, w.cpu()), seconds: round(took / 1000, 1), scriptMs: round((n2.ScriptDuration - m2.ScriptDuration) * 1000), apiRequests: apiOf(w.asked, s2).length, asked: byPath(apiOf(w.asked, s2)) });
  }
  /** Opens a view and waits until `ready` is true in its frame. */
  const opened = async (appId, ready, name) => {
    const rows = [];
    for (let i = 0; i < ROUNDS; i++) {
      w = await openShell();
      await w.page.goto(asha.url);
      await w.page.locator("aside.sidebar").waitFor();
      await w.quiet();
      const a = w.cpu(), t0 = performance.now();
      await openView(appId);
      let frame;
      for (const end = Date.now() + 60_000; Date.now() < end;) { for (const f of w.page.frames()) if (f !== w.page.mainFrame() && (await f.evaluate(ready).catch(() => false))) frame = f; if (frame) break; await sleep(25); }
      if (!frame) { await shot(w.page, `${name}-failed`); throw new Error(`${name} did not show; ${JSON.stringify(w.errors)}`); }
      const shown = performance.now() - t0, settled = (await w.quiet()) - t0, s = spent(a, w.cpu()), api = apiOf(w.asked, t0);
      rows.push({ shownMs: round(shown), settledMs: round(settled), ...s, elements: await frame.evaluate(() => document.querySelectorAll("*").length), apiRequests: api.length, asked: byPath(api) });
      w.frame = frame;
    }
    await shot(w.page, name);
    say(name, middle(rows));
    return w.frame;
  };
  /** Turns the wheel over the view for two seconds and says how even the frames were. */
  const scrolled = async (frame, name, box) => {
    await frame.evaluate(() => { window.__f = []; let was = performance.now(); const step = (t) => { if (!window.__f) return; window.__f.push(t - was); was = t; requestAnimationFrame(step); }; requestAnimationFrame(step); });
    await w.page.mouse.move(...box);
    const a = w.cpu(), t0 = performance.now();
    while (performance.now() - t0 < 2000) { await w.page.mouse.wheel(0, 240); await sleep(16); }
    const s = spent(a, w.cpu()), gaps = await frame.evaluate(() => { const g = window.__f; window.__f = null; return g.slice(1); });
    say(name, { frames: gaps.length, p95Ms: round([...gaps].sort((x, y) => x - y)[Math.floor(gaps.length * 0.95)] ?? 0), worstMs: round(Math.max(...gaps)), ...s });
  };
  if (parts.has("board")) {
    const frame = await opened(BOARD, () => document.querySelectorAll("[data-task]").length > 5, "board");
    await scrolled(frame, "boardScroll", [700, 500]);
    // Ten changes by teammates while the Board is open.
    const tasks = (await team.t.admin("GET", `/workspaces/${team.t.workspace}/board`)).tasks, b = w.cpu(), s2 = performance.now();
    for (let i = 0; i < 10; i++) { await team.t.admin("PATCH", `/tasks/${tasks[(i * 7) % tasks.length].id}`, { title: `Changed ${i}` }).catch((e) => { if (!i) console.log(String(e)); }); await sleep(500); }
    await sleep(2000);
    say("boardBusy", { changes: 10, ...spent(b, w.cpu()), apiRequests: apiOf(w.asked, s2).length, asked: byPath(apiOf(w.asked, s2)) });
  }
  if (parts.has("inbox")) {
    const rows = [];
    w = await openShell();
    await w.page.goto(asha.url);
    await w.page.locator("aside.sidebar").waitFor();
    await w.quiet();
    for (let i = 0; i < ROUNDS; i++) {
      const a = w.cpu(), since = performance.now();
      const shown = await w.page.evaluate(async () => {
        const t = performance.now();
        document.querySelector('[aria-label^="Inbox"]').click();
        while (!document.querySelector('[role="dialog"][aria-label="Inbox"]')) { await new Promise((r) => requestAnimationFrame(r)); if (performance.now() - t > 10_000) throw new Error("no inbox"); }
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
        return performance.now() - t;
      });
      const settled = (await w.quiet()) - since;
      rows.push({ shownMs: round(shown), settledMs: round(settled), ...spent(a, w.cpu()), elements: await w.page.evaluate(() => document.querySelectorAll('[role="dialog"][aria-label="Inbox"] *').length), apiRequests: apiOf(w.asked, since).length, asked: byPath(apiOf(w.asked, since)) });
      if (!i) await shot(w.page, "inbox");
      await w.page.keyboard.press("Escape");
      await sleep(800);
    }
    say("inbox", { ...middle(rows), firstShownMs: rows[0].shownMs });
  }
  if (parts.has("made")) {
    const frame = await opened(MADE, () => document.querySelectorAll("main *").length > 60, "made");
    await scrolled(frame, "madeScroll", [700, 600]);
  }
  if (parts.has("memory")) {
    w = await openShell();
    await w.page.goto(asha.url);
    await w.page.locator("aside.sidebar").waitFor();
    await w.quiet();
    await sleep(4000);
    const start = { browserMb: pssMb(w.browser), hostMb: pssMb(host) };
    for (const app of [BOARD, ...MANY]) { await openView(app); await sleep(1500); }
    await w.quiet();
    await sleep(3000);
    const before = w.cpu(), since = performance.now();
    await sleep(15_000);
    const secs = (performance.now() - since) / 1000, s = spent(before, w.cpu());
    say("memory", { apps: MANY.length + 1, homeBrowserMb: start.browserMb, homeHostMb: start.hostMb, browserMb: pssMb(w.browser), hostMb: pssMb(host), portalMb: pssMb(portal), frames: w.page.frames().length - 1, idleBrowserCpuPct: round(s.browserCpuMs / secs / 10, 1), idleHostCpuPct: round(s.hostCpuMs / secs / 10, 1), apiPerMinute: round(apiOf(w.asked, since).length * 60 / secs), asked: byPath(apiOf(w.asked, since)) });
  }
  if (o.check) {
    const limits = JSON.parse(readFileSync(join(import.meta.dirname, "big-team.limits.json"), "utf8"));
    const over = Object.entries(limits).flatMap(([part, most]) => Object.entries(most).filter(([what, n]) => !(report[part]?.[what] <= n)).map(([what, n]) => `${part}: ${what} is ${report[part]?.[what]}, at most ${n}\n${JSON.stringify(report[part]?.asked, null, 1)}`));
    if (over.length) { console.error(over.join("\n")); process.exitCode = 1; } else console.log("Everything is within big-team.limits.json.");
  }
} finally {
  if (o.out) writeFileSync(o.out, `${JSON.stringify(report, null, 2)}\n`);
  await context?.close().catch(() => {});
  await team?.end();
  rmSync(dir, { recursive: true, force: true });
}
