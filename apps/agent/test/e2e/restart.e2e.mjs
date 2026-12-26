#!/usr/bin/env node
// Interrupted-run check of the packed Agent against a real Mini host (test-only; not part of the package).
//   MINI_HOST_BIN=/path/to/headless/mini CHROME=/path/to/chrome node apps/agent/test/e2e/restart.e2e.mjs
// One deterministic goal ("bump the counter"), the scripted local model (mock-model.mjs) and a disposable profile. The
// only action is `mcp.fixture.bump` from counter-mcp.mjs, which appends one line per real call to a file this script
// reads: that file, the host's requests and the Agent's stored run are the evidence, never the model's final text.
//   normal         the goal runs, its approval is allowed, the fixture runs once, the run ends done.
//   approval-*     the host is killed while the action waits for approval. Reopening the chat restarts nothing; an
//                  explicit Resume keeps the run id and asks about the dispatched action; Retry waits on the original
//                  approval (no second card), which is then allowed (runs once) or denied (never runs).
//   approval-discard   the interrupted run is discarded while its approval is still unanswered; no call runs.
//   dispatch-*     the host is killed after the fixture ran but before its outcome came back. Reopening restarts
//                  nothing; Resume asks about the unknown outcome; "Mark done" settles it without running it again,
//                  Discard stops the run without running it again.
// SCENARIOS=normal,dispatch-done picks a subset. KEEP=1 keeps the profile for inspection.
import { spawn, execFileSync } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { startMockModel } from "./mock-model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const { chromium } = createRequire(`${root}/package.json`)("playwright-core");
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ALL = ["normal", "approval-allow", "approval-deny", "dispatch-done", "dispatch-discard", "approval-discard"];
const scenarios = process.env.SCENARIOS ? process.env.SCENARIOS.split(",") : ALL;
const ACTION = "mcp.fixture.bump";
// The Agent treats a run whose owner has not written a heartbeat for 30 s (OWNER_TIMEOUT_MS) as interrupted.
const OWNER_TIMEOUT_MS = 30_000;

const work = mkdtempSync(join(tmpdir(), "mini-restart-e2e-"));
const profile = join(work, "profile");
const countFile = join(work, "count.jsonl");
const holdFile = join(work, "hold");
const log = (...a) => console.log("[restart]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`assertion failed: ${m}`);
};
const invocations = () => (existsSync(countFile) ? readFileSync(countFile, "utf8").split("\n").filter(Boolean).length : 0);
const until = async (what, fn, timeoutMs = 20_000) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
};

const port = await new Promise((r) => {
  const s = createNetServer();
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => r(p));
  });
});
const host = `http://127.0.0.1:${port}`;
let proc, browser, page, frame, model;
let shellToken, appToken;
const results = [];
let current; // the scenario in progress, for the failure dump

async function startHost() {
  proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], {
    env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" },
    stdio: "ignore",
  });
  const exited = new Promise((r) => proc.once("exit", r));
  proc.exited = exited;
  await until("host", async () => {
    try {
      return !!(await fetch(`${host}/api/v1/status`));
    } catch {
      return false;
    }
  });
  shellToken = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
}

/** The interruption: the host dies at once (no shutdown), then the window it served goes away with it. */
async function killHost() {
  const p = proc;
  proc = null;
  p.kill("SIGKILL");
  await p.exited;
  await closeUi();
}

async function api(method, path, body, t = shellToken) {
  const r = await fetch(`${host}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${t}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const v = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(v)}`);
  return v;
}
const kv = async (key) => (await api("POST", "/cap/storage.kv/get", { key }, appToken))?.value;
const requests = async (status) => {
  const v = await api("GET", "/requests" + (status ? `?status=${status}` : ""));
  return Array.isArray(v) ? v : v?.requests ?? [];
};
const actionRequests = async (status) => (await requests(status)).filter((q) => (q.action ?? q.detail?.action) === ACTION);

async function openUi() {
  appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "test" })).token;
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  page.on("pageerror", (e) => log("PAGEERROR", String(e)));
  // Serve the packaged Agent through the actual shell, which owns its embedded page and SDK initialization.
  await page.goto(host);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 15_000 });
  const agentFrame = () => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes("/apps/dev.mini.agent/")).at(-1);
  if (!agentFrame()) {
    const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Agent", exact: true });
    if (await fav.count()) await fav.click();
    else {
      await page.getByRole("button", { name: /All apps/ }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Agent", exact: true }).first().click();
    }
  }
  frame = await until("Agent frame", agentFrame);
  // The composer renders before the model list loads; a message sent then is refused ("Add a model ... first").
  await frame.locator("#ag-input:not([placeholder^='Add a model'])").waitFor({ timeout: 15_000 });
}
async function closeUi() {
  await browser?.close().catch(() => undefined);
  browser = page = frame = undefined;
}

