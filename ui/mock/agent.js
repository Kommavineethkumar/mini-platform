/* Mini · Agent — the minimal-UI mock of the Agent app. One file, no build. Everything durable lives in the stores below. */
(() => {
"use strict";
const M = window.Mini;
const { h, icon, iconBtn, btn, ui, menu, contextMenu, popover, dialog, confirm, prompt, sheet, toast, commands, settings, activity, notify, on, emit } = M;

/* ───────────── small helpers ───────────── */
const MIN = 60000, NOW = Date.now();
let seq = 900;
const uid = p => p + (++seq);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const snip = (t, n = 48) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const ago = ts => { const m = Math.round((Date.now() - ts) / MIN); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const fmt = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const usd = n => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const isAttrs = k => k && typeof k === "object" && !k.nodeType && !Array.isArray(k);
const mkEl = tag => (cls, ...kids) => (isAttrs(kids[0]) ? h(tag, { class: cls, ...kids[0] }, ...kids.slice(1)) : h(tag, { class: cls }, ...kids));
const div = mkEl("div"), span = mkEl("span");
const setKids = (el, ...k) => el.replaceChildren(...k.flat(Infinity).filter(x => x != null && x !== false));
const MODELS = [["sonnet", "Sonnet"], ["opus", "Opus"], ["haiku", "Haiku"]];
const modelName = id => (MODELS.find(m => m[0] === id) || [0, id || "Default"])[1];
const MODE_INFO = { ask: "Asks before it writes files or runs commands.", full: "Works without asking. Everything is still logged.", read: "Looks around, never changes anything." };
const INTER_INFO = { act: "Does the work.", plan: "Proposes a plan and waits for your OK.", review: "Reads and comments, changes nothing." };
const download = (name, text, type = "text/plain") => {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
};
const copyText = async (text, done = "Copied") => {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { toast("Couldn't reach the clipboard here. Use Save as a file instead."); }
};

/* A tiny, safe markdown: paragraphs, "- " lists, `code`, **bold**. Never innerHTML. */
function inline(s) {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).filter(Boolean).map(p =>
    p.length > 2 && p[0] === "`" ? h("code", { class: "ag-code" }, p.slice(1, -1))
      : p.length > 4 && p.startsWith("**") ? h("b", null, p.slice(2, -2)) : p);
}
function rich(text) {
  return String(text).split(/\n\n+/).map(par => {
    const L = par.split("\n");
    if (L.every(l => /^- /.test(l))) return h("ul", { class: "ag-ul" }, L.map(l => h("li", null, inline(l.slice(2)))));
    return h("p", null, L.flatMap((l, i) => (i ? [h("br"), ...inline(l)] : inline(l))));
  });
}

/* ───────────── settings (real list and defaults from apps/agent/manifest.json) ───────────── */
const DEF = {
  commands: "", agents: "", hooks: "", defaultMode: "ask", defaultModel: "", fallbackModel: "", easySteps: true, easyModel: "", defaultInteractionMode: "act",
  maxSteps: 25, goOn: false, maxConcurrentRuns: 3, followUp: "queue", research: false, defaultThinking: "off",
  tokenBudget: 1000000, costBudgetUsd: "", modelPrices: "", autoCompact: true,
  memory: true, rememberTasks: true, memoryPersonWide: true, memoryLearnQuietly: true, memoryMaxSavesPerRun: 5,
  memoryEpisodeDays: 30, memoryKeptDays: 90, memoryFactDays: 0, memoryFading: true, memoryForgetWithChat: true,
  memoryDream: "apply", memoryDreamModel: "", memoryOnePagerTokens: 1200, memoryDigests: true, memoryDigestWeeklyDays: 365, runHealth: true, failureAlerts: false, reportIssueChats: false, backgroundAi: false, backgroundModel: "", backgroundDailyBudgetUsd: "0.25",
};

/* ───────────── seed: memory, bots, playbooks ───────────── */
const seedMemory = () => ({
  items: [
    { id: "n1", scope: "me", kind: "remembered", text: "Prefers short answers, decision first", pin: true, about: "writing style", alt: "terse, brief, tl;dr", src: "You · 3 weeks ago" },
    { id: "n2", scope: "me", kind: "remembered", text: "Uses British spelling in documents", about: "writing style", alt: "colour, organise", src: "The agent · 2 weeks ago" },
    { id: "n3", scope: "workspace", kind: "remembered", text: "Releases ship on the first Tuesday of the month", about: "release process", alt: "ship date, cadence", src: "The agent · last month" },
    { id: "n4", scope: "workspace", kind: "remembered", text: "Release branches are cut from main, never from a feature branch", about: "release process", alt: "", src: "Another tool · last month", conflict: true },
    { id: "n5", scope: "project", project: "Mini platform", kind: "remembered", text: "Run `pnpm test --filter kit` before touching tokens", about: "testing", alt: "kit tests", src: "The agent · 5 days ago", kept: true },
    { id: "n6", scope: "project", project: "Mini platform", kind: "remembered", text: "The import job is capped at 3 workers", about: "import job", alt: "concurrency", src: "The agent · 2 days ago" },
    { id: "n7", scope: "project", project: "Mini platform", kind: "remembered", text: "Import workers are capped at three", about: "import job", alt: "", src: "An import · 2 days ago" },
    { id: "n8", scope: "project", project: "Planning", kind: "suggested", text: "Q3 planning docs live in /Planning/2026-Q3", about: "files", alt: "roadmap folder", src: "The agent · today" },
    { id: "n9", scope: "workspace", kind: "suggested", text: "Staging deploys need the VPN on", about: "deploys", alt: "", src: "The agent · today" },
    { id: "n10", scope: "workspace", kind: "faded", text: "The old CI used Node 16", about: "ci", alt: "", src: "The agent · 4 months ago" },
    { id: "n11", scope: "workspace", kind: "remembered", text: "The old rate limit was 100 requests a minute", about: "api", alt: "", src: "The agent · 5 months ago", replaced: "The rate limit is 300 a minute" },
    { id: "n12", scope: "chat", chat: "c1", kind: "remembered", text: "Internal-only entries are marked [internal] in the changelog", about: "changelog", alt: "", src: "The agent · today" },
    { id: "n13", scope: "workspace", kind: "task", text: "Grouped the 2.4 release notes by area and dropped internal entries", about: "release notes", alt: "", src: "Finished 2 h ago · kept 30 days" },
    { id: "n14", scope: "workspace", kind: "task", text: "Profiled the nightly import and found a missing index", about: "import job", alt: "", src: "Finished yesterday · kept 30 days" },
  ],
  files: [
    { path: "me/preferences.md", scope: "me", versions: [["You", "3 weeks ago", "Added “Prefers short answers”"], ["The agent", "2 weeks ago", "Added British spelling"]] },
    { path: "workspace/conventions.md", scope: "workspace", versions: [["The agent", "last month", "Added the release cadence"], ["Another tool", "last month", "Added the release-branch rule"]] },
    { path: "projects/mini-platform/notes.md", scope: "project", versions: [["The agent", "5 days ago", "Added the kit test command"], ["An import", "2 days ago", "Added the worker cap"]] },
  ],
  history: [
    { id: "h1", who: "The agent", t: "today 09:12", what: "Suggested “Staging deploys need the VPN on”" },
    { id: "h2", who: "You", t: "yesterday", what: "Pinned “Prefers short answers, decision first”" },
    { id: "h3", who: "An import", t: "2 days ago", what: "Added “Import workers are capped at three”" },
    { id: "h4", who: "Another tool", t: "last month", what: "Added “Release branches are cut from main”" },
  ],
  digests: { daily: "Yesterday: 2 notes added, 1 faded, 3 used. Most used: “Run pnpm test --filter kit…”.", weekly: "This week: 9 notes added, 2 merged, 1 replaced. The import job came up in 4 chats.", tomorrow: "Daily digest goes tomorrow at 08:00" },
  lastTidy: null,
});
const seedBots = () => [
  { id: "b1", name: "Dependency watch", persona: "Careful and terse. Reports only what needs action. Never upgrades a major version on its own.", tone: "Plain", model: "haiku", effort: "low", thinking: "off", skills: { "Read repository": true, "Search advisories": true, "Open pull request": false, "Send mail": true }, scopes: ["/apps", "/package.json"], mode: "ask", maxSteps: 15, budget: 200000, approve: true, schedule: { every: "Every day", time: "02:00", on: true }, triggers: [{ topic: "repo.push", filter: "branch == \"main\"" }], handoff: { next: "b2", when: "On success" }, resp: ["Keep lockfiles current", "Flag security advisories within a day"], fails: 0, lastRun: "2 h ago", lastErr: "", runs: [4, 5, 5, 6, 5, 7, 6], mail: { addr: "dependency-watch@bots.mini.local", senders: ["team@acme.dev", "ci@acme.dev"] }, rules: ["Never reply to automated senders", "Summarise in under 120 words"], waiting: [{ id: "w1", text: "Scheduled run at 02:00 — open pull request for 3 minor upgrades" }], ledger: [{ id: "l1", t: "2 h ago", s: "ok", note: "Checked 212 packages" }, { id: "l2", t: "yesterday", s: "ok", note: "Checked 212 packages, 1 advisory" }, { id: "l3", t: "2 days ago", s: "dead", note: "Registry timed out after 3 retries" }], wm: [{ k: "last_lockfile_hash", v: "9f2c…a71" }, { k: "ignored_advisories", v: "GHSA-xx-1, GHSA-xx-7" }], tests: [{ id: "t1", name: "Flags a high-severity advisory", input: "Package left-pad@1.0.0 has advisory HIGH", assert: "reply contains \"upgrade\"" }], paused: false },
  { id: "b2", name: "Release scribe", persona: "Writes release notes from merged pull requests, grouped by area, in plain words.", tone: "Friendly", model: "sonnet", effort: "medium", thinking: "off", skills: { "Read repository": true, "Search advisories": false, "Open pull request": true, "Send mail": false }, scopes: ["/CHANGELOG.md", "/docs"], mode: "ask", maxSteps: 25, budget: 400000, approve: true, schedule: { every: "Every week", time: "Mon 09:00", on: true }, triggers: [{ topic: "release.tagged", filter: "" }], handoff: { next: "", when: "On success" }, resp: ["Draft release notes for every tag"], fails: 1, lastRun: "3 days ago", lastErr: "Could not read CHANGELOG.md", runs: [1, 0, 2, 1, 1, 0, 1], mail: { addr: "release-scribe@bots.mini.local", senders: ["leads@acme.dev"] }, rules: ["Drop entries marked [internal]"], waiting: [], ledger: [{ id: "l4", t: "3 days ago", s: "fail", note: "Could not read CHANGELOG.md" }], wm: [{ k: "last_tag", v: "v2.4.0" }], tests: [], paused: false },
  { id: "b3", name: "Inbox triage", persona: "Sorts incoming support mail into themes and drafts replies for a human to send.", tone: "Warm", model: "sonnet", effort: "medium", thinking: "off", skills: { "Read repository": false, "Search advisories": false, "Open pull request": false, "Send mail": true }, scopes: ["mail:support"], mode: "read", maxSteps: 20, budget: 300000, approve: true, schedule: { every: "Every hour", time: "on the hour", on: false }, triggers: [{ topic: "mail.received", filter: "to == \"support\"" }], handoff: { next: "", when: "On success" }, resp: ["Tag every new message", "Draft replies for billing questions"], fails: 0, lastRun: "yesterday", lastErr: "", runs: [9, 11, 8, 12, 10, 3, 2], mail: { addr: "inbox-triage@bots.mini.local", senders: ["*@acme.dev"] }, rules: [], waiting: [], ledger: [{ id: "l5", t: "yesterday", s: "ok", note: "Tagged 14 messages" }], wm: [], tests: [], paused: true },
];
const READY_BOTS = [["Standup writer", "Collects yesterday's work into a short standup note."], ["PR babysitter", "Watches your pull requests and nudges stale ones."], ["Flaky test hunter", "Reruns failing tests and files an issue when it flakes."]];
const BOT_PACKS = [["Engineering pack", "Dependency watch, PR babysitter, Flaky test hunter"], ["Operations pack", "Inbox triage, Standup writer, Invoice checker"]];
const seedPlaybooks = () => [
  { id: "p1", name: "Release notes", note: "Group merged pull requests by area and write plain release notes.", published: true, inputs: [["Version", "2.4.0"], ["Since tag", "v2.3.0"]], review: ["Before writing the changelog", "Before opening the pull request"], tools: ["Read repository", "Browser", "Write files"], steps: ["Collect merged pull requests since the tag", "Group them by area", "Drop internal-only entries", "Write the notes and update the changelog"] },
  { id: "p2", name: "Weekly planning", note: "Turn open threads into a short plan for next week.", published: false, inputs: [["Week of", "Next Monday"]], review: ["Before sending the plan"], tools: ["Read documents", "Mail"], steps: ["Read open threads", "Cluster by theme", "Propose a plan"] },
  { id: "p3", name: "Bug triage", note: "Reproduce a reported bug and find the likely file.", published: true, inputs: [["Issue link", ""], ["Branch", "main"]], review: ["Before running any command"], tools: ["Read repository", "Terminal"], steps: ["Read the report", "Reproduce", "Locate the cause", "Suggest a fix"] },
];
const TEMPLATES = {
  "review-changes": "Review my uncommitted changes. List bugs first, then risks, then nits.",
  "plan-feature": "Plan this feature: list the steps, the files it touches and what could go wrong. Do not change anything yet.",
  "bug-hunt": "Find the cause of this bug. Reproduce it, narrow it down, and explain the fix before applying it.",
  "summarize-thread": "Summarize this thread in five lines: decisions, open questions, owners.",
  "write-tests": "Write tests for the code I have open. Cover the edge cases and keep them fast.",
};
const STARTERS = [["Review changes", "review-changes", "search"], ["Plan a feature", "plan-feature", "list"], ["Hunt a bug", "bug-hunt", "zap"], ["Summarize thread", "summarize-thread", "note"], ["Write tests", "write-tests", "check"], ["Explain this code", "Explain what the code I have open does, in plain words.", "code"], ["Draft release notes", "Draft the release notes for the next version from merged pull requests.", "doc"], ["Check dependencies", "Check which dependencies are outdated and which have advisories.", "box"]];

/* ───────────── stores ───────────── */
const P = M.persisted("agent", {
  settings: { ...DEF },
  ui: { inspector: false, tab: "run", filter: "all", project: "all", showAll: false, showArchived: false, current: "c1", follow: true },
  meta: {}, projects: ["Mini platform", "Planning"],
  memory: seedMemory(), bots: seedBots(), playbooks: seedPlaybooks(),
  tasks: { extra: [{ id: "x1", title: "Index the docs folder", state: "running", dry: true, tokens: 18200, taken: false, paused: false }, { id: "x2", title: "Weekly planning digest", state: "queued", dry: false, tokens: 0 }, { id: "x3", title: "Backfill mail labels", state: "queued", dry: true, tokens: 0 }], daily: [[12, 90], [9, 64], [15, 121], [7, 40], [18, 140], [11, 85], [6, 52]] },
});
const commit = () => P.set(s => ({ ...s }));
const setUI = p => { P.set(s => ({ ...s, ui: { ...s.ui, ...p } })); fire("ui"); };
const setting = k => (k in P.get().settings ? P.get().settings[k] : DEF[k]);
const setSetting = (k, v) => { P.set(s => ({ ...s, settings: { ...s.settings, [k]: v } })); fire("settings"); };
const uiv = () => P.get().ui;

/* Open views (one per pane showing Agent) hear about changes through this. */
const views = new Set();
const fire = (kind, id) => { for (const v of [...views]) v.on(kind, id); };
const curView = () => [...views].find(v => v.ctx.isFocused()) || [...views][0] || null;
function withView(fn) {
  const v = curView(); if (v) return fn(v);
  M.open("agent"); setTimeout(() => { const x = curView(); if (x) fn(x); }, 80);
}

/* ───────────── chats ───────────── */
const chats = [];
const mkChat = o => ({
  id: uid("c"), title: "", project: "", pinned: false, archived: false, bot: null, unread: false, forkOf: null, worktree: null,
  status: "idle", msgs: [], queue: [], draft: "", att: [], schedule: null, mode: null, inter: null, model: null, effort: null,
  research: null, ensemble: false, ctxPct: 12, tokens: 0, cost: 0, ts: NOW, tasks: [], goal: "", criteria: [], checkpoints: [],
  rules: [], pinnedCtx: [], staged: {}, branches: null, bi: 0, error: null, recovered: null, imagesLost: false, made: [], wt: null, ...o,
});
const chatById = id => chats.find(c => c.id === id) || null;
const modeOf = c => c.mode || setting("defaultMode");
const interOf = c => c.inter || setting("defaultInteractionMode");
const modelOf = c => c.model || setting("defaultModel") || "sonnet";
const effortOf = c => c.effort || "medium";
const researchOf = c => (c.research == null ? !!setting("research") : c.research);
const isActive = c => ["running", "waiting", "paused", "queued"].includes(c.status);
const clone = x => JSON.parse(JSON.stringify(x));
const titleOf = c => c.title || "New chat";
const saveMeta = c => P.set(s => ({ ...s, meta: { ...s.meta, [c.id]: { pinned: c.pinned, archived: c.archived, title: c.title, project: c.project } } }));
function touch(c, kind = "chat") { fire(kind, c.id); }
function push(c, m) { m.id = m.id || uid("m"); c.msgs.push(m); fire("chat", c.id); return m; }

/* hunks are written as lines whose first character is the marker: " " context, "-" removed, "+" added */
const hk = (head, ...ls) => ({ head, lines: ls.map(s => [s[0], s.slice(1)]) });
const mkFile = (path, ...hunks) => ({ path, hunks, inc: hunks.map(() => true), comments: {} });
const FILESETS = [
  () => [mkFile("CHANGELOG.md", hk("@@ -1,8 +1,12 @@", " # Changelog", " ", "-## 2.4.0", "-- Fixed the import crash", "-- [internal] Bumped the CI image", "+## 2.4.0", "+### Import", "+- Fixed a crash when a batch was empty", "+### Browser", "+- Tabs restore in the order you left them", " ", " ## 2.3.0")), mkFile("docs/changelog.md", hk("@@ -3,5 +3,6 @@", " The public page is built from CHANGELOG.md.", "-Last updated by hand.", "+Built by `scripts/changelog.mjs`; do not edit by hand.", " "))],
  () => [mkFile("apps/import/worker.ts", hk("@@ -41,7 +41,9 @@ export async function run()", " for (const batch of batches) {", "-  const db = await connect();", "+  // one connection for the whole run, not one per batch", "+  const db = shared ?? (shared = await connect());", "   await db.write(batch);", " }")), mkFile("db/migrations/0043_orders_index.sql", hk("@@ -0,0 +1,2 @@", "+create index concurrently orders_customer_idx", "+  on orders (customer_id);"))],
  () => [mkFile("packages/kit/src/tokens.css", hk("@@ -12,4 +12,4 @@", " :root {", "-  --muted: #6b6b76;", "+  --muted: #545663;", "   --faint: #8a8a94;", " }"), hk("@@ -58,3 +58,3 @@", " .dark {", "-  --muted: #a0a0ab;", "+  --muted: #b0b0ba;", " }")), mkFile("packages/kit/src/tokens.test.ts", hk("@@ -9,3 +9,6 @@", " it(\"keeps text readable\", () => {", "+  expect(contrast(\"--muted\", \"--ground\")).toBeGreaterThan(4.5);", "+  expect(contrast(\"--faint\", \"--ground\")).toBeGreaterThan(3);", " });"))],
];
const fileStats = f => f.hunks.reduce((a, hu, i) => { if (f.inc[i] !== false) for (const [t] of hu.lines) { if (t === "+") a.add++; else if (t === "-") a.del++; } return a; }, { add: 0, del: 0 });
const step = (name, input, result, extra) => ({ id: uid("s"), name, input, result, state: "ok", ...extra });
const FULL = "Here is the full output.\n\n" + Array.from({ length: 40 }, (_, i) => `line ${i + 1}: ${["checked entry", "kept entry", "dropped [internal] entry", "grouped under Import", "grouped under Browser"][i % 5]} #${100 + i}`).join("\n");

function seedChats() {
  const c1 = mkChat({ id: "c1", title: "Tidy the release notes", project: "Mini platform", pinned: true, ts: NOW - 4 * MIN, ctxPct: 71, tokens: 48200, cost: 0.41, goal: "Release notes for 2.4 and 2.3 are grouped by area with no internal entries", criteria: [["The public changelog page matches CHANGELOG.md", true], ["No [internal] entries remain", true], ["2.3 notes follow the same format", false]], checkpoints: [["Before editing CHANGELOG.md", "4 min ago"], ["After the 2.4 write", "3 min ago"]], rules: [["Allow", "Read file *"], ["Ask", "Write files in docs/*"], ["Deny", "Run command rm *"]], pinnedCtx: ["Style: plain words, no marketing"], made: ["CHANGELOG.md", "docs/changelog.md"], worktree: null });
  c1.tasks = [{ t: "Read the notes and the public page", done: true }, { t: "Group entries by area", done: true }, { t: "Drop internal-only entries", done: true }, { t: "Update docs/changelog.md", done: true }];
  const files = FILESETS[0](); files[0].comments["0:4"] = "Keep “Import” first, it is the biggest change.";
  const intro = "Tidy the release notes for 2.4: group by area, drop the internal-only entries, and check the public changelog page.";
  c1.msgs = [
    { kind: "user", text: intro, att: [{ kind: "file", name: "CHANGELOG.md" }], versions: [{ text: "Tidy the release notes for 2.4.", tail: [] }, { text: intro, tail: [] }], vi: 1 },
    { kind: "think", text: "The notes need grouping by area and the [internal] entries dropped. I should read CHANGELOG.md first, then compare it with what the public page shows.", secs: 6 },
    { kind: "asst", text: "I'll read the notes and the public page first, then propose the edits." },
    { kind: "tools", steps: [
      step("Read file", "CHANGELOG.md", "212 lines, 41 entries", { full: FULL }),
      step("Search", "\"[internal]\" in CHANGELOG.md", "9 matches"),
      step("Browser · read page", "https://docs.acme.dev/changelog", "The public page lists 32 entries.", { browser: true }),
      step("Subagent · explorer", "Find where the changelog page is generated", "scripts/changelog.mjs builds the page from CHANGELOG.md", { child: true }),
      step("Run command", "node scripts/changelog.mjs --check", "Error: missing --out", { state: "err" }),
      step("Run command", "node scripts/changelog.mjs --check --out /tmp/c", "OK: 32 entries match", {}),
    ] },
    { kind: "note", text: "You steered the run: keep the tone plain, no marketing words." },
    { kind: "tasks" },
    { kind: "approval", state: "allowed", action: "Write 2 files", detail: "CHANGELOG.md and docs/changelog.md", payload: { tool: "write_files", files: ["CHANGELOG.md", "docs/changelog.md"], bytes: 4120 } },
    { kind: "changes", state: "written", files },
    { kind: "escalation", from: "haiku", to: "sonnet", why: "The grouping needed more careful reasoning." },
    { kind: "asst", text: "Done. **32 public entries**, grouped under Import, Browser and Editor. I dropped 9 entries marked `[internal]` and the page check passes.\n\nOne thing to look at: “Tabs restore in the order you left them” could also be filed under Editor.", sources: [{ title: "Public changelog", url: "https://docs.acme.dev/changelog" }, { title: "CHANGELOG.md", url: "file:CHANGELOG.md" }], cost: { inTok: 21400, outTok: 3180, usd: 0.074, dur: 38, model: "sonnet", cached: 12000 }, escalated: true },
    { kind: "user", text: "Do the same for 2.3, but plan first.", att: [], versions: [{ text: "Do the same for 2.3, but plan first.", tail: [] }], vi: 0 },
    { kind: "plan", state: "approved", steps: ["Collect the 2.3 entries", "Group them by area", "Write the 2.3 section", "Open a pull request"] },
    { kind: "graph", nodes: [{ id: "n1", title: "Collect the 2.3 entries", deps: [], state: "done" }, { id: "n2", title: "Group them by area", deps: ["n1"], state: "failed", flaky: false }, { id: "n3", title: "Write the 2.3 section", deps: ["n2"], gate: true, state: "pending" }, { id: "n4", title: "Open a pull request", deps: ["n3"], gate: true, state: "pending" }] },
  ];
  c1.msgs.forEach(m => { m.id = uid("m"); });
  c1.branches = [c1.msgs, c1.msgs.slice(0, 3).map(x => ({ ...clone(x), id: uid("m") })), c1.msgs.slice(0, 5).map(x => ({ ...clone(x), id: uid("m") }))];
  c1.bi = 0;
  c1.timeline = [];

  const q = (id, title, project, ageMin, o = {}) => mkChat({ id, title, project, ts: NOW - ageMin * MIN, ...o });
  const reply = (u, a) => [{ kind: "user", text: u, att: [], versions: [{ text: u, tail: [] }], vi: 0 }, { kind: "asst", text: a, cost: { inTok: 5200, outTok: 640, usd: 0.012, dur: 9, model: "sonnet", cached: 0 } }];
  const c2 = q("c2", "Why is the nightly import slow?", "Mini platform", 1, { ctxPct: 38, queue: [{ id: uid("q"), text: "Then add the index and show me the diff." }] });
  c2.msgs = [{ kind: "user", text: "Why is the nightly import so slow?", att: [], versions: [{ text: "Why is the nightly import so slow?", tail: [] }], vi: 0 }];
  const c3 = q("c3", "Draft the Q3 plan", "Planning", 55, { unread: true });
  c3.msgs = reply("Draft the Q3 plan from the open threads.", "Here is a first draft.\n\n- **Theme 1:** make imports fast and boring\n- **Theme 2:** one calm Agent\n- **Theme 3:** fewer settings, better defaults\n\nI left owners blank. Tell me who should own what.");
  const c4 = q("c4", "Nightly dependency check", "", 130, { bot: "b1", ts: NOW - 130 * MIN });
  c4.msgs = reply("Run the nightly check.", "Checked 212 packages. **1 advisory** (medium) in `left-pad@1.0.0`. No action needed today.");
  const c5 = q("c5", "Fix the flaky checkout test", "Mini platform", 300, { forkOf: { id: "c1", title: "Tidy the release notes" } });
  c5.msgs = reply("Why does the checkout test fail one run in ten?", "It waits for a timer, not for the event. I'd wait on the `checkout:done` event instead.");
  const c6 = q("c6", "Move settings to JSON", "Mini platform", 600, { worktree: "agent/settings-json", wt: { branch: "agent/settings-json", dir: "../worktrees/settings-json" } });
  c6.msgs = reply("Move the settings file to JSON.", "I started on the branch `agent/settings-json`. The loader reads JSON now; migration is next.");
  const c7 = q("c7", "Old spike: websockets", "Planning", 60 * 24 * 12, { archived: true });
  c7.msgs = reply("Could we push updates over websockets?", "Yes, but polling is fine until we have more than 50 live viewers.");
  /* The edge states live one per chat, so no chat opens crowded: a schedule here, a failed send and a budget
     stop in c9, an interrupted run with a recovered draft and lost pictures in c10. */
  const userMsg = text => ({ kind: "user", text, att: [], versions: [{ text, tail: [] }], vi: 0 });
  const c8 = q("c8", "Summarise the support inbox", "Planning", 22, { ctxPct: 9, schedule: { text: "Every Monday 09:00 · summarise the support inbox", paused: false } });
  c8.msgs = reply("Summarise the support inbox from this week.", "**14 messages**, three themes:\n\n- Billing questions (6)\n- Import problems (5)\n- Feature requests (3)\n\nThe import problems all mention large files.");
  const c9 = q("c9", "Rename tokens in the kit", "Mini platform", 60 * 30);
  c9.msgs = reply("List every place `--muted` is used.", "Found **41 uses** in 17 files. Most are in `kit/src/rows.css`.");
  c9.msgs.push(userMsg("Now rename it to `--ink3` everywhere."), { kind: "failed", text: "Now rename it to `--ink3` everywhere." }, { kind: "budget" });
  const c10 = q("c10", "Explain the billing job", "Planning", 60 * 52, { recovered: "Also explain what happens when a charge fails", imagesLost: true });
  c10.msgs = reply("Explain the billing job in plain words.", "Once a day it adds up usage, applies the plan, and emails an invoice. Failed charges retry three times.");
  c10.msgs.push(userMsg("Draw the retry schedule as a table."), { kind: "interrupted" });
  chats.push(c1, c2, c3, c4, c5, c6, c7, c8, c9, c10);
  for (const c of chats) { const m = P.get().meta[c.id]; if (m) Object.assign(c, m); }
  chats.forEach(c => (c.msgs || []).forEach(m => { m.id = m.id || uid("m"); }));
}
seedChats();

/* ───────────── run engine: a run is a generator driven by timers, so pause/stop/steer are just flags ───────────── */
const runs = new Map(), slotQueue = [];
const SPEED = 1;
const activeCount = () => [...runs.values()].filter(r => r.c.status === "running").length;
function syncActivity() {
  const rs = [...runs.values()];
  const waiting = rs.filter(r => r.c.status === "waiting").length, running = rs.filter(r => r.c.status === "running").length;
  activity("agent", waiting ? { label: "Agent is waiting for you", app: "agent" } : running ? { label: running > 1 ? `Agent · ${running} runs` : "Agent is working", app: "agent" } : null);
}
function setStatus(R, s) { R.c.status = s; fire("chat", R.c.id); fire("list"); syncActivity(); }
function startRun(c, prompt, o = {}) {
  if (runs.has(c.id)) return;
  const R = { c, prompt, o, timer: 0, wait: null, steers: [], paused: false, dead: false, tokens: 0, step: 0, started: Date.now(), gen: null, kind: "" };
  runs.set(c.id, R); c.error = null; c.ts = Date.now();
  if (activeCount() >= clamp(+setting("maxConcurrentRuns") || 1, 1, 12)) { c.status = "queued"; slotQueue.push(R); fire("chat", c.id); fire("list"); return; }
  beginRun(R);
}
function beginRun(R) {
  R.kind = pickScenario(R.c, R.prompt, R.o.context);
  R.gen = SCN[R.kind](R, R.prompt, R.o);
  setStatus(R, "running"); advance(R);
}
function advance(R, val) {
  if (R.dead || R.paused) return;
  clearTimeout(R.timer);
  if (R.tokens > (+setting("tokenBudget") || 1e9)) return budgetStop(R);
  let r;
  try { r = R.gen.next(val); } catch (e) { return failRun(R, e); }
  if (r.done) return finishRun(R);
  const y = r.value;
  if (typeof y === "number") R.timer = setTimeout(() => advance(R), y * SPEED);
  else if (y && y.wait) {
    R.wait = y.wait; setStatus(R, "waiting");
    if (!R.c.unread && !views.size) R.c.unread = true;
    if (!isSeen(R.c)) notify({ title: `${titleOf(R.c)} needs you`, app: "agent" });
    if (y.timeout) R.timer = setTimeout(() => resolveWait(R, y.fallback), y.timeout);
  }
}
function resolveWait(R, val) {
  if (R.wait == null || R.dead) return;
  clearTimeout(R.timer); R.wait = null; setStatus(R, R.paused ? "paused" : "running"); advance(R, val);
}
const isSeen = c => [...views].some(v => v.chatId === c.id && v.ctx.isFocused());
function endRun(R) {
  R.dead = true; clearTimeout(R.timer); runs.delete(R.c.id);
  if (R.browserOn) { emit("agent:browser", { state: "stop" }); R.browserOn = false; }
  for (const m of R.c.msgs) { if (m.streaming) m.streaming = false; if (m.kind === "tools") m.steps.forEach(s => { if (s.state === "run") s.state = "err"; }); if (m.kind === "think" && m.state === "run") m.state = "done"; }
  R.c.status = "idle";
  const next = slotQueue.shift(); if (next && !next.dead) beginRun(next);
}
function finishRun(R) {
  const c = R.c, dur = Math.max(1, Math.round((Date.now() - R.started) / 1000));
  const last = [...c.msgs].reverse().find(m => m.kind === "asst");
  const inTok = 6000 + Math.round(R.tokens * 4), usdv = (inTok * 3 + R.tokens * 15) / 1e6;
  if (last && !last.cost) last.cost = { inTok, outTok: R.tokens, usd: usdv, dur, model: modelOf(c), cached: Math.round(inTok * 0.4) };
  c.tokens += inTok + R.tokens; c.cost += usdv; c.ctxPct = clamp(c.ctxPct + 6, 0, 98);
  c.timeline = (c.timeline || []); endRun(R);
  if (!isSeen(c)) { c.unread = true; notify({ title: `${titleOf(c)} finished`, app: "agent" }); }
  fire("chat", c.id); fire("list"); syncActivity();
  if (c.queue.length && !R.stopped) { const q = c.queue.shift(); setTimeout(() => sendNow(c, q.text, q.att), 500); }
}
function failRun(R, e) {
  console.error(e); R.c.error = String((e && e.message) || e); endRun(R); fire("chat", R.c.id); fire("list"); syncActivity();
}
function budgetStop(R) {
  push(R.c, { kind: "budget" }); R.stopped = true; endRun(R); fire("chat", R.c.id); fire("list"); syncActivity();
}
function stopRun(c, why) {
  const R = runs.get(c.id); if (!R) return;
  R.stopped = true; const i = slotQueue.indexOf(R); if (i >= 0) slotQueue.splice(i, 1);
  try { R.gen.return(); } catch { /* generator already finished */ }
  endRun(R); if (why) push(c, { kind: "note", text: why });
  fire("chat", c.id); fire("list"); syncActivity();
}
function pauseRun(c, why) {
  const R = runs.get(c.id); if (!R || R.paused || R.wait) return;
  R.paused = true; clearTimeout(R.timer); setStatus(R, "paused"); if (why) push(c, { kind: "note", text: why });
}
function resumeRun(c, why) {
  const R = runs.get(c.id); if (!R || !R.paused) return;
  R.paused = false; if (why) push(c, { kind: "note", text: why });
  setStatus(R, R.wait ? "waiting" : "running"); if (!R.wait) advance(R);
}
const reviewRequest = c => { const m = [...c.msgs].reverse().find(x => (x.kind === "approval" && x.state === "pending") || (x.kind === "plan" && x.state === "review") || (x.kind === "changes" && x.state === "pending")); return m || null; };

/* generator helpers */
function* think(R, text, secs = 3) {
  const m = push(R.c, { kind: "think", text, secs, state: "run" }); yield 900; m.state = "done"; fire("chat", R.c.id);
}
function* say(R, text, extra = {}) {
  const m = push(R.c, { kind: "asst", text: "", streaming: true, ...extra });
  const w = text.match(/\S+\s*/g) || [];
  for (let i = 0; i < w.length; i += 2) {
    m.text += w.slice(i, i + 2).join(""); R.tokens += 4; R.c.ctxPct = clamp(R.c.ctxPct + 0.08, 0, 98);
    fire("tick", R.c.id); yield 38;
  }
  m.streaming = false; fire("chat", R.c.id);
}
function toolGroup(c) { const l = c.msgs[c.msgs.length - 1]; return l && l.kind === "tools" ? l : push(c, { kind: "tools", steps: [] }); }
function* tool(R, name, input, result, ms = 700, extra = {}) {
  const s = step(name, input, result, { state: "run", ...extra, full: extra.full || (extra.big ? FULL : null) });
  toolGroup(R.c).steps.push(s); fire("chat", R.c.id); yield ms; if (s.state === "run") s.state = extra.fail ? "err" : "ok";
  R.step++; R.tokens += 60; fire("chat", R.c.id); return s;
}
function* child(R, name, task) {
  const s = step("Subagent · " + name, task, "", { state: "run", child: true, progress: 0 });
  toolGroup(R.c).steps.push(s); fire("chat", R.c.id);
  for (let i = 1; i <= 4 && !s.cancelled; i++) { yield 450; s.progress = i * 25; fire("chat", R.c.id); }
  s.state = s.cancelled ? "err" : "ok"; s.result = s.cancelled ? "Cancelled by you." : "Done. Found the slow stage and a missing index."; R.step++; fire("chat", R.c.id);
}
function* steerCheck(R) { while (R.steers.length) yield* say(R, `Noted: ${R.steers.shift()}. I'll adjust from here.`); }
const sources = [{ title: "Import job notes", url: "file:import/README.md" }, { title: "Postgres docs: CREATE INDEX", url: "https://postgresql.org/docs/current/sql-createindex.html" }];

function pickScenario(c, p, ctxArg) {
  if ((ctxArg && ctxArg.kind === "page") || /https?:\/\/|\b(web ?page|website|browse|this page|the page)\b/i.test(p)) return "browser";
  if (interOf(c) === "plan" || /\bplan\b/i.test(p)) return "plan";
  if (interOf(c) === "review" || /\breview\b/i.test(p)) return "review";
  if (/\b(change|fix|edit|write|rename|refactor|update|implement|add|remove|rewrite|tidy|apply)\b/i.test(p)) return "change";
  return "answer";
}
const SCN = {
  *answer(R, p, o) {
    yield* think(R, `Working out what “${snip(p, 40)}” needs. Looking at the code first, then the history, so the answer is grounded.`);
    yield* tool(R, "Search workspace", `query: "${snip(p, 30)}"`, "4 matches in 3 files: import/queue.ts, import/worker.ts, import/README.md", 800);
    yield* steerCheck(R);
    yield* tool(R, "Read file", "import/worker.ts", "184 lines. The worker loop opens a new connection for every batch.", 700, { big: true });
    if (o.long) {
      yield* child(R, "profiler", "Measure time per stage of the nightly import");
      yield* tool(R, "Run command", "pnpm import:profile --night", "load 41 s · write 6 min 12 s · index 38 min", 3600);
      yield* steerCheck(R);
      yield* tool(R, "Read file", "db/migrations/0042_orders.sql", "No index on orders(customer_id).", 3000);
    }
    yield* steerCheck(R);
    yield* say(R, `Here is what I found for “${snip(p, 40)}”.\n\n- The slow part is the **write stage**: a new connection is opened for every batch (\`import/worker.ts\`).\n- The **index stage** scans \`orders\` without an index on \`customer_id\`.\n- Both are cheap to fix and safe to ship separately.\n\nWant me to make the change?`, { sources });
  },
  *change(R, p) {
    const c = R.c;
    yield* think(R, `This needs edits. I'll read the files, prepare a change set, and ${modeOf(c) === "ask" ? "ask before writing" : "write it"}.`);
    yield* tool(R, "Read file", "apps/import/worker.ts", "184 lines", 700);
    yield* tool(R, "Search workspace", "connect(", "3 call sites", 600);
    c.tasks = [{ t: "Read the files involved", done: true }, { t: "Prepare the change set", done: false }, { t: "Write the files", done: false }, { t: "Run the tests", done: false }];
    push(c, { kind: "tasks" });
    yield* steerCheck(R);
    yield* say(R, "I'll make two changes: reuse one connection for the whole run, and add the missing index. Here is the change set.");
    c.tasks[1].done = true;
    const files = FILESETS[1 + (p.length % 2)]();
    const cs = push(c, { kind: "changes", files, state: "pending" });
    if (modeOf(c) === "read") {
      cs.state = "proposed";
      yield* say(R, "Read mode never writes, so nothing is changed. Switch to Ask or Full and send this again to apply it.");
      return;
    }
    if (modeOf(c) === "ask") {
      const ap = push(c, { kind: "approval", state: "pending", action: `Write ${files.length} files`, detail: files.map(f => f.path).join(" and "), payload: { tool: "write_files", files: files.map(f => f.path), bytes: 2380 } });
      const res = (yield { wait: "approval" }) || { d: "deny" };
      ap.state = res.d === "allow" ? "allowed" : res.d === "block" ? "blocked" : "denied";
      if (res.d === "block") c.rules.push(["Deny", "Write files"]);
      if (res.text) push(c, { kind: "note", text: `You steered the run: ${res.text}` });
      if (res.d !== "allow") { cs.state = "rejected"; yield* say(R, res.text ? `Understood. I'll rework it: ${res.text}.` : "Understood. I haven't written anything. Tell me what to do differently."); return; }
    }
    yield* tool(R, "Write files", files.map(f => f.path).join(", "), "Wrote " + files.length + " files", 900);
    cs.state = "written"; c.made.push(...files.map(f => f.path)); c.tasks[2].done = true;
    yield* tool(R, "Run command", "pnpm test --filter import", "12 passed", 1200);
    c.tasks[3].done = true;
    yield* say(R, "Done. Both files are written and the tests pass. You can revert it from the change set if you change your mind.");
  },
  *plan(R, p) {
    const c = R.c;
    yield* think(R, "Plan mode: I'll look around, then propose steps and wait for approval before anything changes.");
    yield* tool(R, "Read project layout", "apps/, packages/, docs/", "3 apps, 6 packages", 700);
    yield* say(R, `Here is my plan for “${snip(p, 40)}”.`);
    const pm = push(c, { kind: "plan", state: "review", steps: ["Read the current behaviour", "Write the change behind a flag", "Add tests", "Open a pull request"] });
    for (;;) {
      const r = (yield { wait: "plan" }) || { d: "exec" };
      if (r.d === "revise") { pm.steps.push(`Also: ${r.text}`); pm.state = "review"; fire("chat", c.id); continue; }
      pm.state = "approved"; c.inter = "act"; if (r.d === "full") c.mode = "full"; break;
    }
    const g = push(c, { kind: "graph", nodes: pm.steps.map((t, i) => ({ id: "n" + (i + 1), title: t, deps: i ? ["n" + i] : [], state: i ? "pending" : "ready", gate: i === pm.steps.length - 1, flaky: i === 2 })) });
    graphRefresh(g);
    yield* say(R, "Plan approved. The steps are below. Run the ready ones when you like.");
  },
  *review(R, p) {
    yield* think(R, "Review mode: reading only. I'll list what I find, most serious first.");
    yield* tool(R, "Git diff", "HEAD", "4 files, +61 −14", 700, { big: true });
    yield* tool(R, "Read file", "apps/import/worker.ts", "184 lines", 600);
    yield* say(R, "I read the diff and changed nothing.\n\n- **Bug:** `worker.ts` never closes the shared connection on error.\n- **Risk:** the new index is built without `concurrently` on the old migration.\n- **Nit:** two helper names differ only in case.\n\nSay the word and I'll fix the bug.", { sources: sources.slice(0, 1) });
  },
  *browser(R, p, o) {
    const c = R.c, url = (o.context && o.context.url) || (p.match(/https?:\/\/\S+/) || ["https://docs.acme.dev/changelog"])[0];
    yield* think(R, "This needs a web page. I'll ask the Browser for a tab.");
    R.browserOn = true; emit("agent:browser", { state: "request", task: snip(p, 60) });
    const ans = yield { wait: "browser", timeout: 2000, fallback: "allow" };
    if (ans === "deny") { R.browserOn = false; yield* say(R, "The Browser said no, so I'll answer from what I already know. I may be out of date."); return; }
    emit("agent:browser", { state: "start", task: snip(p, 60) });
    yield* tool(R, "Browser · open page", url, "Loaded “Changelog”", 1200, { browser: true });
    yield* tool(R, "Browser · read page", url, "32 entries, grouped by month", 1300, { browser: true });
    yield* steerCheck(R);
    emit("agent:browser", { state: "stop" }); R.browserOn = false;
    yield* say(R, `I read ${url}.\n\n- **32 entries**, newest first, grouped by month.\n- The latest is **2.4.0** (Import fixes, restored tabs).\n- Nothing on the page is marked internal.`, { sources: [{ title: "Changelog", url }] });
  },
};
on("browser:agent", ({ action }) => {
  const R = [...runs.values()].reverse().find(r => r.kind === "browser" || r.browserOn); if (!R) return;
  if (action === "allow" || action === "deny") resolveWait(R, action);
  else if (action === "pause") pauseRun(R.c, "Paused from the Browser.");
  else if (action === "resume") resumeRun(R.c, "Resumed from the Browser.");
  else if (action === "takeover") pauseRun(R.c, "You took over the browser.");
  else if (action === "handback") resumeRun(R.c, "You handed the browser back.");
  else if (action === "stop") { R.browserOn = false; stopRun(R.c, "Stopped from the Browser."); }
});

/* task graph: nodes become ready when their dependencies are done; gated nodes need an Approve */
function graphRefresh(g) {
  for (const n of g.nodes) if (n.state === "pending" && n.deps.every(d => g.nodes.find(x => x.id === d).state === "done")) n.state = n.gate ? "approval" : "ready";
}
function graphRun(c, g) {
  const ready = g.nodes.filter(n => n.state === "ready"); if (!ready.length) { toast("No steps are ready to run."); return; }
  ready.forEach(n => { n.state = "running"; });
  g.timer = setTimeout(() => {
    ready.forEach(n => { if (n.state !== "running") return; if (n.flaky) { n.flaky = false; n.state = "failed"; } else n.state = "done"; });
    graphRefresh(g); fire("chat", c.id);
    if (g.nodes.every(n => n.state === "done")) { push(c, { kind: "asst", text: "All plan steps are done." }); }
  }, 1300);
  fire("chat", c.id);
}
function graphStop(c, g) { clearTimeout(g.timer); g.nodes.forEach(n => { if (n.state === "running") n.state = "ready"; }); fire("chat", c.id); }

/* ───────────── sending: queue / steer / slash commands ───────────── */
function sendNow(c, text, att = [], o = {}) {
  const t = text.trim(); if (!t) return;
  if (!c.title) c.title = t.length > 44 ? t.slice(0, 43) + "…" : t;
  push(c, { kind: "user", text: t, att: att.slice(), versions: [{ text: t, tail: [] }], vi: 0 });
  c.draft = ""; c.att = []; c.ts = Date.now(); c.unread = false; c.recovered = null;
  fire("list"); startRun(c, t, o);
}
function submit(V, c, text, alt) {
  const t = text.trim(); if (!t) return false;
  if (t[0] === "/" && runSlash(V, c, t)) return true;
  const R = runs.get(c.id);
  if (R) {
    const steer = (setting("followUp") === "steer") !== !!alt;
    if (steer) { push(c, { kind: "note", text: `You steered the run: ${t}` }); R.steers.push(t); }
    else { c.queue.push({ id: uid("q"), text: t, att: c.att.slice() }); fire("chat", c.id); }
    c.draft = ""; c.att = []; return true;
  }
  sendNow(c, t, c.att);
  return true;
}
const SLASH = [
  ["schedule", "Run this on a schedule", "every Monday 9:00 summarise merged pull requests", (V, c, a) => { c.schedule = { text: a || "Every day 09:00", paused: false }; toast("Scheduled"); }],
  ["goal", "Set what this chat is for", "what success looks like", (V, c, a) => { c.goal = a; toast("Goal set"); }],
  ["resume", "Resume an interrupted run", "", (V, c) => resumeInterrupted(c)],
  ["plan", "Plan before acting", "", (V, c) => setInter(c, "plan")],
  ["act", "Do the work", "", (V, c) => setInter(c, "act")],
  ["review", "Read and comment only", "", (V, c) => setInter(c, "review")],
  ["compact", "Summarize older messages", "", (V, c) => compact(c)],
  ["fork", "Fork into a new chat", "", (V, c) => forkChat(V, c, c.msgs.length)],
  ["branch", "Branch from here", "", (V, c) => branchFrom(c, c.msgs.length)],
  ["clear", "Clear this chat", "", (V, c) => { stopRun(c); c.msgs = []; c.tasks = []; c.ctxPct = 5; touch(c); }],
  ["model", "Pick a model", "sonnet, opus or haiku", (V, c, a) => { const m = MODELS.find(x => x[0] === a.toLowerCase()); if (m) { c.model = m[0]; touch(c); toast(`Model: ${m[1]}`); } else V.optionsMenu(); }],
  ["effort", "Pick an effort", "low, medium, high or max", (V, c, a) => { if (["low", "medium", "high", "max"].includes(a)) { c.effort = a; touch(c); toast(`Effort: ${a}`); } else V.optionsMenu(); }],
  ["mode", "Ask, full or read", "ask, full or read", (V, c, a) => { if (MODE_INFO[a]) { c.mode = a; touch(c); toast(`Mode: ${a}`); } else V.optionsMenu(); }],
  ["bot", "Work with a bot", "bot name", (V) => openStudio(V)],
  ["memory", "Open memory", "", () => openMemory()],
  ["tasks", "Show tasks", "", (V) => V.go("tasks")],
  ["pin", "Pin or unpin this chat", "", (V, c) => { c.pinned = !c.pinned; saveMeta(c); fire("list"); }],
  ["export", "Copy this chat as Markdown", "", (V, c) => copyText(chatMarkdown(c), "Copied this chat as Markdown")],
];
function runSlash(V, c, t) {
  const [, name, arg = ""] = /^\/(\w+)\s*(.*)$/.exec(t) || [];
  const s = SLASH.find(x => x[0] === name); if (!s) return false;
  c.draft = ""; s[3](V, c, arg.trim()); fire("chat", c.id); return true;
}
function setInter(c, v) { c.inter = v; touch(c); toast(`${v[0].toUpperCase() + v.slice(1)} mode`); }
function compact(c) { const was = Math.round(c.ctxPct); c.ctxPct = clamp(c.ctxPct * 0.35, 4, 40); push(c, { kind: "note", text: `Summarized older messages. Context went from ${was}% to ${Math.round(c.ctxPct)}%.` }); }
function resumeInterrupted(c) {
  const i = c.msgs.findIndex(m => m.kind === "interrupted"); if (i >= 0) c.msgs.splice(i, 1);
  fire("chat", c.id); startRun(c, "continue from the last saved step", { long: false });
}

/* ───────────── chat operations ───────────── */
const projects = () => [...new Set([...P.get().projects, ...chats.map(c => c.project).filter(Boolean)])];
function newChat(V, o = {}) {
  let c = !o.worktree && chats.find(x => !x.title && !x.msgs.length && !x.archived && !x.worktree && !isActive(x));
  if (!c) { c = mkChat({ project: o.project != null ? o.project : (V && V.chat() ? V.chat().project : ""), ...o }); chats.unshift(c); }
  fire("list"); if (V) V.open(c.id); return c;
}
function worktreeDialog(V) {
  const branch = h("input", { class: "input", value: "agent/new-task", "aria-label": "Branch name" });
  const dir = h("input", { class: "input", value: "../worktrees/new-task", "aria-label": "Folder" });
  branch.addEventListener("input", () => { dir.value = "../worktrees/" + branch.value.replace(/^.*\//, ""); });
  dialog({ title: "New worktree thread", width: 420, body: div("ag-form", h("p", { class: "muted" }, "Its own branch and folder, so the agent can work without touching what you have open."), h("label", null, "Branch", branch), h("label", null, "Folder", dir)),
    actions: [{ label: "Cancel", kind: "ghost" }, { label: "Create thread", kind: "primary", run: () => { const b = branch.value.trim() || "agent/new-task"; const cur = V && V.chat(); const c = newChat(V, { worktree: b, wt: { branch: b, dir: dir.value }, project: cur ? cur.project : "" }); c.title = ""; fire("list"); toast(`Worktree on ${b}`); } }] });
}
function forkChat(V, c, idx, draft = "") {
  const f = mkChat({ project: c.project, forkOf: { id: c.id, title: titleOf(c) }, title: `${titleOf(c)} (fork)`, msgs: clone(c.msgs.slice(0, idx)), ctxPct: c.ctxPct, draft });
  f.msgs.forEach(m => { m.id = uid("m"); }); chats.unshift(f); fire("list"); if (V) V.open(f.id); toast("Forked into a new chat");
}
function branchFrom(c, idx, draft = "") {
  if (runs.has(c.id)) { toast("Stop the run before branching."); return; }
  if (!c.branches) { c.branches = [c.msgs]; c.bi = 0; }
  c.branches[c.bi] = c.msgs;
  const nm = clone(c.msgs.slice(0, idx)); nm.forEach(m => { m.id = uid("m"); });
  c.branches.push(nm); c.bi = c.branches.length - 1; c.msgs = nm; c.draft = draft; touch(c); fire("list"); toast(`Branch ${c.bi + 1} of ${c.branches.length}`);
}
function switchBranch(c, d) {
  if (!c.branches || c.branches.length < 2) return;
  if (runs.has(c.id)) { toast("Stop the run before switching branches."); return; }
  c.branches[c.bi] = c.msgs; c.bi = (c.bi + d + c.branches.length) % c.branches.length; c.msgs = c.branches[c.bi]; touch(c);
}
function goBranch(c, i) { if (i !== c.bi) switchBranch(c, i - c.bi); }
function userVersion(c, m, d) {
  const i = c.msgs.indexOf(m), n = m.versions.length; m.versions[m.vi].tail = c.msgs.slice(i + 1);
  m.vi = (m.vi + d + n) % n; m.text = m.versions[m.vi].text; c.msgs = [...c.msgs.slice(0, i + 1), ...m.versions[m.vi].tail]; touch(c);
}
function editResend(c, m, text) {
  const i = c.msgs.indexOf(m); if (runs.has(c.id)) stopRun(c);
  m.versions[m.vi].tail = c.msgs.slice(i + 1); m.versions.push({ text, tail: [] }); m.vi = m.versions.length - 1; m.text = text;
  c.msgs = c.msgs.slice(0, i + 1); touch(c); startRun(c, text);
}
function rewindFiles(c, idx) {
  confirm({ title: "Rewind files?", text: "Files go back to how they were before this message. Your chat stays as it is.", confirmLabel: "Rewind files", danger: true }).then(ok => {
    if (!ok) return;
    c.msgs.slice(idx).forEach(m => { if (m.kind === "changes" && m.state === "written") m.state = "reverted"; });
    c.made = []; push(c, { kind: "note", text: "Files rewound to before that message." }); toast("Files rewound");
  });
}
function renameChat(c) { prompt({ title: "Rename chat", label: "Title", value: titleOf(c), confirmLabel: "Rename" }).then(v => { if (v && v.trim()) { c.title = v.trim(); saveMeta(c); fire("list"); touch(c); } }); }
function setProject(c, p) { c.project = p; saveMeta(c); fire("list"); touch(c); }
function projectItems(c) {
  return [{ label: "No project", checked: !c.project, run: () => setProject(c, "") }, ...projects().map(p => ({ label: p, checked: c.project === p, run: () => setProject(c, p) })), "-",
    { label: "New project…", icon: "plus", run: () => prompt({ title: "New project", label: "Name", confirmLabel: "Create" }).then(v => { if (v && v.trim()) { P.set(s => ({ ...s, projects: [...s.projects, v.trim()] })); setProject(c, v.trim()); } }) }];
}
function archiveChat(V, c, on) {
  if (on) stopRun(c); c.archived = on; saveMeta(c); fire("list"); if (on && V && V.chatId === c.id) V.open(nextChat(c.id));
  toast(on ? "Archived" : "Restored", { action: { label: "Undo", run: () => { c.archived = !on; saveMeta(c); fire("list"); } } });
}
const visibleChats = () => chats.filter(c => !c.archived);
function nextChat(excl) { const l = visibleChats().filter(c => c.id !== excl); return (l[0] || newChat(null)).id; }
function deleteChat(V, c) {
  const forget = h("input", { type: "checkbox", checked: !!setting("memoryForgetWithChat") });
  dialog({ title: `Delete “${snip(titleOf(c), 30)}”?`, width: 420, body: div("ag-form", h("p", null, "This removes the chat and its history. It can't be undone."), h("label", { class: "ag-check" }, forget, "Also forget what only this chat taught"), h("p", { class: "muted" }, c.bot ? "Files the bot created are kept." : "Files the agent created are kept.")),
    actions: [{ label: "Cancel", kind: "ghost" }, { label: "Delete", kind: "danger", run: () => {
      stopRun(c); const nx = V && V.chatId === c.id ? nextChat(c.id) : null;
      if (forget.checked) P.get().memory.items = P.get().memory.items.filter(n => n.chat !== c.id);
      chats.splice(chats.indexOf(c), 1); commit(); fire("list"); fire("memory"); if (nx) V.open(nx); toast("Chat deleted");
    } }] });
}
const chatItems = (V, c) => [
  { heading: `Actions for chat “${snip(titleOf(c), 26)}”` },
  { label: "Rename", icon: "edit", run: () => renameChat(c) },
  { label: c.pinned ? "Unpin" : "Pin", icon: "pin", run: () => { c.pinned = !c.pinned; saveMeta(c); fire("list"); } },
  { label: `Project: ${c.project || "none"}`, icon: "folder", items: projectItems(c) },
  { label: c.archived ? "Unarchive" : "Archive", icon: "box", run: () => archiveChat(V, c, !c.archived) },
  "-", { label: "Delete…", icon: "trash", danger: true, run: () => deleteChat(V, c) },
];
function chatMarkdown(c) {
  const out = [`# ${titleOf(c)}`, ""];
  for (const m of c.msgs) {
    if (m.kind === "user") out.push("## You", "", m.text, "");
    else if (m.kind === "asst") out.push("## Agent", "", m.text, "");
    else if (m.kind === "tools") out.push(`_Used ${m.steps.length} tools: ${m.steps.map(s => s.name).join(", ")}_`, "");
    else if (m.kind === "note") out.push(`> ${m.text}`, "");
    else if (m.kind === "changes") out.push(`_Change set: ${m.files.map(f => f.path).join(", ")} (${m.state})_`, "");
  }
  return out.join("\n");
}
const traceJSON = c => JSON.stringify({ chat: c.id, title: titleOf(c), model: modelOf(c), tokens: c.tokens, costUsd: +c.cost.toFixed(4), events: c.msgs.map(m => ({ kind: m.kind, text: m.text, steps: m.steps && m.steps.map(s => ({ name: s.name, input: s.input, state: s.state })) })) }, null, 2);
const slug = c => titleOf(c).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "chat";
const saveMarkdown = c => { download(`${slug(c)}.md`, chatMarkdown(c), "text/markdown"); toast("Saved as a Markdown file"); };
const exportTrace = c => { download(`${slug(c)}-trace.json`, traceJSON(c), "application/json"); toast("Trace exported"); };
const traceSheet = (c, label) => sheet({ title: `Trace · ${label}`, width: 560, body: h("pre", { class: "ag-pre" }, traceJSON(c).slice(0, 1800)) });
const CYCLE = ["act", "plan", "review"];

function thisChatItems(V, c) {
  return [
    { label: "Rename", icon: "edit", run: () => renameChat(c) },
    { label: c.pinned ? "Unpin" : "Pin", icon: "pin", run: () => { c.pinned = !c.pinned; saveMeta(c); fire("list"); } },
    { label: `Project: ${c.project || "none"}`, icon: "folder", items: projectItems(c) },
    { label: "Fork into a new chat", icon: "branch", run: () => forkChat(V, c, c.msgs.length) },
    { label: "Branches", icon: "layers", items: [...(c.branches || [c.msgs]).map((b, i) => ({ label: `Branch ${i + 1}`, hint: i === c.bi ? "this one" : "", checked: i === c.bi, run: () => goBranch(c, i) })), "-", { label: "New branch from the end", icon: "plus", run: () => branchFrom(c, c.msgs.length) }] },
    { label: "Rewind files", icon: "history", run: () => rewindFiles(c, 0) },
    "-",
    { label: "Copy as Markdown", icon: "copy", kbd: "mod+shift+e", run: () => copyText(chatMarkdown(c), "Copied this chat as Markdown") },
    { label: "Save as Markdown file", icon: "download", run: () => saveMarkdown(c) },
    { label: "Export trace", icon: "doc", run: () => exportTrace(c) },
    "-",
    { label: c.archived ? "Unarchive" : "Archive", icon: "box", run: () => archiveChat(V, c, !c.archived) },
    { label: "Delete…", icon: "trash", danger: true, run: () => deleteChat(V, c) },
  ];
}
function viewMenu(V) {
  const c = V.chat();
  return [
    { label: "New chat", icon: "plus", kbd: "mod+shift+o", run: () => newChat(V) },
    { label: "New…", icon: "plus", items: newItems(V) }, "-",
    { label: "Tasks", icon: "list", run: () => V.go("tasks") },
    { label: "Playbooks", icon: "book", run: () => V.go("playbooks") },
    { label: "Bots", icon: "agent", items: [{ label: "Bot Studio", kbd: "mod+shift+b", run: () => openStudio(V) }, { label: "Bot mail", icon: "mail", run: () => V.go("botmail") }, { label: "Bot work", icon: "clock", run: () => V.go("botwork") }] },
    { label: "Memory", icon: "db", kbd: "mod+shift+m", run: () => openMemory() }, "-",
    c && { label: "This chat", icon: "note", items: thisChatItems(V, c) },
    { label: "Inspector", icon: "sidepanel", items: ["run", "plan", "changes", "timeline", "context", ...(c && c.bot ? ["bot"] : [])].map(t => ({ label: TABNAME[t], kbd: t === "run" ? "mod+i" : t === "changes" ? "mod+shift+d" : t === "timeline" ? "mod+shift+l" : "", checked: uiv().inspector && uiv().tab === t, run: () => V.inspect(t) })) }, "-",
    { label: "Follow prompts from Remote", checked: uiv().follow, run: () => setUI({ follow: !uiv().follow }) },
    { label: "Agent settings…", icon: "gear", run: () => M.settings.open("Agent") },
    { label: "Keyboard shortcuts", icon: "keyboard", kbd: "mod+/", run: () => M.commands.run("shell", "shortcuts") },
  ];
}
const newItems = V => [
  { label: "New chat", icon: "plus", run: () => newChat(V) },
  { label: "New worktree thread", hint: "its own branch and folder", icon: "branch", kbd: "mod+shift+w", run: () => worktreeDialog(V) },
  { label: "New bot", icon: "agent", run: () => newBot(V) },
];
const TABNAME = { run: "Run", plan: "Plan", changes: "Changes", timeline: "Timeline", context: "Context", bot: "Bot" };

/* ───────────── commands (shortcut keys, ⌘K and the shortcuts sheet all read this) ───────────── */
const A = fn => () => withView(v => fn(v, v.chat()));
const cmd = (id, title, run, o = {}) => ({ id, title, group: "Agent", run: A(run), ...o });
commands.add("agent", [
  cmd("inspector", "Show or hide the inspector", v => v.inspect(), { kbd: "mod+i", icon: "sidepanel" }),
  cmd("studio", "Open Bot Studio", v => openStudio(v), { kbd: "mod+shift+b", icon: "agent" }),
  cmd("memory", "Open memory", () => openMemory(), { kbd: "mod+shift+m", icon: "db" }),
  cmd("cycle", "Cycle Act, Plan, Review", (v, c) => c && setInter(c, CYCLE[(CYCLE.indexOf(interOf(c)) + 1) % 3]), { kbd: "mod+shift+y", icon: "refresh" }),
  cmd("copy-md", "Copy this chat as Markdown", (v, c) => c && copyText(chatMarkdown(c), "Copied this chat as Markdown"), { kbd: "mod+shift+e", icon: "copy" }),
  cmd("prev-branch", "Previous branch", (v, c) => c && switchBranch(c, -1), { kbd: "mod+shift+[" }),
  cmd("next-branch", "Next branch", (v, c) => c && switchBranch(c, 1), { kbd: "mod+shift+]" }),
  cmd("prev-chat", "Previous chat", (v, c) => v.step(-1), { kbd: "mod+alt+up", icon: "up" }),
  cmd("next-chat", "Next chat", (v, c) => v.step(1), { kbd: "mod+alt+down", icon: "down" }),
  cmd("new-chat", "New chat", v => newChat(v), { kbd: "mod+shift+o", icon: "plus" }),
  cmd("new-worktree", "New worktree thread", v => worktreeDialog(v), { kbd: "mod+shift+w", icon: "branch" }),
  cmd("changes", "Show the changes", v => v.inspect("changes", true), { kbd: "mod+shift+d", icon: "edit" }),
  cmd("timeline", "Show this chat's timeline", v => v.inspect("timeline", true), { kbd: "mod+shift+l", icon: "history" }),
  cmd("review", "Review the request the run is waiting on", (v, c) => c && v.reviewRequest(), { kbd: "mod+shift+enter", icon: "eye" }),
  cmd("stop", "Stop the run", (v, c) => { if (c && runs.has(c.id)) stopRun(c, "Stopped."); }, { kbd: "mod+.", icon: "stop" }),
  cmd("tasks", "Agent tasks", v => v.go("tasks"), { icon: "list" }),
  cmd("playbooks", "Playbooks", v => v.go("playbooks"), { icon: "book" }),
  cmd("botmail", "Bot mail", v => v.go("botmail"), { icon: "mail" }),
  cmd("botwork", "Bot work", v => v.go("botwork"), { icon: "clock" }),
  cmd("rename", "Rename this chat", (v, c) => c && renameChat(c), { icon: "edit" }),
  cmd("pin", "Pin or unpin this chat", (v, c) => { if (c) { c.pinned = !c.pinned; saveMeta(c); fire("list"); } }, { icon: "pin" }),
  cmd("fork", "Fork this chat", (v, c) => c && forkChat(v, c, c.msgs.length), { icon: "branch" }),
  cmd("save-md", "Save this chat as a Markdown file", (v, c) => c && saveMarkdown(c), { icon: "download" }),
  cmd("trace", "Export trace", (v, c) => c && exportTrace(c), { icon: "doc" }),
  cmd("archive", "Archive this chat", (v, c) => c && archiveChat(v, c, true), { icon: "box" }),
  cmd("compact", "Summarize older messages", (v, c) => c && compact(c), { icon: "layers" }),
  cmd("follow", "Follow prompts from Remote: on or off", () => setUI({ follow: !uiv().follow }), { icon: "sync" }),
  cmd("settings", "Agent settings", () => M.settings.open("Agent"), { icon: "gear" }),
  cmd("remote-test", "Receive a test prompt from Remote", () => emit("remote:prompt", { prompt: "Summarise what changed on main since Friday." }), { icon: "laptop" }),
  ...Object.keys(TEMPLATES).map(k => cmd("tpl-" + k, `Template: ${k}`, v => v.useText(TEMPLATES[k]), { icon: "wand" })),
]);
commands.provider(q => {
  const s = q.trim().toLowerCase();
  // nothing typed yet: the chats you have, so the Chats scope is a chat switcher
  return chats.filter(c => s ? titleOf(c).toLowerCase().includes(s) : !c.archived).slice(0, s ? 6 : 12).map(c => ({ icon: c.bot ? "agent" : "note", title: titleOf(c), hint: c.archived ? "Archived chat" : "Agent chat", run: () => gotoChat(c.id) }));
});
function gotoChat(id) {
  setUI({ current: id });
  const v = curView(); if (v) { M.open("agent"); v.open(id); } else M.open("agent");
}
on("remote:prompt", ({ prompt }) => {
  const f = uiv().follow, c = mkChat({ title: snip(prompt, 40), project: "" }); chats.unshift(c);
  if (f) { const v = curView(); if (v) v.open(c.id); else { setUI({ current: c.id }); M.open("agent"); } sendNow(c, prompt); toast("A prompt from Remote opened here"); }
  else { c.unread = true; fire("list"); sendNow(c, prompt); toast("Remote started a chat", { action: { label: "Open", run: () => gotoChat(c.id) } }); }
});

/* ───────────── settings ("Agent" section, grouped; real keys from manifest.json) ───────────── */
const head = t => h("div", { class: "ag-sethead" }, t);
const sTxt = (k, ph, w = 220) => h("input", { class: "input", value: setting(k), placeholder: ph || "", "aria-label": k, style: { width: w + "px" }, onchange: e => setSetting(k, e.target.value) });
const sNum = (k, min = 0) => h("input", { class: "input", type: "number", min, value: setting(k), "aria-label": k, style: { width: "110px" }, onchange: e => setSetting(k, Math.max(min, +e.target.value || 0)) });
const sSel = (k, opts) => ui.select(opts, setting(k), v => setSetting(k, v), k);
const sSw = k => ui.toggle(setting(k), v => setSetting(k, v), k);
settings.add("Agent", () => [
  head("Files"),
  ui.setRow("Command files", "Folders with your own slash commands", sTxt("commands", ".agent/commands")),
  ui.setRow("Agent files", "Folders with agent definitions", sTxt("agents", ".agent/agents")),
  ui.setRow("Hooks", "A file of commands to run around tool calls", sTxt("hooks", ".agent/hooks.json")),
  head("Run defaults"),
  ui.setRow("Default mode", "Ask checks first, Full doesn't, Read only looks", sSel("defaultMode", [["ask", "Ask"], ["full", "Full"], ["read", "Read"]])),
  ui.setRow("Default model", "Empty means Sonnet", sSel("defaultModel", [["", "Sonnet"], ["opus", "Opus"], ["haiku", "Haiku"]])),
  ui.setRow("Use a cheaper model for easy steps", "Your chat's own model still writes every reply", sSw("easySteps")),
  ui.setRow("Fallback model", "Used when the first one is down", sSel("fallbackModel", [["", "None"], ["haiku", "Haiku"], ["sonnet", "Sonnet"]])),
  ui.setRow("Act, plan or review", "How a new chat starts", sSel("defaultInteractionMode", [["act", "Act"], ["plan", "Plan"], ["review", "Review"]])),
  ui.setRow("Max steps per run", "", sNum("maxSteps", 1)),
  ui.setRow("Keep going on a long job", "While its checklist is getting done, up to four times as far", sSw("goOn")),
  ui.setRow("Runs at once", "More wait for a free slot", sNum("maxConcurrentRuns", 1)),
  ui.setRow("A message while the agent is working", "Enter does this. Alt+Enter does the other.", sSel("followUp", [["queue", "Queue it"], ["steer", "Steer the run"]])),
  ui.setRow("Research mode by default", "", sSw("research")),
  ui.setRow("Thinking", "", sSel("defaultThinking", [["off", "Off"], ["on", "On"], ["hard", "Hard"]])),
  head("Budgets"),
  ui.setRow("Token budget per run", "A run asks you when it has used this many", sNum("tokenBudget", 1000)),
  ui.setRow("Spending limit per run (USD)", "A run asks you before it goes over this", sTxt("costBudgetUsd", "e.g. 2.00", 110)),
  ui.setRow("Model prices (JSON)", "Overrides the built-in prices", h("textarea", { class: "input", rows: 2, placeholder: "{\"sonnet\": {\"in\": 3, \"out\": 15}}", "aria-label": "Model prices (JSON)", style: { width: "240px" }, onchange: e => { try { if (e.target.value.trim()) JSON.parse(e.target.value); setSetting("modelPrices", e.target.value); } catch { toast("That isn't valid JSON."); } } }, setting("modelPrices"))),
  head("Context"),
  ui.setRow("Summarize long chats automatically", "Older messages are folded into a summary", sSw("autoCompact")),
  head("Memory"),
  ui.setRow("Use memory", "", sSw("memory")),
  ui.setRow("Remember finished tasks", "", sSw("rememberTasks")),
  ui.setRow("Preferences follow me", "Across workspaces. Organizations never see them.", sSw("memoryPersonWide")),
  ui.setRow("Learn while it works", "Suggestions appear without asking", sSw("memoryLearnQuietly")),
  ui.setRow("Most saves per task", "", sNum("memoryMaxSavesPerRun", 0)),
  ui.setRow("Keep finished tasks (days)", "", sNum("memoryEpisodeDays", 1)),
  ui.setRow("Keep tasks you kept (days)", "", sNum("memoryKeptDays", 1)),
  ui.setRow("Drop unused facts after (days)", "0 means never", sNum("memoryFactDays", 0)),
  ui.setRow("Fade unused items", "They leave the agent's view before they are deleted", sSw("memoryFading")),
  ui.setRow("Deleting a chat forgets what only it taught", "", sSw("memoryForgetWithChat")),
  ui.setRow("Tidy memory each day", "Merge duplicates, fade what nobody uses", sSel("memoryDream", [["apply", "Apply the changes"], ["propose", "Only suggest"], ["off", "Off"]])),
  ui.setRow("Model for tidying", "Empty means the default model", sSel("memoryDreamModel", [["", "Default"], ["haiku", "Haiku"], ["sonnet", "Sonnet"]])),
  ui.setRow("Memory summary size (tokens)", "The one-pager at the top of each prompt", sNum("memoryOnePagerTokens", 200)),
  ui.setRow("Daily and weekly digests", "", sSw("memoryDigests")),
  ui.setRow("Keep weekly digests (days)", "", sNum("memoryDigestWeeklyDays", 7)),
  ui.setRow("Notice when a run goes wrong", "A Noticed line under a run that went wrong, and repeated problems in the Issues tab", sSw("runHealth")),
  ui.setRow("Tell me when a bot fails while I am away", "A short top-bar notice; nothing is shown while do-not-disturb is on", sSw("failureAlerts")),
  ui.setRow("Let chats flag problems", "Bots can already note a problem with a run; this lets chats do it too. The notes stay on this device", sSw("reportIssueChats")),
  ui.setRow("Let Mini read finished runs with a cheaper model", "Used only when you press What went wrong? on a run; nothing is sent on its own", sSw("backgroundAi")),
  ui.setRow("Model for background reading", "provider::model; empty means none chosen", sTxt("backgroundModel", "provider::model")),
  ui.setRow("Background reading limit per day (USD)", "0 turns it off", sTxt("backgroundDailyBudgetUsd", "0.25", 90)),
]);

/* ───────────── the view ───────────── */
const openSet = new Set();
const tgl = id => { if (openSet.has(id)) openSet.delete(id); else openSet.add(id); };
const attIcon = { file: "file", image: "eye", bot: "agent", skill: "wand", memory: "db", doc: "doc", run: "play", page: "globe", context: "link" };
const attChip = (a, onRemove) => h("span", { class: "chip ag-att" }, icon(attIcon[a.kind] || "file", 12), a.name, onRemove ? h("button", { type: "button", class: "ag-x", tip: `Remove ${a.name}`, onclick: onRemove }, icon("x", 10)) : null);
const meta = (...k) => span("ag-meta", ...k);
const kv = (label, ...val) => div("ag-kv", span("ag-k", label), span("ag-v", ...val));
const pre = t => h("pre", { class: "ag-pre" }, t);

function mountView(ctx) {
  const cur0 = chatById(uiv().current);
  const V = { ctx, chatId: cur0 && !cur0.archived ? cur0.id : nextChat(), page: null, editing: null, search: "", searchOpen: false, studio: { bot: null, section: "fleet" }, mem: null };
  V.chat = () => chatById(V.chatId);
  V.open = id => {
    const old = V.chat(), c = chatById(id); if (!c) return;
    if (old && old.id !== id && !old.title && !old.msgs.length && !isActive(old) && chats.length > 1 && ![...views].some(x => x !== V && x.chatId === old.id)) chats.splice(chats.indexOf(old), 1);
    V.chatId = id; V.page = null; V.editing = null; c.unread = false; fire("list"); setUI({ current: id });
  };
  V.go = page => { V.page = page; drawAll(); };
  V.inspect = (tab, force) => {
    const u = uiv(), c = V.chat(); if (tab === "bot" && !(c && c.bot)) tab = "run";
    if (!tab) return setUI({ inspector: !u.inspector });
    if (force || !u.inspector || u.tab !== tab) setUI({ inspector: true, tab }); else setUI({ inspector: false });
  };
  V.step = d => { const l = visibleChats().sort((a, b) => b.ts - a.ts), i = l.findIndex(c => c.id === V.chatId); if (l.length) V.open(l[(i + d + l.length) % l.length].id); };
  V.useText = t => { V.page = null; drawAll(); V.cmp && V.cmp.insert(t); };
  V.reviewRequest = () => {
    const c = V.chat(), m = reviewRequest(c); if (!m) { toast("Nothing is waiting for you."); return; }
    V.page = null; if (!V.thread) drawAll(); const e = V.thread && V.thread.querySelector(`[data-mid="${m.id}"]`); if (e) { e.scrollIntoView({ block: "center" }); e.classList.add("ag-flash"); setTimeout(() => e.classList.remove("ag-flash"), 1200); }
  };
  V.optionsMenu = anchor => V.cmp && V.cmp.options(anchor);
  V.on = (kind, id) => {
    const c = V.chat(); if (!c) return;
    if (kind === "tick") { if (id === c.id) tick(); return; }
    if (kind === "chat" && id === c.id) { if (V.page) return; drawBar(); drawBanners(); drawThread(); V.cmp && V.cmp.sync(); drawInspector(); }
    else if (kind === "list") { drawSide(); drawBar(); if (!V.page && V.cmp) V.cmp.sync(); }
    else if (kind === "ui") drawAll();
    else if (kind === "page") { if (V.page) drawMain(); }
    else if (kind === "settings") { drawBar(); V.cmp && V.cmp.sync(); drawInspector(); }
  };

  /* bar: field = chat title, chips only while they apply, two quiet actions */
  function drawBar() {
    const c = V.chat(), pg = V.page;
    ctx.nav.replaceChildren(...(pg ? [iconBtn({ icon: "left", tip: "Back to the chat", onclick: () => V.go(null) })] : []));
    ctx.field.replaceChildren(...[pg ? span("ag-ftitle", PAGE_TITLE[pg]) : c.title ? h("button", { class: "ag-ftitle", type: "button", tip: "Switch chat · double-click to rename", onclick: e => chatSwitcher(V, e.currentTarget), ondblclick: () => renameChat(c) }, c.title, icon("down", 12)) : null].filter(Boolean));
    ctx.setTitle(pg ? PAGE_TITLE[pg] : titleOf(c));
    const chips = [];
    if (!pg) {
      const R = runs.get(c.id);
      if (c.status === "running") chips.push(h("button", { class: "chip ag-chip-run", type: "button", tip: "Working. Click to stop (⌘.)", onclick: () => stopRun(c, "Stopped.") }, span("pulse"), "Working…"));
      else if (c.status === "waiting") chips.push(h("button", { class: "chip ag-chip-wait", type: "button", tip: "Review the request (⇧⌘↵)", onclick: () => V.reviewRequest() }, icon("hand", 12), "Waiting for you"));
      else if (c.status === "paused") chips.push(h("button", { class: "chip", type: "button", tip: "Paused. Click to resume", onclick: () => resumeRun(c) }, icon("pause", 12), "Paused"));
      else if (c.status === "queued") chips.push(span("chip", icon("clock", 12), "Waiting for a free slot"));
      if (interOf(c) !== "act") chips.push(h("button", { class: "chip", type: "button", tip: `${interOf(c) === "plan" ? "Plan" : "Review"} mode. Click to switch back to Act`, onclick: () => setInter(c, "act") }, interOf(c) === "plan" ? "Plan" : "Review"));
      if (c.branches && c.branches.length > 1) chips.push(span("chip ag-branch", iconBtn({ icon: "left", tip: "Previous branch", size: 12, onclick: () => switchBranch(c, -1) }), h("button", { type: "button", class: "ag-bn", tip: c.showBranches ? "Hide the branches" : "Show the branches", "aria-expanded": String(!!c.showBranches), onclick: () => { c.showBranches = !c.showBranches; fire("chat", c.id); } }, `${c.bi + 1}/${c.branches.length}`), iconBtn({ icon: "right", tip: "Next branch", size: 12, onclick: () => switchBranch(c, 1) })));
      if (c.forkOf) chips.push(h("button", { class: "chip", type: "button", tip: `Forked from “${c.forkOf.title}”. Click to open it`, onclick: () => chatById(c.forkOf.id) && V.open(c.forkOf.id) }, icon("branch", 12), "Fork"));
      if (c.wt) chips.push(h("button", { class: "chip", type: "button", tip: "Worktree actions", onclick: e => menu(e.currentTarget, worktreeItems(V, c), { align: "end" }) }, icon("folder", 12), `Worktree on ${c.wt.branch}`));
      if (!uiv().follow) chips.push(h("button", { class: "chip", type: "button", tip: "Prompts from Remote don't open here. Click to follow them", onclick: () => setUI({ follow: true }) }, icon("cloudoff", 12), "Not following"));
      void R;
    }
    ctx.chips.replaceChildren(...chips);
    setKids(ctx.actions, iconBtn({ icon: "plus", tip: "New chat", kbd: "mod+shift+o", quiet: true, onclick: () => newChat(V) }), iconBtn({ icon: "sidepanel", tip: "Inspector", kbd: "mod+i", quiet: true, pressed: uiv().inspector, onclick: () => V.inspect() }));
  }

  /* sidebar: the chat list */
  function drawSide() {
    const u = uiv(), q = V.search.trim().toLowerCase();
    const hdr = div("ag-sh",
      span("ag-sl", "Chats"), span("grow"),
      iconBtn({ icon: "search", tip: "Search chats", quiet: true, size: 14, pressed: V.searchOpen, onclick: () => { V.searchOpen = !V.searchOpen; if (!V.searchOpen) V.search = ""; drawSide(); const i = ctx.side.querySelector(".ag-search"); if (i) i.focus(); } }),
      iconBtn({ icon: "filter", tip: "Filter chats", quiet: true, size: 14, cls: u.filter !== "all" || u.project !== "all" ? "on" : "", onclick: e => menu(e.currentTarget, filterItems(), { align: "end" }) }),
      iconBtn({ icon: "plus", tip: "New chat", quiet: true, size: 14, onclick: () => newChat(V) }),
      iconBtn({ icon: "more", tip: "New…", quiet: true, size: 14, onclick: e => menu(e.currentTarget, newItems(V), { align: "end" }) }));
    const box = (V.searchOpen || V.search) ? h("input", { class: "input ag-search", placeholder: "Search chats", "aria-label": "Search chats", value: V.search, oninput: e => { V.search = e.target.value; drawSide(); const i = ctx.side.querySelector(".ag-search"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, onblur: e => { if (!e.target.value) { V.searchOpen = false; drawSide(); } } }) : null;
    let list = chats.filter(c => !c.archived);
    if (u.filter === "bots") list = list.filter(c => c.bot); else if (u.filter === "running") list = list.filter(isActive); else if (u.filter === "unread") list = list.filter(c => c.unread);
    if (u.project !== "all") list = list.filter(c => c.project === u.project);
    if (q) list = list.filter(c => titleOf(c).toLowerCase().includes(q));
    list.sort((a, b) => b.ts - a.ts);
    const secs = [], lim = u.showAll || q ? 99 : 5;
    const sec = (name, items) => { if (!items.length) return; const shown = items.slice(0, lim); secs.push(div("ag-sec", div("ag-sech", name), shown.map(c => chatRow(c)), items.length > shown.length ? h("button", { class: "item ag-more", type: "button", onclick: () => setUI({ showAll: true }) }, span("lbl", `${items.length - shown.length} more`)) : null)); };
    sec("Pinned", list.filter(c => c.pinned));
    sec("Bots", list.filter(c => c.bot && !c.pinned));
    const rest = list.filter(c => !c.pinned && !c.bot);
    for (const p of [...projects(), ""]) sec(p || "Chats", rest.filter(c => c.project === p));
    const arch = chats.filter(c => c.archived && (!q || titleOf(c).toLowerCase().includes(q)));
    if (!list.length) secs.push(div("ag-none", q ? "No chats match." : "Nothing here yet."));
    if (arch.length) secs.push(div("ag-sec", h("button", { class: "ag-sech ag-arch", type: "button", "aria-expanded": String(!!u.showArchived), onclick: () => setUI({ showArchived: !u.showArchived }) }, `Archived (${arch.length})`, icon(u.showArchived ? "down" : "right", 10)), u.showArchived ? arch.map(c => chatRow(c)) : null));
    ctx.side.replaceChildren(div("ag-side hover-host", hdr, box, div("ag-list scroll", secs)));
  }
  function chatRow(c) {
    const here = c.id === V.chatId;
    const mk = [];
    if (c.forkOf) mk.push(span("ag-mk", { tip: `Forked from “${c.forkOf.title}”` }, icon("branch", 11)));
    if (c.branches && c.branches.length > 1) mk.push(span("ag-mk", { tip: `${c.branches.length} branches` }, icon("layers", 11), c.branches.length));
    if (c.wt) mk.push(span("ag-mk", { tip: `Worktree on ${c.wt.branch}` }, icon("folder", 11)));
    const row = h("div", { class: "item ag-row", role: "button", tabindex: 0, "aria-current": here ? "true" : null, onclick: () => V.open(c.id), oncontextmenu: e => contextMenu(e, chatItems(V, c)),
      onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); V.open(c.id); } } },
      c.bot ? span("ag-bot", { tip: "Bot chat" }, icon("agent", 11)) : null,
      span("lbl", titleOf(c)), mk,
      isActive(c) ? span("pulse", { tip: c.status === "waiting" ? "Waiting for you" : "Running" }) : c.unread ? span("ag-dot", { tip: "Unread" }) : null,
      iconBtn({ icon: "more", tip: `Actions for chat “${snip(titleOf(c), 24)}”`, quiet: true, size: 13, onclick: e => { e.stopPropagation(); menu(e.currentTarget, chatItems(V, c), { align: "end" }); } }));
    return row;
  }
  function filterItems() {
    const u = uiv(), f = (k, t) => ({ label: t, checked: u.filter === k, run: () => setUI({ filter: k }) });
    return [f("all", "All"), f("bots", "Bots"), f("running", "Running"), f("unread", "Unread"), "-",
      { label: "Project", icon: "folder", items: [{ label: "All projects", checked: u.project === "all", run: () => setUI({ project: "all" }) }, ...projects().map(p => ({ label: p, checked: u.project === p, run: () => setUI({ project: p }) }))] },
      { label: "Archived", checked: u.showArchived, run: () => setUI({ showArchived: !u.showArchived }) },
      { label: "Show all chats", checked: u.showAll, run: () => setUI({ showAll: !u.showAll }) }];
  }

  /* banners: only while they apply */
  function drawBanners() {
    const c = V.chat(), out = [];
    if (c.bot) {
      const b = P.get().bots.find(x => x.id === c.bot);
      out.push(div("ag-banner", icon("agent", 14), span("grow", `This is a chat with the bot “${b ? b.name : "bot"}”. It works on its own and writes here.`), btn("Bot Studio", { kind: "ghost sm", onclick: () => openStudio(V, c.bot) })));
      if (b && b.resp.length) out.push(div("ag-banner", icon("flag", 14), span("grow", `Responsible for: ${b.resp.join(" · ")}`), btn("Manage", { kind: "ghost sm", onclick: () => openStudio(V, c.bot, "resp") })));
    }
    if (c.msgs.some(m => m.kind === "interrupted") && c.status === "idle") out.push(div("ag-banner", icon("refresh", 14), span("grow", "Recovered after a restart. One run was interrupted."), btn("Resume", { kind: "ghost sm", onclick: () => resumeInterrupted(c) })));
    if (c.error) out.push(div("ag-banner ag-err", icon("warn", 14), span("grow", h("b", null, "Run error "), c.error), btn("Retry", { kind: "ghost sm", onclick: () => retryLast(c) }), btn("Dismiss", { kind: "ghost sm", onclick: () => { c.error = null; touch(c); } })));
    if (c.imagesLost) out.push(div("ag-banner", icon("eye", 14), span("grow", "Images not kept. Pictures from the last session weren't saved, so attach them again if you need them."), btn("Dismiss", { kind: "ghost sm", onclick: () => { c.imagesLost = false; touch(c); } })));
    /* The bar's 1/3 chip already says there are branches and steps through them; the full strip opens from its count. */
    if (c.branches && c.branches.length > 1 && c.showBranches) out.push(div("ag-banner ag-branches", span("ag-bl", "Branches of this chat"), c.branches.map((b, i) => h("button", { class: "chip" + (i === c.bi ? " on" : ""), type: "button", "aria-pressed": String(i === c.bi), onclick: () => goBranch(c, i) }, `Branch ${i + 1}`, meta(` ${(i === c.bi ? c.msgs : b).length}`))), span("grow"), iconBtn({ icon: "left", tip: "Previous branch", kbd: "mod+shift+[", onclick: () => switchBranch(c, -1) }), iconBtn({ icon: "right", tip: "Next branch", kbd: "mod+shift+]", onclick: () => switchBranch(c, 1) })));
    V.banners.replaceChildren(...out);
  }

  /* transcript */
  function drawThread() {
    const c = V.chat(), s = V.thread; if (!s) return;
    const prev = s.scrollTop, near = s.scrollHeight - s.scrollTop - s.clientHeight < 100;
    V.main.classList.toggle("ag-empty", !c.msgs.length);
    const col = div("ag-col"), last = c.msgs.length - 1;
    c.msgs.forEach((m, i) => { const e = (MSG[m.kind] || (() => null))(V, c, m, i, i === last); if (e) { e.dataset.mid = m.id; col.append(e); } });
    s.replaceChildren(col); s.scrollTop = near ? s.scrollHeight : prev;
  }
  function tick() {
    const c = V.chat(), m = c.msgs.find(x => x.streaming), s = V.thread; if (!m || !s) return;
    const t = s.querySelector(`[data-mid="${m.id}"] .ag-text`), near = s.scrollHeight - s.scrollTop - s.clientHeight < 100;
    if (t) { t.replaceChildren(...rich(m.text)); if (near) s.scrollTop = s.scrollHeight; }
    if (V.cmp) V.cmp.meter();
  }

  function drawInspector() {
    if (!V.insp) return;
    const on = uiv().inspector; V.root.classList.toggle("insp", on);
    if (on) V.insp.replaceChildren(inspector(V, V.chat()));
    else V.insp.replaceChildren();
  }

  function drawMain() {
    ctx.body.replaceChildren(); V.cmp = null; V.thread = null; V.insp = null;
    if (V.page) { V.root = div("ag-root", renderPage(V)); ctx.body.append(V.root); return; }
    V.thread = div("ag-scroll scroll"); V.banners = div("ag-banners"); V.dock = div("ag-dock"); V.insp = h("aside", { class: "ag-insp scroll", "aria-label": "Inspector" });
    V.main = div("ag-main", V.banners, V.thread, V.dock);
    V.root = div("ag-root", V.main, V.insp);
    V.cmp = composer(V);
    V.dock.append(div("ag-start", "What should we work on?"), V.cmp.el, div("ag-starters", STARTERS.map(([label, text, ic]) => h("button", { class: "chip", type: "button", onclick: () => V.cmp.insert(TEMPLATES[text] || text) }, icon(ic, 12), label))));
    const drop = div("ag-drop", icon("upload", 18), "Drop images to attach them");
    V.root.append(drop);
    let depth = 0;
    V.root.addEventListener("dragenter", e => { if ([...e.dataTransfer.types].includes("Files")) { depth++; V.root.classList.add("dragging"); } });
    V.root.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; V.root.classList.remove("dragging"); } });
    V.root.addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
    V.root.addEventListener("drop", e => { e.preventDefault(); depth = 0; V.root.classList.remove("dragging"); const im = [...e.dataTransfer.files].filter(f => f.type.startsWith("image/")); if (im.length) V.cmp.attach(im.map(f => ({ kind: "image", name: f.name }))); else toast("Only images can be dropped here."); });
    ctx.body.append(V.root);
    drawBanners(); drawThread(); drawInspector(); V.cmp.sync();
  }
  function drawAll() { drawBar(); drawSide(); drawMain(); }

  views.add(V);
  ctx.onCleanup(() => views.delete(V));
  ctx.setMenu(() => viewMenu(V));
  const ask = a => { if (!a || !a.prompt) return; const c = newChat(V); const att = a.context ? [{ kind: a.context.kind || "context", name: a.context.title || a.context.url || "Context" }] : []; sendNow(c, a.prompt, att, { context: a.context }); };
  ctx.onArgs(ask);
  drawAll();
  if (ctx.args && ctx.args.prompt) ask(ctx.args);
  return V;
}
const PAGE_TITLE = { tasks: "Tasks", playbooks: "Playbooks", botmail: "Bot mail", botwork: "Bot work", studio: "Bot Studio" };
function retryLast(c) {
  const i = c.msgs.map(m => m.kind).lastIndexOf("user"); if (i < 0) return;
  const t = c.msgs[i].text; c.msgs = c.msgs.slice(0, i); sendNow(c, t, c.msgs[i] ? [] : []);
}
function worktreeItems(V, c) {
  return [{ heading: `Worktree on ${c.wt.branch}` }, { label: "Open a terminal here", icon: "term", run: () => M.open("terminal", { beside: true }) }, { label: "Show the changes", icon: "edit", run: () => V.inspect("changes", true) },
    "-", { label: "Remove worktree…", icon: "trash", danger: true, run: () => removeWorktree(V, c) }];
}
function removeWorktree(V, c) {
  confirm({ title: `Remove the worktree on ${c.wt.branch}?`, text: `The folder ${c.wt.dir} is deleted. The branch and the chat stay.`, confirmLabel: "Remove worktree", danger: true }).then(ok => { if (ok) { c.wt = null; c.worktree = null; fire("list"); touch(c); toast("Worktree removed"); } });
}
function chatSwitcher(V, anchor) {
  const input = h("input", { class: "input", placeholder: "Search chats", "aria-label": "Search chats" }), list = div("ag-sw scroll");
  let hot = 0, rows = [];
  const pick = c => { pop.close(); V.open(c.id); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const items = chats.filter(c => !c.archived && titleOf(c).toLowerCase().includes(q)).sort((a, b) => b.ts - a.ts).slice(0, 12);
    hot = clamp(hot, 0, Math.max(0, items.length - 1));
    rows = items.map((c, i) => h("button", { class: "item" + (i === hot ? " on" : ""), type: "button", onclick: () => pick(c) }, icon(c.bot ? "agent" : "note", 13), span("lbl", titleOf(c)), c.project ? meta(c.project) : null));
    list.replaceChildren(...(rows.length ? rows : [div("ag-none", "No chats match.")])); list._items = items;
  };
  input.addEventListener("input", () => { hot = 0; draw(); });
  input.addEventListener("keydown", e => { if (e.key === "ArrowDown") { hot++; draw(); e.preventDefault(); } else if (e.key === "ArrowUp") { hot--; draw(); e.preventDefault(); } else if (e.key === "Enter" && list._items[hot]) pick(list._items[hot]); });
  draw();
  const pop = popover(anchor, div("ag-swp", input, list), { width: 300, align: "center" });
}

/* ───────────── transcript items ───────────── */
const act = (label, ic, fn, extra = {}) => iconBtn({ icon: ic, tip: label, quiet: true, size: 14, onclick: fn, ...extra });
const openApp = (id, what) => { try { M.open(id, { beside: true }); } catch { toast(`${what} isn't available in this mock.`); } };

function decide(c, m, d, text) {
  const R = runs.get(c.id);
  if (R && R.wait === "approval") { resolveWait(R, { d, text }); return; }
  m.state = d === "allow" ? "allowed" : d === "block" ? "blocked" : "denied";
  if (d === "block") c.rules.push(["Deny", "Write files"]);
  if (text) push(c, { kind: "note", text: `You steered the run: ${text}` });
  touch(c);
}
function decideChanges(c, m, ok) {
  const ap = c.msgs.find(x => x.kind === "approval" && x.state === "pending");
  if (ap) return decide(c, ap, ok ? "allow" : "deny");
  const incl = m.files.filter(f => f.inc.some(Boolean));
  m.state = ok ? "written" : "rejected";
  if (ok) { c.made.push(...incl.map(f => f.path)); toast(`Wrote ${incl.length} file${incl.length === 1 ? "" : "s"}`); }
  touch(c);
}
function decidePlan(c, m, d, text) {
  const R = runs.get(c.id);
  if (R && R.wait === "plan") return resolveWait(R, { d, text });
  if (d === "revise") m.steps.push(`Also: ${text}`); else { m.state = "approved"; c.inter = "act"; }
  touch(c);
}
function toolViewer(s) {
  const q = h("input", { class: "input", placeholder: "Search this output", "aria-label": "Search this output" }), out = div("ag-out scroll");
  const draw = () => {
    const t = q.value.trim().toLowerCase(), lines = String(s.full || s.result).split("\n");
    out.replaceChildren(...lines.map((l, i) => {
      const hit = t && l.toLowerCase().includes(t); if (t && !hit) return null;
      return div("ag-ol" + (hit ? " hit" : ""), span("ag-ln", i + 1), l || " ");
    }));
    if (!out.childNodes.length) out.append(div("ag-none", "No lines match."));
  };
  q.addEventListener("input", draw); draw();
  sheet({ title: s.name, width: 560, body: [div("ag-meta", s.input), q, out] });
}
function stepRow(c, s) {
  const open = openSet.has(s.id);
  const st = s.state === "run" ? span("pulse") : icon(s.state === "err" ? "warn" : "check", 13);
  const head = h("button", { class: "ag-step", type: "button", "aria-expanded": String(open), onclick: () => { tgl(s.id); touch(c); } },
    st, span("ag-sn", s.name), span("ag-si", snip(s.input, 60)), s.browser ? span("chip", "Browser") : null, span("grow"), icon(open ? "down" : "right", 11));
  const body = open ? div("ag-sb", kv("Input", pre(s.input)), kv("Result", pre(s.result || (s.state === "run" ? "Working…" : ""))),
    s.full ? btn("View full output", { kind: "ghost sm", onclick: () => toolViewer(s) }) : null) : null;
  const kid = s.child ? div("ag-child",
    span("ag-prog", h("i", { style: { width: (s.progress || 0) + "%" } })), span("ag-meta", s.state === "run" ? `${s.progress || 0}%` : s.cancelled ? "Cancelled" : "Finished"),
    span("grow"), s.state === "run" ? btn("Cancel child", { kind: "ghost sm", onclick: () => { s.cancelled = true; touch(c); } }) : null,
    btn("Open trace", { kind: "ghost sm", onclick: () => traceSheet(c, s.name) })) : null;
  return div("ag-stepwrap", head, kid, body);
}
function copyIcon(text) { return act("Copy reply", "copy", () => copyText(text, "Copied the reply")); }

const MSG = {
  user(V, c, m, i) {
    const ed = V.editing === m.id, many = m.versions && m.versions.length > 1;
    if (ed) {
      const ta = h("textarea", { class: "input ag-edit", rows: 3, "aria-label": "Edit message" }); ta.value = m.text;
      const go = () => { const t = ta.value.trim(); V.editing = null; if (t) editResend(c, m, t); else touch(c); };
      ta.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } else if (e.key === "Escape") { V.editing = null; touch(c); } });
      setTimeout(() => ta.focus(), 0);
      return div("ag-user ed", ta, div("row", span("grow"), btn("Cancel", { kind: "ghost sm", onclick: () => { V.editing = null; touch(c); } }), btn("Resend", { kind: "primary sm", onclick: go })));
    }
    return div("ag-msg ag-user hover-host",
      div("ag-bubble", m.att && m.att.length ? div("ag-atts", m.att.map(a => attChip(a))) : null, h("p", null, m.text)),
      div("ag-acts", many ? [act("Previous version", "left", () => userVersion(c, m, -1), { cls: "on" }), span("ag-meta", `${m.vi + 1}/${m.versions.length}`), act("Next version", "right", () => userVersion(c, m, 1), { cls: "on" })] : null,
        act("Edit and resend", "edit", () => { V.editing = m.id; touch(c); }),
        act("Branch or fork from this message", "branch", e => menu(e.currentTarget, [
          { label: "Branch from this message", icon: "branch", run: () => branchFrom(c, i, m.text) },
          { label: "Fork into a new chat", icon: "plus", run: () => forkChat(V, c, i, m.text) }], { align: "end" })),
        c.made.length ? act("Rewind files", "refresh", () => rewindFiles(c, i)) : null, act("Copy", "copy", () => copyText(m.text, "Copied"))));
  },
  think(V, c, m) {
    const open = openSet.has(m.id);
    return div("ag-think", h("button", { type: "button", class: "ag-tt", "aria-expanded": String(open), onclick: () => { tgl(m.id); touch(c); } },
      m.state === "run" ? [span("pulse"), "Thinking…"] : [icon("zap", 12), `Thought for ${m.secs || 3} s`], icon(open ? "down" : "right", 11)), open ? h("p", { class: "ag-tx" }, m.text) : null);
  },
  asst(V, c, m, i, last) {
    const costOpen = openSet.has("cost" + m.id), srcOpen = openSet.has("src" + m.id);
    const info = m.cost ? div("ag-run", kv("Model", modelName(m.cost.model)), kv("Tokens", `${fmt(m.cost.inTok)} in · ${fmt(m.cost.outTok)} out · ${fmt(m.cost.cached)} cached`), kv("Time", `${m.cost.dur} s`), kv("Cost", usd(m.cost.usd))) : null;
    return div("ag-msg ag-asst hover-host", div("ag-text", ...rich(m.text), m.streaming ? span("ag-caret") : null),
      m.sources && m.sources.length ? div("ag-src", h("button", { class: "ag-link", type: "button", "aria-expanded": String(srcOpen), onclick: () => { tgl("src" + m.id); touch(c); } }, `Sources (${m.sources.length})`),
        srcOpen ? m.sources.map(s => div("ag-meta", s.title, " · ", s.url)) : null) : null,
      costOpen ? info : null,
      m.streaming ? null : div("ag-acts", copyIcon(m.text), m.cost ? act("Run cost", "chart", () => { tgl("cost" + m.id); touch(c); }) : null,
        last && c.status === "idle" ? [act("Retry", "refresh", () => retryLast(c)), btn("Continue", { kind: "ghost sm", onclick: () => sendNow(c, "Continue.") })] : null,
        m.cost ? span("ag-meta", `${usd(m.cost.usd)} · ${m.cost.dur} s`) : null));
  },
  tools(V, c, m) {
    const running = m.steps.some(s => s.state === "run"), open = running || openSet.has(m.id), n = m.steps.length;
    return div("ag-tools", h("button", { class: "ag-tt", type: "button", "aria-expanded": String(open), onclick: () => { if (!running) { tgl(m.id); touch(c); } } },
      running ? span("pulse") : icon("term", 12), running ? `Using tools (${n})` : `Used ${n} tool${n === 1 ? "" : "s"}`, icon(open ? "down" : "right", 11)),
      open ? div("ag-steps", m.steps.map(s => stepRow(c, s))) : null);
  },
  note(V, c, m) { return div("ag-note", m.text); },
  tasks(V, c) {
    if (!c.tasks.length) return null;
    const done = c.tasks.filter(t => t.done).length;
    return div("ag-card ag-tasks", div("ag-ch", icon("list", 13), "Tasks", span("grow"), span("ag-meta", `${done}/${c.tasks.length}`)),
      c.tasks.map(t => div("ag-task" + (t.done ? " done" : ""), icon(t.done ? "check" : "minus", 13), t.t)));
  },
  escalation(V, c, m) { return div("ag-note", icon("up", 12), ` Model escalation: ${modelName(m.from)} to ${modelName(m.to)}. ${m.why}`); },
  approval(V, c, m) {
    if (m.state !== "pending") return div("ag-note", icon(m.state === "allowed" ? "check" : "shield", 12), ` ${m.action}: ${m.state === "allowed" ? "allowed" : m.state === "blocked" ? "blocked in this chat" : "denied"}`);
    const showPayload = openSet.has("pl" + m.id);
    const review = () => dialog({ title: m.action, width: 460, body: [h("p", null, m.detail), pre(JSON.stringify(m.payload, null, 2))],
      actions: [{ label: "Cancel", kind: "ghost" }, { label: "Allow", kind: "primary", run: () => decide(c, m, "allow") }] });
    const steer = () => prompt({ title: "Deny and steer", label: "What should it do instead?", confirmLabel: "Deny and send" }).then(t => { if (t != null) decide(c, m, "deny", t.trim()); });
    return div("ag-card ag-strong", div("ag-ch", icon("hand", 13), h("b", null, "Waiting for you")), h("p", null, `${m.action}: ${m.detail}`),
      div("row", btn("Review and allow", { kind: "primary sm", kbd: "mod+shift+enter", onclick: review }), btn("Deny & steer…", { kind: "sm", onclick: steer }), btn("Deny", { kind: "ghost sm", onclick: () => decide(c, m, "deny") }),
        btn("Block in this chat", { kind: "ghost sm", onclick: () => decide(c, m, "block") }), btn("Open in Requests", { kind: "ghost sm", onclick: () => openApp("requests", "Requests") }),
        h("button", { class: "ag-link", type: "button", onclick: () => { tgl("pl" + m.id); touch(c); } }, "What it would send")), showPayload ? pre(JSON.stringify(m.payload, null, 2)) : null);
  },
  changes(V, c, m, i) { return changeSet(V, c, m, i); },
  plan(V, c, m) {
    const rev = m.state === "review";
    const revise = () => prompt({ title: "Revise the plan", label: "What should change?", confirmLabel: "Revise" }).then(t => { if (t && t.trim()) decidePlan(c, m, "revise", t.trim()); });
    return div("ag-card" + (rev ? " ag-strong" : ""), div("ag-ch", icon("list", 13), rev ? h("b", null, "Plan for review") : "Plan", span("grow"), rev ? null : span("ag-meta", "approved")),
      h("ol", { class: "ag-ol2" }, m.steps.map(s => h("li", null, s))),
      rev ? div("row", btn("Approve & Execute", { kind: "primary sm", onclick: () => decidePlan(c, m, "exec") }), btn("Approve (Full auto)", { kind: "sm", onclick: () => decidePlan(c, m, "full") }), btn("Revise…", { kind: "ghost sm", onclick: revise })) : null);
  },
  graph(V, c, m) {
    const lab = { pending: "Waiting", ready: "Ready", approval: "Needs approval", running: "Running", done: "Done", failed: "Failed", rejected: "Rejected" };
    const busy = m.nodes.some(n => n.state === "running");
    return div("ag-card", div("ag-ch", icon("flag", 13), "Task graph", span("grow"),
      busy ? btn("Stop", { kind: "ghost sm", onclick: () => graphStop(c, m) }) : btn("Run ready steps", { kind: "sm", onclick: () => graphRun(c, m) })),
      m.nodes.map(n => div("ag-node " + n.state, span("ag-ns", n.state === "running" ? span("pulse") : icon(n.state === "done" ? "check" : n.state === "failed" ? "warn" : "minus", 12)), span("grow", n.title), span("ag-meta", lab[n.state]),
        n.state === "approval" ? [btn("Approve", { kind: "sm", onclick: () => { n.state = "ready"; touch(c); } }), btn("Reject", { kind: "ghost sm", onclick: () => { n.state = "rejected"; touch(c); } })] : null,
        n.state === "failed" ? btn("Retry", { kind: "sm", onclick: () => { n.state = "ready"; touch(c); } }) : null)));
  },
  failed(V, c, m) {
    const drop = () => { c.msgs.splice(c.msgs.indexOf(m), 1); touch(c); };
    return div("ag-card ag-err", div("ag-ch", icon("warn", 13), "This message didn't send"), h("p", { class: "ag-meta" }, snip(m.text, 120)),
      div("row", btn("Restore", { kind: "sm", onclick: () => { drop(); V.useText(m.text); } }), btn("Discard", { kind: "ghost sm", onclick: drop })));
  },
  interrupted(V, c, m) {
    return div("ag-card ag-strong", div("ag-ch", icon("refresh", 13), h("b", null, "Interrupted.")), h("p", null, "Interrupted. Resume from the last saved step?"),
      div("row", btn("Resume", { kind: "primary sm", onclick: () => resumeInterrupted(c) }), btn("Discard", { kind: "ghost sm", onclick: () => { c.msgs.splice(c.msgs.indexOf(m), 1); touch(c); } })));
  },
  budget(V, c, m) {
    return div("ag-card ag-strong", div("ag-ch", icon("warn", 13), h("b", null, "Stopped at the token budget")), h("p", { class: "ag-meta" }, `The run used its ${fmt(+setting("tokenBudget") || 0)} tokens.`),
      div("row", btn("Open Settings › Models", { kind: "sm", onclick: () => M.settings.open("Agent") }), btn("Continue", { kind: "primary sm", onclick: () => { c.msgs.splice(c.msgs.indexOf(m), 1); sendNow(c, "Continue from where you stopped."); } })));
  },
};

