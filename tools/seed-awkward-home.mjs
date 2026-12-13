#!/usr/bin/env node
// Fills a running throwaway Mini host with awkward real-world content, so the shell can be looked at the way a person
// who has used it for a year would see it. Everything goes through the public host API; nothing is written to disk.
//
//   node tools/seed-awkward-home.mjs --rt <profile>/runtime.json [--packages packages] [--only apps,workspaces,…]
//   node tools/seed-awkward-home.mjs --rt <profile>/runtime.json --toasts        five toasts at once, one very long
//
// The host must be one you started for this (`mini serve --port <p> --profile <fresh dir>` with a fresh MINI_HOME):
// the script installs 40+ apps, creates workspaces and files pending requests. Running it twice is safe (it skips what
// is already there). What it makes:
//   apps        every package in --packages, plus synthetic apps with awkward names (very long, one unbroken 80-character
//               word, emoji, right-to-left, CJK, names that differ only at the end), one that takes 10 s to start
//               (dev.awkward.slow), one that never starts (dev.awkward.crash) and one that fails on start (…broken)
//   workspaces  14 local workspaces with the same kinds of names
//   sidebar     70+ entries from four apps: 36 tabs in nested groups, tasks, chats, runs and items, with badges of
//               0, 9, 99, 1234 and 99999 and titles of every awkward kind; 12 sessions; status items
//   requests    12 pending agent-connect requests with awkward agent names
// Toasts are transient, so they are a separate step to run while a window is open.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { zipSync } = createRequire(path.join(root, "sdk/js/package.json"))("fflate");

// ---------------------------------------------------------------- awkward text
export const WORD80 = "Pneumonoultramicroscopicsilicovolcanoconiosissupercalifragilisticexpialidociousxy";
export const NAMES = {
  long: "Quarterly Planning and Roadmap Review for the Entire Extended Leadership Team, Including Contractors (Draft 14, do not circulate)",
  word: WORD80.slice(0, 80),
  emoji: "🚀 Launch 🧪 Lab 👩‍👩‍👧‍👦 Family 🇮🇳 notes ✅",
  rtl: "مساحة العمل الرئيسية لفريق التصميم والهندسة",
  hebrew: "סביבת העבודה הראשית של צוות המוצר",
  cjk: "プロジェクト管理ダッシュボードと四半期ごとの計画レビュー会議の議事録",
  han: "项目管理仪表板以及季度计划评审会议纪要和后续跟进事项清单",
  mixed: "Design review العربية 日本語 עברית — mixed directions in one name",
  endA: "Customer Research Interviews Synthesis and Recommendations 2026 Q1 — Final v1",
  endB: "Customer Research Interviews Synthesis and Recommendations 2026 Q1 — Final v2",
  path: "/Users/someone/Documents/Projects/client-work/2026/very-long-folder-name/another-nested-folder/report-final-FINAL-v3 (copy 2).md",
  short: "A",
};
export const BADGES = [0, 9, 99, 1234, 99999];
const KINDS = Object.keys(NAMES);
const nameAt = (i) => NAMES[KINDS[i % KINDS.length]];

// ---------------------------------------------------------------- args and api
const args = {};
for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith("--")) { const k = a.slice(2); const nx = process.argv[i + 1]; if (!nx || nx.startsWith("--")) args[k] = true; else { args[k] = nx; i++; } } }
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && !args.rt) { console.error("Usage: node tools/seed-awkward-home.mjs --rt <profile>/runtime.json [--packages packages] [--only apps,workspaces,sidebar,requests] [--toasts]"); process.exit(2); }
const rt = isMain ? JSON.parse(fs.readFileSync(args.rt, "utf8")) : { port: 0, shellToken: "" };
const H = `http://127.0.0.1:${rt.port}`;
const only = typeof args.only === "string" ? new Set(args.only.split(",")) : null;
const want = (step) => !only || only.has(step);

