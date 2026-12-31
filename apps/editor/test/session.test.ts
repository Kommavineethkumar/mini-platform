import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SESSION_TABS, SESSION_WRITE_DELAY_MS, SessionStore, readSession, sessionKey, toSession } from "../src/session";

const local = () => {
  const m = new Map<string, string>();
  return { m, kv: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
};

/** An in-memory host kv: one map per workspace, and a calls log. A call with the wrong expectedWorkspace is refused. */
const fakeKv = (hostWorkspace = { current: "local:a" }) => {
  const data = new Map<string, unknown>();
  const calls: string[] = [];
  const guard = (ws?: string) => { if (ws !== hostWorkspace.current) throw new Error("storage.kv workspace changed; retry in the original workspace"); };
  const kv = {
    get: vi.fn(async (k: string, ws?: string) => { calls.push(`get ${ws}`); guard(ws); return data.get(`${ws}|${k}`); }),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { calls.push(`set ${ws}`); guard(ws); data.set(`${ws}|${k}`, v); }),
    delete: vi.fn(async (k: string, ws?: string) => { calls.push(`delete ${ws}`); guard(ws); data.delete(`${ws}|${k}`); }),
  };
  return { kv, data, calls, hostWorkspace };
};
const slot = (ws: string) => `${ws}|${sessionKey(ws)}`;

describe("open-tabs memory", () => {
  it("skips saved and legacy tabs when reopening is disabled", async () => {
    const { kv } = fakeKv();
    const store = new SessionStore(kv, local().kv);
    expect(await store.load("local:a", false)).toBeNull();
    expect(kv.get).not.toHaveBeenCalled();
  });
  it("keeps workspace files, the one in front and its cursor; never draft tabs", () => {
    expect(toSession(["a.ts", "draft:1234", "src/b.md", "a.ts"], "src/b.md", { line: 12, column: 4 }))
      .toEqual({ paths: ["a.ts", "src/b.md"], active: "src/b.md", line: 12, column: 4 });
    expect(toSession(["a.ts"], "draft:1", { line: 3, column: 1 })).toEqual({ paths: ["a.ts"], active: null });
    expect(toSession(["draft:1"], "draft:1")).toBeNull();
    expect(toSession([], null)).toBeNull();
  });
  it("remembers the file in front also when it is among the oldest of too many", () => {
    const paths = Array.from({ length: MAX_SESSION_TABS + 5 }, (_, i) => `f${i}.ts`);
    const s = toSession(paths, "f0.ts", { line: 7, column: 3 });
    expect(s).toEqual({ paths: ["f0.ts", ...paths.slice(6)], active: "f0.ts", line: 7, column: 3 });
    expect(s?.paths).toHaveLength(MAX_SESSION_TABS);
    expect(readSession(s)).toEqual(s);
  });
  it("remembers at most MAX_SESSION_TABS, dropping the oldest", () => {
    const paths = Array.from({ length: MAX_SESSION_TABS + 5 }, (_, i) => `f${i}.ts`);
    const s = toSession(paths, "f9.ts")!;
    expect(s.paths).toHaveLength(MAX_SESSION_TABS);
    expect(s.paths[0]).toBe("f5.ts");
    expect(toSession(paths, "draft:1")).toEqual({ paths: paths.slice(5), active: null });
  });
  it("reads stored values defensively", () => {
    expect(readSession(null)).toBeNull();
    expect(readSession({ paths: "a.ts" })).toBeNull();
    expect(readSession({ paths: ["a.ts", 7, "", "draft:x"], active: "a.ts", line: 0 })).toEqual({ paths: ["a.ts"], active: "a.ts" });
    expect(readSession({ paths: ["a.ts"], active: "a.ts", line: 5 })).toEqual({ paths: ["a.ts"], active: "a.ts", line: 5, column: 1 });
  });
});