function changeSet(V, c, m) {
  let add = 0, del = 0; m.files.forEach(f => { const s = fileStats(f); add += s.add; del += s.del; });
  const st = { pending: "Waiting for you", proposed: "Proposed only", written: "Written", rejected: "Rejected", reverted: "Reverted" }[m.state] || m.state;
  const revert = () => confirm({ title: "Revert what was written?", text: "The files go back to how they were before this change set.", confirmLabel: "Revert", danger: true }).then(ok => { if (ok) { m.state = "reverted"; c.made = c.made.filter(p => !m.files.some(f => f.path === p)); touch(c); toast("Reverted"); } });
  return div("ag-card" + (m.state === "pending" ? " ag-strong" : ""), div("ag-ch", icon("edit", 13), h("b", null, `${m.files.length} file${m.files.length === 1 ? "" : "s"} changed`), span("ag-add", `+${add}`), span("ag-del", `−${del}`), span("grow"), span("ag-meta", st)),
    m.files.map(f => fileDiff(V, c, m, f)),
    div("row",
      m.state === "pending" || m.state === "proposed" ? [btn("Approve and write", { kind: "primary sm", disabled: m.state === "proposed", onclick: () => decideChanges(c, m, true) }), btn("Reject", { kind: "ghost sm", disabled: m.state === "proposed", onclick: () => decideChanges(c, m, false) })] : null,
      m.state === "written" ? [btn("Revert what was written", { kind: "sm", onclick: revert }), btn("Show in Editor", { kind: "ghost sm", onclick: () => openApp("editor", "The Editor") })] : null));
}
function fileDiff(V, c, m, f) {
  const key = "f" + m.id + f.path, open = openSet.has(key), s = fileStats(f), ro = m.state !== "pending";
  const head = h("button", { class: "ag-fh", type: "button", "aria-expanded": String(open), onclick: () => { tgl(key); touch(c); } }, icon(open ? "down" : "right", 11), span("ag-fp", f.path), span("ag-add", `+${s.add}`), span("ag-del", `−${s.del}`));
  if (!open) return head;
  return div("ag-file", head, f.hunks.map((hu, hi) => {
    let ln = 0;
    return div("ag-hunk" + (f.inc[hi] === false ? " off" : ""),
      div("ag-hh", ro ? null : h("label", { class: "ag-pd" }, h("input", { type: "checkbox", checked: f.inc[hi] !== false, "aria-label": `Include hunk ${hi + 1}`, onchange: e => { f.inc[hi] = e.target.checked; touch(c); } }), "Partial diff"), span("ag-meta", hu.head)),
      hu.lines.map(([t, x], li) => {
        const k = `${hi}:${li}`, note = f.comments[k];
        const row = div("ag-dl hover-host " + (t === "+" ? "add" : t === "-" ? "del" : ""), span("ag-dn", ++ln), span("ag-dm", t === " " ? "" : t), span("ag-dt", x || " "),
          ro ? null : act("Add comment", "note", () => prompt({ title: "Add comment", label: "Comment on this line", value: note || "", confirmLabel: "Add comment" }).then(v => { if (v != null) { if (v.trim()) f.comments[k] = v.trim(); else delete f.comments[k]; touch(c); } }), { cls: "ag-cm" }));
        return note ? [row, div("ag-cmt", icon("note", 11), note)] : row;
      }));
  }));
}