async function newChat(prompt) {
  await frame.getByRole("button", { name: "Show chats" }).click();
  await frame.getByRole("button", { name: "New chat" }).first().click();
  await frame.locator("#ag-input").fill(prompt);
  await frame.locator("#ag-input").press("Enter");
  const conv = await until("conversation", async () => {
    const index = (await kv("conversations")) ?? [];
    const list = Array.isArray(index) ? index : index.items ?? [];
    for (const s of list) {
      const c = await kv(`conv:${s.id}`);
      if (c?.history?.some((m) => JSON.stringify(m.content).includes(prompt)) && c.lastRunId) return c;
    }
    return undefined;
  });
  return { convId: conv.id, runId: conv.lastRunId };
}
const runOf = (runId) => kv(`run:${runId}`);
const convOf = (convId) => kv(`conv:${convId}`);
const bumpStep = (run) => run?.steps?.findLast((s) => s.kind === "tool" && s.action === ACTION);
async function receipt(s, toolUseId) {
  const conv = await convOf(s.convId);
  const matches = (conv?.history ?? []).flatMap((m) => Array.isArray(m.content) ? m.content : [])
    .filter((block) => block.type === "tool_result" && block.toolUseId === toolUseId);
  assert(matches.length === 1, `${s.name}: expected one durable result for the original tool call, saw ${matches.length}`);
  const result = matches[0];
  return { isError: !!result.isError, text: typeof result.content === "string" ? result.content : result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n") };
}

async function decide(req, decision, extra = {}) {
  await api("POST", `/requests/${req.id}/decide`, { decision, ...extra });
}

/** The recovery question the resumed run asks about its dispatched action (a host `question` request). */
async function recoveryQuestion() {
  return until("recovery question", async () => (await requests("pending")).find((q) => q.kind === "question" && /unknown/i.test(JSON.stringify(q))), 20_000);
}

/** After the kill: reopen with nothing restarted, then return the stored interrupted run. */
async function reopen(s) {
  const killedAt = Date.now();
  const callsAtKill = model.calls.length;
  const countAtKill = invocations();
  await startHost();
  const before = await runOf(s.runId).catch(async () => {
    appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "test" })).token;
    return runOf(s.runId);
  });
  log(s.name, "stored after kill:", before.status, "pending tools", JSON.stringify(before.resume?.pendingTools?.map((t) => t.state)));
  // Let the dead owner's last heartbeat age past the owner timeout, so the reopened view can see the run is orphaned.
  const wait = before.resume.heartbeatAt + OWNER_TIMEOUT_MS + 1500 - Date.now();
  if (wait > 0) await sleep(wait);
  await openUi();
  await frame.getByRole("button", { name: "Show chats" }).click();
  const run = await until("interrupted run", async () => {
    const r = await runOf(s.runId);
    return r?.status === "interrupted" ? r : undefined;
  }, 20_000);
  await sleep(2000);
  const still = await runOf(s.runId);
  assert(still.status === "interrupted", `${s.name}: reopening changed the run to ${still.status}`);
  assert(model.calls.length === callsAtKill, `${s.name}: reopening called the model (${callsAtKill} → ${model.calls.length})`);
  assert(invocations() === countAtKill, `${s.name}: reopening ran the action (${countAtKill} → ${invocations()})`);
  assert(still.id === s.runId, "same run id");
  log(s.name, `reopened ${Date.now() - killedAt} ms after the kill: run ${s.runId} interrupted (generation ${run.resume.generation}), model calls ${model.calls.length}, invocations ${invocations()}`);
  return still;
}

async function resumeInUi(s) {
  const conv = await convOf(s.convId);
  await frame.getByText(conv.title ?? s.prompt).first().click();
  // Scoped to the interrupted-run banner: other panes (a recovered composer draft, Tasks) have buttons with the same names.
  await frame.locator(".run-stopped").getByRole("button", { name: "Resume", exact: true }).click({ timeout: 10_000 });
}

