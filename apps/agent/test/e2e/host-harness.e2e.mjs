#!/usr/bin/env node
// Host harness eval end to end, test-only: a real `mini serve --dev` on a throwaway profile, the Agent linked from
// apps/agent/dist, and these configured providers:
//   mock/harness-1     openai_compatible → scripted local mock that reports usage
//   nousage/harness-1  openai_compatible → scripted local mock that sends no usage
//   down/gone-1        openai_compatible → a closed loopback port (unreachable)
//   <acp id>/stub-1    local_agent       → `/bin/sh` ACP stub (no HTTP completion)
// Pass 1 names them (plus an unconfigured key) with a budget; pass 2 asks for `all-configured` with no budget, so every
// non-local provider is gated off and no completion is made. No network beyond 127.0.0.1.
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
const withUsage = await startHarnessMockModel({ usage: true });
const noUsage = await startHarnessMockModel({ usage: false });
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

  // ---------------------------------------------------------------- pass 1: explicit list + budget
  const explicit = ["mock/harness-1", "nousage/harness-1", "down/gone-1", localAgentKey, "missing/none"].join(",");
  const code1 = await vitest(explicit, { HARNESS_EVAL_TOKEN_BUDGET: "50000" });
  assert(code1 === 0, `pass 1 vitest exit ${code1}`);
  const callsAfter1 = withUsage.calls.length + noUsage.calls.length;
  assert(withUsage.calls.length >= 3 && noUsage.calls.length >= 3, `both mocks were called (${withUsage.calls.length}, ${noUsage.calls.length})`);

  const text1 = readFileSync(report, "utf8");
  const row = (key, scenario) => text1.split("\n").find((l) => l.startsWith(`| ${key} |`) && (!scenario || l.includes(`| ${scenario} |`)));
  for (const s of ["reply", "read release"]) {
    assert(/\| PASS \|/.test(row("mock/harness-1", s) ?? ""), `mock ${s} passes`);
    assert(/\| reported: \d+ in \/ \d+ out \|/.test(row("mock/harness-1", s) ?? ""), `mock ${s} usage reported`);
    assert(/\| PASS \|/.test(row("nousage/harness-1", s) ?? ""), `nousage ${s} passes`);
    assert(/\| unknown/.test(row("nousage/harness-1", s) ?? ""), `nousage ${s} usage unknown, not 0`);
  }
  assert(/\| 1\/1 \|/.test(row("mock/harness-1", "read release") ?? ""), "read release: one tool call attempted and completed");
  assert(/\| SKIP \| provider unreachable/.test(row("down/gone-1") ?? ""), "down provider skipped as unreachable");
  assert(/\| local_agent \| — \| SKIP \| local_agent provider/.test(row(localAgentKey) ?? ""), "local_agent skipped with reason");
  assert(/\| SKIP \| not configured on this host/.test(row("missing/none") ?? ""), "unconfigured key reported");

  // ---------------------------------------------------------------- pass 2: all-configured, no budget
  const code2 = await vitest("all-configured", { HARNESS_EVAL_TOKEN_BUDGET: undefined });
  assert(code2 === 0, `pass 2 vitest exit ${code2}`);
  assert(withUsage.calls.length + noUsage.calls.length === callsAfter1, "all-configured without opt-in made no completion");
  const text2 = readFileSync(report, "utf8").slice(text1.length);
  for (const key of ["mock/harness-1", "nousage/harness-1", "down/gone-1"]) {
    assert(text2.includes(`| ${key} | openai_compatible | — | SKIP | paid or unknown-cost provider`), `${key} gated in all-configured`);
  }
  assert(text2.includes(`| ${localAgentKey} | local_agent | — | SKIP |`), "local_agent listed in all-configured");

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