/* ───────────── composer ───────────── */
const MENTIONS = () => [
  ...["CHANGELOG.md", "apps/import/worker.ts", "docs/changelog.md", "package.json"].map(n => ["file", n]),
  ...["Read repository", "Summarize thread", "Search advisories"].map(n => ["skill", n]),
  ...P.get().bots.map(b => ["bot", b.name]),
  ...P.get().memory.items.filter(x => x.kind === "remembered").slice(0, 3).map(x => ["memory", snip(x.text, 30)]),
  ...["Q3 plan", "Roadmap"].map(n => ["doc", n]),
  ...chats.filter(x => x.msgs.length).slice(0, 3).map(x => ["run", snip(titleOf(x), 28)]),
];

function composer(V) {
  const ta = h("textarea", { class: "ag-ta", rows: 1, "aria-label": "Message the Agent", placeholder: "Ask anything, or type / for commands and @ to mention" });
  const sug = div("ag-sug"), queue = div("ag-queue"), atts = div("ag-atts"), foot = div("ag-foot hover-host"), strip = div("ag-strip"), rec = div("ag-rec");
  const box = div("ag-box", rec, queue, atts, ta, sug, foot);
  const el = div("ag-cmp", strip, box);
  let list = [], hot = 0, cid = null;
  const C = () => V.chat();
  const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 220) + "px"; };
  const setText = t => { ta.value = t; C().draft = t; fit(); suggest(); };
  const attach = l => { const c = C(); c.att = [...c.att, ...l]; sync(); };

  function suggest() {
    const v = ta.value, pos = ta.selectionStart, before = v.slice(0, pos);
    let m;
    if ((m = /^\/(\S*)$/.exec(before))) {
      const q = m[1].toLowerCase();
      list = [...SLASH.map(s => ({ label: "/" + s[0], hint: s[1], pick: () => setText("/" + s[0] + (s[2] ? " " : "")) })),
        ...Object.keys(TEMPLATES).map(k => ({ label: "/" + k, hint: "Template", pick: () => setText(TEMPLATES[k]) }))].filter(x => x.label.slice(1).startsWith(q)).slice(0, 8);
    } else if ((m = /(?:^|\s)@(\S*)$/.exec(before))) {
      const q = m[1].toLowerCase(), start = pos - m[1].length - 1;
      list = MENTIONS().filter(([, n]) => n.toLowerCase().includes(q)).slice(0, 8).map(([k, n]) => ({ label: "@" + n, hint: k, pick: () => { ta.value = v.slice(0, start) + "@" + n + " " + v.slice(pos); C().draft = ta.value; attach([{ kind: k, name: n }]); suggest(); } }));
    } else list = [];
    hot = clamp(hot, 0, Math.max(0, list.length - 1));
    sug.replaceChildren(...list.map((x, i) => h("button", { type: "button", class: "item" + (i === hot ? " on" : ""), role: "option", onmousedown: e => { e.preventDefault(); pickAt(i); } }, span("lbl", x.label), span("ag-meta", x.hint))));
    sug.classList.toggle("open", !!list.length);
  }
  function pickAt(i) { const x = list[i]; if (!x) return; x.pick(); ta.focus(); }

  function send(alt) {
    const c = C(); const t = ta.value;
    if (!t.trim()) return;
    if (submit(V, c, t, alt)) { ta.value = ""; c.draft = ""; fit(); sug.classList.remove("open"); list = []; sync(); }
  }
  ta.addEventListener("input", () => { C().draft = ta.value; fit(); suggest(); });
  ta.addEventListener("click", suggest);
  ta.addEventListener("keydown", e => {
    if (e.isComposing) return;
    if (list.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); hot = (hot + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length; suggest(); return; }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.altKey)) { e.preventDefault(); pickAt(hot); return; }
      if (e.key === "Escape") { e.preventDefault(); list = []; sug.classList.remove("open"); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(e.altKey); }
  });
  ta.addEventListener("paste", e => { const f = [...(e.clipboardData ? e.clipboardData.files : [])].filter(x => x.type.startsWith("image/")); if (f.length) attach(f.map(x => ({ kind: "image", name: x.name || "Pasted image" }))); });

  const pickImage = () => { const i = h("input", { type: "file", accept: "image/*", multiple: true, onchange: () => attach([...i.files].map(f => ({ kind: "image", name: f.name }))) }); i.click(); };
  const addMenu = anchor => menu(anchor, [
    { label: "Image or screenshot…", icon: "eye", run: pickImage },
    { label: "A file path…", icon: "file", run: () => prompt({ title: "Add a file", label: "Path", placeholder: "apps/import/worker.ts", confirmLabel: "Add" }).then(v => { if (v && v.trim()) attach([{ kind: "file", name: v.trim() }]); }) },
    { label: "Mention a bot or skill", icon: "agent", run: () => { setText(ta.value + (ta.value && !/\s$/.test(ta.value) ? " @" : "@")); ta.focus(); } },
    { label: "Commands and templates", icon: "wand", run: () => { setText("/"); ta.focus(); } }]);

  function options(anchor) {
    const c = C(), body = div("ag-opt");
    let pop;
    const draw = () => {
      const sw = (lab, on, fn) => div("ag-orow", span("grow", lab), M.ui.toggle(on, fn, lab));
      setKids(body, 
        div("ag-osec", span("ag-ol3", "Mode"), M.ui.seg([["ask", "Ask"], ["full", "Full"], ["read", "Read"]], modeOf(c), v => { c.mode = v; touch(c); draw(); }, "Mode"), span("ag-meta", MODE_INFO[modeOf(c)])),
        div("ag-osec", M.ui.seg([["act", "Act"], ["plan", "Plan"], ["review", "Review"]], interOf(c), v => { c.inter = v; touch(c); draw(); }, "Interaction"), span("ag-meta", INTER_INFO[interOf(c)])),
        div("ag-osec", span("ag-ol3", "Model and effort"), MODELS.map(([id, n]) => h("button", { type: "button", class: "item" + (modelOf(c) === id ? " on" : ""), "aria-pressed": String(modelOf(c) === id), onclick: () => { c.model = id; touch(c); draw(); } }, span("lbl", n), modelOf(c) === id ? icon("check", 13) : null)),
          M.ui.seg([["low", "Low"], ["medium", "Medium"], ["high", "High"], ["max", "Max"]], effortOf(c), v => { c.effort = v; touch(c); }, "Effort"),
          h("button", { type: "button", class: "ag-link", onclick: () => { pop.close(); M.settings.open("Agent"); } }, "Model settings…")),
        sw("Research", researchOf(c), v => { c.research = v; touch(c); }), sw("Ensemble", !!c.ensemble, v => { c.ensemble = v; touch(c); }),
        div("ag-osec", div("ag-orow", span("grow", `Context ${Math.round(c.ctxPct)}% full`), btn("Summarize older messages", { kind: "ghost sm", onclick: () => { compact(c); draw(); } })),
          h("button", { type: "button", class: "ag-link", onclick: () => { pop.close(); V.inspect("context", true); } }, "Review context")));
    };
    draw(); pop = popover(anchor, body, { width: 300, label: "Options", align: "start" });
  }

  function qRow(c, q, i) {
    const row = h("div", { class: "ag-q", tabindex: 0, draggable: true, "aria-label": `Queued message ${i + 1}: ${q.text}`, data: { i },
      onkeydown: e => {
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); const j = i + (e.key === "ArrowUp" ? -1 : 1); if (j < 0 || j >= c.queue.length) return; [c.queue[i], c.queue[j]] = [c.queue[j], c.queue[i]]; sync(); queue.children[j].focus(); }
      },
      ondragstart: e => { e.dataTransfer.setData("text/plain", String(i)); }, ondragover: e => e.preventDefault(),
      ondrop: e => { e.preventDefault(); const f = +e.dataTransfer.getData("text/plain"); if (Number.isNaN(f) || f === i) return; const [x] = c.queue.splice(f, 1); c.queue.splice(i, 0, x); sync(); } },
      icon("clock", 12), span("grow ell", q.text),
      act("Edit queued message", "edit", () => prompt({ title: "Edit queued message", label: "Message", value: q.text, multiline: true, confirmLabel: "Save" }).then(v => { if (v && v.trim()) { q.text = v.trim(); sync(); } })),
      act("Interrupt and send now", "send", () => { c.queue.splice(i, 1); stopRun(c); sendNow(c, q.text, q.att || []); }),
      act("Cancel queued message", "x", () => { c.queue.splice(i, 1); sync(); }));
    return row;
  }

  function meter() {
    const c = C(), p = Math.round(c.ctxPct), m = foot.querySelector(".ag-meter");
    if (m) { m.hidden = p <= 60; m.lastChild.textContent = `${p}%`; m.firstChild.firstChild.style.width = p + "%"; m.classList.toggle("hi", p > 85); }
  }
  function sync() {
    const c = C(), run = !!runs.get(c.id), def = { mode: setting("defaultMode"), model: setting("defaultModel") || "sonnet" };
    if (cid !== c.id) { cid = c.id; ta.value = c.draft || ""; fit(); list = []; sug.classList.remove("open"); }
    atts.replaceChildren(...c.att.map((a, i) => attChip(a, () => { c.att.splice(i, 1); sync(); })));
    atts.hidden = !c.att.length;
    queue.replaceChildren(...c.queue.map((q, i) => qRow(c, q, i))); queue.hidden = !c.queue.length;
    const rc = c.recovered, rt = rc && (rc.text || rc);
    rec.replaceChildren(...(rt && typeof rt === "string" ? [icon("refresh", 12), span("grow ell", `Recovered draft: ${snip(rt, 70)}`), btn("Restore", { kind: "ghost sm", onclick: () => { c.recovered = null; setText(rt); sync(); } }), btn("Discard", { kind: "ghost sm", onclick: () => { c.recovered = null; sync(); } })] : []));
    rec.hidden = !(rt && typeof rt === "string");
    const s = c.schedule;
    strip.replaceChildren(...(s ? [icon("clock", 12), span("grow ell", `${s.paused ? "Paused" : "Scheduled"}: ${s.text}`), btn(s.paused ? "Resume" : "Pause", { kind: "ghost sm", onclick: () => { s.paused = !s.paused; touch(c); } }), btn("Delete", { kind: "ghost sm", onclick: () => { c.schedule = null; touch(c); } })] : []));
    strip.hidden = !s;
    const chips = [];
    const chip = (t, tip, fn) => h("button", { class: "chip", type: "button", tip, onclick: fn }, t);
    if (modeOf(c) !== def.mode) chips.push(chip(`Mode: ${modeOf(c)}`, "Mode. Click to change", e => options(e.currentTarget)));
    if (modelOf(c) !== def.model) chips.push(chip(modelName(modelOf(c)), "Model. Click to change", e => options(e.currentTarget)));
    if (effortOf(c) !== "medium") chips.push(chip(`Effort: ${effortOf(c)}`, "Effort. Click to change", e => options(e.currentTarget)));
    if (researchOf(c) !== !!setting("research")) chips.push(chip("Research", "Research is on", () => { c.research = !researchOf(c); touch(c); }));
    if (c.ensemble) chips.push(chip("Ensemble", "Ensemble is on", () => { c.ensemble = false; touch(c); }));
    const text = ta.value.trim(), steerDefault = setting("followUp") === "steer";
    const bt = steerDefault ? "Steer" : "Queue";
    setKids(foot, 
      iconBtn({ icon: "plus", tip: "Add context", quiet: true, onclick: e => addMenu(e.currentTarget) }),
      h("button", { class: "btn ghost sm quiet", type: "button", tip: "Options", onclick: e => options(e.currentTarget) }, icon("gear", 13), "Options"),
      chips, span("grow"),
      span("ag-meter", { tip: "Context window", hidden: Math.round(c.ctxPct) <= 60 }, span("ag-bar", h("i", { style: { width: c.ctxPct + "%" } })), `${Math.round(c.ctxPct)}%`),
      run ? iconBtn({ icon: "stop", tip: "Stop", kbd: "mod+.", cls: "ag-stop", onclick: () => stopRun(c, "Stopped.") }) : null,
      h("button", { class: "btn primary sm ag-send", type: "button", hidden: !text, tip: run ? `${bt}. Enter ${steerDefault ? "steers" : "queues"}, Alt+Enter ${steerDefault ? "queues" : "steers"}` : "Send", onclick: () => send(false) }, run ? bt : icon("send", 14)));
    const empty = !c.msgs.length;
    ta.placeholder = run ? "Queue or steer the run" : empty ? "Run a skill or ask anything" : "Message the Agent";
  }
  ta.addEventListener("input", () => { const b = foot.querySelector(".ag-send"); if (b) b.hidden = !ta.value.trim(); });
  return { el, sync, meter, insert: t => { setText(ta.value ? ta.value + " " + t : t); ta.focus(); }, attach, options, focus: () => ta.focus() };
}

