// Boots a throwaway Mini host for tool tests and keeps it away from the person's machine state.
//
// The profile directory holds everything: store, keys, workspace folder, logs, and a fake HOME. The host gets a
// scrubbed environment (no API keys, no login-shell import), so it cannot pick up the person's signed-in agents or
// provider keys, and a shell started by a tool would land in the fake HOME. Nothing here can target a host that is
// already running: the URL is always this process's own child on a free loopback port.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.once("error", rej);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => res(port)); });
});

/** The only variables the host inherits. Everything else (API keys, agent sign-ins, the real HOME) is left out. */
function hostEnv(profile) {
  const home = join(profile, "home");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(profile, "logs"), { recursive: true });
  return {
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: home,
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    LANG: "en_US.UTF-8",
    SHELL: "/bin/sh",
    MINI_HOME: profile,
    MINI_KEYSTORE: "keyfile",
    MINI_LOG_DIR: join(profile, "logs"),
    MINI_SHELL_ENV: "0",
  };
}

/**
 * Start a host on a new profile. `apps` are app folder names under apps/ (built already); each is packed and
 * installed with the capabilities its manifest asks for.
 */
export async function bootHost({ name, apps, log }) {
  if (process.env.MINI_HOST_URL || process.env.MINI_SHELL_TOKEN) throw new Error("refusing to run: MINI_HOST_URL / MINI_SHELL_TOKEN point at an existing host");
  const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || join(root, "target/debug/mini");
  if (!existsSync(bin)) throw new Error(`no host binary at ${bin}: run cargo build -p mini`);
  const profile = mkdtempSync(join(tmpdir(), `mini-${name}-`));
  const port = await freePort();
  const host = `http://127.0.0.1:${port}`;
  const out = openSync(join(profile, "host.log"), "a");
  let proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], { env: hostEnv(profile), stdio: ["ignore", out, out] });
  proc.on("exit", (code) => { if (proc) log("host exited", code); });
  const stop = async () => {
    const p = proc;
    proc = undefined;
    if (p && p.exitCode === null) { p.kill("SIGTERM"); await new Promise((r) => p.once("exit", r)); }
  };
  try {
    let up = false;
    for (let i = 0; i < 300 && !up; i++) {
      try { await fetch(`${host}/api/v1/status`); up = true; } catch { await sleep(100); }
    }
    if (!up) throw new Error("host did not start");
    const shell = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
    /** Calls the host API. Never throws on an HTTP error: returns { ok, status, body } so a refusal can be asserted. */
    const call = async (method, path, body, token = shell) => {
      const r = await fetch(`${host}/api/v1${path}`, {
        method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
    };
    const api = async (method, path, body, token) => {
      const r = await call(method, path, body, token);
      if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    const pkgs = mkdtempSync(join(tmpdir(), `mini-${name}-pkgs-`));
    execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", apps.join(","), "--out", pkgs, "--quiet"], { stdio: "inherit" });
    const installed = [];
    for (const file of readdirSync(pkgs).filter((f) => f.endsWith(".minipkg")).sort()) {
      let r = await call("POST", "/apps/install", { source: { kind: "file", path: join(pkgs, file) }, scope: { kind: "user" } });
      if (r.ok && r.body?.status === "review") {
        const rv = r.body.review;
        const grants = (rv.capabilities ?? rv.grants ?? rv.manifest?.capabilities ?? []).map((c) => (typeof c === "string" ? c : c.id ?? c.capability));
        r = await call("POST", "/apps/install/confirm", { reviewId: rv.id ?? rv.reviewId, grants });
      }
      if (r.ok) installed.push(file.replace(/\.minipkg$/, ""));
      else log("install failed", file, r.status, JSON.stringify(r.body).slice(0, 200));
    }
    rmSync(pkgs, { recursive: true, force: true });
    return { host, profile, shell, call, api, stop, installed, home: join(profile, "home") };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Where a sweep writes its per-tool rows: the path given, else the gate's output folder, else the temp folder. */
export function outPath(arg, name) {
  if (arg) return arg;
  const dir = process.env.MINI_SHOTS || tmpdir();
  mkdirSync(dir, { recursive: true });
  return join(dir, `${name}.json`);
}

/**
 * Pass/fail for a sweep. Every action must answer ok, except those in `expected`, whose error must match the pattern
 * given there (a refusal that is the point: an id that does not exist, no portal account, no desktop window).
 * `allowed` results (such as "skipped" for model runs) pass as they are. Anything else fails. An action without a line in
 * the plan is called with an input made from its schema (host-tools-plan.mjs) and may refuse it, never break on it.
 */
export function verdict(rows, { expected = {}, allowed = [] }, log) {
  const problems = [];
  for (const r of rows) {
    if (r.result === "ok" || allowed.includes(r.result)) continue;
    const want = expected[r.id];
    if (want?.test(`${r.error ?? r.note ?? ""}`)) continue;
    problems.push(`${r.id}: ${r.result}${want ? ` (expected ${want})` : ""} ${r.error ?? r.note ?? ""}`.trim());
  }
  for (const id of Object.keys(expected)) {
    const r = rows.find((x) => x.id === id);
    if (!r) problems.push(`${id}: expected a refusal, but the host does not offer this action`);
    else if (r.result === "ok") log("note: expected a refusal and got ok, update the list:", id);
  }
  if (problems.length) {
    for (const p of problems) log("FAIL", p);
    process.exitCode = 1;
  } else log("PASS", rows.length, "actions");
  return problems;
}
