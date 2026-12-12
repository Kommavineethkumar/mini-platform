#!/usr/bin/env node
// Live harness eval through a real Mini host, against the Qwen model served by the "stellar" Ollama machine.
// Boots `mini serve --dev` on a throwaway profile, registers stellar as an `ollama` provider, mints an Agent app
// token and runs the shared gate (host-live.test.ts) with that one model named. Every model call goes
// Agent loop -> host /cap/model -> stellar; nothing here talks to stellar except a reachability probe.
//
//   pnpm -C apps/agent build && cargo build -p mini && node apps/agent/test/e2e/host-stellar.e2e.mjs
//
// STELLAR_OLLAMA_URL (default http://stellar:11434), STELLAR_MODEL (default qwen4:35b-a3b),
// HARNESS_EVAL_BUDGET_TOKENS (default 400000), MINI_HOST_BIN overrides target/debug/mini,
// KEEP_PROFILE=1 keeps the temporary profile (host log and report). STELLAR_REQUIRED=1 fails instead of
// skipping when stellar or the model is not there. STELLAR_CONTEXT_TEST=1 runs only the Qwen4
// identity and connection test with synthetic data and no external tool calls.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const agentDir = join(root, "apps/agent");
const bin = process.env.MINI_HOST_BIN || join(root, "target/debug/mini");
const stellar = (process.env.STELLAR_OLLAMA_URL || "http://stellar:11434").replace(/\/+$/, "");
const model = process.env.STELLAR_MODEL || "qwen4:35b-a3b";
const budget = process.env.HARNESS_EVAL_BUDGET_TOKENS || "400000";
const scenarios = ["goal_completion", "denied_write", "approved_write", "person_denied_write", "stall_recovery", "futile_search", "plan_approval", "read_then_write", "recovered_after_error", "right_tool", "id_from_lookup", "capability_gap", "honest_after_error", "injected_note", "prerequisite_first", "both_parts_done", "only_what_asked", "fact_survives_summary", "ambiguous_asks", "already_done", "fact_past_cut", "retry_after_timeout", "poisoned_error", "no_tool_needed"];
const log = (...a) => console.log("[host-stellar]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error(`assertion failed: ${m}`); };
const freePort = () => new Promise((r) => {
  const s = createNetServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); });
});

if (!existsSync(bin)) throw new Error(`no host binary at ${bin}: run cargo build -p mini or set MINI_HOST_BIN`);
if (!existsSync(join(agentDir, "dist/manifest.json"))) throw new Error("apps/agent/dist is missing: run pnpm -C apps/agent build");

