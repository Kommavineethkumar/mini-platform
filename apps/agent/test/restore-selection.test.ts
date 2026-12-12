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
    expect(await readSelection(kv, "a")).toBe("conv_1");
    expect(await readSelection(kv, "b")).toBe("conv_2");
    expect(await readSelection(kv, "c")).toBeUndefined();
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
    expect(await readSelection(kv, "a")).toBeUndefined();
  });

  it("reads the older global key when the workspace has no record yet", async () => {
    const kv = kvStub();
    kv.m.set(LEGACY_LAST_CONV, "old");
    expect(await readSelection(kv, "a")).toBe("old");
    kv.m.set(selectionKey("a"), "new");
    expect(await readSelection(kv, "a")).toBe("new");
  });
  it("ignores non-string values and survives storage errors", async () => {
    const kv = kvStub();
    kv.m.set(selectionKey("a"), 42);
    expect(await readSelection(kv, "a")).toBeUndefined();
    const bad = { ...kv, get: async () => { throw new Error("x"); }, set: async () => { throw new Error("x"); }, delete: async () => { throw new Error("x"); } };
    expect(await readSelection(bad as never, "a")).toBeUndefined();
    await expect(writeSelection(bad as never, "a", "c")).resolves.toBeUndefined();
    await expect(clearSelection(bad as never, "a")).resolves.toBeUndefined();
  });
  it("clears both keys", async () => {
    const kv = kvStub();
    kv.m.set(LEGACY_LAST_CONV, "old"); kv.m.set(selectionKey("a"), "x");
    await clearSelection(kv, "a");
    expect(kv.m.size).toBe(0);
  });
});