/* ───────────── inspector ───────────── */
const sec = (title, ...kids) => div("ag-isec", h("h3", null, title), ...kids);
const empt = t => div("ag-none", t);
const pair = x => (Array.isArray(x) ? x : [x, ""]);
const allSteps = c => c.msgs.flatMap(m => (m.kind === "tools" ? m.steps : []));

function inspector(V, c) {
  const u = uiv(), tabs = ["run", "plan", "changes", "timeline", "context", ...(c.bot ? ["bot"] : [])];
  const tab = tabs.includes(u.tab) ? u.tab : "run";
  const body = { run: runTab, plan: planTab, changes: changesTab, timeline: timelineTab, context: contextTab, bot: botTab }[tab](V, c);
  return div("ag-ip", div("ag-ih", M.ui.seg(tabs.map(t => [t, TABNAME[t]]), tab, t => setUI({ tab: t }), "Inspector"), iconBtn({ icon: "x", tip: "Close inspector", kbd: "mod+i", onclick: () => setUI({ inspector: false }) })), body);
}
function runTab(V, c) {
  const R = runs.get(c.id), steps = allSteps(c), esc = c.msgs.find(m => m.kind === "escalation"), last = [...c.msgs].reverse().find(m => m.cost);
  const used = [...new Set(steps.map(s => s.name.split(" · ")[0]))];
  const crit = c.criteria.map(pair);
  return div("ag-tab",
    sec("This run", kv("Step", R ? `${R.step} so far` : `${steps.length} in total`), kv("When", ago(c.ts)),
      kv("Duration and tokens", last ? `${last.cost.dur} s · ${fmt(last.cost.inTok + last.cost.outTok)} tokens` : R ? `${fmt(R.tokens)} tokens so far` : "No finished run yet"),
      kv("Fallback model", setting("fallbackModel") ? modelName(setting("fallbackModel")) : "None set"), kv("Compacted first", c.msgs.some(m => m.kind === "note" && /Summarized/.test(m.text || "")) ? "Yes" : "No"),
      kv("Skills used", used.length ? used.join(", ") : "None"), kv("Escalated", esc ? `${modelName(esc.from)} to ${modelName(esc.to)}` : "No"),
      div("row", R ? [R.paused ? btn("Resume", { kind: "sm", onclick: () => resumeRun(c) }) : btn("Pause", { kind: "sm", onclick: () => pauseRun(c) }), btn("Stop run", { kind: "sm", onclick: () => stopRun(c, "Stopped.") })] : null,
        btn("Open trace", { kind: "ghost sm", onclick: () => traceSheet(c, titleOf(c)) }), btn("Export trace", { kind: "ghost sm", onclick: () => exportTrace(c) }))),
    sec("What it can touch", kv("Mode", modeOf(c)), kv("Folders", c.wt ? c.wt.dir : "The open project"), btn("Manage rules", { kind: "ghost sm", onclick: () => V.inspect("context", true) })),
    sec("It can see", div("ag-meta", `${c.att.length + 2} items: the chat, the project files you open${c.pinnedCtx.length ? `, ${c.pinnedCtx.length} pinned` : ""}.`)),
    sec("Receipt", last ? [kv("Model", modelName(last.cost.model)), kv("Cost", usd(last.cost.usd)), kv("Cached", `${fmt(last.cost.cached)} tokens`)] : empt("Nothing to show until a run finishes."), kv("Chat total", `${fmt(c.tokens)} tokens · ${usd(c.cost)}`)),
    sec("Attempts", c.msgs.filter(m => m.kind === "user").length ? div("ag-meta", `${c.msgs.filter(m => m.kind === "user").length} asked, ${c.msgs.filter(m => m.kind === "failed").length} failed to send.`) : empt("No attempts yet.")),
    sec("Evidence", steps.filter(s => s.state === "ok").slice(-3).map(s => div("ag-ev", icon("check", 12), span("grow ell", `${s.name}: ${snip(s.result, 60)}`))), steps.length ? null : empt("No tool results yet.")),
    sec("Goal", c.goal ? h("p", null, c.goal) : empt("No goal set. Type /goal to set one.")),
    sec("Success criteria", crit.length ? crit.map(([t, ok]) => div("ag-task" + (ok ? " done" : ""), icon(ok ? "check" : "minus", 13), t)) : empt("None yet.")),
    sec("Checkpoints", c.checkpoints.length ? c.checkpoints.map(x => div("ag-ev", icon("flag", 12), span("grow", pair(x)[0]), span("ag-meta", pair(x)[1]))) : empt("None yet.")),
    sec("Files this run made or replaced", c.made.length ? [...new Set(c.made)].map(p => div("ag-ev", icon("file", 12), p)) : empt("No files yet.")));
}
function planTab(V, c) {
  const pm = [...c.msgs].reverse().find(m => m.kind === "plan");
  return div("ag-tab", sec("Task checklist", c.tasks.length ? c.tasks.map((t, i) => h("label", { class: "ag-task" + (t.done ? " done" : "") }, h("input", { type: "checkbox", checked: t.done, onchange: e => { t.done = e.target.checked; touch(c); } }), t.t)) : empt("No tasks yet. They appear while the agent works.")),
    pm ? sec("Plan", h("ol", { class: "ag-ol2" }, pm.steps.map(s => h("li", null, s))), span("ag-meta", pm.state === "review" ? "Waiting for your approval." : "Approved.")) : null);
}
function changesTab(V, c) {
  const sets = c.msgs.filter(m => m.kind === "changes"), net = new Map();
  sets.filter(m => m.state === "written").forEach(m => m.files.forEach(f => { const s = fileStats(f), p = net.get(f.path) || { add: 0, del: 0 }; net.set(f.path, { add: p.add + s.add, del: p.del + s.del }); }));
  const paths = [...net.keys()], msg = h("input", { class: "input", placeholder: "Commit message", "aria-label": "Commit message", value: c.commitMsg || "", oninput: e => { c.commitMsg = e.target.value; } });
  let unst = !!c.incUnstaged;
  const staged = p => c.staged[p] !== false;
  return div("ag-tab",
    sec("Net changes in this run", paths.length ? [paths.map(p => div("ag-ev", h("label", { class: "ag-pd" }, h("input", { type: "checkbox", checked: staged(p), "aria-label": `Stage ${p}`, onchange: e => { c.staged[p] = e.target.checked; touch(c); } }), span("grow ell", p)), span("ag-add", `+${net.get(p).add}`), span("ag-del", `−${net.get(p).del}`))),
      div("row", btn("Stage all", { kind: "ghost sm", onclick: () => { paths.forEach(p => { c.staged[p] = true; }); touch(c); } }), btn("Unstage all", { kind: "ghost sm", onclick: () => { paths.forEach(p => { c.staged[p] = false; }); touch(c); } }))] : empt("Nothing has been written in this chat.")),
    paths.length ? sec("Commit", msg, h("label", { class: "ag-pd" }, h("input", { type: "checkbox", checked: unst, onchange: e => { unst = c.incUnstaged = e.target.checked; } }), "Include unstaged changes"),
      div("row", btn("Commit", { kind: "primary sm", onclick: () => { const n = paths.filter(staged).length + (unst ? paths.length - paths.filter(staged).length : 0); if (!msg.value.trim() || !n) return toast(n ? "Write a commit message first." : "Nothing is staged."); toast(`Committed ${n} file${n === 1 ? "" : "s"}`); } }), btn("Create PR", { kind: "ghost sm", onclick: () => toast("Pull request drafted from this chat") }))) : null,
    sec("Individual step diffs", sets.length ? sets.map(m => div("ag-ev", icon("edit", 12), span("grow ell", m.files.map(f => f.path).join(", ")), span("ag-meta", m.state),
      m.state === "written" ? btn("Revert anyway", { kind: "ghost sm", onclick: () => { m.state = "reverted"; c.made = c.made.filter(p => !m.files.some(f => f.path === p)); touch(c); toast("Reverted"); } }) : null)) : empt("No change sets yet.")),
    sec("What to compare", M.ui.select([["head", "Last commit"], ["main", "main"], ["staged", "Staged only"]], c.cmp || "head", v => { c.cmp = v; }, "What to compare")),
    c.wt ? sec(`Worktree on ${c.wt.branch}`, kv("Folder", c.wt.dir), div("row", btn("Open a terminal here", { kind: "ghost sm", onclick: () => openApp("terminal", "The terminal") }), btn("Remove worktree…", { kind: "ghost sm", onclick: () => removeWorktree(V, c) }))) : null);
}
function timelineTab(V, c) {
  const ev = c.msgs.map(m => {
    switch (m.kind) {
      case "user": return ["user", `You: ${snip(m.text, 60)}`];
      case "asst": return ["note", `Reply: ${snip(m.text, 60)}`];
      case "tools": return ["term", `Used ${m.steps.length} tool${m.steps.length === 1 ? "" : "s"}`];
      case "approval": return ["hand", `${m.action}: ${m.state}`];
      case "changes": return ["edit", `Change set: ${m.state}`];
      case "plan": return ["list", `Plan ${m.state}`];
      case "graph": return ["flag", "Task graph"];
      case "escalation": return ["up", `Escalated to ${modelName(m.to)}`];
      case "interrupted": return ["warn", "Run interrupted"];
      case "budget": return ["warn", "Stopped at the token budget"];
      case "note": return ["info", snip(m.text, 70)];
      default: return null;
    }
  }).filter(Boolean);
  return div("ag-tab", sec("What happened in this chat", ev.length ? ev.map(([i, t]) => div("ag-ev", icon(i, 12), span("grow", t))) : empt("Nothing yet.")));
}
function contextTab(V, c) {
  const pin = h("input", { class: "input", placeholder: "A note or file to keep in view", "aria-label": "Pin context" });
  const pat = h("input", { class: "input", placeholder: "Write files in docs/", "aria-label": "Action pattern" }), kind = M.ui.select(["Allow", "Ask", "Deny"], "Ask", () => {}, "Rule");
  const addPin = () => { if (pin.value.trim()) { c.pinnedCtx.push(pin.value.trim()); touch(c); } };
  const bg = [["Dev server on :5173", "running"], ["Test watcher", "idle"]];
  return div("ag-tab",
    sec("Context use", div("ag-bar big", h("i", { style: { width: c.ctxPct + "%" } })), div("row", span("ag-meta", `${Math.round(c.ctxPct)}% of the window`), span("grow"), btn("Summarize older messages", { kind: "ghost sm", onclick: () => { compact(c); } }))),
    sec("Project instruction files", ["AGENTS.md", "CLAUDE.md", "docs/conventions.md"].map(f => div("ag-ev", icon("book", 12), span("grow", f), span("ag-meta", "loaded")))),
    sec("Pinned context", c.pinnedCtx.map((t, i) => div("ag-ev", icon("pin", 12), span("grow", t), act("Unpin", "x", () => { c.pinnedCtx.splice(i, 1); touch(c); }))), div("row", pin, btn("Pin", { kind: "sm", onclick: addPin }))),
    sec("Permission rules", c.rules.length ? c.rules.map((r, i) => div("ag-ev", span("chip", r[0]), span("grow", r[1]), act("Remove rule", "x", () => { c.rules.splice(i, 1); touch(c); }))) : empt("No rules in this chat."),
      div("row", kind, pat, btn("Add", { kind: "sm", onclick: () => { if (pat.value.trim()) { c.rules.push([kind.value, pat.value.trim()]); touch(c); } } }))),
    sec("Background tasks", bg.map(([n, s]) => div("ag-ev", icon("term", 12), span("grow", n), span("ag-meta", s), btn("Stop", { kind: "ghost sm", onclick: () => toast(`${n} stopped`) })))));
}
function botTab(V, c) {
  const b = P.get().bots.find(x => x.id === c.bot); if (!b) return div("ag-tab", empt("This bot no longer exists."));
  return div("ag-tab", sec(b.name, kv("Failures in a row", String(b.fails)), kv("Last run", b.lastRun), kv("Last error", b.lastErr || "None"), kv("Status", b.paused ? "Stopped" : "Running"),
    div("row", btn(b.paused ? "Let it run again" : "Kill", { kind: "sm", onclick: () => { b.paused = !b.paused; if (!b.paused) b.fails = 0; commit(); touch(c); } }), btn("Open Bot Studio", { kind: "ghost sm", onclick: () => openStudio(V, b.id) }))));
}