async function api(method, p, body, token = rt.shellToken) {
  const r = await fetch(H + p, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 300) }; }
  return { status: r.status, ok: r.ok, body: json };
}
const log = (...a) => console.log(...a);
let problems = 0;
const must = (r, what) => { if (!r.ok) { problems++; console.error(`x ${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); } return r; };

// ---------------------------------------------------------------- synthetic packages
const ICON = (hue) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5" fill="hsl(${hue} 70% 50%)"/><circle cx="12" cy="12" r="4" fill="#fff"/></svg>`;
/** The SDK runtime's own fault reporter (sdk/js/src/faults.ts), bundled for a page that has no build step of its own. */
let faultsJs = null;
function faultReporterJs() {
  if (faultsJs !== null) return faultsJs;
  try {
    const sdkRequire = createRequire(path.join(root, "sdk/js/package.json"));
    const { buildSync } = createRequire(sdkRequire.resolve("vite"))("esbuild");
    faultsJs = buildSync({ entryPoints: [path.join(root, "sdk/js/src/faults.ts")], bundle: true, format: "iife", globalName: "MiniFaults", write: false }).outputFiles[0].text;
  } catch (e) { faultsJs = ""; console.error(`x the fault reporter could not be bundled (${e.message}): the throwing apps will not report`); }
  return faultsJs;
}
/** A page that speaks just enough of the bridge to count as started: `hello`, then it paints the theme `init` names. */
const PAGE = (title, mode) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/[<&]/g, "")}</title>
<style>html,body{margin:0;height:100%;font:13px/1.5 system-ui,sans-serif}body{display:grid;place-items:center;background:#f6f6f4;color:#222}body.dark{background:#16171a;color:#e6e6e6}main{max-width:min(520px,90vw);padding:16px;overflow-wrap:anywhere}</style></head>
<body><main><h1 style="font-size:15px;margin:0 0 6px" id="t"></h1><p id="s">Starting…</p></main><script>
const MODE=${JSON.stringify(mode)};document.getElementById("t").textContent=${JSON.stringify(title)};
if(MODE==="broken"){throw new Error("This app fails as soon as it starts.");}
${mode === "throws" || mode === "blank" ? `${faultReporterJs()}
/* What the SDK runtime does after its handshake: report uncaught errors to the shell. */
let reporting=false;addEventListener("message",(e)=>{const d=e.data;if(!reporting&&d&&d.mini===1&&d.type==="init"){reporting=true;MiniFaults.installFaultReporter({post:(type,p)=>parent.postMessage({...p,mini:1,type},"*")},document);
if(MODE==="throws")setTimeout(()=>{throw new TypeError("Cannot read properties of undefined (reading 'rows')");},1500);
if(MODE==="blank")setTimeout(()=>{document.body.innerHTML="";Promise.reject(new Error("Render failed: the editor tree could not be built."));},1500);}});` : ""}
const hello=()=>parent.postMessage({mini:1,type:"hello",doc:"d1"},"*");
addEventListener("message",(e)=>{const d=e.data;if(!d||d.mini!==1)return;if(d.type==="init"){document.body.className=d.theme==="dark"?"dark":"";document.getElementById("s").textContent="Ready in the "+d.view.slot+" slot.";}if(d.type==="theme"){document.body.className=d.theme==="dark"?"dark":"";}});
if(MODE==="crash"){/* never says hello */}else if(MODE==="slow"){setTimeout(hello,10000);}else hello();
</script></body></html>`;

function syntheticManifest({ id, name, mode, description, n, review }) {
  return {
    schema: "mini.app/v1", id, name, version: "1.0.0",
    publisher: { id: "awkward", name: n % 3 === 0 ? NAMES.long : "Awkward Fixtures" },
    description: description ?? `${name}: a fixture with an awkward name. ${NAMES.long}`,
    icon: "icon.svg", category: "other",
    entry: { ui: "ui/index.html" },
    views: [{ id: "main", title: name, slots: ["pane", "full-page", "dock", "sidebar-panel", "window"], default: "pane" }],
    actions: [],
    capabilities: [
      { id: "shell.sidebar", reason: `Show rows in the sidebar. ${n % 2 ? NAMES.long : ""}`.trim() },
      { id: "notify", reason: "Show toasts, sessions and a status item" },
      { id: "storage.kv", reason: NAMES.endA },
      // `review`: permissions a person has to accept, so installing stops at the review dialog.
      ...(review ? [
        { id: "host.fs", roots: [`\${workspace}`], mode: "rw", reason: `Read and write files. ${NAMES.long}` },
        { id: "net.fetch", reason: NAMES.word, hosts: ["a-really-long-subdomain-name.of-a-very-long-domain-name-indeed.example.co.uk", "api.example.com"] },
        { id: "vault", reason: NAMES.endB },
      ] : []),
    ],
    settings: [
      { key: "long", type: "string", title: NAMES.long, default: NAMES.word },
      { key: "pick", type: "enum", title: NAMES.cjk, options: [NAMES.endA, NAMES.endB, NAMES.rtl], default: NAMES.endA },
      { key: "flag", type: "boolean", title: NAMES.word, default: true },
    ],
    roles: ["desktop", "server"], minHost: "0.1.0",
    _mode: mode,
  };
}
export function syntheticApps() {
  const list = [
    { id: "dev.awkward.feed", name: "Feed", mode: "ok" },
    { id: "dev.awkward.tabs", name: NAMES.long, mode: "ok" },
    { id: "dev.awkward.slow", name: "Slow starter (10 seconds)", mode: "slow" },
    { id: "dev.awkward.crash", name: "Never starts", mode: "crash" },
    { id: "dev.awkward.broken", name: "Fails on start", mode: "broken" },
    { id: "dev.awkward.throws", name: "Throws after it loads", mode: "throws" },
    { id: "dev.awkward.blank", name: "Goes blank after it loads", mode: "blank" },
  ];
  KINDS.forEach((k, i) => { if (k !== "long") list.push({ id: `dev.awkward.n-${k.toLowerCase()}`, name: NAMES[k], mode: "ok" }); void i; });
  for (let i = 0; i < 8; i++) list.push({ id: `dev.awkward.x${String(i).padStart(2, "0")}`, name: `${nameAt(i * 5 + 2)} ${i + 1}`.slice(0, 120), mode: "ok" });
  return list.map((a, n) => ({ ...a, n }));
}
export function packSynthetic(app) {
  const manifest = syntheticManifest(app); delete manifest._mode;
  const enc = (s) => new TextEncoder().encode(s);
  const fixed = { mtime: new Date(2020, 0, 1) };
  return zipSync({
    "manifest.json": [enc(JSON.stringify(manifest, null, 2)), fixed],
    "icon.svg": [enc(ICON((app.n * 47) % 360)), fixed],
    "ui/index.html": [enc(PAGE(app.name, app.mode)), fixed],
  }, { level: 9 });
}

async function install(source, label) {
  let r = await api("POST", "/api/v1/apps/install", { source, scope: { kind: "user" } });
  if (r.body?.status === "review") {
    const rev = r.body.review;
    r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id, grants: (rev.capabilities ?? []).map((c) => c.id) });
  }
  if (r.body?.status !== "installed") { problems++; console.error(`x install ${label}: ${r.status} ${JSON.stringify(r.body).slice(0, 240)}`); return false; }
  return true;
}

async function seedApps() {
  const have = new Set(((await api("GET", "/api/v1/apps?context=current")).body ?? []).map((a) => a.id));
  const dir = path.resolve(args.packages || path.join(root, "packages/.local"));
  let real = 0, fake = 0;
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".minipkg")).sort()) {
      const id = f.slice(0, -".minipkg".length);
      if (have.has(id)) continue;
      // An engine pack is hundreds of megabytes of browser; the shell does not need it to draw a row.
      if (id.includes("chromium")) continue;
      if (await install({ kind: "file", path: path.join(dir, f) }, id)) real++;
    }
  } else log(`- no packages folder at ${dir}: only the synthetic apps are installed (run pnpm build:apps for the real ones)`);
  for (const app of syntheticApps()) {
    if (have.has(app.id)) continue;
    if (await install({ kind: "bytes", base64: Buffer.from(packSynthetic(app)).toString("base64") }, app.id)) fake++;
  }
  const total = ((await api("GET", "/api/v1/apps?context=current")).body ?? []).length;
  log(`+ apps: installed ${real} real and ${fake} synthetic; ${total} in the home`);
}

// ---------------------------------------------------------------- workspaces
async function seedWorkspaces() {
  const tree = (await api("GET", "/api/v1/contexts")).body;
  const have = new Set((tree?.local ?? []).map((w) => w.name));
  // The host takes 1–80 characters, so the longest names are cut to exactly 80.
  const names = [...new Set([...KINDS.map((k) => [...NAMES[k]].slice(0, 80).join("")), "Personal", "Client — Acme"])];
  let made = 0;
  for (const name of names) {
    if (have.has(name)) continue;
    if (must(await api("POST", "/api/v1/local/workspaces", { name }), `workspace ${name.slice(0, 30)}`).ok) made++;
  }
  log(`+ workspaces: made ${made}; ${(tree?.local ?? []).length + made} local`);
}

// ---------------------------------------------------------------- sidebar rows, sessions, status
const appToken = async (id) => must(await api("POST", `/api/v1/apps/${id}/token`, {}), `token for ${id}`).body?.token;
const cap = (token, capability, op, body) => api("POST", `/api/v1/cap/${capability}/${op}`, body, token);

async function seedSidebar() {
  const now = Date.now(), MIN = 60_000;
  // 36 tabs in the long-named app: three nested groups, lineage three deep, every awkward title, every badge.
  const groups = [{ id: "g1", title: NAMES.long, color: "blue" }, { id: "g2", title: NAMES.word, color: "red" }, { id: "g3", title: NAMES.rtl, color: "green" }, { id: "g4", title: NAMES.cjk }];
  const tabs = Array.from({ length: 36 }, (_, i) => ({
    id: `t${i}`, kind: "tab", title: i % 4 === 3 ? `${NAMES.endA.slice(0, -1)}${i}` : nameAt(i),
    subtitle: i % 5 === 0 ? NAMES.path : undefined,
    url: `https://${i % 6 === 0 ? "a-really-long-subdomain-name.of-a-very-long-domain-name-indeed.example.co.uk" : `site${i}.example.com`}/some/deep/path/${i}`,
    group: i < 28 ? groups[i % groups.length] : undefined,
    parentId: i % 7 === 1 ? `t${i - 1}` : i % 7 === 2 ? `t${i - 1}` : undefined,
    pinned: i < 3, openedAt: now - (40 - i) * 9 * MIN, lastActiveAt: now - i * 7 * MIN,
    state: { active: i === 4, loading: i === 5, audible: i === 6, agent: i === 7, unread: i % 3 === 0, badge: BADGES[i % BADGES.length] },
    actions: [{ id: "a1", label: NAMES.long }, { id: "a2", label: NAMES.word }, { id: "a3", label: "Close", destructive: true }],
  }));
  const tk = await appToken("dev.awkward.tabs");
  if (tk) must(await cap(tk, "shell.sidebar", "set", { entries: tabs }), "sidebar tabs");

  // The feed app: tasks, chats, runs and items; badges as numbers and as text.
  const kinds = ["task", "chat", "run", "item", "session"];
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: `r${i}`, kind: kinds[i % kinds.length], title: nameAt(i + 3), subtitle: i % 2 ? nameAt(i + 5) : undefined,
    badge: i % 6 === 0 ? "99999" : undefined, pinned: i === 0,
    group: i % 3 === 0 ? { id: "fg1", title: NAMES.emoji } : i % 3 === 1 ? { id: "fg2", title: NAMES.endA } : undefined,
    parentId: i > 0 && i % 5 === 4 ? `r${i - 4}` : undefined,
    openedAt: now - (i + 1) * 23 * MIN, lastActiveAt: now - i * 11 * MIN,
    snoozedUntil: i % 10 === 9 ? now + (i + 1) * 3_600_000 : undefined,
    state: { unread: i % 2 === 0, agent: i % 4 === 2, loading: i % 9 === 3, badge: i % 7 === 0 ? "NEW!!" : BADGES[(i + 1) % BADGES.length] },
    spark: i % 8 === 1 ? { values: [1, 4, 2, 8, 5, 9, 3, 7], tint: "warn", label: NAMES.long.slice(0, 60) } : undefined,
  }));
  const fk = await appToken("dev.awkward.feed");
  if (fk) {
    must(await cap(fk, "shell.sidebar", "set", { entries: rows }), "sidebar feed rows");
    const sessions = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, title: nameAt(i + 1).slice(0, 120), status: ["running", "background", "idle"][i % 3], startedAt: now - i * 31 * MIN }));
    must(await cap(fk, "notify", "sessions", { sessions }), "sessions");
    must(await cap(fk, "notify", "status", { icon: "download", text: "99999", tooltip: NAMES.long, progress: 0.42 }), "status item");
  }
  // A few more apps publish one awkward row each, so the per-app sections are many.
  let more = 0;
  for (const app of syntheticApps().filter((a) => /\.(n-|x0)/.test(a.id)).slice(0, 12)) {
    const t = await appToken(app.id); if (!t) continue;
    const r = await cap(t, "shell.sidebar", "set", { entries: [{ id: "only", kind: "item", title: app.name, subtitle: NAMES.path, state: { badge: BADGES[more % BADGES.length], unread: true } }] });
    if (r.ok) more++;
  }
  log(`+ sidebar: ${tabs.length} tabs, ${rows.length} rows, 12 sessions, ${more} single rows`);
}

