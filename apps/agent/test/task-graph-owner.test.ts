import { expect, it } from "vitest";
import { MemoryKv } from "../src/core/store";
import type { KvStore } from "../src/core/types";
import { claimGraph, editIdleGraph, GRAPH_STALE_MS, inspectGraphRecovery, K_GRAPH, loadGraph, parseGraph, releaseGraphOwner, saveGraph, writeGraphOwner } from "../src/core/task-graph";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const create = () => {
  const result = parseGraph({ title: "Read the brief", nodes: [{ id: "read", kind: "read", title: "Read", task: "Read the fixture." }] }, { now: 1, newId: () => "unique-fixture" });
  if ("error" in result) throw new Error(result.error);
  return result.graph;
};

it("only one concurrent claim wins, and only its owner may write or release", async () => {
  const kv = new MemoryKv();
  const g = create();
  await saveGraph(kv, g, 1);
  const results = await Promise.allSettled([claimGraph(kv, g.id, "pane-a", 2), claimGraph(kv, g.id, "pane-b", 2)]);
  expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  const owner = (await loadGraph(kv, g.id))?.owner?.token;
  if (!owner) throw new Error("Missing winning claim");
  const observer = owner === "pane-a" ? "pane-b" : "pane-a";
  await expect(writeGraphOwner(kv, g.id, observer, g, 3)).rejects.toThrow("no longer owns");
  await expect(editIdleGraph(kv, g.id, (row) => { row.title = "Must not edit"; }, 3)).rejects.toThrow("another pane");
  await releaseGraphOwner(kv, g.id, observer);
  expect((await loadGraph(kv, g.id))?.owner?.token).toBe(owner);
  await writeGraphOwner(kv, g.id, owner, g, 4);
  expect((await loadGraph(kv, g.id))?.owner?.heartbeatAt).toBe(4);
  await releaseGraphOwner(kv, g.id, owner);
  expect((await loadGraph(kv, g.id))?.owner).toBeUndefined();
  await expect(claimGraph(kv, g.id, observer, 5)).resolves.toMatchObject({ owner: { token: observer } });
});

it("cannot start over when the previous pane stopped reporting while its outcome is unknown", async () => {
  const kv = new MemoryKv();
  const g = create();
  await saveGraph(kv, g, 1);
  const live = await claimGraph(kv, g.id, "lost-pane", 1);
  live.nodes[0] = { ...need(live.nodes[0], "first node"), status: "running" };
  await writeGraphOwner(kv, g.id, "lost-pane", live, 1);
  await releaseGraphOwner(kv, g.id, "lost-pane"); // It did not finish.
  await expect(claimGraph(kv, g.id, "next-pane", GRAPH_STALE_MS + 3)).rejects.toThrow("outcome must be checked");
  expect(await kv.get(K_GRAPH(g.id))).toMatchObject({ owner: { token: "lost-pane" }, nodes: [{ status: "running" }] });
});

it("refuses a new run on a host without compare-and-swap without writing anything", async () => {
  const g = create();
  const writes: unknown[] = [];
  const kv: KvStore = { get: async <T>() => structuredClone(g) as T, set: async (_, v) => { writes.push(v); } };
  await expect(claimGraph(kv, g.id, "pane")).rejects.toMatchObject({ code: "atomic_unavailable" });
  expect(writes).toEqual([]);
});

it("uses only the exact child receipts after expiry, without asserting an apply succeeded", async () => {
  const kv = new MemoryKv();
  const g = create();
  g.fromRunId = "root";
  g.owner = { token: "pane", heartbeatAt: 1 };
  const read = need(g.nodes[0], "first node");
  g.nodes = [
    { ...read, childJobId: "job-read", runId: "run-read", status: "running" },
    { ...read, id: "apply", title: "Apply fixture", kind: "apply", childJobId: "job-apply", runId: "run-apply", status: "running" },
    { ...read, id: "ambiguous", title: "Uncertain change", kind: "apply", childJobId: "job-ambiguous", runId: "run-mismatch", status: "running" },
  ];
  await saveGraph(kv, g, 1);
  const job = (id: string, runId: string) => ({ id, runId, parentRunId: "root", state: "done", resultRef: `child-result:${id}`, endedAt: 3 });
  await kv.set("run:root", { id: "root", childJobs: [job("job-read", "run-read"), job("job-apply", "run-apply"), job("job-ambiguous", "run-wrong")] });
  for (const id of ["read", "apply", "mismatch"]) {
    await kv.set(`run:run-${id}`, { id: `run-${id}`, status: "done", parentRunId: "root", parentStepId: `graph:${g.id}:${id}`, error: "NOT SHOWN" });
  }
  const before = await kv.get(K_GRAPH(g.id));
  await expect(inspectGraphRecovery(kv, g.id, 3)).rejects.toThrow(/still reporting/i);
  const report = await inspectGraphRecovery(kv, g.id, GRAPH_STALE_MS + 2);
  expect(report.steps).toMatchObject([
    { title: "Read", kind: "read", evidence: "done" },
    { title: "Apply fixture", kind: "apply", evidence: "done" },
    { title: "Uncertain change", kind: "apply", evidence: "unknown" },
  ]);
  expect(JSON.stringify(report)).not.toContain("NOT SHOWN");
  expect(await kv.get(K_GRAPH(g.id))).toEqual(before);
  await expect(claimGraph(kv, g.id, "next-pane", GRAPH_STALE_MS + 3)).rejects.toThrow("outcome must be checked");
});

it("passive observation does not repair an unowned legacy graph in storage", async () => {
  const kv = new MemoryKv();
  const g = create();
  g.nodes[0] = { ...need(g.nodes[0], "first node"), status: "running" };
  await saveGraph(kv, g, 1);
  const original = await kv.get(K_GRAPH(g.id));
  expect((await loadGraph(kv, g.id, { readOnly: true }))?.nodes[0]?.status).toBe("interrupted");
  expect(await kv.get(K_GRAPH(g.id))).toEqual(original);
});
