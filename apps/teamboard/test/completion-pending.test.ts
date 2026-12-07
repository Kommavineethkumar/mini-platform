import { describe, expect, it } from "vitest";
import { completionPending, type CompletionBinding } from "../src/completionPending";

const scope = { account: "acct", workspace: "acct/ws", project: "acct/prj", reviewer: "ada" };
const binding = (taskId = "task-1"): CompletionBinding => ({ taskId, taskRevision: "r1", workflowRevision: "w1", destination: "done" });

function fixture() {
  const raw = new Map<string, unknown>();
  let workspace = scope.workspace;
  const requireScope = (expected?: string) => { if (!expected || expected !== workspace) throw new Error("workspace changed"); };
  const storage = {
    async get<T = unknown>(key: string, expected?: string) {
      requireScope(expected);
      return structuredClone(raw.get(key)) as T | undefined;
    },
    async compareExchange(key: string, expected: unknown, next: unknown, expectedWorkspace?: string) {
      requireScope(expectedWorkspace);
      if (JSON.stringify(raw.get(key)) !== JSON.stringify(expected)) return false;
      if (next === undefined) raw.delete(key);
      else raw.set(key, structuredClone(next));
      return true;
    },
  };
  return { raw, storage, switchWorkspace: (value: string) => { workspace = value; } };
}

describe("private reviewed completion receipts", () => {
  it("reopens under only the same account, project and reviewer; stores no draft", async () => {
    const { raw, storage } = fixture();
    const s = completionPending(storage, scope);
    const withDraft = { ...binding(), notes: "never save my notes", title: "never save my title" };
    const result = await s.reserve(withDraft);
    expect(result.kind).toBe("reserved");
    expect(await completionPending(storage, scope).list()).toEqual([result.entry]);
    for (const other of [{ account: "other" }, { project: "other" }, { reviewer: "someone-else" }]) {
      expect(await completionPending(storage, { ...scope, ...other }).list()).toEqual([]);
    }
    expect(raw.size).toBe(1);
    expect(JSON.stringify([...raw.values()])).not.toContain("never save");
  });

  it("fences duplicate review of one task across panes but preserves different pending tasks", async () => {
    const { storage } = fixture();
    const a = completionPending(storage, scope), b = completionPending(storage, scope);
    const [left, right, third] = await Promise.all([a.reserve(binding()), b.reserve(binding()), b.reserve(binding("task-2"))]);
    expect([left.kind, right.kind].sort()).toEqual(["pending", "reserved"]);
    expect(left.entry).toEqual(right.entry);
    expect(third.kind).toBe("reserved");
    expect((await a.list()).map((r) => r.taskId).sort()).toEqual(["task-1", "task-2"]);
  });

  it("never clears a newer reservation when an old pane receives its answer", async () => {
    const { storage } = fixture();
    const a = completionPending(storage, scope), b = completionPending(storage, scope);
    const first = await a.reserve(binding());
    expect(await b.clear(first.entry)).toBe(true);
    const next = await b.reserve(binding());
    expect(next.entry.generation).not.toBe(first.entry.generation);
    expect(await a.clear(first.entry)).toBe(false);
    expect(await a.list()).toEqual([next.entry]);
  });

  it("does not silently evict existing checks when the pending list is full", async () => {
    const { storage } = fixture();
    const a = completionPending(storage, scope);
    for (let i = 0; i < 12; i++) await a.reserve(binding(`task-${i}`));
    const existing = await a.list();
    await expect(a.reserve(binding("extra"))).rejects.toThrow(/pending completion/);
    expect(await a.list()).toEqual(existing);
  });

  it("refuses to cross a workspace switch or overwrite without a successful CAS", async () => {
    const { raw, storage, switchWorkspace } = fixture();
    const a = completionPending(storage, scope);
    await a.reserve(binding());
    switchWorkspace("other/ws");
    await expect(a.reserve(binding("task-2"))).rejects.toThrow("workspace changed");
    switchWorkspace(scope.workspace);
    const b = completionPending({ get: storage.get }, scope);
    await expect(b.reserve(binding("task-2"))).rejects.toThrow(/cannot safely/);
    expect((await a.list()).map((r) => r.taskId)).toEqual(["task-1"]);
    expect(raw.size).toBe(1);
  });
});
