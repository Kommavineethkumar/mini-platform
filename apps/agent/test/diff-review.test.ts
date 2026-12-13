import { expect, it, vi } from "vitest";
import { netSnapshotDiffs, SnapshotRecorder } from "../src/core/snapshots";
import { commentsContext, prPrefill } from "../src/ui/changes";
import type { ReviewNote } from "../src/ui/reviewNotes";

it("collapses repeated edits and preserves the first before snapshot", async () => {
  const data = new Map<string, unknown>();
  const store = {get: async <T>(k: string) => data.get(k) as T, set: async (k: string, v: unknown) => {data.set(k, v);}};
  const r = new SnapshotRecorder(store, "run");
  await r.record({action: "write", app: "files", path: "a", existed: true, before: "a", after: "b", at: 1});
  await r.record({action: "write", app: "files", path: "a", existed: true, before: "b", after: "c", at: 2});
  const diffs = await netSnapshotDiffs(store, r.list);
  expect(diffs).toHaveLength(1);
  expect(diffs[0]).toMatchObject({beforeText: "a", afterText: "c"});
  await r.record({action: "write", app: "files", path: "a", existed: true, before: "c", after: "a", at: 3});
  expect(await netSnapshotDiffs(store, r.list)).toEqual([]);
});

it("collapses create then edit and labels missing snapshots incomplete", async () => {
  const store = {get: async <T>() => undefined as T | undefined, set: async () => {}};
  const base = {action: "write", app: "files", path: "a", at: 1};
  expect(await netSnapshotDiffs(store, [{...base, existed: false, afterContent: "a"}, {...base, at: 2, existed: true, beforeContent: "a", afterContent: "b"}])).toMatchObject([{isNew: true, beforeText: "", afterText: "b", complete: true}]);
  expect(await netSnapshotDiffs(store, [{...base, existed: true, truncated: true}])).toMatchObject([{path: "a", complete: false}]);
});

it("reports a failed snapshot read only when its diff could not use a complete inline copy", async () => {
  const base = { action: "write", app: "files", path: "a", at: 1, existed: true, contentRef: "snap:run:1:before", afterContent: "b" };
  const missing = { get: async <T>() => undefined as T | undefined, set: async () => {} };
  const refusal = { ...missing, get: async () => { throw new Error("Fixture reader unavailable"); } };
  const unavailable = vi.fn();
  expect(await netSnapshotDiffs(missing, [base], unavailable)).toMatchObject([{ complete: false }]);
  expect(await netSnapshotDiffs(refusal, [{ ...base, beforeContent: "a" }], unavailable)).toMatchObject([{ complete: true }]);
  expect(unavailable).not.toHaveBeenCalled();
  expect(await netSnapshotDiffs(refusal, [base], unavailable)).toMatchObject([{ complete: false }]);
  expect(unavailable).toHaveBeenCalledTimes(1);
});

it("prefills PR summary and goal evidence and fences comments safely", () => {
  expect(prPrefill("Task", "Fix login\nDetails", ["Goal: tested"])).toEqual({title: "Fix login", body: "Fix login\nDetails\n\nGoal: tested"});
  expect(prPrefill("Task", "").title).toBe("Task");
  const out = commentsContext([{repo: "/r", path: "a", side: "old", line: 1, excerpt: "```", patchHash: "h", text: "review", stale: true}]);
  expect(out).toContain('"stale": true');
  const [title, guide, ...rest] = out.split("\n");
  expect(title).toBe("Diff review comments");
  expect(guide).toContain("excerpt");
  expect(rest[0]).toBe("```json");
  expect(rest.at(-1)).toBe("```");
  const body = rest.slice(1, -1).join("\n");
  expect(body).not.toContain("`");
  expect(JSON.parse(body)).toEqual([{path: "a", side: "old", line: 1, excerpt: "```", text: "review", stale: true}]);
  expect(out).not.toContain("patchHash");
  expect(out).not.toContain('"repo"');
});

it("sends a queued note without its bookkeeping", () => {
  const note: ReviewNote = {repo: "/r", path: "a", side: "new", line: 3, excerpt: "x", patchHash: "h", text: "why", id: "n1", scope: "staged", createdAt: 1, updatedAt: 2, sentAt: 3};
  const out = commentsContext([note]);
  for (const key of ["id", "scope", "createdAt", "updatedAt", "sentAt", "patchHash", "repo"]) expect(out).not.toContain(`"${key}"`);
  expect(JSON.parse(out.split("\n").slice(3, -1).join("\n"))).toEqual([{path: "a", side: "new", line: 3, excerpt: "x", text: "why"}]);
});
