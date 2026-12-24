import { describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import worker from "../src/worker";
import { recentWidget } from "../src/widgets";
import { MAX_RECENT, RecentStore, readRecent, recentKey, withRecent, type RecentFile } from "../src/recent";

const NOW = 1_800_000_000_000;
interface Item { id: string; title: string; subtitle?: string; icon: string; time: number; private: boolean; open: unknown }
interface Shown { kind: string; title: string; items: Item[]; empty?: { text: string }; footer?: { text: string; open: unknown }; glance: { text: string } }
const rec = (d: unknown) => d as Shown;
const valid = (d: unknown) => expect(checkWidgetData(d)).toBeNull();

/** An in-memory host kv, one map per workspace. A call naming another workspace than the host's is refused, as the host does. */
function fakeKv(opts: { cas?: boolean; host?: { current: string } } = {}) {
  const host = opts.host ?? { current: "local:a" };
  const data = new Map<string, unknown>();
  const guard = (ws?: string) => { if (ws !== host.current) throw new Error("storage.kv workspace changed; retry in the original workspace"); };
  const slot = (k: string, ws?: string) => `${ws}|${k}`;
  const kv = {
    get: vi.fn(async (k: string, ws?: string) => { guard(ws); return structuredClone(data.get(slot(k, ws))); }),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { guard(ws); data.set(slot(k, ws), structuredClone(v)); }),
    ...(opts.cas === false ? {} : {
      compareExchange: vi.fn(async (k: string, expected: unknown, next: unknown, ws?: string) => {
        guard(ws);
        if (JSON.stringify(data.get(slot(k, ws))) !== JSON.stringify(expected)) return false;
        data.set(slot(k, ws), structuredClone(next));
        return true;
      }),
    }),
  };
  return { kv, data, host, stored: (ws = host.current) => data.get(slot(recentKey(ws), ws)) as RecentFile[] | undefined };
}

describe("recent files list", () => {
  it("puts the newest first, keeps one entry per path, and keeps at most MAX_RECENT", () => {
    let list: RecentFile[] = [];
    for (let i = 0; i < MAX_RECENT + 5; i++) list = withRecent(list, `f${i}.ts`, NOW + i);
    expect(MAX_RECENT).toBe(20);
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toEqual({ path: `f${MAX_RECENT + 4}.ts`, openedAt: NOW + MAX_RECENT + 4 });
    expect(list.map((e) => e.path)).not.toContain("f4.ts");
    list = withRecent(list, "f10.ts", NOW + 100);
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toEqual({ path: "f10.ts", openedAt: NOW + 100 });
    expect(list.filter((e) => e.path === "f10.ts")).toHaveLength(1);
  });
  it("never keeps a draft tab or an empty path", () => {
    expect(withRecent([], "draft:1", NOW)).toEqual([]);
    expect(withRecent([], "", NOW)).toEqual([]);
  });
  it("reads a stored value defensively", () => {
    expect(readRecent(undefined)).toEqual([]);
    expect(readRecent({ path: "a" })).toEqual([]);
    expect(readRecent([{ path: "a.ts", openedAt: 1 }, { path: "a.ts", openedAt: 5 }, null, { path: 3, openedAt: 2 }, { path: "b", openedAt: "x" }, { path: "draft:9", openedAt: 9 }]))
      .toEqual([{ path: "a.ts", openedAt: 5 }]);
  });
  it("names the workspace in the key", () => {
    expect(recentKey("local:a b")).toBe("editor.recent.v1:local%3Aa%20b");
  });
});

