#!/usr/bin/env node
// Builder eval harness: runs the REAL Builder engine (apps/builder/src/core/app/engine.ts runTurn, loaded through Vite
// ssrLoadModule) against a real Ollama model, with the options the only call site (apps/builder/src/ui/App.tsx runAsk)
// passes, then renders, smoke-runs and probes each app in headless Chrome. See README.md.
//
//   node tools/builder-eval/run.mjs --set dev|holdout|advanced|varied|all|d1,h2 --samples 1 --label <name> [--out <dir>] [--concurrency 1]
//     [--model qwen4:35b-a3b] [--base-url http://stellar:11434] [--variant <label>] [--num-ctx N] [--context-window N]
//     [--call-timeout-s 900]
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { securePage, smokeRunner } from "./chrome.mjs";
import { fileSdk } from "./files.mjs";
import { ollamaSdk } from "./ollama.mjs";
import { score } from "./score.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const BUILDER = join(ROOT, "apps/builder");

const { values: argv } = parseArgs({
  options: {
    set: { type: "string", default: "dev" },
    samples: { type: "string", default: "1" },
    label: { type: "string" },
    out: { type: "string" },
    concurrency: { type: "string", default: "1" },
    model: { type: "string", default: process.env.BUILDER_EVAL_MODEL || "qwen4:35b-a3b" },
    "base-url": { type: "string", default: process.env.BUILDER_EVAL_OLLAMA_URL || "http://stellar:11434" },
    variant: { type: "string", default: process.env.BUILDER_EVAL_VARIANT || "baseline" },
    "num-ctx": { type: "string", default: process.env.BUILDER_EVAL_NUM_CTX || "" },
    "context-window": { type: "string", default: process.env.BUILDER_EVAL_CONTEXT_WINDOW || "" },
    "call-timeout-s": { type: "string", default: "900" },
    // Harness self-test: skip the model, run check/smoke/render/probe on this hand-written html file.
    selftest: { type: "string" },
    // Redo check, smoke, render, probe and gate from each existing <id>-s<k>/app.html + header.json; no model calls.
    recheck: { type: "boolean", default: false },
    // Replay the model replies saved in <dir>/calls/NNN.json in order instead of calling Ollama (harness verification).
    replay: { type: "string" },
    // No Ollama: each request is written to <app dir>/calls/NNN.request.md, and the reply is read from NNN.reply.txt when it is there.
    "by-file": { type: "boolean", default: false },
    // Start from this finished app in place of building one (its header.json beside it, when there is one).
    from: { type: "string" },
    // The changes to ask for afterwards, one after another: "Add a due date | Make it teal | Remove the search box".
    then: { type: "string" },
  },
});
if (!argv.label || !/^[\w.-]+$/.test(argv.label)) {
  console.error("usage: node tools/builder-eval/run.mjs --set dev|holdout|all|<ids> --samples N --label <name> [--out dir] [--concurrency K]");
  process.exit(2);
}
const baseUrl = argv["base-url"].replace(/\/+$/, "");
const model = argv.model;
const samples = Math.max(1, Number(argv.samples) || 1);
const concurrency = Math.max(1, Number(argv.concurrency) || 1);
const numCtx = Number(argv["num-ctx"]) || undefined;
const callTimeoutMs = (Number(argv["call-timeout-s"]) || 900) * 1000;
// tmp/ is git-ignored at the repo root (.gitignore: /tmp/).
const OUT = resolve(argv.out || join(ROOT, "tmp/builder-eval", argv.label));
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- prompt set
const prompts = JSON.parse(readFileSync(join(HERE, "prompts.json"), "utf8"));
const all = Object.entries(prompts).flatMap(([set, list]) => list.map((p) => ({ ...p, set })));
const chosen = argv.set === "all" ? all : prompts[argv.set] ? all.filter((p) => p.set === argv.set)
  : argv.set.split(",").map((id) => all.find((p) => p.id === id.trim()) ?? (() => { throw new Error(`unknown prompt id ${id}`); })());

