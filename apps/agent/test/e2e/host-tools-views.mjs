// Calls the tools that only answer while their app's view is open, on a throwaway Mini host.
//
//   node apps/agent/test/e2e/host-tools-views.mjs out.json
//
// `mini serve` has no window, so each view is opened in headless Chrome inside the dev host's shell page (the way
// tools/e2e does it). Inputs are harmless: a page served from this process on loopback, a fixture PDF copied into
// the workspace, an `echo` typed into a shell whose HOME is inside the profile. Chrome is muted, so Voice makes no
// sound. Tools that need Mini's own window or its page engine are expected to refuse; the refusal is recorded.
import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../../../../tools/chrome-path.mjs";
import { shellPage } from "../../../../tools/e2e/lib.mjs";
import { bootHost, outPath, root, verdict } from "./host-tools-lib.mjs";
import { inOrder, inputFor, judged } from "./host-tools-plan.mjs";

const log = (...a) => console.log("[host-tools-views]", ...a);
const outFile = outPath(process.argv[2], "host-tools-views");

/** Browser page tools drive Mini's own page engine, which only the desktop app has: here they must say so. */
const DESKTOP_ONLY = /desktop app/i;
const EXPECTED = {
  ...Object.fromEntries(["wait_for", "read", "snapshot", "console", "network", "scroll", "hover", "click", "type", "fill", "press", "select", "page.compare"].map((t) => [`browser.${t}.v1`, DESKTOP_ONLY])),
  // With one fresh tab and nothing playing, these say what is missing first.
  "browser.page.transcript.v1": DESKTOP_ONLY,
  "browser.navigate.v1": DESKTOP_ONLY,
  "browser.search.v1": DESKTOP_ONLY,
  "browser.screenshot.v1": /can't capture it/i,
  "browser.media.control.v1": /nothing is playing/i,
  "browser.tabs.recent.v1": /no other tab/i,
  "browser.tabs.backToPin.v1": /pin this tab first/i,
  "browser.tabs.bookmarkAll.v1": /no other pages/i,
  "browser.tabs.bookmarkGroup.v1": /group first/i,
  "browser.tabs.compare.v1": /turn on compare pages/i,
  "browser.tabs.groupBack.v1": /turn on open links together/i,
  "browser.page.use.v1": /open a web page first/i,
  "browser.prompt.answer.v1": /no tab/i,
  "browser.prompt.dismiss.v1": /no tab/i,
  "portal.open.v1": /no portal account/i,
};