/* ───────────── full pages ───────────── */
const page = (title, note, ...kids) => div("ag-page scroll", div("ag-pg", h("h1", null, title), note ? h("p", { class: "ag-meta" }, note) : null, ...kids));
const rerender = () => { commit(); fire("page"); };
const lab = (t, input) => h("label", { class: "ag-f" }, span("ag-k", t), input);
const txt = (o, k, ph, multi) => { const i = h(multi ? "textarea" : "input", { class: "input", placeholder: ph || "", rows: multi ? 3 : null }); i.value = o[k] == null ? "" : o[k]; i.addEventListener("input", () => { o[k] = i.value; commit(); }); return i; };
const num = (o, k) => { const i = h("input", { class: "input", type: "number" }); i.value = o[k]; i.addEventListener("input", () => { o[k] = +i.value; commit(); }); return i; };
const chk = (o, k, t) => h("label", { class: "ag-pd" }, h("input", { type: "checkbox", checked: !!o[k], onchange: e => { o[k] = e.target.checked; rerender(); } }), t);
const sel = (o, k, opts) => M.ui.select(opts, o[k], v => { o[k] = v; commit(); }, k);

function renderPage(V) {
  return { tasks: tasksPage, playbooks: playbooksPage, botmail: mailPage, botwork: workPage, studio: studioPage }[V.page](V);
}
function tasksPage(V) {
  const T = P.get().tasks, live = [...runs.values()], queued = slotQueue.filter(r => !r.dead);
  const open = c => { V.open(c.id); };
  const row = (title, sub, ...acts) => div("ag-trow", div("grow", div("ag-tn ell", title), div("ag-meta", sub)), ...acts);
  const runRow = R => {
    const c = R.c, st = R.taken ? "You have the wheel" : R.paused ? "Paused" : c.status === "waiting" ? "Waiting for you" : "Working";
    return row(titleOf(c), `${st} · ${fmt(R.tokens)} tokens · step ${R.step}`, R.o && R.o.dry ? span("chip", "Dry run") : null,
      R.paused ? btn("Resume", { kind: "sm", onclick: () => resumeRun(c) }) : btn("Pause", { kind: "sm", onclick: () => pauseRun(c) }),
      R.taken ? btn("Hand back", { kind: "ghost sm", onclick: () => { R.taken = false; resumeRun(c, "You handed it back."); } }) : btn("Take over", { kind: "ghost sm", onclick: () => { R.taken = true; pauseRun(c, "You took over."); fire("page"); } }),
      btn("Stop", { kind: "ghost sm", onclick: () => { stopRun(c, "Stopped."); fire("page"); } }), btn("Trace", { kind: "ghost sm", onclick: () => traceSheet(c, titleOf(c)) }), btn("Open chat", { kind: "ghost sm", onclick: () => open(c) }));
  };
  const xRow = t => row(t.title, `${t.state === "queued" ? "Waiting for a free slot" : t.paused ? "Paused" : t.taken ? "You have the wheel" : "Working"} · ${fmt(t.tokens)} tokens`, t.dry ? span("chip", "Dry run") : null,
    t.state === "running" ? [t.paused ? btn("Resume", { kind: "sm", onclick: () => { t.paused = false; rerender(); } }) : btn("Pause", { kind: "sm", onclick: () => { t.paused = true; rerender(); } }),
      t.taken ? btn("Hand back", { kind: "ghost sm", onclick: () => { t.taken = false; rerender(); } }) : btn("Take over", { kind: "ghost sm", onclick: () => { t.taken = true; rerender(); } }), btn("Stop", { kind: "ghost sm", onclick: () => { t.state = "done"; t.tokens += 0; rerender(); toast("Stopped"); } })]
      : btn("Discard", { kind: "ghost sm", onclick: () => { T.extra.splice(T.extra.indexOf(t), 1); rerender(); } }), btn("Trace", { kind: "ghost sm", onclick: () => traceSheet(V.chat(), t.title) }));
  const recent = chats.filter(c => !isActive(c) && c.msgs.length).sort((a, b) => b.ts - a.ts).slice(0, 5);
  const max = Math.max(...T.daily.map(d => d[0]));
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const group = (title, kids, none) => div("ag-pgs", h("h2", null, title), kids.length ? kids : empt(none));
  return page("Tasks", "Everything the Agent is doing or has done.",
    group("Running", [...live.map(runRow), ...T.extra.filter(t => t.state === "running").map(xRow)], "Nothing is running."),
    group("Queued", [...queued.map(R => row(titleOf(R.c), "Waiting for a free slot", btn("Discard", { kind: "ghost sm", onclick: () => { stopRun(R.c); fire("page"); } }))), ...T.extra.filter(t => t.state === "queued").map(xRow)], "Nothing is waiting."),
    group("Recent", [...recent.map(c => row(titleOf(c), `${ago(c.ts)} · ${usd(c.cost)}`, btn("Trace", { kind: "ghost sm", onclick: () => traceSheet(c, titleOf(c)) }), btn("Open chat", { kind: "ghost sm", onclick: () => open(c) }))), ...T.extra.filter(t => t.state === "done").map(xRow)], "No finished runs yet."),
    div("ag-pgs", h("h2", null, "Last 7 days"), span("ag-meta", "Runs and tokens per day"),
      div("ag-chart", T.daily.map((d, i) => div("ag-col2", { tip: `${days[i]}: ${d[0]} runs, ${d[1]}k tokens` }, h("i", { style: { height: Math.round(d[0] / max * 100) + "%" } }), span("ag-meta", days[i]))))));
}
function playbooksPage(V) {
  const pbs = P.get().playbooks;
  const use = p => {
    const vals = {}, ins = p.inputs.map(([k, v]) => { const i = h("input", { class: "input", value: v, "aria-label": k }); vals[k] = i; return lab(k, i); });
    dialog({ title: `Use “${p.name}”`, width: 440, body: div("ag-form", h("p", { class: "muted" }, p.note), ins.length ? div("ag-isec", h("h3", null, "Inputs"), ins) : null, previewBits(p)),
      actions: [{ label: "Cancel", kind: "ghost" }, { label: "Use", kind: "primary", run: () => { const c = newChat(V); V.page = null; sendNow(c, `Run the playbook “${p.name}”. ${p.inputs.map(([k]) => `${k}: ${vals[k].value}`).join(". ")}`); drawAllSoon(); } }] });
  };
  const previewBits = p => [sec("Steps", h("ol", { class: "ag-ol2" }, p.steps.map(s => h("li", null, s)))), sec("Review points", p.review.map(r => div("ag-ev", icon("hand", 12), r))), sec("Tools this run may use", div("ag-tags", p.tools.map(t => span("chip", t))))];
  return page("Playbooks", "Saved ways of doing a job. Use one, and the Agent follows its steps.",
    div("row", btn("Save as playbook", { icon: "plus", onclick: () => { const c = V.chat(); prompt({ title: "Save as playbook", label: "Name", value: titleOf(c), confirmLabel: "Save" }).then(n => { if (n && n.trim()) { const u = c.msgs.find(m => m.kind === "user"); P.set(s => ({ ...s, playbooks: [...s.playbooks, { id: uid("p"), name: n.trim(), note: snip(u ? u.text : "Saved from a chat", 90), published: false, inputs: [["Topic", ""]], review: ["Before changing anything"], tools: ["Read repository"], steps: c.tasks.length ? c.tasks.map(t => t.t) : ["Do what the chat did"] }] })); fire("page"); toast("Saved as a playbook"); } }); } })),
    pbs.map(p => div("ag-card", div("ag-ch", icon("book", 13), h("b", null, p.name), span("grow"), span("chip", p.published ? "Published" : "Private")), h("p", { class: "ag-meta" }, p.note),
      div("row", btn("Use", { kind: "primary sm", onclick: () => use(p) }), btn("Preview", { kind: "ghost sm", onclick: () => dialog({ title: p.name, width: 440, body: previewBits(p), actions: [{ label: "Close", kind: "ghost" }] }) }),
        btn(p.published ? "Unpublish" : "Publish", { kind: "ghost sm", onclick: () => { p.published = !p.published; rerender(); toast(p.published ? "Published to your workspace" : "Unpublished"); } })))));
}
const drawAllSoon = () => setTimeout(() => fire("ui"), 0);
function mailPage(V) {
  const bots = P.get().bots;
  return page("Bot mail", "Each bot has its own address. Only the senders you allow can reach it.", bots.map(b => {
    const add = h("input", { class: "input", placeholder: "name@company.com", "aria-label": `Allow a sender for ${b.name}` });
    return div("ag-card", div("ag-ch", icon("mail", 13), h("b", null, b.name)), kv("Address", b.mail.addr), kv("Allowed senders", ""),
      b.mail.senders.map((s, i) => div("ag-ev", span("grow", s), act("Remove sender", "x", () => { b.mail.senders.splice(i, 1); rerender(); }))),
      div("row", add, btn("Allow", { kind: "sm", onclick: () => { if (/\S+@\S+/.test(add.value)) { b.mail.senders.push(add.value.trim()); rerender(); } else toast("Enter an email address."); } })));
  }));
}
function workPage(V) {
  const bots = P.get().bots;
  return page("Bot work", "What your bots will do on their own, and what waits for you.", bots.map(b => div("ag-card", div("ag-ch", icon("agent", 13), h("b", null, b.name)),
    h("h3", { class: "ag-h3" }, "Work rules"), b.rules.map((r, i) => div("ag-ev", span("grow", r), act("Remove rule", "x", () => { b.rules.splice(i, 1); rerender(); }))),
    btn("Add a rule", { kind: "ghost sm", onclick: () => prompt({ title: "Add a rule", label: "Rule", confirmLabel: "Add" }).then(v => { if (v && v.trim()) { b.rules.push(v.trim()); rerender(); } }) }),
    h("h3", { class: "ag-h3" }, "Scheduled runs waiting for you"), b.waiting.length ? b.waiting.map((w, i) => div("ag-ev", icon("clock", 12), span("grow", w.text), btn("Approve", { kind: "sm", onclick: () => { b.waiting.splice(i, 1); b.ledger.unshift({ id: uid("l"), t: "just now", s: "ok", note: "Approved: " + snip(w.text, 40) }); rerender(); } }), btn("Skip", { kind: "ghost sm", onclick: () => { b.waiting.splice(i, 1); rerender(); } }))) : empt("Nothing is waiting."))));
}

