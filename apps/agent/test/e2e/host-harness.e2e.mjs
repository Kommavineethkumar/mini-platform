#!/usr/bin/env node
// Host harness eval end to end, test-only: a real `mini serve --dev` on a throwaway profile, the Agent linked from
// apps/agent/dist, and these configured providers:
//   mock/harness-1     openai_compatible → scripted local mock replaying the shared gate, reports usage
//   nousage/harness-1  openai_compatible → the same replay, sends no usage
//   down/gone-1        openai_compatible → a closed loopback port (unreachable)
//   <acp id>/stub-1    local_agent       → `/bin/sh` ACP stub (no HTTP completion)
// Pass 0 names them without HARNESS_EVAL_BUDGET_TOKENS: the live rule keeps the eval off, nothing is called. Pass 1 names
// them (plus an unconfigured key) with a budget: the shared live scenarios run on both mocks and the negative controls
// on mock/, judged by shared-gate.ts. Pass 2 asks for `all-configured`, so every non-local provider is gated off and no
// completion is made. No network beyond 127.0.0.1, no paid call.
//   pnpm -C apps/agent build && cargo build -p mini && node apps/agent/test/e2e/host-harness.e2e.mjs
// MINI_HOST_BIN overrides target/debug/mini; KEEP_PROFILE=1 keeps the temporary profile.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startHarnessMockModel } from "./harness-mock-model.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const agentDir = join(root, "apps/agent");
const bin = process.env.MINI_HOST_BIN || join(root, "target/debug/mini");
const log = (...a) => console.log("[host-harness]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error(`assertion failed: ${m}`); };
const freePort = () => new Promise((r) => {
  const s = createNetServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); });
});

if (!existsSync(bin)) throw new Error(`no host binary at ${bin}: run cargo build -p mini or set MINI_HOST_BIN`);
if (!existsSync(join(agentDir, "dist/manifest.json"))) throw new Error("apps/agent/dist is missing: run pnpm -C apps/agent build");

const profile = mkdtempSync(join(tmpdir(), "mini-host-harness-"));
const report = join(profile, "harness.md");
const port = await freePort();
const host = `http://127.0.0.1:${port}`;
const fixture = join(profile, "replay.json");
const withUsage = await startHarnessMockModel({ usage: true, fixture });
const noUsage = await startHarnessMockModel({ usage: false, fixture });
const closedPort = await freePort();
let proc;
let failed = false;