// ---------------------------------------------------------------- real Builder source via Vite
const { createServer } = await import(pathToFileURL(join(BUILDER, "node_modules/vite/dist/node/index.js")).href);
const { chromium } = await import(pathToFileURL(join(ROOT, "node_modules/playwright-core/index.mjs")).href);
const { chromePath } = await import(pathToFileURL(join(ROOT, "tools/chrome-path.mjs")).href);
const vite = await createServer({ root: BUILDER, configFile: false, cacheDir: join(OUT, ".vitecache"), logLevel: "error", appType: "custom", server: { middlewareMode: true, watch: null } });
const { runTurn } = await vite.ssrLoadModule("/src/core/app/engine.ts");
const { hostModel } = await vite.ssrLoadModule("/src/core/app/model.ts");
const { buildAppDoc } = await vite.ssrLoadModule("/src/core/preview.ts");
const smokeMod = await vite.ssrLoadModule("/src/core/app/smoke.ts");
// Older checkouts write no tests with an app.
const { readTests } = await vite.ssrLoadModule("/src/core/app/jobTests.ts").catch(() => ({}));
const { commit } = await vite.ssrLoadModule("/src/core/app/history.ts");
// Older checkouts have no comparison: a run of theirs still says what was asked and what came out.
const kept = await vite.ssrLoadModule("/src/core/app/kept.ts").catch(() => null);
const { checkApp } = await vite.ssrLoadModule("/src/core/app/check.ts");
const { DEFAULT_BLUEPRINT, draftOf } = await vite.ssrLoadModule("/src/core/blueprints.ts");
const { uniqueId } = await vite.ssrLoadModule("/src/core/visual.ts");

// ---------------------------------------------------------------- model window, as the host reports it
// Production catalog (crates/mini-caps/src/model/mod.rs:912-915): provider's configured window (none for the stellar
// entry), else the window Ollama loaded the model with (/api/ps context_length, loaded.rs), else context::known_window
// (none for qwen). So Builder sees /api/ps context_length when the model is loaded, and no window otherwise.
async function loadedWindow() {
  try {
    const ps = await fetch(`${baseUrl}/api/ps`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    return ps.models?.find((m) => m.name === model || m.model === model)?.context_length;
  } catch { return undefined; }
}
const psWindow = argv["by-file"] ? undefined : await loadedWindow();
const contextWindow = Number(argv["context-window"]) || psWindow || undefined;

const browser = await chromium.launch({ executablePath: chromePath() });

// ---------------------------------------------------------------- smoke run (usePreview.ts runSmokeInFrame), in Chrome
const runSmokeInChrome = smokeRunner(browser, smokeMod, readTests);

// ---------------------------------------------------------------- render + probe
async function openApp(html, theme) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme });
  const page = await ctx.newPage();
  const seen = { pageErrors: [], appErrors: [], consoleErrors: [], dialogs: 0, navigations: 0 };
  page.on("pageerror", (e) => seen.pageErrors.push(String(e?.message ?? e).slice(0, 500)));
  page.on("console", (m) => { if (m.type() === "error") seen.consoleErrors.push(m.text().slice(0, 500)); });
  page.on("dialog", (d) => { seen.dialogs++; d.accept().catch(() => {}); });
  await page.exposeFunction("__evalAppError", (e) => seen.appErrors.push(e));
  // The runtime catches app errors and posts {type:"app-error"} to its parent (runtime.ts:257); top-level, that is us.
  await page.addInitScript(() => {
    window.addEventListener("message", (ev) => {
      const d = ev.data;
      const m = d && typeof d === "object" ? (d.type === "app-error" ? d : d.payload && typeof d.payload === "object" && d.payload.type === "app-error" ? d.payload : null) : null;
      if (m) window.__evalAppError({ message: String(m.message ?? "").slice(0, 500), line: m.line ?? null });
    });
  });
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) seen.navigations++; });
  await securePage(page, buildAppDoc(html, { theme }));
  await page.waitForTimeout(1200);
  return { ctx, page, seen };
}