/* ───────────── Bot Studio ───────────── */
const SECTIONS = [["identity", "Identity & persona"], ["models", "Models & reasoning"], ["skills", "Skills & scopes"], ["safety", "Safety guardrails & budgets"], ["schedule", "Schedule"], ["triggers", "Triggers"], ["handoff", "Bot-to-bot handoff chains"], ["resp", "Responsibilities"], ["health", "Health & metrics"], ["bench", "Test Bench"], ["export", "Export as .bot.json"]];
function openStudio(V, botId, section) {
  V.studio = { bot: botId || null, section: section || "identity" }; V.go("studio");
}
function newBot(V) {
  prompt({ title: "New bot", label: "Name", placeholder: "Release scribe", confirmLabel: "Create bot" }).then(n => {
    if (!n || !n.trim()) return;
    const b = { ...clone(seedBots()[1]), id: uid("b"), name: n.trim(), persona: "", fails: 0, lastRun: "Never", lastErr: "", runs: [0, 0, 0, 0, 0, 0, 0], ledger: [], waiting: [], wm: [], tests: [], resp: [], triggers: [], handoff: { next: "", when: "On success" }, schedule: { every: "Never", time: "09:00", on: false }, mail: { addr: n.trim().toLowerCase().replace(/\W+/g, "-") + "@bots.mini.local", senders: [] }, rules: [] };
    P.set(s => ({ ...s, bots: [...s.bots, b] })); toast(`Created ${b.name}`); openStudio(V, b.id);
  });
}
function addReady(name, note, V) {
  const b = { ...clone(seedBots()[0]), id: uid("b"), name, persona: note, fails: 0, lastRun: "Never", lastErr: "", ledger: [], waiting: [], wm: [], tests: [], mail: { addr: name.toLowerCase().replace(/\W+/g, "-") + "@bots.mini.local", senders: [] } };
  P.set(s => ({ ...s, bots: [...s.bots, b] })); toast(`Added ${name}`); fire("page");
}
function studioPage(V) {
  const S = V.studio, bots = P.get().bots, b = bots.find(x => x.id === S.bot);
  const side = div("ag-ss", h("button", { class: "item" + (!b ? " on" : ""), type: "button", onclick: () => { S.bot = null; fire("page"); } }, icon("grid", 13), span("lbl", "All bots")),
    div("ag-sech", "Bots"), bots.map(x => h("button", { class: "item" + (b && x.id === b.id ? " on" : ""), type: "button", onclick: () => { S.bot = x.id; fire("page"); } }, icon("agent", 13), span("lbl", x.name))),
    b ? [div("ag-sech", b.name), SECTIONS.map(([id, t]) => h("button", { class: "item" + (S.section === id ? " on" : ""), type: "button", onclick: () => { S.section = id; fire("page"); } }, span("lbl", t)))] : null);
  return div("ag-root ag-studio", side, div("ag-page scroll", div("ag-pg", b ? botSection(V, b, S.section) : fleet(V, bots))));
}
function fleet(V, bots) {
  const imp = () => { const t = h("textarea", { class: "input", rows: 8, placeholder: "Paste a .bot.json here", "aria-label": ".bot.json" }); dialog({ title: "Import a bot", width: 460, body: t, actions: [{ label: "Cancel", kind: "ghost" }, { label: "Import", kind: "primary", run: () => { try { const o = JSON.parse(t.value); if (!o.name) throw new Error("no name"); P.set(s => ({ ...s, bots: [...s.bots, { ...clone(seedBots()[0]), ...o, id: uid("b") }] })); fire("page"); } catch { toast("That isn't a valid .bot.json."); return false; } } }] }); };
  return [h("h1", null, "Bots"), div("row", btn("New bot", { kind: "primary", icon: "plus", onclick: () => newBot(V) }), btn("Import…", { kind: "ghost", icon: "upload", onclick: imp }), btn("Export all", { kind: "ghost", icon: "download", onclick: () => { download("bots.bot.json", JSON.stringify(bots, null, 2), "application/json"); toast("Exported"); } })),
    div("ag-pgs", h("h2", null, "Your bots"), bots.map(b => h("button", { class: "ag-trow ag-click", type: "button", onclick: () => { V.studio.bot = b.id; V.studio.section = "identity"; fire("page"); } }, div("grow", div("ag-tn", b.name), div("ag-meta", `${b.paused ? "Stopped" : "Running"} · last run ${b.lastRun}${b.fails ? ` · ${b.fails} failures in a row` : ""}`)), icon("right", 12)))),
    div("ag-pgs", h("h2", null, "Ready-made bots"), READY_BOTS.map(([n, d]) => div("ag-trow", div("grow", div("ag-tn", n), div("ag-meta", d)), btn("Add", { kind: "sm", onclick: () => addReady(n, d, V) })))),
    div("ag-pgs", h("h2", null, "Bot packs"), BOT_PACKS.map(([n, d]) => div("ag-trow", div("grow", div("ag-tn", n), div("ag-meta", d)), btn("Install pack", { kind: "sm", onclick: () => { d.split(", ").forEach(x => { if (!bots.some(b => b.name === x)) addReady(x, "From the " + n, V); }); } }))))];
}
function botSection(V, b, id) {
  const head = h("h1", null, SECTIONS.find(s => s[0] === id)[1]);
  const body = {
    identity: () => [lab("Name", txt(b, "name")), lab("Persona", txt(b, "persona", "How it should sound and behave", true)), lab("Tone", sel(b, "tone", ["Plain", "Friendly", "Warm", "Formal"]))],
    models: () => [lab("Model", sel(b, "model", MODELS)), lab("Effort", sel(b, "effort", ["low", "medium", "high", "max"])), lab("Thinking", sel(b, "thinking", ["off", "low", "high"]))],
    skills: () => [h("h3", { class: "ag-h3" }, "Skills"), ...Object.keys(b.skills).map(k => chk(b.skills, k, k)), h("h3", { class: "ag-h3" }, "Folders and files it may use"), ...b.scopes.map((s, i) => div("ag-ev", span("grow", s), act("Remove scope", "x", () => { b.scopes.splice(i, 1); rerender(); }))),
      btn("Add scope", { kind: "ghost sm", onclick: () => prompt({ title: "Add a scope", label: "Path", placeholder: "/docs", confirmLabel: "Add" }).then(v => { if (v && v.trim()) { b.scopes.push(v.trim()); rerender(); } }) })],
    safety: () => [lab("Mode", sel(b, "mode", [["ask", "Ask"], ["full", "Full"], ["read", "Read"]])), lab("Most steps per run", num(b, "maxSteps")), lab("Token budget per run", num(b, "budget")), chk(b, "approve", "Ask me before it writes or sends anything")],
    schedule: () => {
      const s = b.schedule; const next = ["Tomorrow 02:00", "Wed 02:00", "Thu 02:00"];
      return [chk(s, "on", "Run on a schedule"), lab("How often", sel(s, "every", ["Never", "Every hour", "Every day", "Every week"])), lab("At", txt(s, "time")), h("h3", { class: "ag-h3" }, "Next 3 runs"), ...(s.on ? next.map(n => div("ag-ev", icon("clock", 12), n)) : [empt("Not scheduled.")]),
        h("h3", { class: "ag-h3" }, "Conditions"), lab("Only when", txt(b, "cond", "There are open pull requests"))];
    },
    triggers: () => [...b.triggers.map((t, i) => div("ag-ev", span("chip", t.topic), span("grow", t.filter), act("Remove trigger", "x", () => { b.triggers.splice(i, 1); rerender(); }))), btn("Add trigger", { kind: "ghost sm", onclick: () => { b.triggers.push({ topic: "repo.push", filter: "branch == \"main\"" }); rerender(); } })],
    handoff: () => { const others = P.get().bots.filter(x => x.id !== b.id); return [h("p", { class: "ag-meta" }, "When this bot finishes, the next one starts."), lab("Next bot", M.ui.select([["", "None"], ...others.map(x => [x.id, x.name])], b.handoff.next, v => { b.handoff.next = v; rerender(); }, "Next bot")), lab("When", sel(b.handoff, "when", ["On success", "On failure", "Always"])),
      div("ag-chain", [b, ...(b.handoff.next ? [others.find(x => x.id === b.handoff.next)].filter(Boolean) : [])].map((x, i) => [i ? icon("right", 12) : null, span("chip", x.name)]))]; },
    resp: () => [...b.resp.map((r, i) => div("ag-ev", span("grow", r), act("Remove", "x", () => { b.resp.splice(i, 1); rerender(); }))), btn("Add a responsibility", { kind: "ghost sm", onclick: () => prompt({ title: "Add a responsibility", label: "What is it responsible for?", confirmLabel: "Add" }).then(v => { if (v && v.trim()) { b.resp.push(v.trim()); rerender(); } }) })],
    health: () => healthSection(V, b),
    bench: () => benchSection(b),
    export: () => [h("p", { class: "ag-meta" }, "A bot is one file. Share it, or keep it as a backup."), pre(JSON.stringify({ name: b.name, persona: b.persona, model: b.model, skills: b.skills, scopes: b.scopes }, null, 2)), btn("Export as .bot.json", { kind: "primary", icon: "download", onclick: () => { download(`${slug({ title: b.name, msgs: [] }) || "bot"}.bot.json`, JSON.stringify(b, null, 2), "application/json"); toast("Exported"); } })],
  }[id]();
  return [head, ...body.flat()];
}
function healthSection(V, b) {
  const max = Math.max(1, ...b.runs);
  return [kv("Failures in a row", String(b.fails)), kv("Last run", b.lastRun), kv("Last error", b.lastErr || "None"),
    div("ag-chart sm", b.runs.map((n, i) => div("ag-col2", { tip: `${n} runs` }, h("i", { style: { height: Math.round(n / max * 100) + "%" } })))),
    h("h3", { class: "ag-h3" }, "Run ledger"), ...b.ledger.map(l => div("ag-ev", span("chip" + (l.s === "dead" ? " bad" : ""), l.s === "dead" ? "Dead letter" : "OK"), span("grow", `${l.t}: ${l.note}`),
      l.s === "dead" ? btn("Replay live", { kind: "sm", onclick: () => { l.s = "ok"; l.note += " (replayed)"; b.fails = 0; rerender(); toast("Replayed"); } }) : null,
      btn("Load into Test Bench", { kind: "ghost sm", onclick: () => { b.benchInput = l.note; V.studio.section = "bench"; fire("page"); } }))),
    h("h3", { class: "ag-h3" }, "Working memory"), ...(b.wm.length ? b.wm.map((w, i) => div("ag-ev", span("ag-k", w.k), span("grow ell", w.v), act("Forget", "x", () => { b.wm.splice(i, 1); rerender(); }))) : [empt("It remembers nothing between runs.")])];
}
function benchSection(b) {
  const inp = h("textarea", { class: "input", rows: 3, placeholder: "What should it do?", "aria-label": "Test input" }); inp.value = b.benchInput || "";
  const out = div("ag-bout");
  const run = () => { out.replaceChildren(div("ag-meta", "Running in a sandbox…")); setTimeout(() => out.replaceChildren(pre(`Sandbox run of ${b.name}\n> ${snip(inp.value || "(empty)", 80)}\nNothing was sent or written.\nDone in 1.4 s · 820 tokens`)), 700); };
  return [h("p", { class: "ag-meta" }, "Try the bot without touching anything real."), inp, div("row", btn("Run test", { kind: "primary", onclick: run })), out,
    h("h3", { class: "ag-h3" }, "Saved tests"), ...b.tests.map(t => div("ag-ev", icon("check", 12), span("grow", t.name), btn("Load", { kind: "ghost sm", onclick: () => { inp.value = t.input; } }))), btn("Save as a test", { kind: "ghost sm", onclick: () => { if (inp.value.trim()) { b.tests.push({ id: uid("t"), name: snip(inp.value, 36), input: inp.value, assert: "" }); rerender(); } } })];
}

