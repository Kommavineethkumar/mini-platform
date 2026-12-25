import { expect, it } from "vitest";
import { type CapCaller, makeKv } from "../src/caps";

it("fails closed on an old host rather than sending an unguarded write", async () => {
  const calls: string[] = [];
  const kv = makeKv({ cap: async (_cap: string, op: string) => {
    calls.push(op);
    if (op.endsWith("Guarded")) throw Error("unknown operation");
    return {};
  } } as never);
  await expect(kv.set("key", "value", "workspace-a")).rejects.toThrow("unknown operation");
  expect(calls).toEqual(["setGuarded"]);
  await kv.set("key", "value");
  expect(calls).toEqual(["setGuarded", "set"]);
});

it.each(["get", "batch", "getMany", "getPrefix"])("never reuses a late %s result after changing context", async (kind) => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const kv = makeKv({ cap: async (_cap: string, op: string) => {
    const value = ++calls === 1 ? "previous" : "current";
    if (value === "previous") await held;
    if (op === "getPrefix") return { entries: [{ key: "thread", value }] };
    if (op === "getMany") return { values: { thread: value } };
    return { value };
  } } as CapCaller);
  const old = kind === "batch" ? Promise.all([kv.get("thread"), kv.get("other")])
    : kind === "getMany" ? kv.getMany?.(["thread"])
    : kind === "getPrefix" ? kv.getPrefix?.() : kv.get("thread");
  await Promise.resolve();
  expect(calls).toBe(1);
  kv.invalidate?.();
  const fresh = kv.get("thread");
  await Promise.resolve();
  release();
  await old;
  expect(await fresh).toBe("current");
  expect(await kv.get("thread")).toBe("current");
  expect(calls).toBe(2);
});

it("never serves a guarded read without checking the active workspace", async () => {
  let active = true;
  const kv = makeKv({ cap: async <T>(_cap: string, op: string) => {
    expect(op).toBe("getGuarded");
    if (!active) throw new Error("Workspace changed");
    return { value: "old" } as T;
  } } as CapCaller);
  expect(await kv.get("thread", "first")).toBe("old");
  active = false;
  await expect(kv.get("thread", "first")).rejects.toThrow("Workspace changed");
});

it("never pins a stale guarded read in inflight when the key is invalidated mid-flight", async () => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const kv = makeKv({ cap: async <T>(_cap: string, op: string) => {
    expect(op).toBe("getGuarded");
    const n = ++calls;
    if (n === 1) {
      await held;
      return { value: { at: 1 } } as T;
    }
    return { value: { at: 2 } } as T;
  } } as CapCaller);
  const first = kv.get<{ at: number }>("browser.owners", "ws-1");
  await Promise.resolve();
  expect(calls).toBe(1);
  // Key-scoped invalidation while the guarded read is in flight (e.g., storage.changed after compareExchange).
  kv.invalidate?.("browser.owners");
  release();
  expect(await first).toEqual({ at: 1 });
  // The next guarded read must fetch the current value rather than returning the stale inflight promise.
  expect(await kv.get<{ at: number }>("browser.owners", "ws-1")).toEqual({ at: 2 });
  expect(calls).toBe(2);
});

it("clears a rejected guarded read from inflight even after key invalidation", async () => {
  let rejectFirst!: (e: Error) => void;
  let calls = 0;
  const kv = makeKv({ cap: async <T>() => {
    if (++calls === 1) return await new Promise<T>((_res, rej) => { rejectFirst = rej; });
    return { value: "recovered" } as T;
  } } as unknown as CapCaller);
  const first = kv.get<string>("browser.owners", "ws-1");
  await Promise.resolve();
  kv.invalidate?.("browser.owners");
  rejectFirst(new Error("transient"));
  await expect(first).rejects.toThrow("transient");
  expect(await kv.get<string>("browser.owners", "ws-1")).toBe("recovered");
  expect(calls).toBe(2);
});