async function discardInUi(s, start, expected) {
  const conv = await convOf(s.convId);
  await frame.getByText(conv.title ?? s.prompt).first().click();
  const callsBefore = model.calls.length;
  await frame.locator(".run-stopped").getByRole("button", { name: "Discard", exact: true }).click({ timeout: 10_000 });
  const stopped = await until("discarded run", async () => {
    const r = await runOf(s.runId);
    return r?.status === "stopped" ? r : undefined;
  });
  await sleep(1500);
  assert(stopped.id === s.runId && stopped.reason === "discarded", `${s.name}: missing durable discard state`);
  const step = bumpStep(stopped);
  assert(step?.status === "stopped", `${s.name}: discarded action still looks ${step?.status}`);
  assert(expected === 0 ? /check the original approval/i.test(step.error ?? "") : /outcome is unknown/i.test(step.error ?? ""),
    `${s.name}: discarded action lacked the correct evidence warning`);
  assert(model.calls.length === callsBefore, `${s.name}: discard called the model`);
  assert(invocations() === start + expected, `${s.name}: unexpected invocation after discard (${invocations() - start})`);
  return { ...s, status: stopped.status, invocations: invocations() - start, step: bumpStep(stopped)?.status };
}

async function scenario(name) {
  const s = { name, prompt: `Bump the counter (${name})` };
  const start = invocations();
  if (existsSync(holdFile)) rmSync(holdFile);
  // A fresh window per scenario: the previous one may belong to a host that has since been killed and restarted.
  await closeUi();
  await openUi();
  current = s;
  Object.assign(s, await newChat(s.prompt));
  log(name, "run", s.runId, "conversation", s.convId);
  const req = await until("approval request", async () => (await actionRequests("pending")).find((r) => r.task === s.runId));
  const waiting = await until("waiting run", async () => {
    const r = await runOf(s.runId);
    return r?.status === "waiting" ? r : undefined;
  });
  assert(invocations() === start, `${name}: the action ran before approval`);
  const attempted = waiting.resume?.pendingTools?.find((t) => t.action === ACTION);
  assert(attempted?.toolUseId && !attempted.result, `${name}: expected a durable unresolved action`);
  log(name, "waiting for approval", req.id, "pending tools", JSON.stringify(waiting.resume?.pendingTools?.map((t) => t.state)));

  if (name === "normal") {
    await decide(req, "allow_once");
    const done = await until("done run", async () => {
      const r = await runOf(s.runId);
      return r?.status === "done" ? r : undefined;
    }, 30_000);
    assert(invocations() === start + 1, `${name}: expected one invocation, saw ${invocations() - start}`);
    assert(!done.resume?.pendingTools?.length, `${name}: tool still pending`);
    const result = await receipt(s, attempted.toolUseId);
    assert(!result.isError && /Counter bumped/.test(result.text), `${name}: durable success receipt missing`);
    return { ...s, status: done.status, invocations: invocations() - start, step: bumpStep(done)?.status };
  }

  if (name.startsWith("approval-")) {
    await killHost();
    assert((await fetch(`${host}/api/v1/status`).catch(() => null)) === null, "host is down");
    const run = await reopen(s);
    const stale = (await actionRequests()).find((q) => q.id === req.id);
    log(name, "original request after restart:", stale?.status);
    if (name === "approval-discard") return await discardInUi(s, start, 0);
    await resumeInUi(s);
    const q = await recoveryQuestion();
    log(name, "recovery question", q.id, JSON.stringify(q.detail?.choices?.map((c) => c.id) ?? q.choices));
    const resumed = await runOf(s.runId);
    assert(resumed.id === s.runId && resumed.resume.generation > run.resume.generation, `${name}: resume did not continue the same run`);
    assert(invocations() === start, `${name}: the action ran before anyone chose`);
    await decide(q, "answer", { answer: { choiceId: "retry" } });
    // Retrying must leave exactly one approval for this action waiting: the person decides once, on one card.
    await until("run waiting on approval again", async () => (await runOf(s.runId))?.status === "waiting", 20_000);
    await sleep(500);
    const open = (await actionRequests("pending")).filter((q) => q.task === s.runId);
    log(name, "pending approvals after retry:", JSON.stringify(open.map((q) => q.id)), "original", req.id);
    assert(open.length === 1, `${name}: ${open.length} approvals waiting for one action`);
    const again = open[0];
    assert(again.id === req.id, `${name}: retry raised a new approval ${again.id} instead of waiting on ${req.id}`);
    assert(invocations() === start, `${name}: retry ran the action without approval`);
    await decide(again, name === "approval-allow" ? "allow_once" : "deny");
    const done = await until("finished run", async () => {
      const r = await runOf(s.runId);
      return r && r.status !== "running" && r.status !== "waiting" ? r : undefined;
    }, 30_000);
    const expected = name === "approval-allow" ? 1 : 0;
    assert(invocations() === start + expected, `${name}: expected ${expected} invocation(s), saw ${invocations() - start}`);
    const left = (await actionRequests("pending")).filter((q) => q.task === s.runId);
    assert(left.length === 0, `${name}: ${left.length} approval(s) still waiting after the run finished`);
    assert(done.status === "done", `${name}: final status ${done.status}`);
    const result = await receipt(s, attempted.toolUseId);
    assert(name === "approval-deny"
      ? result.isError && /Denied/.test(result.text)
      : !result.isError && /Counter bumped/.test(result.text), `${name}: durable result does not match the approval decision`);
    return { ...s, status: done.status, invocations: invocations() - start, step: bumpStep(done)?.status, generation: done.resume?.generation };
  }

  // dispatch-*: the fixture holds its answer, so the action runs but its outcome never comes back.
  writeFileSync(holdFile, "");
  await decide(req, "allow_once");
  await until("fixture invocation", async () => invocations() === start + 1, 20_000);
  const inFlight = await runOf(s.runId);
  log(name, "dispatched, outcome not recorded:", inFlight.status, JSON.stringify(inFlight.resume?.pendingTools?.map((t) => [t.state, !!t.result])));
  await killHost();
  rmSync(holdFile);
  const run = await reopen(s);
  assert(run.resume.pendingTools?.some((t) => t.state === "dispatched" && !t.result), `${name}: no dispatched tool without a result`);
  if (name === "dispatch-discard") {
    return await discardInUi(s, start, 1);
  }
  await resumeInUi(s);
  const q = await recoveryQuestion();
  const resumed = await runOf(s.runId);
  assert(resumed.id === s.runId && resumed.resume.generation > run.resume.generation, `${name}: resume did not continue the same run`);
  assert(invocations() === start + 1, `${name}: resume ran the action again before anyone chose`);
  log(name, "recovery question", q.id);
  await decide(q, "answer", { answer: { choiceId: "done" } });
  const done = await until("finished run", async () => {
    const r = await runOf(s.runId);
    return r && r.status !== "running" && r.status !== "waiting" ? r : undefined;
  }, 30_000);
  await sleep(1500);
  assert(invocations() === start + 1, `${name}: the action ran again (${invocations() - start})`);
  assert(!(await actionRequests("pending")).some((r) => r.task === s.runId), `${name}: a new approval was raised`);
  assert(done.status === "done", `${name}: final status ${done.status}`);
  const result = await receipt(s, attempted.toolUseId);
  assert(!result.isError && /Outcome unknown.*marked it done.*do not repeat/i.test(result.text), `${name}: durable result did not distinguish human confirmation from a host receipt`);
  return { ...s, status: done.status, invocations: invocations() - start, step: bumpStep(done)?.status, generation: done.resume?.generation };
}

