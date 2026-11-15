import { describe, expect, it } from "vitest";
import { DraftSaver, DraftStore, MAX_DRAFT_CHARS, draftKey, shouldRestore, type DraftKV, type Timers } from "../src/drafts";

function memory(): DraftKV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

function fakeTimers(): Timers & { fire(): void; count(): number } {
  let next = 1;
  const waiting = new Map<number, () => void>();
  return {
    set: (fn) => { waiting.set(next, fn); return next++; },
    clear: (id) => void waiting.delete(id as number),
    fire: () => { for (const [id, fn] of [...waiting]) { waiting.delete(id); fn(); } },
    count: () => waiting.size,
  };
}

describe("DraftStore", () => {
  it("saves and loads a draft per workspace and path", () => {
    const kv = memory(), store = new DraftStore(kv, () => 5000);
    expect(store.save("/w/one", "src/a.ts", "edited", 1000)).toBe(true);
    expect(store.load("/w/one", "src/a.ts")).toEqual({ text: "edited", at: 5000, mtime: 1000 });
    expect(store.load("/w/two", "src/a.ts")).toBeNull();
    expect(store.load("/w/one", "src/b.ts")).toBeNull();
    expect([...kv.map.keys()]).toEqual([draftKey("/w/one", "src/a.ts")]);
  });

  it("clears a draft", () => {
    const kv = memory(), store = new DraftStore(kv);
    store.save("w", "a", "x", 0);
    store.clear("w", "a");
    expect(store.load("w", "a")).toBeNull();
    expect(kv.map.size).toBe(0);
  });

  it("drops the older draft when the new one cannot be kept", () => {
    const kv = memory(), store = new DraftStore(kv);
    store.save("w", "a", "small", 0);
    expect(store.save("w", "a", "x".repeat(MAX_DRAFT_CHARS + 1), 0)).toBe(false);
    expect(store.load("w", "a")).toBeNull();

    store.save("w", "a", "small", 0);
    const full: DraftKV = { ...kv, setItem: () => { throw new Error("QuotaExceededError"); } };
    expect(new DraftStore(full).save("w", "a", "bigger", 0)).toBe(false);
    expect(store.load("w", "a")).toBeNull();
  });

  it("ignores damaged entries and works without storage", () => {
    const kv = memory();
    kv.map.set(draftKey("w", "a"), "{not json");
    kv.map.set(draftKey("w", "b"), JSON.stringify({ text: 5 }));
    const store = new DraftStore(kv);
    expect(store.load("w", "a")).toBeNull();
    expect(store.load("w", "b")).toBeNull();
    const none = new DraftStore(null);
    expect(none.save("w", "a", "x", 0)).toBe(false);
    expect(none.load("w", "a")).toBeNull();
    expect(() => none.clear("w", "a")).not.toThrow();
  });
});

describe("shouldRestore", () => {
  const disk = { text: "on disk", mtime: 1000 };
  it("restores a draft that is newer than the file and differs from it", () => {
    expect(shouldRestore({ text: "edited", at: 2000, mtime: 1000 }, disk)).toBe(true);
  });
  it("does not restore when there is no draft, the text is the same, or the file changed after the draft", () => {
    expect(shouldRestore(null, disk)).toBe(false);
    expect(shouldRestore({ text: "on disk", at: 2000, mtime: 1000 }, disk)).toBe(false);
    expect(shouldRestore({ text: "edited", at: 900, mtime: 500 }, disk)).toBe(false);
    expect(shouldRestore({ text: "edited", at: 1000, mtime: 500 }, disk)).toBe(false);
  });
});

describe("DraftSaver", () => {
  it("writes once after the delay with the latest text", () => {
    const kv = memory(), store = new DraftStore(kv, () => 7), timers = fakeTimers(), saver = new DraftSaver(store, 600, timers);
    let text = "a";
    const source = () => ({ text, mtime: 3 });
    saver.schedule("w", "f", source);
    text = "ab";
    saver.schedule("w", "f", source);
    expect(timers.count()).toBe(1);
    expect(store.load("w", "f")).toBeNull();
    timers.fire();
    expect(store.load("w", "f")).toEqual({ text: "ab", at: 7, mtime: 3 });
  });

  it("removes the draft when the buffer is clean again by the time it runs", () => {
    const store = new DraftStore(memory()), timers = fakeTimers(), saver = new DraftSaver(store, 600, timers);
    store.save("w", "f", "old", 0);
    saver.schedule("w", "f", () => null);
    timers.fire();
    expect(store.load("w", "f")).toBeNull();
  });

  it("discard cancels the pending write and clears the stored draft", () => {
    const store = new DraftStore(memory()), timers = fakeTimers(), saver = new DraftSaver(store, 600, timers);
    store.save("w", "f", "old", 0);
    saver.schedule("w", "f", () => ({ text: "new", mtime: 0 }));
    saver.discard("w", "f");
    expect(timers.count()).toBe(0);
    timers.fire();
    expect(store.load("w", "f")).toBeNull();
  });

  it("flush writes everything that is waiting, each to its own workspace", () => {
    const store = new DraftStore(memory()), timers = fakeTimers(), saver = new DraftSaver(store, 600, timers);
    saver.schedule("w1", "f", () => ({ text: "one", mtime: 0 }));
    saver.schedule("w2", "f", () => ({ text: "two", mtime: 0 }));
    saver.flush();
    expect(timers.count()).toBe(0);
    expect(store.load("w1", "f")?.text).toBe("one");
    expect(store.load("w2", "f")?.text).toBe("two");
  });
});