describe("kv-backed session store", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const quiet = { log: () => {} };

  it("debounces and coalesces: only the latest state per workspace is written, with expectedWorkspace", async () => {
    const { kv, data, calls } = fakeKv();
    const store = new SessionStore(kv, null, quiet);
    store.save("local:a", toSession(["x.ts"], "x.ts", { line: 1, column: 1 }));
    await vi.advanceTimersByTimeAsync(SESSION_WRITE_DELAY_MS - 1);
    store.save("local:a", toSession(["x.ts"], "x.ts", { line: 2, column: 1 }));
    await vi.advanceTimersByTimeAsync(SESSION_WRITE_DELAY_MS - 1);
    store.save("local:a", toSession(["x.ts", "y.ts"], "y.ts", { line: 9, column: 4 }));
    expect(kv.set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(SESSION_WRITE_DELAY_MS);
    expect(calls).toEqual(["set local:a"]);
    expect(kv.set).toHaveBeenCalledWith(sessionKey("local:a"), { paths: ["x.ts", "y.ts"], active: "y.ts", line: 9, column: 4 }, "local:a");
    expect(data.get(slot("local:a"))).toEqual({ paths: ["x.ts", "y.ts"], active: "y.ts", line: 9, column: 4 });
  });

  it("flush sends what is waiting at once, for every workspace, and cancels the timer", async () => {
    const { kv, data, hostWorkspace } = fakeKv();
    const store = new SessionStore(kv, null, quiet);
    store.save("local:a", toSession(["x.ts"], null));
    store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(data.get(slot("local:a"))).toEqual({ paths: ["x.ts"], active: null });
    hostWorkspace.current = "local:b";
    store.save("local:b", toSession(["y.ts"], null));
    store.flush();
    store.flush(); // nothing left: no second call
    await vi.advanceTimersByTimeAsync(SESSION_WRITE_DELAY_MS * 2);
    expect(kv.set).toHaveBeenCalledTimes(2);
  });

  it("forgets with a delete when nothing is open", async () => {
    const { kv, data } = fakeKv();
    const store = new SessionStore(kv, null, quiet);
    store.save("local:a", toSession(["x.ts"], null)); store.flush();
    await vi.advanceTimersByTimeAsync(0);
    store.save("local:a", null); store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(data.has(slot("local:a"))).toBe(false);
    expect(kv.delete).toHaveBeenCalledWith(sessionKey("local:a"), "local:a");
  });

  it("a write landing after the workspace switched is refused, logged, and stored nowhere", async () => {
    const { kv, data, hostWorkspace } = fakeKv();
    const log = vi.fn();
    const store = new SessionStore(kv, null, { log });
    store.save("local:a", toSession(["x.ts"], null));
    hostWorkspace.current = "local:b"; // the host moved on before the write went out
    store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(data.size).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("loads what was written, per workspace, and reads its own unsent write", async () => {
    const f = fakeKv();
    const store = new SessionStore(f.kv, null, quiet);
    store.save("local:a", toSession(["x.ts"], "x.ts", { line: 2, column: 3 })); store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(await store.load("local:a")).toEqual({ paths: ["x.ts"], active: "x.ts", line: 2, column: 3 });
    f.hostWorkspace.current = "local:b";
    expect(await store.load("local:b")).toBeNull();
    store.save("local:b", toSession(["z.ts"], null)); // still waiting
    expect(await store.load("local:b")).toEqual({ paths: ["z.ts"], active: null });
    expect(f.kv.get).toHaveBeenCalledTimes(2);
    f.data.set(slot("local:b"), "{not a session");
    store.flush(); await vi.advanceTimersByTimeAsync(0);
    f.data.set(slot("local:c"), { paths: "nope" });
    f.hostWorkspace.current = "local:c";
    expect(await store.load("local:c")).toBeNull();
    expect(await new SessionStore(null).load("local:a")).toBeNull();
  });

  it("migrates a localStorage entry when kv has nothing: used, written to kv, then deleted", async () => {
    const f = fakeKv(); const ls = local();
    ls.m.set(sessionKey("local:a"), JSON.stringify({ paths: ["old.ts", "draft:1"], active: "old.ts", line: 4, column: 2 }));
    ls.m.set(sessionKey("local:b"), "keep me");
    const store = new SessionStore(f.kv, ls.kv, quiet);
    expect(await store.load("local:a")).toEqual({ paths: ["old.ts"], active: "old.ts", line: 4, column: 2 });
    expect(f.data.get(slot("local:a"))).toEqual({ paths: ["old.ts"], active: "old.ts", line: 4, column: 2 });
    expect(ls.m.has(sessionKey("local:a"))).toBe(false);
    expect(ls.m.has(sessionKey("local:b"))).toBe(true); // other workspaces migrate on their own first read
    expect(await store.load("local:a")).toEqual({ paths: ["old.ts"], active: "old.ts", line: 4, column: 2 });
  });

  it("does not overwrite a newer tab session when a legacy migration completes late", async () => {
    const f = fakeKv(), ls = local();
    const legacy = { paths: ["retired.ts"], active: "retired.ts" };
    const latest = { paths: ["current.ts"], active: "current.ts" };
    ls.m.set(sessionKey("local:a"), JSON.stringify(legacy));
    const set = f.kv.set.getMockImplementation()!;
    let resume!: () => void, begun!: () => void;
    const inFlight = new Promise<void>((resolve) => { begun = resolve; });
    const hold = new Promise<void>((resolve) => { resume = resolve; });
    f.kv.set.mockImplementationOnce(async (key, value, workspace) => {
      begun();
      await hold;
      await set(key, value, workspace);
    });
    const store = new SessionStore(f.kv, ls.kv, quiet);
    const load = store.load("local:a");
    await inFlight;
    store.save("local:a", latest);
    store.flush();
    resume();
    expect(await load).toEqual(latest);
    expect(await store.load("local:a")).toEqual(latest);
    expect(f.data.get(slot("local:a"))).toEqual(latest);
    expect(ls.m.has(sessionKey("local:a"))).toBe(false);
  });

  it.each(["in flight", "already persisted", "saving no tabs"] as const)("does not migrate a legacy session after a stale empty read with a newer save %s", async (state) => {
    const f = fakeKv(), ls = local();
    const legacy = { paths: ["retired.ts"], active: "retired.ts" };
    const latest = { paths: ["current.ts"], active: "current.ts" };
    ls.m.set(sessionKey("local:a"), JSON.stringify(legacy));
    let finishRead!: (value: unknown) => void, beganRead!: () => void, finishSave!: () => void;
    const readStarted = new Promise<void>((resolve) => { beganRead = resolve; });
    const read = new Promise<unknown>((resolve) => { finishRead = resolve; });
    f.kv.get.mockImplementationOnce(async () => { beganRead(); return read; });
    if (state === "in flight") {
      const set = f.kv.set.getMockImplementation()!;
      const hold = new Promise<void>((resolve) => { finishSave = resolve; });
      f.kv.set.mockImplementationOnce(async (key, value, workspace) => { await hold; await set(key, value, workspace); });
    }

    const store = new SessionStore(f.kv, ls.kv, quiet);
    const load = store.load("local:a");
    await readStarted;
    const expected = state === "saving no tabs" ? null : latest;
    store.save("local:a", expected);
    store.flush();
    if (state !== "in flight") await vi.advanceTimersByTimeAsync(0);
    // The older read saw absent storage before the new save existed, but its response arrives later.
    finishRead(undefined);
    await vi.advanceTimersByTimeAsync(0);
    finishSave?.();
    expect(await load).toEqual(expected);
    expect(await store.load("local:a")).toEqual(expected);
    expect(f.data.get(slot("local:a")) ?? null).toEqual(expected);
    expect(f.kv.set).toHaveBeenCalledTimes(expected === null ? 0 : 1);
    expect(ls.m.has(sessionKey("local:a"))).toBe(false);
  });

  it("with a value already in kv, the old entry is just deleted and kv wins", async () => {
    const f = fakeKv(); const ls = local();
    f.data.set(slot("local:a"), { paths: ["new.ts"], active: null });
    ls.m.set(sessionKey("local:a"), JSON.stringify({ paths: ["old.ts"], active: null }));
    const store = new SessionStore(f.kv, ls.kv, quiet);
    expect(await store.load("local:a")).toEqual({ paths: ["new.ts"], active: null });
    expect(ls.m.size).toBe(0);
    expect(f.kv.set).not.toHaveBeenCalled();
  });

  it("a malformed old entry is deleted and restores nothing; a failed kv write keeps it for next time", async () => {
    const f = fakeKv(); const ls = local();
    ls.m.set(sessionKey("local:a"), "{not json");
    expect(await new SessionStore(f.kv, ls.kv, quiet).load("local:a")).toBeNull();
    expect(ls.m.size).toBe(0);
    ls.m.set(sessionKey("local:a"), JSON.stringify({ paths: ["old.ts"], active: null }));
    f.kv.set.mockRejectedValueOnce(new Error("disk full"));
    const log = vi.fn();
    expect(await new SessionStore(f.kv, ls.kv, { log }).load("local:a")).toEqual({ paths: ["old.ts"], active: null });
    expect(ls.m.has(sessionKey("local:a"))).toBe(true);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("kv errors never throw: a failed read restores nothing and leaves the old entry; failed writes are logged", async () => {
    const f = fakeKv(); const ls = local();
    ls.m.set(sessionKey("local:a"), JSON.stringify({ paths: ["old.ts"], active: null }));
    const log = vi.fn();
    f.kv.get.mockRejectedValueOnce(new Error("kv unavailable"));
    const store = new SessionStore(f.kv, ls.kv, { log });
    expect(await store.load("local:a")).toBeNull();
    expect(ls.m.size).toBe(1);
    f.kv.set.mockRejectedValue(new Error("refused")); f.kv.delete.mockRejectedValue(new Error("refused"));
    store.save("local:a", toSession(["x.ts"], null)); store.flush();
    await vi.advanceTimersByTimeAsync(0);
    store.save("local:a", null); store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledTimes(3);
  });
});
