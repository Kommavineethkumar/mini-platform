import { afterEach, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { makeFs } from "../src/caps";

const DIR = "/granted/src";

function setup(answer: () => Promise<unknown> = async () => ({ watchId: "fsw_1" })) {
  const subs = new Set<(e: MiniEvent) => void>();
  const cap = vi.fn(async (_c: string, op: string) => (op === "watch" ? answer() : { ok: true }));
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => new Response("{}"));
  const fs = makeFs({ cap, fetch } as never, (_t, cb) => { subs.add(cb); return () => { subs.delete(cb); }; });
  const emit = (watchId: string, changes: unknown[]) => { for (const cb of subs) cb({ type: "fs.changed", at: 0, watchId, changes }); };
  return { fs, cap, fetch, subs, emit };
}

it("delivers changes of its own watch only, and ends it with unwatch", async () => {
  const { fs, cap, subs, emit } = setup();
  const seen: unknown[] = [];
  const stop = await fs.watch(DIR, (c) => seen.push(c));
  expect(cap).toHaveBeenCalledWith("host.fs", "watch", { path: DIR });
  emit("fsw_2", [{ name: "other", kind: "created" }]);
  emit("fsw_1", [{ name: "a.ts", kind: "modified" }, { kind: "bogus" }]);
  expect(seen).toEqual([[{ name: "a.ts", kind: "modified" }]]);
  stop(); stop();
  expect(subs.size).toBe(0);
  expect(cap.mock.calls.filter((c) => c[1] === "unwatch")).toEqual([["host.fs", "unwatch", { watchId: "fsw_1" }]]);
});

it("keeps what the host reports before its answer arrives", async () => {
  let reply!: (v: unknown) => void;
  const { fs, emit } = setup(() => new Promise((r) => { reply = r; }));
  const seen: unknown[] = [];
  const pending = fs.watch("x", (c) => seen.push(c));
  emit("fsw_1", [{ name: "early", kind: "created" }]);
  reply({ watchId: "fsw_1" });
  await pending;
  expect(seen).toEqual([[{ name: "early", kind: "created" }]]);
});

it("stops listening when the host refuses the watch", async () => {
  const { fs, subs } = setup(async () => { throw new Error("nothing to watch at that path"); });
  await expect(fs.watch("missing", () => {})).rejects.toThrow("nothing to watch");
  expect(subs.size).toBe(0);
});

it("ends its watch when the view closes, with a call that outlives the page, and not when the page is only kept for later", async () => {
  const page = new EventTarget();
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));
  try {
    const { fs, cap, fetch, subs } = setup();
    const stop = await fs.watch(DIR, () => {});
    page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    expect(fetch).not.toHaveBeenCalled();
    page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/v1/cap/host.fs/unwatch");
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "POST", keepalive: true, body: JSON.stringify({ watchId: "fsw_1" }) });
    expect(subs.size).toBe(0);
    stop();
    // One that was ended before is not ended again.
    const { fs: other, fetch: later } = setup();
    (await other.watch(DIR, () => {}))();
    page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));
    expect(later).not.toHaveBeenCalled();
    expect(cap.mock.calls.filter((c) => c[1] === "unwatch")).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

/** A host that numbers its watches, and loses them all when it starts again. */
function setupBack() {
  const subs = new Set<(e: MiniEvent) => void>(), back = new Set<() => void>(), live = new Map<string, string>();
  let n = 0, down = false;
  const cap = vi.fn(async (_c: string, op: string, input: { path: string; watchId: string }) => {
    if (down) throw new Error("Mini is not answering");
    if (op === "unwatch") return { ok: live.delete(input.watchId) };
    const watchId = `fsw_${++n}`;
    live.set(watchId, input.path);
    return { watchId };
  });
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => new Response("{}"));
  const fs = makeFs({ cap, fetch } as never, (_t, cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, (cb) => { back.add(cb); return () => { back.delete(cb); }; });
  const change = (name: string) => { for (const [watchId] of live) for (const cb of subs) cb({ type: "fs.changed", at: 0, watchId, changes: [{ name, kind: "created" }] }); };
  return { fs, live, fetch, change, back, restart: () => { live.clear(); }, setDown: (v: boolean) => { down = v; }, returned: async () => { for (const cb of back) cb(); await vi.advanceTimersByTimeAsync(0); } };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("goes on reporting after Mini started again, and says that anything may have changed", async () => {
  vi.useFakeTimers();
  const h = setupBack(), seen: unknown[] = [];
  const stop = await h.fs.watch(DIR, (c) => seen.push(...c));
  h.restart(); await h.returned();
  expect(seen).toEqual([{ kind: "created" }]);
  h.change("b.txt");
  expect(seen).toEqual([{ kind: "created" }, { name: "b.txt", kind: "created" }]);
  // Only the connection was lost: the host still had the watch, and must not hold two.
  await h.returned();
  expect([...h.live.values()]).toEqual([DIR]);
  stop(); await vi.advanceTimersByTimeAsync(0);
  expect(h.live.size).toBe(0);
  expect(h.back.size).toBe(0);
});

it("tries once more when Mini is not ready yet, and not after the watch was ended", async () => {
  vi.useFakeTimers();
  const h = setupBack(), seen: unknown[] = [];
  const stop = await h.fs.watch(DIR, (c) => seen.push(...c));
  h.restart(); h.setDown(true); await h.returned();
  expect(seen).toEqual([]);
  h.setDown(false); await vi.advanceTimersByTimeAsync(3000);
  expect(seen).toEqual([{ kind: "created" }]);
  h.restart(); h.setDown(true); await h.returned();
  stop(); h.setDown(false); await vi.advanceTimersByTimeAsync(10_000);
  expect(h.live.size).toBe(0);
});

it("names its window and the load of it with a watch, so the host can tell what a crashed page left", async () => {
  const cap = vi.fn(async (_c: string, _op: string, _args: Record<string, unknown>) => ({ watchId: "fsw_1" }));
  let shownIn: { id: string; load: string } | undefined = { id: "b1~2", load: "l1" };
  const fs = makeFs({ cap, fetch: vi.fn() } as never, () => () => {}, undefined, () => shownIn);
  await fs.watch(DIR, () => {});
  shownIn = undefined;
  await fs.watch(DIR, () => {});
  expect(cap.mock.calls.map((c) => c[2])).toEqual([{ path: DIR, window: "b1~2", load: "l1" }, { path: DIR }]);
});
