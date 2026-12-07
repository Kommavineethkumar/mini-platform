// Opt-in: MINI_P90_HOST (provider-disabled Mini binary) and MINI_P90_TEAMBOARD (Teamboard package).
// Starts a loopback host with a disposable profile; never reads the user's running Mini or connects to Portal.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { completionPending } from "../src/completionPending";
import type { Kv } from "@mini/sdk";

const binary = process.env.MINI_P90_HOST;
const pack = process.env.MINI_P90_TEAMBOARD;

it.skipIf(!binary || !pack)("keeps the completion receipts private across two app sessions and a real host restart", async () => {
  if (!binary || !pack) throw new Error("Disposables required");
  const fixtureBinary = binary;
  const home = await mkdtemp(join(tmpdir(), "mini-completion-receipts-"));
  const profile = join(home, "profile");
  await mkdir(profile);
  const children: ReturnType<typeof spawn>[] = [];
  async function stop(proc: ReturnType<typeof spawn>) {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = once(proc, "exit");
    proc.kill("SIGTERM");
    await exited;
  }
  async function host() {
    const listener = createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    const base = `http://127.0.0.1:${address.port}/api/v1`;
    const proc = spawn(fixtureBinary, ["serve", "--dev", "--port", String(address.port), "--profile", profile], {
      cwd: home, env: { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_SHELL_ENV: "0", MINI_KEYSTORE: "keyfile" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(proc);
    let output = "";
    proc.stdout?.on("data", (d) => { output += String(d); });
    proc.stderr?.on("data", (d) => { output += String(d); });
    await vi.waitFor(() => expect(output.includes("Mini host running")).toBe(true), { timeout: 5000 });
    const call = async (method: string, path: string, token?: string, body?: unknown) => {
      const r = await fetch(base + path, {
        method, signal: AbortSignal.timeout(4000), headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw Object.assign(new Error(d.error?.message ?? `Fixture ${path} failed`), { code: d.error?.code });
      return d;
    };
    const shell = (await call("GET", "/dev/shell-token")).token;
    const admin = (method: string, path: string, body?: unknown) => call(method, path, shell, body);
    const app = async (): Promise<Pick<Kv, "get" | "compareExchange">> => {
      const token = (await admin("POST", "/apps/dev.mini.teamboard/token", {})).token;
      const kv = (op: string, body: unknown) => call("POST", `/cap/storage.kv/${op}`, token, body);
      const wrap = (v: unknown) => v === undefined ? { present: false } : { present: true, value: v };
      return {
        get: async (key, expectedWorkspace) => (await kv("getGuarded", { key, expectedWorkspace })).value ?? undefined,
        compareExchange: async (key, expected, replacement, expectedWorkspace) =>
          (await kv("compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace })).swapped,
      };
    };
    return { proc, admin, app };
  }

  try {
    const first = await host();
    const installed = await first.admin("POST", "/apps/install", { source: { kind: "file", path: pack } });
    if (installed.status === "review") await first.admin("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((c: { autoGranted: boolean; id: string }) => !c.autoGranted && c.id === "storage.kv").map((c: { id: string }) => c.id) });
    const ctx = await first.admin("GET", "/contexts");
    const scope = { account: "acct-fixture", workspace: ctx.active.workspace, project: "release", reviewer: "reviewer-a" };
    const binding = { taskId: "release-check", taskRevision: "r1", workflowRevision: "w1", destination: "done" };
    const A = completionPending(await first.app(), scope);
    const B = completionPending(await first.app(), scope);
    const [one, two] = await Promise.all([A.reserve(binding), B.reserve(binding)]);
    expect([one.kind, two.kind].sort()).toEqual(["pending", "reserved"]);
    expect(one.entry).toEqual(two.entry);
    expect(await B.list()).toEqual([one.entry]);
    await stop(first.proc);
    const second = await host();
    const reopened = await second.app();
    const pending = completionPending(reopened, scope);
    expect(await pending.list()).toEqual([one.entry]);
    expect(await completionPending(reopened, { ...scope, reviewer: "reviewer-b" }).list()).toEqual([]);
    await expect(completionPending(reopened, { ...scope, workspace: "local:not-active" }).list()).rejects.toThrow(/workspace changed/);
    expect(await pending.clear(one.entry)).toBe(true);
    const newEntry = await pending.reserve(binding);
    expect(newEntry.entry.generation).not.toBe(one.entry.generation);
    expect(await pending.clear(two.entry)).toBe(false);
    expect(await pending.list()).toEqual([newEntry.entry]);
  } finally {
    for (const child of children) await stop(child);
    await rm(home, { recursive: true, force: true });
  }
}, 25_000);
