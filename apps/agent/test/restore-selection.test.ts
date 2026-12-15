// The per-workspace "which chat was in front" record (`ui/restore.ts`): key format, round trip, stale ids.
import { describe, expect, it } from "vitest";
import { LEGACY_LAST_CONV, clearSelection, readSelection, selectionKey, writeSelection } from "../src/ui/restore";

function kvStub() {
  const m = new Map<string, unknown>();
  const calls: Array<[string, string, string | undefined]> = [];
  return {
    m, calls,
    get: async <T,>(k: string, ws?: string) => { calls.push(["get", k, ws]); return m.get(k) as T | undefined; },
    set: async (k: string, v: unknown, ws?: string) => { calls.push(["set", k, ws]); m.set(k, v); },
    delete: async (k: string, ws?: string) => { calls.push(["delete", k, ws]); m.delete(k); },
    list: async () => [...m.keys()],
  };
}

describe("selection record", () => {
  it("is keyed by workspace", () => {
    expect(selectionKey("local:w")).toBe("ui:lastConversation:local:w");
    expect(selectionKey(undefined)).toBe("ui:lastConversation:local");
  });
  it("round-trips per workspace and does not leak across them", async () => {
    const kv = kvStub();
    await writeSelection(kv, "a", "conv_1");
    await writeSelection(kv, "b", "conv_2");
    expect(await readSelection(kv, "a")).toEqual({ state: "found", id: "conv_1" });
    expect(await readSelection(kv, "b")).toEqual({ state: "found", id: "conv_2" });
    expect(await readSelection(kv, "c")).toEqual({ state: "absent" });
  });
  it("guards writes with the workspace it was made for", async () => {
    const kv = kvStub();
    await writeSelection(kv, "a", "conv_1");
    expect(kv.calls[0]).toEqual(["set", "ui:lastConversation:a", "a"]);
  });
  it("cannot read another workspace's legacy selection if the workspace changes between reads", async () => {
    let current = "a";
    const kv = {
      ...kvStub(),
      get: async <T,>(key: string, expectedWorkspace?: string): Promise<T | undefined> => {
        if (expectedWorkspace && expectedWorkspace !== current) throw new Error("Workspace changed");
        if (key === selectionKey("a")) { current = "b"; return undefined; }
        return key === LEGACY_LAST_CONV && current === "b" ? "other-workspace-chat" as T : undefined;
      },
    };
    expect(await readSelection(kv, "a")).toEqual({ state: "unavailable" });
  });

  it("reads the older global key when the workspace has no record yet", async () => {
    const kv = kvStub();
    kv.m.set(LEGACY_LAST_CONV, "old");
    expect(await readSelection(kv, "a")).toEqual({ state: "found", id: "old" });
    kv.m.set(selectionKey("a"), "new");
    expect(await readSelection(kv, "a")).toEqual({ state: "found", id: "new" });
  });
  it("treats a malformed value or rejected lookup as unavailable, not absence", async () => {
    const kv = kvStub();
    kv.m.set(selectionKey("a"), 42);
    expect(await readSelection(kv, "a")).toEqual({ state: "unavailable" });
    const bad = { ...kv, get: async () => { throw new Error("x"); }, set: async () => { throw new Error("x"); }, delete: async () => { throw new Error("x"); } };
    expect(await readSelection(bad as never, "a")).toEqual({ state: "unavailable" });
    await expect(writeSelection(bad as never, "a", "c")).resolves.toBeUndefined();
    await expect(clearSelection(bad as never, "a")).resolves.toBeUndefined();
  });
  it("does not consult an older key when the scoped selection read fails", async () => {
    const backing = kvStub();
    const calls: string[] = [];
    const kv = {
      ...backing,
      get: async <T,>(k: string, ws?: string): Promise<T | undefined> => {
        calls.push(k);
        if (k === selectionKey("a")) throw new Error("Workspace storage was unavailable");
        return backing.get(k, ws);
      },
    };
    backing.m.set(LEGACY_LAST_CONV, "old");
    expect(await readSelection(kv, "a")).toEqual({ state: "unavailable" });
    expect(calls).toEqual([selectionKey("a")]);
  });
  it("clears both keys", async () => {
    const kv = kvStub();
    kv.m.set(LEGACY_LAST_CONV, "old"); kv.m.set(selectionKey("a"), "x");
    await clearSelection(kv, "a");
    expect(kv.m.size).toBe(0);
  });
});