describe("RecentStore (the view's write)", () => {
  it("writes the opened file's path and time to this workspace's key, with expectedWorkspace, and nothing else", async () => {
    const { kv, stored } = fakeKv();
    let t = NOW;
    const store = new RecentStore(kv, { now: () => t++ });
    await store.opened("local:a", "src/a.ts");
    await store.opened("local:a", "README.md");
    expect(stored()).toEqual([{ path: "README.md", openedAt: NOW + 1 }, { path: "src/a.ts", openedAt: NOW }]);
    for (const call of [...kv.get.mock.calls, ...(kv.compareExchange?.mock.calls ?? [])]) expect(call.at(-1)).toBe("local:a");
    expect(JSON.stringify(stored())).not.toMatch(/content|text/);
  });
  it("moves a file opened again to the front instead of listing it twice", async () => {
    const { kv, stored } = fakeKv();
    let t = NOW;
    const store = new RecentStore(kv, { now: () => t++ });
    for (const p of ["a.ts", "b.ts", "a.ts"]) await store.opened("local:a", p);
    expect(stored()?.map((e) => e.path)).toEqual(["a.ts", "b.ts"]);
  });
  it("keeps at most 20 files", async () => {
    const { kv, stored } = fakeKv();
    let t = NOW;
    const store = new RecentStore(kv, { now: () => t++ });
    for (let i = 0; i < 25; i++) void store.opened("local:a", `f${i}.ts`);
    await store.opened("local:a", "last.ts");
    expect(stored()).toHaveLength(20);
    expect(stored()?.[0]?.path).toBe("last.ts");
  });
  it("keeps each workspace's files apart", async () => {
    const host = { current: "local:a" };
    const { kv, stored } = fakeKv({ host });
    const store = new RecentStore(kv, { now: () => NOW });
    await store.opened("local:a", "a.ts");
    host.current = "local:b";
    await store.opened("local:b", "b.ts");
    expect(stored("local:a")).toEqual([{ path: "a.ts", openedAt: NOW }]);
    expect(stored("local:b")).toEqual([{ path: "b.ts", openedAt: NOW }]);
  });
  it("keeps both files when another Editor pane writes between its read and its swap", async () => {
    const { kv, data, stored } = fakeKv();
    const store = new RecentStore(kv, { now: () => NOW + 10 });
    const real = kv.get.getMockImplementation();
    if (!real) throw new Error("no get");
    let once = true;
    kv.get.mockImplementation(async (k: string, ws?: string) => {
      const v = await real(k, ws);
      if (once) { once = false; data.set(`${ws}|${k}`, [{ path: "other.ts", openedAt: NOW }]); }
      return v;
    });
    await store.opened("local:a", "mine.ts");
    expect(stored()?.map((e) => e.path)).toEqual(["mine.ts", "other.ts"]);
  });
  it("writes plainly where the host has no compareExchange", async () => {
    const { kv, stored } = fakeKv({ cas: false });
    await new RecentStore(kv, { now: () => NOW }).opened("local:a", "a.ts");
    expect(stored()).toEqual([{ path: "a.ts", openedAt: NOW }]);
  });
  it("never fails: a refused or failed write is logged, and later opens still write", async () => {
    const host = { current: "local:b" };
    const { kv, stored } = fakeKv({ host });
    const log = vi.fn();
    const store = new RecentStore(kv, { now: () => NOW, log });
    await expect(store.opened("local:a", "a.ts")).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    host.current = "local:a";
    await store.opened("local:a", "b.ts");
    expect(stored()).toEqual([{ path: "b.ts", openedAt: NOW }]);
    await expect(new RecentStore(null).opened("local:a", "a.ts")).resolves.toBeUndefined();
  });
});