const PAGE = `<!doctype html><title>Exercise page</title><h1>Exercise</h1>
<p>A page served from loopback for the tool exercise.</p>
<input id="name" aria-label="Name"><select id="pick" aria-label="Pick"><option>one</option><option>two</option></select>
<button id="go" onclick="document.title='clicked'">Go</button><div style="height:3000px"></div><p>End of page</p>`;
const site = createServer((_req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); });
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${site.address().port}/`;

/** What a call returned earlier, searched for the first string under one of `keys`. */
const find = (value, keys, depth = 0) => {
  if (!value || typeof value !== "object" || depth > 5) return undefined;
  for (const k of keys) if (typeof value[k] === "string" && value[k]) return value[k];
  for (const v of Object.values(value)) { const hit = find(v, keys, depth + 1); if (hit) return hit; }
  return undefined;
};

/** Per app: the view to open, then [action, input] in order. An input may be a function of the earlier outputs. */
const PLAN = [
  { app: "agent", calls: [["agent.chat.new", {}]] },
  {
    // No team board is open in the exercise, so reading answers no frames and drawing is refused.
    app: "canvas",
    calls: [
      ["canvas.liveboard.read", {}],
      ["canvas.liveboard.apply", { doc: { v: 1, task: "exercise-task", title: "Exercise task", status: "active", steps: [{ id: "s1", text: "Exercise step", status: "todo" }] } }],
    ],
  },
  { app: "editor", calls: [["editor.open", { path: "exercise/edit.md", line: 1 }]] },
  { app: "files", calls: [["files.find.open", {}], ["files.checkpoint.open", {}], ["files.checkpoint.create.open", {}]] },
  { app: "notes", calls: [["notes.new", {}], ["notes.search.open", {}]] },
  { app: "portal", calls: [["portal.open", {}]] },
  { app: "remote", calls: [["remote.focus", { appId: "dev.mini.notes" }]] },
  {
    app: "reader", params: { path: "exercise/sample.pdf" },
    calls: [
      ["reader.open", { path: "exercise/sample.pdf", page: 1 }],
      ["reader.info", {}],
      ["reader.outline", {}],
      ["reader.text", { fromPage: 1, toPage: 1, maxChars: 500 }],
      ["reader.search", { query: "the", limit: 3 }],
      ["reader.goto", { page: 1 }],
      ["reader.selection", {}],
      ["reader.cite", { page: 1 }],
      ["reader.find.open", {}],
      ["reader.reflow.toggle", {}],
      ["reader.open.picker", {}],
    ],
  },
  {
    app: "terminal",
    calls: [
      ["terminal.start", { name: "exercise" }],
      // A worker action, here because it needs the session the view just started.
      ["terminal.input", (m) => { const id = find(m["terminal.start"], ["sessionId", "id"]); return id ? { sessionId: id, data: "echo exercise-$((40+2))", appendNewline: true } : undefined; }],
      ["terminal.output", { lines: 20 }, { settleMs: 1500, expect: /exercise-42/ }],
      ["terminal.clear", {}],
    ],
  },
  {
    app: "voice", view: "session", slot: "topbar-island", headless: true,
    calls: [["voice.speak", { text: "Exercise" }], ["voice.stop", {}], ["voiceisland.say", { text: "Exercise" }], ["voiceisland.stop", {}]],
  },
  {
    app: "browser",
    calls: [
      ["browser.tab.new", {}],
      ["browser.open", { url: pageUrl }],
      ["browser.navigate", { url: pageUrl }],
      ["browser.wait_for", { text: "Exercise", timeoutSec: 3 }],
      ["browser.read", {}],
      ["browser.snapshot", { maxNodes: 50 }],
      ["browser.screenshot", {}],
      ["browser.console", { limit: 5 }],
      ["browser.network", { limit: 5 }],
      ["browser.scroll", { direction: "down" }],
      ["browser.hover", { ref: "e1" }],
      ["browser.click", { selector: "#go" }],
      ["browser.type", { selector: "#name", text: "exercise" }],
      ["browser.fill", { ref: "e1", text: "exercise" }],
      ["browser.press", { key: "Escape" }],
      ["browser.select", { ref: "e2", values: ["two"] }],
      ["browser.reader.toggle", {}],
      ["browser.page.compare", { watchId: "watch_does_not_exist" }],
      ["browser.prompt.answer", { promptId: "prompt_does_not_exist", tabId: "tab_does_not_exist", accept: false }],
      ["browser.prompt.dismiss", { promptId: "prompt_does_not_exist", tabId: "tab_does_not_exist" }],
      ["browser.search", { query: "exercise", limit: 3 }],
      ["browser.page.transcript", {}],
      ["browser.media.control", {}],
      ["browser.page.readLater", {}],
      ["browser.tabs.recent", {}],
      ["browser.tabs.newInGroup", {}],
      ["browser.tabs.backToPin", {}],
      ["browser.tabs.bookmarkAll", {}],
      ["browser.tabs.bookmarkGroup", {}],
      ["browser.tabs.compare", {}],
      ["browser.tabs.groupBack", {}],
      ["browser.page.use", {}],
    ],
  },
  { app: "schedule", calls: [["schedule.event.create", { title: "Exercise event", date: new Date().toISOString().slice(0, 10), time: "09:00", minutes: 30 }]] },
];

const apps = readdirSync(join(root, "apps")).filter((a) => existsSync(join(root, "apps", a, "dist/manifest.json")));
const h = await bootHost({ name: "host-tools-views", apps, log });
const rows = [];
let chrome;
try {
  const actions = await h.api("GET", "/actions");
  const byId = new Map(actions.map((a) => [a.id, a]));
  const ws = await h.call("POST", "/local/workspaces", { name: "Exercise", seedStarter: true });
  if (!ws.ok) throw new Error(`workspace: ${ws.status} ${JSON.stringify(ws.body)}`);
  const context = { workspace: ws.body.id };
  await h.api("PUT", "/contexts/active", context);
  const folder = ws.body.folder;
  if (!folder || !realpathSync(folder).startsWith(realpathSync(h.profile))) throw new Error(`workspace folder ${folder} is outside the profile`);
  mkdirSync(join(folder, "exercise"), { recursive: true });
  writeFileSync(join(folder, "exercise/edit.md"), "# Exercise\n\nA file for the tool exercise.\n");
  copyFileSync(join(root, "apps/reader/test/fixtures/structured-fixture.pdf"), join(folder, "exercise/sample.pdf"));

  const invoke = async (id, input, waitMs = 15_000) => {
    const started = Date.now();
    const r = await h.call("POST", "/actions/invoke", { action: id, input, context, waitMs });
    const b = r.body ?? {};
    const error = b.error ? `${b.error.code ?? ""}: ${String(b.error.message ?? "").slice(0, 200)}` : r.ok ? undefined : `http ${r.status} ${JSON.stringify(b).slice(0, 160)}`;
    return { kind: error ? "refused" : b.status ?? "ok", error, output: b.output, ms: Date.now() - started };
  };

  // The shell page is fulfilled by a route, which Chrome treats as a public page: let it reach loopback.
  chrome = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--mute-audio", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
  const planned = new Set(PLAN.flatMap((g) => g.calls.map(([short]) => `${short}.v1`)));
  // The rest, with inputs made from their schemas: after the planned calls of their app, in its open view, or in a view of their own.
  const rest = new Map();
  for (const a of inOrder(actions)) if (a.handler !== "worker" && !planned.has(a.id)) { const app = a.appId.replace(/^dev\.mini\./, ""); rest.set(app, [...(rest.get(app) ?? []), a]); }
  for (const group of [...PLAN, ...[...rest.keys()].filter((app) => !PLAN.some((g) => g.app === app)).map((app) => ({ app, calls: [] }))]) {
    const appId = `dev.mini.${group.app}`;
    const page = await chrome.newPage({ viewport: { width: 1040, height: 760 } });
    const problems = [];
    page.on("pageerror", (e) => problems.push(e.message.slice(0, 160)));
    let opened;
    try {
      await page.route(`${h.host}/shell*`, (route) => route.fulfill({ contentType: "text/html", body: shellPage(undefined, ws.body.id, undefined) }));
      const q = new URLSearchParams({ app: appId, theme: "light", slot: group.slot ?? "full-page", w: 1000, h: 600, view: group.view ?? "main", ...(group.params ? { params: JSON.stringify(group.params) } : {}) });
      await page.goto(`${h.host}/shell?${q}`);
      const frame = await (await page.waitForSelector("#frame")).contentFrame();
      // The Voice session view holds the session and draws nothing, so there is no element to wait for.
      if (group.headless) await page.waitForTimeout(2_000);
      else await frame.waitForSelector("#app > *", { timeout: 15_000 });
      await page.waitForTimeout(800);
    } catch (e) {
      opened = String(e.message ?? e).split("\n")[0].slice(0, 200);
    }
    const made = {};
    for (const [short, spec, opts = {}] of group.calls) {
      const id = `${short}.v1`;
      const a = byId.get(id);
      const base = { id, app: group.app, handler: a?.handler, sideEffect: a?.sideEffect };
      if (!a) { rows.push({ ...base, result: "missing", note: "planned but not offered by the host" }); continue; }
      if (opened) { rows.push({ ...base, result: "no_view", error: `view did not open: ${opened}` }); continue; }
      const input = typeof spec === "function" ? spec(made) : spec;
      if (input === undefined) { rows.push({ ...base, result: "not_run", note: "the call it depends on did not return what it needs" }); continue; }
      if (opts.settleMs) await page.waitForTimeout(opts.settleMs);
      const r = await invoke(id, input);
      if (r.kind === "ok") made[short] = r.output;
      const text = JSON.stringify(r.output ?? null);
      const result = r.kind === "ok" && opts.expect && !opts.expect.test(text) ? "wrong" : r.kind;
      rows.push({ ...base, result, error: r.error ?? (result === "wrong" ? `output does not match ${opts.expect}` : undefined), ms: r.ms, input, output: text.slice(0, 300) });
    }
    for (const a of rest.get(group.app) ?? []) {
      const base = { id: a.id, app: group.app, handler: a.handler, sideEffect: a.sideEffect };
      if (opened) { rows.push({ ...base, result: "no_view", error: `view did not open: ${opened}` }); continue; }
      const input = inputFor(a), r = await invoke(a.id, input);
      rows.push({ ...base, ...judged(a, r), ms: r.ms, input, output: JSON.stringify(r.output ?? null).slice(0, 300) });
    }
    if (problems.length) log(group.app, "page errors:", [...new Set(problems)].join(" | "));
    await page.close();
  }
} finally {
  await chrome?.close().catch(() => undefined);
  await h.stop();
  site.close();
  writeFileSync(outFile, JSON.stringify(rows, null, 1));
  rmSync(h.profile, { recursive: true, force: true });
}
const tally = {};
for (const r of rows) tally[r.result] = (tally[r.result] ?? 0) + 1;
log("results", JSON.stringify(tally), "of", rows.length);
verdict(rows, { expected: EXPECTED, allowed: ["answered"] }, log);
