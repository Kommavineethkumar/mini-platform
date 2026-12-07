import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMiniSource, type MiniApi, type SourceListener } from "../src/client";
import type { RemoteSnapshot } from "../src/protocol";
import { snapshot } from "./fixtures";

// Remote inside Mini: what `createMiniSource` asks of the host while its frame is parked, and when it is shown again.

const DEBOUNCE = 100;
const POLL = 1000;
const STATE = "GET /api/v1/remote/state";
const PAIRING = "GET /api/v1/remote/pairing";
const APPS = "GET /api/v1/apps";

interface FakeOptions {
  /** `mini.visible` as a getter. Left out: an older host object with no such property. */
  visible?: boolean;
  /** Give the host object `onActive`, as the SDK does. */
  onActive?: boolean;
  /** The host has no `/api/v1/remote/*` routes, so the source falls back to the ordinary APIs and polls. */
  missingRemote?: boolean;
}

function fakeMini(opts: FakeOptions = {}) {
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const active = new Set<(a: boolean) => void>();
  const calls: string[] = [];
  const ons: string[] = [];
  const offs: string[] = [];
  const host = { snap: snapshot(), shown: opts.visible ?? true };
  const notFound = () => Object.assign(new Error("not found"), { status: 404, code: "not_found" });
  const mini: Record<string, unknown> = {
    view: { id: "main", instance: "i1", slot: "pane" },
    settings: {},
    context: { workspace: "local:one" },
    ui: { openView: vi.fn() },
    invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    activity: { list: vi.fn(async () => []) },
    on(event: string, cb: (v: unknown) => void) {
      ons.push(event);
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(cb);
      return () => { offs.push(event); set.delete(cb); };
    },
    async request(method: string, path: string) {
      calls.push(`${method} ${path}`);
      if (path.startsWith("/api/v1/remote/") && opts.missingRemote) throw notFound();
      if (path === "/api/v1/remote/state") return structuredClone(host.snap);
      if (path === "/api/v1/remote/pairing") return { active: false, mode: "off", devices: [] };
      if (path === "/api/v1/remote/act") return { ok: true, status: "ok", output: {} };
      if (path === "/api/v1/apps" || path === "/api/v1/sessions" || path.startsWith("/api/v1/actions") || path.startsWith("/api/v1/requests?")) return [];
      throw notFound();
    },
  };
  if (opts.visible !== undefined) Object.defineProperty(mini, "visible", { get: () => host.shown });
  if (opts.onActive) {
    mini.onActive = (cb: (a: boolean) => void) => {
      ons.push("onActive");
      active.add(cb);
      cb(host.shown);
      return () => { offs.push("onActive"); active.delete(cb); };
    };
  }
  const emit = (event: string, v?: unknown) => { for (const cb of [...(listeners.get(event) ?? [])]) cb(v); };
  /** The shell parks or shows the frame: the getter flips, then the SDK tells whoever listens. */
  const show = (v: boolean) => {
    host.shown = v;
    emit("visibility", v);
    for (const cb of [...active]) cb(v);
  };
  const count = (call: string) => calls.filter((c) => c === call).length;
  const watching = (event: string) => listeners.get(event)?.size ?? 0;
  return { mini: mini as unknown as MiniApi, host, listeners, calls, ons, offs, emit, show, count, watching };
}

function fakeListener() {
  const l = { snapshot: vi.fn(), state: vi.fn(), pairing: vi.fn(), visibility: vi.fn(), slot: vi.fn(), settings: vi.fn() };
  return l satisfies SourceListener;
}

