// Opt-in: real app-token SQLite storage across two sessions and a disposable host restart.
// MINI_P43_PARK_HOST and MINI_P43_AGENT_PACKAGE must point to the provider-disabled fixture binary and Agent package.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { claimGraph, decide, editIdleGraph, GRAPH_STALE_MS, inspectGraphRecovery, K_GRAPH, loadGraph, parkGraphForHandoff, parseGraph, returnGraphToReview } from "../src/core/task-graph";
import type { KvStore } from "../src/core/types";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const binary = process.env.MINI_P43_PARK_HOST;
const pack = process.env.MINI_P43_AGENT_PACKAGE;

it.skipIf(!binary || !pack)("keeps the parked review fenced across an actual host restart and an unconfirmed apply across a subprocess crash", async () => {
  if (!binary || !pack) throw new Error("Disposables required");
  const fixtureBinary = binary;
  const home = await mkdtemp(join(tmpdir(), "mini-park-graph-"));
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
    const app = async (): Promise<KvStore> => {
      const token = (await admin("POST", "/apps/dev.mini.agent/token", {})).token;
      const kv = (op: string, body: unknown) => call("POST", `/cap/storage.kv/${op}`, token, body);
      const wrap = (v: unknown) => v === undefined ? { present: false } : { present: true, value: v };
      return {
        get: async (key) => (await kv("get", { key })).value ?? undefined,
        set: async (key, value) => { await kv("set", { key, value }); },
        compareExchange: async (key, expected, replacement) => (await kv("compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement) })).swapped,
      };
    };
    return { proc, base, admin, app };
  }

  try {
    const first = await host();
    const installed = await first.admin("POST", "/apps/install", { source: { kind: "file", path: pack } });
    if (installed.status === "review") await first.admin("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((c: { autoGranted: boolean; id: string }) => !c.autoGranted && c.id === "storage.kv").map((c: { id: string }) => c.id) });
    const graph = parseGraph({ title: "Fixture review", nodes: [
      { id: "read", kind: "read", title: "Read fixture", task: "Read a test artifact" },
      { id: "review", kind: "review", title: "Review test result", task: "Inspect a synthetic result", dependsOn: ["read"] },
      { id: "apply", kind: "apply", title: "Apply fixture", task: "An inert fixture step", dependsOn: ["review"] },
    ] }, { now: 1, newId: () => "fixture_graph", fromRunId: "fixture_run" });
    if (!("graph" in graph)) throw new Error(graph.error);
    graph.graph.nodes[0].status = "done";
    graph.graph.nodes[1].status = "awaiting_decision";
    const writer = await first.app(), observer = await first.app();
    await writer.set(K_GRAPH(graph.graph.id), graph.graph);
    const inspected = need(await loadGraph(observer, graph.graph.id), "saved graph");
    const changed = await editIdleGraph(writer, graph.graph.id, g => { need(g.nodes[0], "first node").result = "A teammate's newer fixture result."; });
    await expect(editIdleGraph(observer, graph.graph.id, g => decide(g, "review", "approve"), Date.now(), inspected))
      .rejects.toThrow(/plan changed/i);
    await expect(claimGraph(observer, graph.graph.id, "stale-pane", Date.now(), inspected)).rejects.toThrow(/plan changed/i);
    const after = await loadGraph(writer, graph.graph.id);
    expect(after).toEqual(changed);
    expect(after?.nodes[1]?.status).toBe("awaiting_decision");
    const parked = await parkGraphForHandoff(writer, changed, "review", "fixture_draft");
    expect(parked.nodes).toEqual(changed.nodes);
    await expect(claimGraph(observer, graph.graph.id, "other")).rejects.toThrow(/parked/);

    await stop(first.proc);
    const second = await host();
    const reopened = await second.app();
    const stored = await loadGraph(reopened, graph.graph.id);
    expect(stored?.handoffDraft).toEqual(parked.handoffDraft);
    await expect(editIdleGraph(reopened, graph.graph.id, (g) => decide(g, "review", "approve"))).rejects.toThrow(/parked/);
    const returned = await returnGraphToReview(reopened, graph.graph.id, "fixture_draft");
    expect(returned.handoffDraft).toBeUndefined();
    expect(returned.nodes).toEqual(changed.nodes);
    // A real subprocess runs the graph and its in-process scripted worker against normal host storage.
    const crash = parseGraph({ title: "Fixture interruption", nodes: [
      { id: "review", kind: "review", title: "Review fixture change", task: "Approve a synthetic marker" },
      { id: "apply", kind: "apply", title: "Apply fixture change", task: "Write one marker", dependsOn: ["review"] },
    ] }, { now: 2, newId: () => "fixture_crash_graph", fromRunId: "fixture_crash_run" });
    if (!("graph" in crash)) throw new Error(crash.error);
    crash.graph.nodes[0].status = "approved";
    await reopened.set(K_GRAPH(crash.graph.id), crash.graph);
    const marker = join(home, "fixture-events");
    const appDir = fileURLToPath(new URL("../", import.meta.url));
    const vitest = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
    const fixtureChild = async (instance: Awaited<ReturnType<typeof host>>, mode: "apply" | "reopen") => {
      const token = (await instance.admin("POST", "/apps/dev.mini.agent/token", {})).token;
      const child = spawn(process.execPath, [vitest, "run", "test/task-graph-crash-child.test.ts", "--pool", "threads", "--maxWorkers", "1"], {
        cwd: appDir,
        env: { PATH: "/usr/bin:/bin", HOME: home, MINI_P82_CHILD_BASE: instance.base,
          MINI_P82_CHILD_TOKEN: token, MINI_P82_MARKERS: marker, MINI_P82_MODE: mode },
        stdio: "ignore",
      });
      children.push(child);
      return child;
    };
    const events = async () => (await readFile(marker, "utf8").catch(() => "")).trim().split("\n").filter(Boolean);
    const running = await fixtureChild(second, "apply");
    await vi.waitFor(async () => expect(await events()).toContain("reply_held"), { timeout: 10_000 });
    const written = await events();
    expect(written).toEqual([`admit:${running.pid}`, "write", "reply_held"]);
    await vi.waitFor(async () => {
      const graph = await loadGraph(reopened, crash.graph.id, { readOnly: true });
      expect(graph?.nodes[1]).toMatchObject({ status: "running", attempts: 1,
        childJobId: expect.any(String), runId: expect.any(String) });
    }, { timeout: 3000 });
    const inflight = await loadGraph(reopened, crash.graph.id, { readOnly: true });
    // Matching PID in the independent file proves the fixture worker runs inside this subprocess.
    const exited = once(running, "exit");
    expect(running.kill("SIGKILL")).toBe(true);
    expect(await exited).toEqual([null, "SIGKILL"]);

    // Restart the host too. No original worker can send a completion after the subprocess exit.
    await stop(second.proc);
    const third = await host();
    const crashObserver = await third.app();
    const afterCrash = await loadGraph(crashObserver, crash.graph.id, { readOnly: true });
    expect(afterCrash).toEqual(inflight);
    const freshController = await fixtureChild(third, "reopen");
    expect(await once(freshController, "exit")).toEqual([0, null]);
    expect(await events()).toEqual([...written, "reopen_refused"]);
    // Wait for the actual persisted heartbeat to age out; don't simulate expiry in this rehearsal.
    const until = (afterCrash?.owner?.heartbeatAt ?? 0) + GRAPH_STALE_MS + 20;
    await new Promise(resolve => setTimeout(resolve, Math.max(0, until - Date.now())));
    const evidence = await inspectGraphRecovery(crashObserver, crash.graph.id);
    expect(evidence.steps).toEqual([{ id: "apply", title: "Apply fixture change", kind: "apply", evidence: "unknown" }]);
    await expect(claimGraph(crashObserver, crash.graph.id, "fixture_late_retry")).rejects.toThrow(/outcome must be checked/);
    expect(await events()).toEqual([...written, "reopen_refused"]);
  } finally {
    await Promise.all(children.map(stop));
    await rm(home, { recursive: true, force: true });
  }
}, 70_000);