/* ───────────── Memory sheet ───────────── */
const SCOPES = [["all", "All"], ["me", "Me"], ["workspace", "Workspace"], ["project", "Project"], ["chat", "This chat"]];
const SCOPE_NAME = { me: "Me", workspace: "Workspace", project: "Project", chat: "This chat" };
const SECRET = /password|passwd|secret|api[_ -]?key|token|private key/i;
const memUndo = [];

function openMemory() {
  const S = { tab: "notes", scope: "all" };
  const mem = () => P.get().memory;
  const change = (label, fn) => {
    memUndo.push({ label, items: clone(mem().items), history: clone(mem().history), lastTidy: clone(mem().lastTidy) });
    fn(mem()); mem().history.unshift({ id: uid("h"), who: "You", t: "just now", what: label }); commit(); draw();
  };
  const undo = () => { const u = memUndo.pop(); if (!u) return; Object.assign(mem(), { items: u.items, history: u.history, lastTidy: u.lastTidy }); commit(); draw(); toast(`Undid: ${u.label}`); };
  const body = div("ag-mem");
  const sh = sheet({ title: "Memory", width: 520, body, actions: [] });
  const edit = n => {
    const t = h("textarea", { class: "input", rows: 3, "aria-label": "Note" }), ab = h("input", { class: "input", "aria-label": "What it is about" }), al = h("input", { class: "input", "aria-label": "Other words it is found by" });
    t.value = n.text; ab.value = n.about || ""; al.value = n.alt || "";
    dialog({ title: "Edit note", width: 440, body: div("ag-form", lab("Note", t), lab("What it is about", ab), lab("Other words it is found by", al)),
      actions: [{ label: "Cancel", kind: "ghost" }, { label: "Save", kind: "primary", run: () => { if (SECRET.test(t.value)) { toast("Passwords and keys are never saved."); return false; } change(`Edited “${snip(n.text, 30)}”`, () => { n.text = t.value.trim() || n.text; n.about = ab.value.trim(); n.alt = al.value.trim(); }); } }] });
  };
  const noteRow = n => {
    const sug = n.kind === "suggested";
    return div("ag-note-row hover-host", div("grow", div("ag-nt", n.pin ? icon("pin", 11) : null, n.text),
      div("ag-meta", [n.about ? `About: ${n.about}` : null, n.alt ? `Also found by: ${n.alt}` : null, n.src].filter(Boolean).join(" · ")),
      n.conflict ? div("ag-flag", icon("warn", 11), "May disagree with another note") : null, n.replaced ? div("ag-flag", icon("refresh", 11), `Replaced: ${n.replaced}`) : null, n.kept ? div("ag-meta", "Kept longer than the usual 30 days") : null),
    sug ? [btn("Save", { kind: "sm", onclick: () => change(`Saved “${snip(n.text, 30)}”`, () => { n.kind = "remembered"; }) }), btn("No thanks", { kind: "ghost sm", onclick: () => change(`Dropped “${snip(n.text, 30)}”`, m => { m.items.splice(m.items.indexOf(n), 1); }) })]
      : iconBtn({ icon: "more", tip: `Actions for “${snip(n.text, 24)}”`, quiet: true, size: 14, onclick: e => menu(e.currentTarget, [
        { label: "Edit", icon: "edit", run: () => edit(n) },
        { label: n.pin ? "Unpin" : "Pin", icon: "pin", run: () => change(`${n.pin ? "Unpinned" : "Pinned"} “${snip(n.text, 30)}”`, () => { n.pin = !n.pin; }) },
        { label: "Move to…", icon: "move", items: ["me", "workspace", "project", "chat"].map(s => ({ label: SCOPE_NAME[s], checked: n.scope === s, run: () => change(`Moved “${snip(n.text, 30)}” to ${SCOPE_NAME[s]}`, () => { n.scope = s; }) })) },
        n.kind === "task" ? { label: "Keep longer than the usual 30 days", checked: !!n.kept, run: () => change("Kept a finished task longer", () => { n.kept = !n.kept; }) } : { label: "Keep longer than the usual 30 days", checked: !!n.kept, run: () => change("Kept a note longer", () => { n.kept = !n.kept; }) },
        "-", { label: "Forget", icon: "trash", danger: true, run: () => change(`Forgot “${snip(n.text, 30)}”`, m => { m.items.splice(m.items.indexOf(n), 1); }) }], { align: "end" }) }));
  };
  const tidy = () => {
    change("Tidied memory", m => {
      const dup = m.items.find(x => x.id === "n7"), fade = m.items.find(x => x.id === "n11");
      const ch = [];
      if (dup) { m.items.splice(m.items.indexOf(dup), 1); ch.push("Merged “Import workers are capped at three” into “The import job is capped at 3 workers”"); }
      if (fade) { fade.kind = "faded"; ch.push("Faded “The old rate limit was 100 requests a minute”"); }
      m.lastTidy = { when: "just now", changes: ch.length ? ch : ["Nothing needed tidying"] };
    });
  };
  const add = h("input", { class: "input", placeholder: "Add something to remember", "aria-label": "Add something" });
  const addNote = () => { const t = add.value.trim(); if (!t) return; if (SECRET.test(t)) return toast("Passwords and keys are never saved."); change(`Added “${snip(t, 30)}”`, m => { m.items.unshift({ id: uid("n"), scope: S.scope === "all" ? "me" : S.scope, kind: "remembered", text: t, about: "", alt: "", src: "You · just now" }); }); };
  add.addEventListener("keydown", e => { if (e.key === "Enter") addNote(); });
  function notes() {
    const m = mem(), its = m.items.filter(n => S.scope === "all" || n.scope === S.scope);
    const grp = (title, k, none) => { const l = its.filter(n => n.kind === k); return l.length ? div("ag-pgs", h("h3", { class: "ag-h3" }, title), l.map(noteRow)) : (none ? div("ag-pgs", h("h3", { class: "ag-h3" }, title), empt(none)) : null); };
    return [m.lastTidy ? div("ag-card", div("ag-ch", icon("wand", 13), "Tidied", span("grow"), span("ag-meta", m.lastTidy.when), btn("Undo this tidy", { kind: "ghost sm", onclick: undo })), m.lastTidy.changes.map(x => div("ag-meta", x))) : null,
      div("ag-digest", h("b", null, "Daily "), m.digests.daily), div("ag-digest", h("b", null, "Weekly "), m.digests.weekly),
      grp("Suggested", "suggested"), grp("Remembered", "remembered", "Nothing remembered here yet."), grp("Faded", "faded"), grp("Finished tasks", "task")];
  }
  function draw() {
    const m = mem();
    setKids(body, 
      div("row", M.ui.seg([["notes", "Notes"], ["files", "Files"], ["history", "History"]], S.tab, v => { S.tab = v; draw(); }, "Memory view"), span("grow"),
      btn("Undo", { kind: "ghost sm", disabled: !memUndo.length, onclick: undo }), btn("Tidy", { kind: "ghost sm", onclick: tidy }), btn("Export as JSON", { kind: "ghost sm", onclick: () => { download("agent-memory.json", JSON.stringify(m.items, null, 2), "application/json"); toast("Exported memory as JSON"); } })),
      S.tab === "notes" ? [M.ui.seg(SCOPES, S.scope, v => { S.scope = v; draw(); }, "Scope"), div("row", add, btn("Add something", { kind: "sm", onclick: addNote })), ...notes()]
        : S.tab === "files" ? m.files.map(f => div("ag-card", div("ag-ch", icon("file", 13), h("b", null, f.path), span("grow"), span("chip", SCOPE_NAME[f.scope])), f.versions.map(([who, t, what], i) => div("ag-ev", span("ag-meta", `v${i + 1}`), span("grow", what), span("ag-meta", `${who} · ${t}`)))))
          : m.history.map(x => div("ag-ev", span("ag-meta", x.t), span("grow", x.what), span("ag-meta", x.who))));
  }
  draw();
  return sh;
}