describe("the Recent files widget", () => {
  it("says there are no recent files yet", () => {
    for (const stored of [undefined, null, [], "junk", [{ path: "draft:1", openedAt: NOW }]]) {
      const w = rec(recentWidget({ stored, now: NOW }));
      valid(w);
      expect(w).toMatchObject({ kind: "empty", title: "Recent files", empty: { text: "No recent files yet. Files you open in the Editor show up here." } });
      expect(w.glance.text).toBe("No recent files");
    }
  });
  it("lists the newest first with their folder and when they were opened, and opens each in the Editor", () => {
    const w = rec(recentWidget({ now: NOW, stored: [{ path: "README.md", openedAt: NOW - 2 }, { path: "src/a.ts", openedAt: NOW - 1 }] }));
    valid(w);
    expect(w.kind).toBe("list");
    expect(w.items.map((i) => i.title)).toEqual(["a.ts", "README.md"]);
    expect(w.items[0]).toMatchObject({ id: "src/a.ts", subtitle: "src", icon: "code", time: NOW - 1, private: true, open: { app: "dev.mini.editor", view: "main", params: { path: "src/a.ts" } } });
    expect(w.items[1].icon).toBe("doc");
    expect(w.items[1].subtitle).toBeUndefined();
    expect(w.glance.text).toBe("2 recent files");
    expect(w.footer).toEqual({ text: "Open the Editor", open: { app: "dev.mini.editor", view: "main" } });
  });
  it("shows six and says how many more there are; long and hostile names stay bounded", () => {
    const stored = Array.from({ length: 20 }, (_, i) => ({ path: `dir/${"l".repeat(300)}${i}.ts`, openedAt: NOW - i }));
    const w = rec(recentWidget({ now: NOW, stored }));
    valid(w);
    expect(w.items).toHaveLength(6);
    expect(w.footer?.text).toBe("14 more in the Editor");
    expect(w.items.every((i) => i.title.length <= 80 && (i.subtitle ?? "").length <= 80 && i.id.length <= 100)).toBe(true);
    expect(rec(recentWidget({ now: NOW, stored: [{ path: "a", openedAt: NOW }] })).glance.text).toBe("1 recent file");
    valid(recentWidget({ now: NOW, stored: [{ path: "a/<img onerror=x>.ts", openedAt: NOW }] }));
  });
});

describe("editor.widget.recent.v1", () => {
  const ctxWith = (value: unknown, workspace = "local:a", stat: (path: string) => unknown = () => ({ kind: "file" })) => {
    const calls: { cap: string; op: string; args: { key?: string; path?: string } }[] = [];
    const ctx = {
      log: () => {},
      context: { workspace },
      cap: async (cap: string, op: string, args: { key?: string; path?: string }) => {
        calls.push({ cap, op, args });
        if (cap === "host.fs" && op === "stat") return stat(args.path ?? "");
        if (cap !== "storage.kv" || op !== "get") throw new Error("undeclared");
        return args.key === recentKey(workspace) ? { value } : {};
      },
    } as unknown as WorkerCtx;
    return { ctx, calls };
  };
  it("reads only this workspace's recent list from storage.kv and returns valid data", async () => {
    const { ctx, calls } = ctxWith([{ path: "src/a.ts", openedAt: NOW }]);
    const w = rec(await worker["editor.widget.recent.v1"]({}, ctx));
    valid(w);
    expect(w.items.map((i) => i.id)).toEqual(["src/a.ts"]);
    expect(calls.filter((c) => c.cap === "storage.kv")).toEqual([{ cap: "storage.kv", op: "get", args: { key: "editor.recent.v1:local%3Aa" } }]);
    expect(calls.filter((c) => c.cap !== "storage.kv").map((c) => `${c.cap} ${c.op}`)).toEqual(["host.fs stat"]); // is it still there; nothing is read
  });
  it("leaves out a file that is gone, and keeps one it cannot look at", async () => {
    const stored = ["gone.ts", "removed.ts", "locked.ts", "here.ts"].map((path, i) => ({ path, openedAt: NOW - i }));
    const { ctx } = ctxWith(stored, "local:a", (path) => {
      if (path.endsWith("gone.ts")) throw Object.assign(new Error("No such file"), { code: "not_found" });
      if (path.endsWith("locked.ts")) throw Object.assign(new Error("Denied"), { code: "forbidden" });
      return path.endsWith("removed.ts") ? { exists: false } : { kind: "file" };
    });
    const w = rec(await worker["editor.widget.recent.v1"]({}, ctx));
    valid(w);
    expect(w.items.map((i) => i.id)).toEqual(["locked.ts", "here.ts"]);
  });
  it("is empty when nothing was opened yet", async () => {
    const w = rec(await worker["editor.widget.recent.v1"]({}, ctxWith(undefined).ctx));
    valid(w);
    expect(w.kind).toBe("empty");
  });
});