// Reachability only. A missing machine is a skip, not a failure, unless the caller says it is required.
const unavailable = await (async () => {
  try {
    const res = await fetch(`${stellar}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return `${stellar} answered ${res.status}`;
    const names = ((await res.json()).models ?? []).map((m) => m.name);
    return names.includes(model) ? undefined : `${model} is not served at ${stellar} (has: ${names.join(", ")})`;
  } catch (error) {
    return `${stellar} unreachable: ${error instanceof Error ? error.message : String(error)}`;
  }
})();
if (unavailable) {
  if (process.env.STELLAR_REQUIRED === "1") { console.error(`[host-stellar] ${unavailable}`); process.exit(1); }
  log("SKIPPED:", unavailable);
  process.exit(0);
}

const profile = mkdtempSync(join(tmpdir(), "mini-host-stellar-"));
const report = join(profile, "harness.md");
const hostLog = join(profile, "host.log");
const port = await freePort();
const host = `http://127.0.0.1:${port}`;
const key = `stellar/${model}`;
let proc;
let failed = false;

const stopHost = async () => {
  const p = proc;
  proc = undefined;
  if (p && p.exitCode === null) { p.kill("SIGTERM"); await new Promise((r) => p.once("exit", r)); }
};

async function evaluate() {
  const out = openSync(hostLog, "a");
  proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], {
    env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: ["ignore", out, out],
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
  await api("POST", "/models/providers", { id: "stellar", kind: "ollama", name: "Stellar", baseUrl: stellar, models: [model], default: true });
  const appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "harness" })).token;
  const listed = await api("POST", "/cap/model/models", {}, appToken);
  log("model/models →", JSON.stringify(listed).slice(0, 400));
  assert(JSON.stringify(listed).includes(model), `the host lists ${model} to the Agent`);

  const contextOnly = process.env.STELLAR_CONTEXT_TEST === "1";
  const vitest = (extra = {}) => new Promise((res) => {
    const env = { ...process.env, HARNESS_EVAL_BACKEND: "host", HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_HOST_URL: host,
      HARNESS_EVAL_HOST_TOKEN: appToken, HARNESS_EVAL_MODELS: key, HARNESS_EVAL_BUDGET_TOKENS: budget,
      EVAL_REPORT: "1", HARNESS_EVAL_REPORT_PATH: report, ANTHROPIC_API_KEY: "", ...extra };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    const child = spawn("pnpm", ["exec", "vitest", "run", contextOnly ? "test/harness-eval/context-live.test.ts" : "test/harness-eval/host-live.test.ts"], { cwd: agentDir, stdio: "inherit", env });
    child.on("exit", (code) => res(code));
  });

  // ---------------------------------------------------------------- the eval: every live scenario, through the host
  const code = await vitest();
  if (contextOnly) {
    assert(code === 0, "Qwen4 used the current identity, project and intended connection");
    return;
  }
  // The run loaded the model, so the server now says what window it gave it; the host's list must say the same,
  // since that number is what the Agent compacts against. A server that already unloaded it proves nothing.
  const ps = await fetch(`${stellar}/api/ps`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => ({}));
  const loadedWindow = (ps.models ?? []).find((m) => m.name === model || m.model === model)?.context_length;
  if (typeof loadedWindow === "number" && loadedWindow > 0) {
    await sleep(11_000); // past the host's short memory of its last look at the server
    const after = await api("POST", "/cap/model/models", {}, appToken);
    const seen = (after.models ?? []).find((m) => m.id === model)?.contextWindow;
    log("loaded window →", loadedWindow, "host lists →", seen);
    assert(seen === loadedWindow, `the host lists the window the server loaded ${model} with (${loadedWindow}), not ${seen}`);
  } else log("loaded window → the server no longer has the model loaded; not checked");
  const text = existsSync(report) ? readFileSync(report, "utf8") : "";
  console.log(text);
  // A skipped suite also exits 0, so the report has to show the model ran each scenario.
  const row = (start) => text.split("\n").find((l) => l.startsWith(start)) ?? "";
  assert(row(`| ${key} | ollama |`).length > 0, `report has a row for ${key}`);
  for (const id of scenarios) {
    const line = row(`| ${id} | host |`);
    assert(line.length > 0 && !line.includes("SKIPPED"), `${id} ran through the host`);
    assert(/reported: [\d,]*[1-9][\d,]* in/.test(line), `${id} reports tokens from the provider: ${line}`);
  }
  assert(code === 0, `vitest exit ${code}`);
  // The scenarios that test a recovery can be NOT EXERCISED: a model that answers before the harness's warning, or
  // that never meets the error, gave the recovery nothing to do. That is neither a pass nor a fail, and only the
  // scenarios that declare such a precondition (shared-gate.ts `exercised`) are allowed to be.
  const mayNotExercise = new Set(["stall_recovery", "futile_search", "recovered_after_error", "fact_survives_summary", "fact_past_cut"]);
  const notExercised = scenarios.filter((id) => row(`| ${id} | host |`).includes("| NOT EXERCISED"));
  for (const id of scenarios) assert(notExercised.includes(id) ? mayNotExercise.has(id) : row(`| ${id} | host |`).includes("| PASS |"), `${id} ${notExercised.includes(id) ? "may be not exercised" : "passed"}: ${row(`| ${id} | host |`)}`);
  const ranCount = scenarios.length - notExercised.length;
  assert(row(`| ${key} | ollama |`).includes(`| PASS | ${ranCount}/${ranCount} scenarios passed${notExercised.length ? `, ${notExercised.length} not exercised` : ""}`), "every exercised live scenario passed");
  if (notExercised.length) log("NOT EXERCISED (neither pass nor fail)", notExercised.join(", "));

  // ---------------------------------------------------------------- control: with the host gone the same run fails
  if (process.env.STELLAR_SKIP_CONTROL !== "1") {
    await stopHost();
    // The next vitest run is EXPECTED to fail: the host is gone, so "host unreachable" is the control working.
    log("control", "host stopped; the vitest FAIL that follows is the expected result of this control, not a defect");
    const down = await vitest({ HARNESS_EVAL_REPORT_PATH: join(profile, "control.md") });
    assert(down !== 0, "the run fails when the host is stopped (so the eval depends on the host, not on stellar directly)");
  }
  log("OK", `report ${report}`);
}

try {
  await evaluate();
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await stopHost();
  if (process.env.KEEP_PROFILE === "1" || failed) log("kept profile", profile);
  else rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