/* ───────────── look ───────────── */
const CSS = `
.ag-root { flex: 1; min-height: 0; display: flex; position: relative; container-type: inline-size; }
.ag-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.ag-scroll { flex: 1; min-height: 0; padding: 12px 20px 8px; }
.ag-col { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
.ag-dock { padding: 0 20px 14px; display: flex; flex-direction: column; gap: 10px; }
.ag-dock > * { width: 100%; max-width: 720px; margin: 0 auto; }
.ag-main.ag-empty .ag-scroll { flex: 0 0 0; padding: 0; }
.ag-main.ag-empty { justify-content: center; }
.ag-main.ag-empty .ag-dock { flex: 0 0 auto; margin-bottom: 8vh; }
.ag-start, .ag-starters { display: none; }
.ag-empty .ag-start { display: block; font-size: var(--fs-head); font-weight: 600; text-align: center; margin-bottom: 6px; color: var(--ink); }
.ag-empty .ag-starters { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 6px; }
.ag-ftitle { font-weight: 600; font-size: var(--fs-title); display: inline-flex; align-items: center; justify-content: center; gap: 4px; max-width: 100%; height: var(--field-h); border-radius: var(--r-md); padding: 0 10px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.ag-ftitle:hover { background: var(--hover); }
button.ag-ftitle .ic { color: var(--faint); flex: none; }
.ag-chip-run { color: var(--agent); background: var(--agent-wash); } .ag-chip-wait { color: var(--warn); background: var(--hover); }
.ag-branch { padding: 0 2px; gap: 0; } .ag-branch .icon-btn { width: 18px; height: 18px; }
.ag-bn { font: inherit; color: inherit; padding: 0 4px; height: 18px; border-radius: 9px; font-variant-numeric: tabular-nums; } .ag-bn:hover, .ag-bn[aria-expanded="true"] { background: var(--press); }

.ag-side { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 4px; }
.ag-sh { display: flex; align-items: center; gap: 1px; height: 28px; padding: 0 2px 0 8px; } .ag-sl { font-size: var(--fs-meta); font-weight: 600; color: var(--muted); }
.ag-sh .icon-btn { width: 22px; height: 22px; } .ag-sh .icon-btn.on { color: var(--accent); }
.ag-sh .quiet { opacity: .55; } .ag-side:hover .ag-sh .quiet, .ag-side:focus-within .ag-sh .quiet { opacity: 1; }
.ag-list { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
.ag-sech { font-size: var(--fs-meta); color: var(--faint); font-weight: 500; padding: 2px 8px; display: flex; align-items: center; gap: 4px; width: 100%; text-align: left; }
.ag-row { cursor: default; } .ag-row .icon-btn { opacity: 0; } .ag-row:hover .icon-btn, .ag-row:focus-within .icon-btn { opacity: 1; }
.ag-row .pulse { color: var(--agent); } .ag-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); flex: none; }
.ag-mk { display: inline-flex; align-items: center; gap: 2px; color: var(--faint); font-size: var(--fs-micro); } .ag-bot { color: var(--agent); display: inline-flex; }
.ag-more { color: var(--faint); } .ag-none { color: var(--faint); font-size: var(--fs-sm); padding: 6px 8px; }
.ag-swp { display: flex; flex-direction: column; gap: 6px; } .ag-sw { max-height: 280px; display: flex; flex-direction: column; gap: 1px; }

.ag-banners { display: flex; flex-direction: column; gap: 6px; padding: 8px 20px 0; max-width: 760px; margin: 0 auto; width: 100%; }
.ag-banner { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: var(--r-md); background: var(--wash); box-shadow: inset 0 0 0 1px var(--hair); font-size: var(--fs-sm); color: var(--ink2); flex-wrap: wrap; }
.ag-banner > .ic { color: var(--agent); flex: none; } .ag-banner.ag-err { background: var(--danger-wash); } .ag-banner.ag-err > .ic { color: var(--danger); }
.ag-branches > .grow { display: none; } .ag-branches > .icon-btn:nth-last-child(2) { margin-left: auto; }
.ag-banner .chip.on { background: var(--agent-wash); color: var(--agent); } .ag-bl { font-weight: 500; }

.ag-msg { position: relative; }
.ag-user { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.ag-bubble { background: var(--wash); box-shadow: inset 0 0 0 1px var(--hair); border-radius: var(--r-xl); padding: 8px 12px; max-width: 85%; white-space: pre-wrap; }
.ag-bubble p { margin: 0; } .ag-user.ed { align-items: stretch; gap: 6px; } .ag-edit { min-height: 72px; }
.ag-acts { display: flex; align-items: center; gap: 2px; min-height: 22px; } .ag-user .ag-acts { justify-content: flex-end; }
.ag-acts .icon-btn { width: 22px; height: 22px; } .ag-meta { font-size: var(--fs-meta); color: var(--faint); }
.ag-text { line-height: 1.55; } .ag-text p { margin: 0 0 8px; } .ag-text p:last-child { margin-bottom: 0; } .ag-ul { margin: 0 0 8px; padding-left: 18px; }
.ag-code { font-family: var(--mono); font-size: var(--fs-sm); background: var(--hover); padding: 1px 4px; border-radius: var(--r-xs); }
.ag-caret { display: inline-block; width: 7px; height: 14px; margin-left: 2px; vertical-align: -2px; background: var(--agent); border-radius: 1px; animation: pulse 1s ease-in-out infinite; }
.ag-atts { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; } .ag-atts[hidden] { display: none; }
.ag-att .ag-x { display: inline-flex; margin-right: -4px; color: var(--faint); } .ag-att .ag-x:hover { color: var(--ink); }
.ag-link { color: var(--link); font-size: var(--fs-sm); text-align: left; } .ag-link:hover { text-decoration: underline; }
.ag-src { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
.ag-run { display: flex; flex-direction: column; gap: 2px; padding: 6px 10px; border-radius: var(--r-md); background: var(--wash); margin-top: 4px; }
.ag-kv { display: flex; gap: 10px; font-size: var(--fs-sm); align-items: baseline; } .ag-k { color: var(--faint); min-width: 110px; flex: none; font-size: var(--fs-sm); } .ag-v { min-width: 0; }

.ag-think, .ag-tools { color: var(--muted); font-size: var(--fs-sm); }
.ag-tt { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); height: 22px; border-radius: var(--r-sm); padding: 0 4px; margin-left: -4px; } .ag-tt:hover { background: var(--hover); color: var(--ink2); }
.ag-tt .pulse { color: var(--agent); } .ag-tx { margin: 4px 0 0; padding-left: 10px; border-left: 2px solid var(--line); color: var(--muted); }
.ag-steps { display: flex; flex-direction: column; gap: 1px; margin-top: 4px; }
.ag-step { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 24px; padding: 0 6px; border-radius: var(--r-sm); text-align: left; font-size: var(--fs-sm); } .ag-step:hover { background: var(--hover); }
.ag-sn { font-weight: 500; color: var(--ink2); flex: none; } .ag-si { font-family: var(--mono); font-size: var(--fs-meta); color: var(--faint); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ag-step .pulse { color: var(--agent); } .ag-sb { padding: 4px 8px 6px 24px; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.ag-child { display: flex; align-items: center; gap: 8px; padding: 2px 8px 2px 24px; }
.ag-prog, .ag-bar { display: block; width: 90px; height: 4px; border-radius: 2px; background: var(--hover); overflow: hidden; } .ag-prog i, .ag-bar i { display: block; height: 100%; background: var(--agent); }
.ag-bar.big { width: 100%; height: 6px; border-radius: 3px; }
.ag-pre { margin: 0; font: var(--fs-sm)/1.5 var(--mono); background: var(--wash); border-radius: var(--r-md); padding: 8px 10px; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; width: 100%; box-shadow: inset 0 0 0 1px var(--hair); }
.ag-out { max-height: 60vh; margin-top: 8px; font: var(--fs-sm)/1.6 var(--mono); } .ag-ol { display: flex; gap: 10px; padding: 0 4px; } .ag-ol.hit { background: var(--agent-wash); } .ag-ln { color: var(--faint); min-width: 26px; text-align: right; flex: none; }
.ag-note { color: var(--muted); font-size: var(--fs-sm); text-align: center; }

.ag-card { background: var(--raised); box-shadow: var(--card-shadow); border-radius: var(--r-lg); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ag-card p { margin: 0; } .ag-strong { box-shadow: 0 0 0 1px var(--agent), var(--card-shadow); } .ag-card.ag-err { background: var(--danger-wash); }
.ag-card .row { flex-wrap: wrap; gap: 6px; } .ag-ch { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); } .ag-ch > .ic { color: var(--agent); }
.ag-add { color: var(--ok); font-size: var(--fs-sm); font-family: var(--mono); } .ag-del { color: var(--danger); font-size: var(--fs-sm); font-family: var(--mono); }
.ag-task { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); } .ag-task.done { color: var(--muted); } .ag-task.done > .ic { color: var(--ok); }
.ag-ol2 { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 2px; }
.ag-node { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: var(--fs-sm); flex-wrap: wrap; } .ag-node.done .ag-ns { color: var(--ok); } .ag-node.failed .ag-ns { color: var(--danger); } .ag-node.running .ag-ns { color: var(--agent); }
.ag-node.rejected { color: var(--faint); text-decoration: line-through; } .ag-ns { display: inline-flex; width: 16px; justify-content: center; color: var(--faint); }
.ag-fh { display: flex; align-items: center; gap: 8px; width: 100%; height: 26px; padding: 0 4px; border-radius: var(--r-sm); text-align: left; } .ag-fh:hover { background: var(--hover); } .ag-fp { flex: 1; min-width: 0; font-family: var(--mono); font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; }
.ag-file { display: flex; flex-direction: column; gap: 4px; } .ag-hunk { border-radius: var(--r-md); box-shadow: inset 0 0 0 1px var(--hair); overflow: hidden; font: var(--fs-sm)/1.55 var(--mono); } .ag-hunk.off { opacity: .5; }
.ag-hh { display: flex; align-items: center; gap: 10px; padding: 2px 8px; background: var(--wash); font-family: var(--sans); }
.ag-pd { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--muted); }
.ag-dl { display: flex; align-items: center; gap: 6px; padding: 0 8px; white-space: pre; } .ag-dl.add { background: var(--ok-wash); } .ag-dl.del { background: var(--danger-wash); }
.ag-dn { color: var(--faint); min-width: 22px; text-align: right; flex: none; } .ag-dm { width: 8px; color: var(--muted); flex: none; } .ag-dt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; } .ag-cm { margin-left: auto; width: 18px; height: 18px; }
.ag-cmt { display: flex; align-items: center; gap: 6px; padding: 2px 8px 2px 44px; font: var(--fs-sm) var(--sans); color: var(--ink2); background: var(--agent-wash); }

.ag-cmp { display: flex; flex-direction: column; gap: 6px; }
.ag-box { position: relative; background: var(--raised); border-radius: var(--r-2xl); box-shadow: 0 0 0 1px var(--line), var(--card-shadow); padding: 10px 12px 6px; display: flex; flex-direction: column; gap: 4px; }
.ag-box:focus-within { box-shadow: 0 0 0 1px var(--agent), var(--card-shadow); }
.ag-ta { width: 100%; resize: none; border: 0; outline: 0; background: none; font: inherit; line-height: 1.5; min-height: 24px; max-height: 220px; }
.ag-foot { display: flex; align-items: center; gap: 4px; min-height: 28px; flex-wrap: wrap; } .ag-foot .btn.sm { height: 24px; }
.ag-send { height: 26px; min-width: 26px; padding: 0 8px; background: var(--agent); color: var(--on-accent); border-radius: 13px; } .ag-send[hidden] { display: none; } .ag-stop { color: var(--danger); }
.ag-meter { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-meta); color: var(--muted); } .ag-meter[hidden] { display: none; } .ag-meter.hi { color: var(--danger); } .ag-meter.hi .ag-bar i { background: var(--danger); }
.ag-sug { display: none; position: absolute; left: 8px; right: 8px; bottom: calc(100% + 6px); background: var(--raised); border-radius: var(--r-lg); box-shadow: var(--pop-shadow); padding: 4px; flex-direction: column; z-index: 5; } .ag-sug.open { display: flex; }
.ag-strip, .ag-rec, .ag-q { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--muted); } .ag-strip[hidden], .ag-rec[hidden], .ag-queue[hidden] { display: none; }
.ag-strip { padding: 4px 10px; border-radius: var(--r-md); background: var(--wash); }
.ag-queue { display: flex; flex-direction: column; gap: 2px; padding-bottom: 4px; border-bottom: 1px solid var(--hair); } .ag-q { height: 26px; padding: 0 4px; border-radius: var(--r-sm); } .ag-q:hover, .ag-q:focus-visible { background: var(--hover); }
.ag-rec { padding-bottom: 4px; border-bottom: 1px solid var(--hair); }
.ag-opt { display: flex; flex-direction: column; gap: 10px; } .ag-osec { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; } .ag-osec .item { height: 24px; } .ag-orow { display: flex; align-items: center; gap: 8px; width: 100%; }
.ag-ol3 { font-size: var(--fs-meta); font-weight: 600; color: var(--faint); }
.ag-drop { position: absolute; inset: 8px; border-radius: var(--r-2xl); border: 1.5px dashed var(--agent); background: var(--agent-wash); display: none; align-items: center; justify-content: center; gap: 8px; color: var(--agent); font-weight: 500; z-index: 10; pointer-events: none; }
.ag-root.dragging .ag-drop { display: flex; } .ag-flash { animation: agflash 1.2s; } @keyframes agflash { 0%, 60% { box-shadow: 0 0 0 3px var(--agent-wash), 0 0 0 1px var(--agent); } }

.ag-insp { width: 340px; flex: none; border-left: 1px solid var(--hair); background: var(--ground); display: none; } .ag-root.insp .ag-insp { display: block; }
@container (max-width: 760px) { .ag-root.insp .ag-insp { position: absolute; right: 0; top: 0; bottom: 0; z-index: 8; box-shadow: var(--pop-shadow); background: var(--raised); width: min(340px, 92%); } }
.ag-ih { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px 10px; position: sticky; top: 0; background: inherit; z-index: 1; } .ag-ih .seg { flex-wrap: wrap; }
.ag-tab { padding: 0 12px 16px; display: flex; flex-direction: column; gap: 14px; } .ag-isec { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.ag-isec > * { max-width: 100%; } .ag-isec h3, .ag-h3 { margin: 0; font-size: var(--fs-meta); font-weight: 600; color: var(--faint); } .ag-h3 { margin-top: 8px; }
.ag-isec .row { flex-wrap: wrap; width: 100%; } .ag-isec p { margin: 0; }
.ag-ev { display: flex; align-items: center; gap: 8px; width: 100%; font-size: var(--fs-sm); min-height: 24px; flex-wrap: wrap; } .ag-ev > .ic { color: var(--muted); flex: none; }
.ag-ev .icon-btn { width: 20px; height: 20px; } .ag-chain { display: flex; align-items: center; gap: 6px; }
.ag-tags { display: flex; flex-wrap: wrap; gap: 4px; }

.ag-page { flex: 1; min-width: 0; } .ag-pg { max-width: 760px; margin: 0 auto; padding: 20px 24px 40px; display: flex; flex-direction: column; gap: 12px; } .ag-pg h1 { margin: 0; font-size: var(--fs-head); font-weight: 600; } .ag-pg p { margin: 0; }
.ag-pgs { display: flex; flex-direction: column; gap: 4px; } .ag-pgs h2 { margin: 8px 0 2px; font-size: var(--fs-title); font-weight: 600; }
.ag-trow { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--r-md); flex-wrap: wrap; } .ag-trow:hover { background: var(--hover); } .ag-click { width: 100%; text-align: left; } .ag-tn { font-weight: 500; }
.ag-chart { display: flex; align-items: flex-end; gap: 10px; height: 110px; padding-top: 8px; } .ag-chart.sm { height: 60px; max-width: 240px; } .ag-col2 { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; height: 100%; }
.ag-col2 i { display: block; width: 100%; max-width: 28px; background: var(--agent); border-radius: var(--r-xs) var(--r-xs) 0 0; opacity: .85; min-height: 2px; }
.ag-f { display: flex; flex-direction: column; gap: 4px; max-width: 420px; } .ag-form { display: flex; flex-direction: column; gap: 10px; } .ag-form p { margin: 0; }
.ag-studio { container-type: normal; } .ag-ss { width: 210px; flex: none; border-right: 1px solid var(--hair); padding: 10px 8px; display: flex; flex-direction: column; gap: 1px; overflow: auto; } .ag-ss .item.on { background: var(--press); }
.chip.bad { background: var(--danger-wash); color: var(--danger); } .ag-bout { width: 100%; }

.ag-mem { display: flex; flex-direction: column; gap: 10px; } .ag-mem .row { flex-wrap: wrap; } .ag-note-row { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: var(--r-md); } .ag-note-row:hover { background: var(--hover); }
.ag-nt { display: flex; align-items: center; gap: 4px; } .ag-flag { display: flex; align-items: center; gap: 4px; color: var(--warn); font-size: var(--fs-meta); } .ag-digest { font-size: var(--fs-sm); color: var(--muted); }
`;
const style = h("style", { "data-app": "agent" }); style.textContent = CSS; document.head.append(style);

/* ───────────── start ───────────── */
M.app({ id: "agent", name: "Agent", icon: "agent", about: "Ask, plan and delegate. Runs keep going when you look away.", mount(ctx) { mountView(ctx); } });
{
  const c2 = chatById("c2");
  if (c2 && !runs.has("c2")) startRun(c2, "Why is the nightly import so slow?", { long: true });
}
})();