// ---------------------------------------------------------------- requests
async function seedRequests() {
  const pending = ((await api("GET", "/api/v1/requests?status=pending")).body ?? []);
  const list = Array.isArray(pending) ? pending : pending.requests ?? [];
  // A request expires after ten minutes but its agent stays "pending", and the host takes no more than twenty of those:
  // agents left waiting by requests that are gone are removed first, or a rebuilt home could file nothing.
  const asking = new Set(list.map((r) => r.actor?.agentId ?? r.actor?.agent_id).filter(Boolean));
  const agents = (await api("GET", "/api/v1/agents")).body;
  for (const a of Array.isArray(agents) ? agents : []) if (a.status === "pending" && !asking.has(a.id)) await api("DELETE", `/api/v1/agents/${a.id}`);
  let made = 0;
  for (let i = list.length; i < 12; i++) {
    const r = await api("POST", "/api/v1/agents/connect", { name: [...nameAt(i)].slice(0, 60).join("").trim(), kind: i % 2 ? "claude-code" : "codex" }, null);
    if (r.ok || r.status === 202) made++; else { problems++; console.error(`x request ${i}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); break; }
  }
  log(`+ requests: filed ${made}; ${list.length + made} pending`);
}

// ---------------------------------------------------------------- toasts (transient)
export const LONG_TOAST = `Could not save “${NAMES.endA}” to ${NAMES.path} because the disk is full. Free some space, then try again; nothing was lost and your changes are still in the editor.`;
async function fireToasts() {
  const tk = await appToken("dev.awkward.feed"); if (!tk) return;
  const texts = [LONG_TOAST, "Saved", NAMES.word, NAMES.rtl, `${NAMES.emoji} ${NAMES.cjk}`];
  for (const [i, text] of texts.entries()) must(await cap(tk, "notify", "toast", { text, ...(i % 2 === 0 ? { action: i === 0 ? "Open the storage settings now" : "Undo" } : {}) }), `toast ${i}`);
  log(`+ toasts: ${texts.length} sent`);
}

if (isMain) {
  const st = await api("GET", "/api/v1/status");
  if (!st.ok) { console.error(`no host at ${H} (${st.status})`); process.exit(1); }
  if (args.toasts) await fireToasts();
  else {
    if (want("apps")) await seedApps();
    if (want("workspaces")) await seedWorkspaces();
    if (want("sidebar")) await seedSidebar();
    if (want("requests")) await seedRequests();
  }
  if (problems) { console.error(`${problems} step${problems === 1 ? "" : "s"} failed`); process.exit(1); }
}
