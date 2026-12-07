// Test-only runner for a provider-disabled headless Mini and a fresh private profile.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function guardedHostFixture(binary: string, appId: string, apiError: (code: string, message: string, status: number, detail?: unknown) => Error) {
  const home = await mkdtemp(join(tmpdir(), "mini-app-host-reopen-"));
  const profile = join(home, "profile");
  await mkdir(profile);
  let child: ChildProcess | undefined;

  async function stop(clean: boolean) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) {
      if (clean) throw new Error("The fixture host stopped before normal quit.");
      return;
    }
    const proc = child;
    const done = once(proc, "exit");
    proc.kill("SIGTERM");
    if (await Promise.race([done.then(() => true), delay(6500, false, { ref: false })])) {
      if (clean && proc.exitCode !== 0) throw new Error("The fixture host did not quit normally.");
    } else {
      proc.kill("SIGKILL");
      if (!await Promise.race([done.then(() => true), delay(3000, false, { ref: false })])) {
        throw new Error("The owned fixture host did not exit.");
      }
      if (clean) throw new Error("The fixture host did not quit normally.");
    }
  }

  async function open() {
    if (child && child.exitCode === null && child.signalCode === null) throw new Error("The previous fixture is still running.");
    child = spawn(resolve(binary), ["serve", "--port", "0", "--profile", profile], {
      cwd: home, env: { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const proc = child;
    proc.stdout?.resume();
    proc.stderr?.resume();
    let spawnError: Error | undefined;
    proc.on("error", error => { spawnError = error; });
    type Runtime = { pid: number; port: number; shellToken: string };
    let runtime: Runtime | undefined;
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      if (spawnError) throw spawnError;
      if (proc.exitCode !== null || proc.signalCode !== null) throw new Error("The fixture host exited during startup.");
      try {
        const raw = JSON.parse(await readFile(join(profile, "runtime.json"), "utf8")) as Runtime;
        if (raw.pid === proc.pid && raw.port > 0 && raw.shellToken) { runtime = raw; break; }
      } catch { /* runtime may not be written by this process yet */ }
      await delay(30);
    }
    if (!runtime) throw new Error("The fixture host did not become ready.");
    const { port, pid, shellToken } = runtime;
    const call = async (method: string, path: string, token: string, body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Connection: "close" },
        signal: AbortSignal.timeout(5000), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const data = await res.json();
      if (!res.ok) throw apiError(data.error?.code ?? "upstream_error", data.error?.message ?? "Fixture host refused the request.", res.status, data.error?.detail);
      return data;
    };
    const shell = (method: string, path: string, body?: unknown) => call(method, path, shellToken, body);
    const appToken = async (id: string) => (await shell("POST", `/apps/${id}/token`, {})).token as string;
    const appRequest = async <T>(method: string, path: string, body?: unknown, id = appId): Promise<T> => call(method, path, await appToken(id), body);
    const appKv = async (id = appId) => {
      const token = await appToken(id);
      const kv = (op: string, body: unknown) => call("POST", `/cap/storage.kv/${op}`, token, body);
      const wrap = (value: unknown) => value === undefined ? { present: false } : { present: true, value };
      return {
        get: async <T,>(key: string, expectedWorkspace?: string): Promise<T | undefined> => (await kv("getGuarded", { key, expectedWorkspace })).value ?? undefined,
        compareExchange: async (key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean> =>
          (await kv("compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace })).swapped,
      };
    };
    const appViewRequest = async <T>(method: string, path: string, instance: string, context: unknown, body?: unknown): Promise<T> => {
      const { token } = await shell("POST", `/apps/${appId}/token`, { instance, context });
      return call(method, path, token, body);
    };
    return { shell, appRequest, appViewRequest, appKv, pid };
  }

  return { open, async restart() { await stop(true); return open(); },
    async close() { try { await stop(false); } finally { await rm(home, { recursive: true, force: true }); } } };
}