async function renderApp(html, dir) {
  const out = {};
  for (const theme of ["light", "dark"]) {
    const { ctx, page, seen } = await openApp(html, theme);
    try {
      await page.screenshot({ path: join(dir, `${theme}-fold.png`) });
      await page.screenshot({ path: join(dir, `${theme}-full.png`), fullPage: true });
      const size = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, width: document.documentElement.scrollWidth }));
      out[theme] = { ...seen, navigations: Math.max(0, seen.navigations - 1), ...size };
    } finally { await ctx.close().catch(() => {}); }
  }
  return out;
}

const BUTTONS = "button, [role=button], input[type=button], input[type=submit]";
const TEXTS = "input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=number], input[type=tel], textarea";
async function probeApp(html) {
  const { ctx, page, seen } = await openApp(html, "light");
  const steps = [];
  try {
    await page.evaluate(() => {
      window.__evalMut = 0;
      new MutationObserver((l) => { window.__evalMut += l.length; }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const muts = () => page.evaluate(() => window.__evalMut).catch(() => 0);
    const idle0 = await muts();
    await page.waitForTimeout(1000);
    const idle = (await muts()) - idle0; // mutations per second with nobody touching anything (ticking timers, animations)
    // Stamp the targets once, up front, so rows an action adds or removes do not shift which element "the next one" is.
    const targets = await page.evaluate(({ texts, buttons }) => {
      const shown = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
      const label = (el) => (el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") || el.title || "").trim().slice(0, 60);
      const out = [];
      let n = 0;
      for (const el of document.querySelectorAll(texts)) { if (n >= 20) break; const id = `t${n++}`; el.setAttribute("data-eval-i", id); out.push({ kind: "type", id, label: label(el), type: el.getAttribute("type") || "", shown: shown(el) }); }
      n = 0;
      for (const el of document.querySelectorAll(buttons)) { if (n >= 40) break; const id = `b${n++}`; el.setAttribute("data-eval-i", id); out.push({ kind: "click", id, label: label(el), shown: shown(el) }); }
      return out;
    }, { texts: TEXTS, buttons: BUTTONS });
    const notTried = [];
    for (const t of targets) {
      const loc = page.locator(`[data-eval-i="${t.id}"]`);
      const there = (await loc.count().catch(() => 0)) > 0 && (await loc.first().isVisible().catch(() => false));
      if (!there) { if (t.shown) notTried.push({ ...t, why: "gone or hidden by an earlier action" }); continue; }
      // What the page does by itself right now (a timer started by an earlier click keeps ticking).
      const q0 = await muts();
      await page.waitForTimeout(400);
      const rate = ((await muts()) - q0) / 0.4;
      const before = await muts();
      const errsBefore = seen.pageErrors.length + seen.appErrors.length;
      const t0 = Date.now();
      let error = null;
      try {
        if (t.kind === "type") await loc.first().fill(t.type === "number" ? "12" : t.type === "email" ? "test@example.com" : t.type === "url" ? "https://example.com" : t.type === "tel" ? "5551234" : "Test item 12", { timeout: 2000 });
        else await loc.first().click({ timeout: 2000 });
      } catch (e) { error = String(e?.message ?? e).split("\n")[0].slice(0, 160); }
      await page.waitForTimeout(600);
      const delta = (await muts()) - before;
      // A change counts only above what the page does by itself in the same time (a ticking timer is not a reaction).
      const drift = Math.max(idle, rate) * (Date.now() - t0) / 1000;
      steps.push({ kind: t.kind, id: t.id, label: t.label, mutations: delta, drift: Math.round(drift), changed: !error && delta > drift, error, newErrors: seen.pageErrors.length + seen.appErrors.length - errsBefore });
    }
    return { idleMutationsPerSec: idle, steps, targets: targets.length, buttons: targets.filter((t) => t.kind === "click").length, textInputs: targets.filter((t) => t.kind === "type").length,
      interacted: steps.length, notTried, domChanged: steps.some((s) => s.changed),
      pageErrors: seen.pageErrors, appErrors: seen.appErrors, consoleErrors: seen.consoleErrors, dialogs: seen.dialogs };
  } finally { await ctx.close().catch(() => {}); }
}

// ---------------------------------------------------------------- one app

// Check, smoke, render, probe and the function gate for one app's final html.
async function evaluateApp(rec, html, header, dir) {
  if (!html) { rec.gate = { pass: false, reasons: [rec.error ? "turn threw" : `no app (status ${rec.status})`] }; rec.score = score(rec, all.find((p) => p.id === rec.id)?.wants); return; }
  try {
    rec.check = checkApp(html, header);
    const sm = await runSmokeInChrome(html, new AbortController().signal);
    rec.everyday = sm.everyday ?? null;
    rec.tests = sm.tests ?? null;
    rec.smoke = { problems: sm.problems, passed: sm.run?.passed ?? null, run: sm.run ?? null };
    rec.render = await renderApp(html, dir);
    rec.probe = await probeApp(html);
  } catch (e) { rec.error = (rec.error ? rec.error + "\n" : "") + `post-run: ${e?.stack ?? e}`; }
  const errs = (rec.check ?? []).filter((x) => x.severity === "error");
  const smokeErrs = (rec.smoke?.problems ?? []).filter((x) => x.severity !== "warn");
  const renderErrs = ["light", "dark"].flatMap((t) => [...(rec.render?.[t]?.pageErrors ?? []), ...(rec.render?.[t]?.appErrors ?? [])]);
  const reasons = [];
  if (rec.status !== "done") reasons.push(`engine status ${rec.status}`);
  if (errs.length) reasons.push(`${errs.length} check error(s)`);
  if (smokeErrs.length) reasons.push(`${smokeErrs.length} smoke problem(s)`);
  if (renderErrs.length) reasons.push(`${renderErrs.length} render error(s)`);
  if (!rec.probe) reasons.push("probe did not run");
  else {
    if (rec.probe.pageErrors.length || rec.probe.appErrors.length) reasons.push("errors during interaction");
    if (!rec.probe.domChanged) reasons.push("no interaction changed the page");
  }
  rec.gate = { pass: reasons.length === 0, reasons };
  rec.score = score(rec, all.find((p) => p.id === rec.id)?.wants);
}

/** The app to start from (--from), as a draft with one version. */
async function startFrom(file, fresh, ask) {
  const html = readFileSync(file, "utf8"), beside = join(dirname(resolve(file)), "header.json");
  const header = existsSync(beside) ? JSON.parse(readFileSync(beside, "utf8")) : { name: /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "App", description: "", icon: "check", permissions: ["storage.kv"] };
  return { status: "done", committed: true, problems: [], notes: [], draft: { ...fresh, name: header.name, app: await commit(undefined, { html, header, ask, status: "done" }) } };
}

/** What the app had at the start of a chain that none of its changes asked to lose: the measure of the whole chain. */
const lostSince = (before, after, asks) => (kept ? kept.lostBetween(before, after, { said: asks.join("\n") }).map((l) => l.told) : null);

async function recheck(p, sample, dir, recordFile) {
  const key = `${p.id}-s${sample}`;
  if (!existsSync(recordFile) || !existsSync(join(dir, "app.html"))) { console.log(`[eval] ${key}: nothing to recheck`); return; }
  const rec = JSON.parse(readFileSync(recordFile, "utf8"));
  const html = readFileSync(join(dir, "app.html"), "utf8");
  const header = JSON.parse(readFileSync(join(dir, "header.json"), "utf8"));
  for (const k of ["check", "smoke", "render", "probe", "gate", "gateNote", "everyday", "tests", "score"]) delete rec[k];
  rec.error = rec.error?.split("\npost-run:")[0] || null;
  await evaluateApp(rec, html, header, dir);
  rec.recheckedAt = new Date().toISOString();
  atomicWrite(recordFile, JSON.stringify(rec, null, 2));
  console.log(`[eval] ${key}: rechecked gate=${rec.gate.pass ? "PASS" : "FAIL " + rec.gate.reasons.join("; ")}`);
  writeSummary();
}

// The saved replies of an earlier run, handed back in order (same chunk shapes as ollama.mjs); for verifying the harness.
function replaySdk(fromDir, onCall) {
  const files = readdirSync(join(fromDir, "calls")).filter((f) => f.endsWith(".json")).sort();
  let i = 0;
  return {
    async catalog() { return { models: [{ id: model, default: true, ...(contextWindow ? { contextWindow } : {}) }] }; },
    async *complete(req) {
      const saved = JSON.parse(readFileSync(join(fromDir, "calls", files[i++] ?? "missing"), "utf8"));
      const same = JSON.stringify(saved.hostRequest) === JSON.stringify(req);
      onCall({ index: i, hostRequest: req, sameRequestAsSaved: same, eval_count: saved.eval_count, prompt_eval_count: saved.prompt_eval_count, seconds: 0, done_reason: saved.done_reason, error: null });
      if (saved.thinking) yield { type: "thinking", text: saved.thinking };
      yield { type: "text", text: saved.content };
      const r = saved.done_reason ?? "stop";
      yield { type: "done", stopReason: r === "stop" ? "end_turn" : r === "length" ? "max_tokens" : r, usage: { inputTokens: saved.prompt_eval_count ?? 0, outputTokens: saved.eval_count ?? 0 } };
    },
  };
}
const atomicWrite = (file, data) => { writeFileSync(`${file}.part`, data); renameSync(`${file}.part`, file); };

async function runOne(p, sample) {
  const key = `${p.id}-s${sample}`;
  const dir = join(OUT, key);
  const recordFile = join(dir, "record.json");
  if (argv.recheck) return recheck(p, sample, dir, recordFile);
  if (existsSync(recordFile)) { console.log(`[eval] ${key} already done, skipping`); return; }
  mkdirSync(dir, { recursive: true });
  const calls = [];
  const sdk = argv.replay ? replaySdk(argv.replay, (c) => calls.push(c)) : argv["by-file"] ? fileSdk({ dir: join(dir, "calls"), name: key, contextWindow, callTimeoutMs, onCall: (c) => calls.push(c) }) : ollamaSdk({ baseUrl, model, numCtx, contextWindow, logDir: join(dir, "calls"), callTimeoutMs, onCall: (c) => calls.push(c) });
  const host = hostModel(sdk);
  // App.tsx: `...(modelStatus?.contextWindow ? { contextWindow } : {})`, modelStatus from hostModel().catalog().
  const modelStatus = await host.catalog();
  const progress = [];
  const approvals = [];
  const inTurnSmokes = [];
  // persist.ts Store.create(""): a fresh project from the default blueprint, empty name (App.tsx startApp).
  const projectId = uniqueId();
  const fresh = { ...draftOf(DEFAULT_BLUEPRINT), projectId, id: `com.acme.project${projectId.replace(/[^a-z0-9]/gi, "").toLowerCase()}`, name: "" };
  const turn = (clarify, draft = fresh, ask = p.ask) => runTurn({
    draft,
    ask,
    model: host.complete,
    plan: true,
    clarify,
    review: true,
    patterns: true,
    onPlan: (plan) => progress.push({ t: Date.now(), plan }),
    signal: new AbortController().signal,
    emit: (line) => { progress.push({ t: Date.now(), line }); console.log(`[eval] ${key}: ${line}`); },
    smoke: async (html, signal) => {
      const r = await runSmokeInChrome(html, signal);
      inTurnSmokes.push({ bytes: Buffer.byteLength(html), problems: r.problems, ...(r.tests ? { tests: r.tests } : {}) });
      return { problems: r.problems, seen: r.seen, ease: r.ease, ...(r.tests ? { tests: r.tests } : {}) };
    },
    // A person answering Allow (logged); App.tsx waits for the person here.
    approve: async (added, asks) => { approvals.push({ kind: "caps", added, asks }); return true; },
    approveUses: async (added) => { approvals.push({ kind: "uses", added }); return true; },
    // `actions` (other apps' read-only actions) and `appNotes` (Labs) are left out: a Mini with no other apps, Labs off.
    ...(modelStatus?.contextWindow ? { contextWindow: modelStatus.contextWindow } : {}),
  });
  const started = Date.now();
  let result, error, question;
  const chain = [];
  if (argv.selftest) result = { status: "done", committed: true, problems: [], notes: [], draft: { app: { html: readFileSync(argv.selftest, "utf8"), header: { icon: "" } } } };
  else try {
    // App.tsx runAsk: first turn has clarify: !answered = true.
    result = argv.from ? await startFrom(argv.from, fresh, p.ask) : await turn(true);
    if (result.questions?.length) {
      // The planner asked one or two questions: mirror the person pressing Skip (App.tsx:1256 runAsk(..., {})) -> clarify false.
      question = result.questions.map((q) => q.question).join(" ");
      console.log(`[eval] ${key}: planner asked "${question}" -> skipping, as a person pressing Skip`);
      result = await turn(false);
    }
    // The changes, each on what the one before left. One that fails is noted, and the next goes on from the last good version.
    const first = result.draft?.app?.html, asks = (argv.then ?? "").split("|").map((a) => a.trim()).filter(Boolean);
    for (const [i, ask] of (first ? asks : []).entries()) {
      const was = result.draft, from = calls.length, next = await turn(false, was, ask);
      const html = next.draft?.app?.html ?? "", file = `change-${i + 1}.html`;
      if (next.committed) result = next;
      writeFileSync(join(dir, file), html);
      chain.push({ ask, status: next.status, committed: next.committed, calls: calls.length - from, said: next.draft?.app?.turns.at(-1)?.gone ?? [], lost: lostSince(was.app.html, html, [ask]), lostSinceStart: lostSince(first, html, asks.slice(0, i + 1)), problems: next.problems, tests: next.draft?.app?.turns.at(-1)?.tests ?? null, left: next.draft?.app?.turns.at(-1)?.left ?? [], app: file });
      console.log(`[eval] ${key}: change ${i + 1} "${ask}" -> ${next.status}, ${chain.at(-1).lost?.length ?? "?"} lost, ${chain.at(-1).lostSinceStart?.length ?? "?"} since the start`);
    }
  } catch (e) { error = String(e?.stack ?? e); }
  const seconds = (Date.now() - started) / 1000;
  const app = result?.draft?.app;
  const html = app?.html;
  const rec = {
    id: p.id, set: p.set, ask: p.ask, sample, label: argv.label, variant: argv.variant, model, baseUrl, numCtx: numCtx ?? null,
    contextWindowPassed: modelStatus?.contextWindow ?? null, at: new Date(started).toISOString(),
    status: result?.status ?? "error", committed: result?.committed ?? false, problems: result?.problems ?? [], notes: result?.notes ?? [],
    ...(chain.length ? { chain } : {}),
    question: question ?? null, error: error ?? null, approvals, inTurnSmokes, replayedFrom: argv.replay ?? null,
    calls: calls.length, seconds,
    tokens: { output: calls.reduce((s, c) => s + (c.eval_count ?? 0), 0), input: calls.reduce((s, c) => s + (c.prompt_eval_count ?? 0), 0) },
    callSummary: calls.map((c) => ({ i: c.index, maxTokens: c.hostRequest?.maxTokens, thinking: c.hostRequest?.thinking, seconds: c.seconds, same: c.sameRequestAsSaved, out: c.eval_count, in: c.prompt_eval_count, done: c.done_reason, error: c.error })),
    progress: progress.map((x) => ({ s: (x.t - started) / 1000, ...(x.line ? { line: x.line } : { plan: x.plan }) })),
    htmlBytes: html ? Buffer.byteLength(html) : 0, check: null, smoke: null, render: null, probe: null, gate: null,
  };
  if (html) {
    writeFileSync(join(dir, "app.html"), html);
    writeFileSync(join(dir, "header.json"), JSON.stringify(app.header, null, 2));
  }
  await evaluateApp(rec, html, app?.header, dir);
  atomicWrite(recordFile, JSON.stringify(rec, null, 2));
  console.log(`[eval] ${key}: score=${rec.score?.points} status=${rec.status} gate=${rec.gate.pass ? "PASS" : "FAIL " + rec.gate.reasons.join("; ")} calls=${rec.calls} ${seconds.toFixed(0)}s out=${rec.tokens.output}tok`);
  writeSummary();
}

// ---------------------------------------------------------------- results.json + contact sheet
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function writeSummary() {
  const records = readdirSync(OUT, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(OUT, d.name, "record.json")))
    .map((d) => JSON.parse(readFileSync(join(OUT, d.name, "record.json"), "utf8"))).sort((a, b) => (a.id + a.sample).localeCompare(b.id + b.sample));
  atomicWrite(join(OUT, "results.json"), JSON.stringify(records, null, 2));
  const cards = records.map((r) => {
    const k = `${r.id}-s${r.sample}`;
    const img = (t) => existsSync(join(OUT, k, `${t}-fold.png`)) ? `<a href="${k}/${t}-full.png"><img src="${k}/${t}-fold.png" alt="${t}"></a>` : `<div class="none">no ${t} render</div>`;
    return `<section class="${r.gate?.pass ? "pass" : "fail"}"><h2>${esc(r.id)} · ${esc(r.ask)} <small>(${esc(r.set)}, sample ${r.sample})</small></h2>
<p><b>${r.gate?.pass ? "PASS" : "FAIL"}</b> ${esc((r.gate?.reasons ?? []).join("; "))} · status ${esc(r.status)} · ${r.calls} calls · ${Math.round(r.seconds)} s · ${r.tokens.output} out tok · ${r.htmlBytes} B${r.question ? ` · asked: “${esc(r.question)}”` : ""}</p>
<p>Score ${r.score?.points ?? "none"}${r.score?.of ? ` · everyday use ${r.score.works} of ${r.score.of}${r.score.missed.length ? `, without ${r.score.missed.join(", ")}` : ""}` : ""}</p>
<div class="shots">${img("light")}${img("dark")}</div><p><a href="${k}/app.html">app.html</a> · <a href="${k}/record.json">record</a> · <a href="${k}/calls/">calls</a></p></section>`;
  }).join("\n");
  const pass = records.filter((r) => r.gate?.pass).length;
  atomicWrite(join(OUT, "index.html"), `<!doctype html><meta charset="utf-8"><title>builder-eval ${esc(argv.label)}</title>
<style>body{font:14px system-ui;margin:24px;background:#f6f6f4}section{background:#fff;border-radius:10px;padding:12px 16px;margin:0 0 16px;border-left:6px solid #c33}section.pass{border-color:#2a8}
h2{font-size:16px;margin:0 0 4px}.shots{display:flex;gap:12px}.shots img{width:560px;border:1px solid #ddd;border-radius:6px}.none{width:560px;height:350px;display:grid;place-items:center;background:#eee}</style>
<h1>builder-eval · ${esc(argv.label)} <small>(${esc(argv.variant)} · ${esc(model)})</small></h1><p>${pass}/${records.length} pass the function gate.</p>${cards}`);
}

// ---------------------------------------------------------------- run
const tasks = chosen.flatMap((p) => Array.from({ length: samples }, (_, i) => [p, i + 1]));
const meta = { label: argv.label, variant: argv.variant, model, baseUrl, numCtx: numCtx ?? null, psContextLength: psWindow ?? null, contextWindow: contextWindow ?? null,
  set: argv.set, samples, concurrency, git: null, startedAt: new Date().toISOString(), out: relative(ROOT, OUT) || OUT };
try { const { execSync } = await import("node:child_process"); meta.git = execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(); } catch { /* not a checkout */ }
writeFileSync(join(OUT, `run-${Date.now()}.json`), JSON.stringify(meta, null, 2));
console.log(`[eval] ${tasks.length} task(s) -> ${OUT}; model ${model} @ ${baseUrl}; /api/ps context_length ${psWindow ?? "n/a"}; contextWindow ${contextWindow ?? "none"}; num_ctx ${numCtx ?? "not sent"}`);
let next = 0;
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (next < tasks.length) {
    const [p, s] = tasks[next++];
    try { await runOne(p, s); } catch (e) { console.error(`[eval] ${p.id}-s${s} crashed:`, e); }
  }
}));
writeSummary();
await browser.close();
await vite.close();
console.log(`[eval] done -> ${join(OUT, "index.html")}`);