const source = (f: ReturnType<typeof fakeMini>) => createMiniSource(f.mini, { debounceMs: DEBOUNCE, pollMs: POLL });
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Everything that asks for a refresh on its own: the host's change events and a state event that carries no snapshot. */
const stir = (f: ReturnType<typeof fakeMini>) => {
  for (const e of ["requests.changed", "sessions.changed", "apps.changed", "context"]) f.emit(e, { type: e });
  f.emit("remote.state", { type: "remote.state", payload: { reason: "focus" } });
};
const title = (s: RemoteSnapshot) => s.shell.openViews[0]?.title;
const lastSnapshot = (l: ReturnType<typeof fakeListener>): RemoteSnapshot => l.snapshot.mock.lastCall?.[0];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("Remote inside Mini while its frame is parked", () => {
  it("starts with one load, applies a pushed snapshot at once and folds a burst of events into one refresh", async () => {
    const f = fakeMini();
    const l = fakeListener();
    const stop = source(f).start(l);
    expect(l.state).toHaveBeenNthCalledWith(1, "connecting");
    await tick();
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([1, 1]);
    expect(l.state).toHaveBeenLastCalledWith("live");
    expect(f.ons.filter((e) => e === "remote.state")).toHaveLength(1);

    const next = snapshot({}, { activeAppId: "dev.mini.terminal" });
    f.emit("remote.state", { type: "remote.state", snapshot: next, pairing: { active: true, mode: "direct", devices: [] } });
    expect(lastSnapshot(l).shell.activeAppId).toBe("dev.mini.terminal");
    expect(l.pairing).toHaveBeenLastCalledWith(expect.objectContaining({ active: true }));
    expect(f.count(STATE)).toBe(1);

    stir(f);
    await tick(DEBOUNCE / 2);
    stir(f);
    expect(f.count(STATE)).toBe(1);
    await tick(DEBOUNCE);
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([2, 2]);
    await tick(POLL * 5);
    expect(f.count(STATE)).toBe(2);
    stop();
  });

  it("drops remote.state and a pending refresh when hidden, and asks the host for nothing until shown", async () => {
    const f = fakeMini({ visible: true });
    const l = fakeListener();
    const stop = source(f).start(l);
    await tick();
    const loaded = f.calls.length;

    stir(f); // a refresh is now pending
    f.show(false);
    expect(l.visibility).toHaveBeenLastCalledWith(false);
    expect(f.watching("remote.state")).toBe(0);
    expect(f.offs.filter((e) => e === "remote.state")).toHaveLength(1);
    await tick(DEBOUNCE * 3);
    expect(f.calls).toHaveLength(loaded);

    f.host.snap = snapshot({}, { openViews: [{ id: "v1", appId: "dev.mini.notes", viewId: "main", slot: "pane", title: "Missed while parked", focused: true }] });
    stir(f);
    f.show(false); // the shell says so again
    await tick(POLL * 20);
    expect(f.calls).toHaveLength(loaded);
    expect(f.ons.filter((e) => e === "remote.state")).toHaveLength(1);

    f.show(true);
    expect(l.visibility).toHaveBeenLastCalledWith(true);
    expect(f.watching("remote.state")).toBe(1);
    stir(f);
    f.show(true);
    await tick(DEBOUNCE);
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([2, 2]);
    expect(f.calls).toHaveLength(loaded + 2);
    expect(title(lastSnapshot(l))).toBe("Missed while parked");
    await tick(POLL * 5);
    expect(f.calls).toHaveLength(loaded + 2);
    expect(f.ons.filter((e) => e === "remote.state")).toHaveLength(2);
    stop();
  });

  it("stops the fallback poll while hidden and resumes it with one refresh when shown", async () => {
    const f = fakeMini({ visible: true, missingRemote: true });
    const l = fakeListener();
    const stop = source(f).start(l);
    await tick();
    expect(f.count(APPS)).toBe(1);
    await tick(POLL);
    expect(f.count(APPS)).toBe(2);

    f.show(false);
    const parked = f.calls.length;
    stir(f);
    await tick(POLL * 10);
    expect(f.calls).toHaveLength(parked);

    f.show(true);
    await tick(DEBOUNCE);
    expect(f.count(APPS)).toBe(3);
    await tick(POLL - DEBOUNCE);
    expect(f.count(APPS)).toBe(4);
    stop();
    await tick(POLL * 5);
    expect(f.count(APPS)).toBe(4);
  });

  it("started hidden: loads once, watches nothing, and catches up with one refresh when first shown", async () => {
    const f = fakeMini({ visible: false });
    const l = fakeListener();
    const stop = source(f).start(l);
    expect(l.visibility).toHaveBeenCalledWith(false);
    await tick();
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([1, 1]);
    expect(l.state).toHaveBeenLastCalledWith("live");
    expect(f.ons).not.toContain("remote.state");

    stir(f);
    await tick(POLL * 20);
    expect(f.calls).toHaveLength(2);

    f.show(true);
    await tick(DEBOUNCE);
    expect(f.ons.filter((e) => e === "remote.state")).toHaveLength(1);
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([2, 2]);
    stop();
    expect(f.offs.filter((e) => e === "remote.state")).toHaveLength(1);
  });

  it("follows onActive when the host object has it, with no second load at a visible start", async () => {
    const f = fakeMini({ visible: true, onActive: true });
    const l = fakeListener();
    const stop = source(f).start(l);
    await tick(DEBOUNCE * 3);
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([1, 1]);
    expect(l.visibility).not.toHaveBeenCalled();
    expect(f.ons).not.toContain("visibility");

    f.show(false);
    expect(f.watching("remote.state")).toBe(0);
    stir(f);
    await tick(POLL * 10);
    expect(f.calls).toHaveLength(2);

    f.show(true);
    expect(f.watching("remote.state")).toBe(1);
    await tick(DEBOUNCE);
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([2, 2]);
    stop();
    expect(f.offs.filter((e) => e === "onActive")).toHaveLength(1);
  });

  it("still answers a refresh, a command and a pairing call made while hidden", async () => {
    const f = fakeMini({ visible: true });
    const l = fakeListener();
    const s = source(f);
    const stop = s.start(l);
    await tick();
    f.show(false);

    await s.refresh();
    expect([f.count(STATE), f.count(PAIRING)]).toEqual([2, 2]);
    await expect(s.send({ op: "focus_app", appId: "dev.mini.notes" })).resolves.toEqual(expect.objectContaining({ ok: true }));
    expect(f.count("POST /api/v1/remote/act")).toBe(1);
    await s.pairing?.status();
    expect(f.count(PAIRING)).toBe(3);
    await tick(POLL * 5);
    expect(f.calls).toHaveLength(6);
    expect(f.watching("remote.state")).toBe(0);
    stop();
  });

  it("teardown clears its timers and removes every subscription once, visible or hidden", async () => {
    for (const hidden of [false, true]) {
      const f = fakeMini({ visible: true, missingRemote: true });
      const stop = source(f).start(fakeListener());
      await tick(); // the fallback poll is running
      stir(f); // and a refresh is pending
      if (hidden) f.show(false);
      const before = f.calls.length;
      stop();
      stop();
      expect([...f.offs].sort()).toEqual([...f.ons].sort());
      expect([...f.listeners.values()].every((set) => set.size === 0)).toBe(true);
      await tick(POLL * 5);
      expect(f.calls).toHaveLength(before);
    }
  });

  it("keeps a stopped start's late callbacks away from the next one", async () => {
    const f = fakeMini({ visible: true });
    const s = source(f);
    const a = fakeListener();
    const stopA = s.start(a);
    await tick();
    const stale = new Map([...f.listeners].map(([event, set]) => [event, [...set]] as const));
    stopA();
    const b = fakeListener();
    const stopB = s.start(b);
    await tick();
    const loaded = f.calls.length;
    const seen = [a.snapshot.mock.calls.length, b.snapshot.mock.calls.length];

    const late = (event: string, v: unknown) => { for (const cb of stale.get(event) ?? []) cb(v); };
    late("remote.state", { type: "remote.state", snapshot: snapshot() });
    late("requests.changed", { type: "requests.changed" });
    late("visibility", false);
    await tick(DEBOUNCE * 3);
    expect([a.snapshot.mock.calls.length, b.snapshot.mock.calls.length]).toEqual(seen);
    expect(b.visibility).not.toHaveBeenCalled();
    expect(a.visibility).not.toHaveBeenCalled();
    expect(f.watching("remote.state")).toBe(1);
    expect(f.calls).toHaveLength(loaded);
    stopB();
  });
});