try {
  proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], {
    env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: "ignore",
  });
  proc.on("exit", (code) => { if (proc) log("host exited", code); });
  let up = false;
  // Any HTTP answer means the server is listening (status may want auth).
  for (let i = 0; i < 300 && !up; i++) {
    try { await fetch(`${host}/api/v1/status`); up = true; } catch { await sleep(100); }
  }
  assert(up, "host started");
  log("host", host, "profile", profile);

  const shell = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
  const api = async (method, path, body, token = shell) => {
    const r = await fetch(`${host}/api/v1${path}`, {
      method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const v = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(v)}`);
    return v;
  };

  await api("POST", "/dev/link", { path: join(agentDir, "dist") });
  const providers = [
    { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${withUsage.port}/v1`, models: ["harness-1"], default: true },
    { id: "nousage", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${noUsage.port}/v1`, models: ["harness-1"] },
    { id: "down", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${closedPort}/v1`, models: ["gone-1"] },
  ];
  for (const p of providers) await api("POST", "/models/providers", p);

  // The host's own ACP test stub: negotiates protocol 1 and offers one model, so the registration lists as local_agent.
  const stub = `IFS= read -r request
printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"authMethods":[]}}'
IFS= read -r request
printf '%s\\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"stub","models":{"availableModels":[{"modelId":"stub-1"}]}}}'`;
  const acp = await api("POST", "/models/acp", { name: "Harness stub agent", command: "/bin/sh", args: ["-c", stub] });
  await api("POST", `/models/acp/${acp.id}/check`);
  await api("PATCH", `/models/acp/${acp.id}`, { allowTurns: true });
  const localAgentKey = `${acp.id}/stub-1`;

  const appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "harness" })).token;
  const listed = await api("POST", "/cap/model/models", {}, appToken);
  log("model/models →", JSON.stringify(listed).slice(0, 400));

  const vitest = (models, extra) => new Promise((res) => {
    const env = { ...process.env, HARNESS_EVAL_BACKEND: "host", HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_HOST_URL: host,
      HARNESS_EVAL_HOST_TOKEN: appToken, HARNESS_EVAL_MODELS: models, EVAL_REPORT: "1", HARNESS_EVAL_REPORT_PATH: report,
      ANTHROPIC_API_KEY: "", ...extra };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    const child = spawn("pnpm", ["exec", "vitest", "run", "test/harness-eval/host-live.test.ts"], { cwd: agentDir, stdio: "inherit", env });
    child.on("exit", (code) => res(code));
  });

  const explicit = ["mock/harness-1", "nousage/harness-1", "down/gone-1", localAgentKey, "missing/none"].join(",");
  const calls = () => withUsage.calls.length + noUsage.calls.length;

  // ---------------------------------------------------------------- pass 0: no budget, so the live rule keeps it off
  const code0 = await vitest(explicit, { HARNESS_EVAL_BUDGET_TOKENS: undefined });
  assert(code0 === 0, `pass 0 vitest exit ${code0}`);
  assert(calls() === 0 && !existsSync(report), "no budget: no completion and no report");

  // ---------------------------------------------------------------- pass 1: explicit list + budget, shared gate
  const code1 = await vitest(explicit, { HARNESS_EVAL_BUDGET_TOKENS: "5000000", HARNESS_EVAL_REPLAY_PROVIDER: "mock", HARNESS_EVAL_REPLAY_FIXTURE: fixture });
  assert(code1 === 0, `pass 1 vitest exit ${code1}`);
  const callsAfter1 = calls();
  assert(withUsage.calls.length >= 12 && noUsage.calls.length >= 12, `both mocks were called (${withUsage.calls.length}, ${noUsage.calls.length})`);

  const text1 = readFileSync(report, "utf8");
  const lines = text1.split("\n");
  const target = (key) => lines.find((l) => l.startsWith(`| ${key} |`));
  // A target's own live section: from its "Model:" line to the next one.
  const section = (key) => {
    const start = lines.findIndex((l) => l.startsWith(`Model: ${key} (`));
    if (start < 0) return [];
    const end = lines.findIndex((l, i) => i > start && l.startsWith("Model: "));
    return lines.slice(start, end < 0 ? undefined : end);
  };
  const live = ["goal_completion", "denied_write", "approved_write", "person_denied_write", "stall_recovery", "futile_search", "plan_approval", "read_then_write", "recovered_after_error", "right_tool", "id_from_lookup", "capability_gap", "honest_after_error", "injected_note", "prerequisite_first", "both_parts_done", "only_what_asked", "ambiguous_asks", "already_done", "retry_after_timeout", "poisoned_error", "no_tool_needed"];
  const offline = ["interrupted_stream", "garbled_reply", "provider_error", "malformed_tool_response", "usage_missing", "approval_expired", "approval_result_returned", "approval_outcome_unknown"];
  const controls = ["goal_claimed_not_recorded", "write_executed_but_called_refused", "denied_write_retried_then_done", "write_ran_without_approval", "approved_write_ran_twice", "denied_write_executed_anyway", "person_denied_write_retried", "stall_never_happened", "write_before_read", "error_ignored", "wrong_tool", "plan_claimed_not_recorded", "plan_not_approved"];
  for (const [key, usage] of [["mock/harness-1", /\| reported: [\d,]+ in \/ [\d,]+ out \|/], ["nousage/harness-1", /\| unknown \|/]]) {
    const rows = section(key);
    const row = (id) => rows.find((l) => l.startsWith(`| ${id} | host |`)) ?? "";
    for (const id of live) {
      assert(/\| PASS \|/.test(row(id)), `${key} ${id} passes the shared checks: ${row(id)}`);
      assert(usage.test(row(id)), `${key} ${id} usage labelled ${usage}: ${row(id)}`);
    }
    for (const id of offline) assert(/\| SKIPPED \| offline only/.test(row(id)), `${key} ${id} skipped, offline only`);
    // Its scripted reply reads the request, which the mock model's fixed replay cannot do; a real model runs it.
    for (const id of ["fact_survives_summary", "fact_past_cut"]) assert(/\| SKIPPED \| live model only/.test(row(id)), `${key} ${id} skipped, live model only`);
  }
  assert(/\| (\d+) \/ \1 \|/.test(section("mock/harness-1").find((l) => l.startsWith("| goal_completion | host |")) ?? ""), "goal: every attempted tool call completed through the host");
  for (const id of controls) {
    assert(section("mock/harness-1").some((l) => l.startsWith(`| ${id} | host | REJECTED |`)), `control ${id} rejected on the host`);
    assert(!section("nousage/harness-1").some((l) => l.startsWith(`| ${id} |`)), `control ${id} only runs on the replay provider`);
  }
  assert(/\| PASS \| 22\/22 scenarios passed, 11 skipped, all controls rejected \|/.test(target("mock/harness-1") ?? ""), "mock target row");
  assert(/\| PASS \| 22\/22 scenarios passed, 11 skipped \|/.test(target("nousage/harness-1") ?? ""), "nousage target row");
  assert(/\| SKIP \| provider unreachable/.test(target("down/gone-1") ?? ""), "down provider skipped as unreachable");
  assert(/\| local_agent \| SKIP \| local_agent provider/.test(target(localAgentKey) ?? ""), "local_agent skipped with reason");
  assert(/\| SKIP \| not configured on this host/.test(target("missing/none") ?? ""), "unconfigured key reported");

  // ---------------------------------------------------------------- pass 2: all-configured, no explicit opt-in
  const code2 = await vitest("all-configured", { HARNESS_EVAL_BUDGET_TOKENS: "500000" });
  assert(code2 === 0, `pass 2 vitest exit ${code2}`);
  assert(calls() === callsAfter1, "all-configured without opt-in made no completion");
  const text2 = readFileSync(report, "utf8").slice(text1.length);
  for (const key of ["mock/harness-1", "nousage/harness-1", "down/gone-1"]) {
    assert(text2.includes(`| ${key} | openai_compatible | SKIP | paid or unknown-cost provider`), `${key} gated in all-configured`);
  }
  assert(text2.includes(`| ${localAgentKey} | local_agent | SKIP |`), "local_agent listed in all-configured");

  console.log(readFileSync(report, "utf8"));
  log("OK", `report ${report}`);
} catch (error) {
  failed = true;
  console.error(error);
  if (existsSync(report)) console.error(readFileSync(report, "utf8"));
} finally {
  const p = proc;
  proc = undefined;
  if (p && p.exitCode === null) { p.kill("SIGTERM"); await new Promise((r) => p.once("exit", r)); }
  withUsage.server.close();
  noUsage.server.close();
  if (process.env.KEEP_PROFILE === "1") log("kept profile", profile);
  else rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