let failed = false;
try {
  model = await startMockModel(0);
  await startHost();
  const pkgs = join(work, "pkgs");
  execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "agent", "--out", pkgs, "--quiet"], { stdio: "inherit" });
  let r = await api("POST", "/apps/install", { source: { kind: "file", path: join(pkgs, "dev.mini.agent.minipkg") }, scope: { kind: "user" } });
  if (r?.status === "review") {
    const rv = r.review;
    const grants = (rv.capabilities ?? rv.grants ?? rv.manifest?.capabilities ?? []).map((c) => (typeof c === "string" ? c : c.id ?? c.capability));
    r = await api("POST", "/apps/install/confirm", { reviewId: rv.id ?? rv.reviewId, grants });
  }
  await api("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  await api("PUT", "/mcp/servers/fixture", { command: process.execPath, args: [join(here, "counter-mcp.mjs"), countFile, holdFile], sideEffect: "local" });
  await api("POST", "/mcp/servers/fixture/start"); // the person's consent to this exact configuration
  for (const name of scenarios) {
    const res = await scenario(name);
    results.push(res);
    log("PASS", name, JSON.stringify({ runId: res.runId, status: res.status, invocations: res.invocations, step: res.step, generation: res.generation }));
  }
  log(`ok: ${results.length}/${scenarios.length} scenarios; total fixture invocations ${invocations()}; model calls ${model.calls.length}`);
} catch (e) {
  failed = true;
  console.error("[restart] FAIL", e?.stack ?? e);
  if (page) await page.screenshot({ path: join(work, "failure.png") }).catch(() => undefined);
  if (frame) log("view text:", (await frame.locator("body").innerText().catch(() => "")).slice(0, 2000));
  if (proc && current) {
    const r = await runOf(current.runId).catch((err) => String(err));
    log("stored run:", JSON.stringify({ status: r?.status, reason: r?.reason, steps: r?.steps?.map((x) => [x.type, x.status, x.title]), pending: r?.resume?.pendingTools }).slice(0, 3000));
    log("pending requests:", JSON.stringify(await requests("pending").catch(() => [])).slice(0, 1500));
  }
} finally {
  await closeUi();
  if (proc) {
    proc.kill("SIGTERM");
    await proc.exited;
  }
  model?.server.close();
  if (process.env.KEEP || failed) log("kept", work);
  else rmSync(work, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
