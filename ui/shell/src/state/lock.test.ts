// @vitest-environment happy-dom
// The lock watcher: keeps the status fresh, locks on idle or after a sleep, never from a pop-out window.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DataProtectionStatus } from "../api/client";
import { SEALED_LOCKED_EVENT } from "../api/client";
import { protection, showsLock, startLockWatch, type WatchDeps } from "./lock";
import { TICK_MS } from "../pages/settings/privacyModel";

const st = (o: Partial<DataProtectionStatus> = {}): DataProtectionStatus => ({
  state: "ready", unlockedBy: "os", protection: "Standard", keystore: { backend: "macos-keychain", level: "Standard", available: true }, recoveryPending: false,
  hasOsSlot: true, hasPassphrase: false, autoLock: { idleMinutes: 0, onSleep: false, custom: false }, migration: { needed: false, unsealed: 0, running: false }, ...o,
});

class Target {
  handlers = new Map<string, Set<(e?: unknown) => void>>();
  visibilityState = "visible";
  activeElement: unknown = null;
  addEventListener(t: string, f: (e?: unknown) => void) { (this.handlers.get(t) ?? this.handlers.set(t, new Set()).get(t)!).add(f); }
  removeEventListener(t: string, f: (e?: unknown) => void) { this.handlers.get(t)?.delete(f); }
  fire(t: string) { this.handlers.get(t)?.forEach((f) => f()); }
  count() { return [...this.handlers.values()].reduce((n, s) => n + s.size, 0); }
}

function rig(status: DataProtectionStatus, opts: { autoLock?: boolean; online?: boolean } = {}) {
  const target = new Target();
  const doc = new Target();
  let now = 1_000_000;
  let tick: () => void = () => {};
  const stopTimer = vi.fn();
  const unsubscribe = vi.fn();
  let changed = () => {};
  const calls = { status: 0, lock: [] as string[] };
  let current = status;
  const deps: Partial<WatchDeps> = {
    status: async () => { calls.status++; return current; },
    lock: async (r) => { calls.lock.push(r); current = st({ state: "locked", reason: "user_locked", canUseRecovery: true }); return current; },
    now: () => now,
    target: target as never,
    doc: doc as never,
    every: (fn) => { tick = fn; return stopTimer; },
    online: () => opts.online ?? false,
    subscribe: (refresh) => { changed = refresh; return unsubscribe; },
  };
  const stop = startLockWatch({ autoLock: opts.autoLock ?? true }, deps);
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { target, doc, calls, stop, stopTimer, unsubscribe, changed: () => changed(), flush, advance: (ms: number) => { now += ms; }, tick: async () => { tick(); await flush(); }, set: (s: DataProtectionStatus) => { current = s; } };
}

beforeEach(() => { protection.value = null; });

describe("the lock watcher", () => {
  it("reads the host status at start and shows the lock screen when it says locked", async () => {
    const r = rig(st({ state: "locked", reason: "needs_passphrase" }));
    await r.flush();
    expect(showsLock(protection.value)).toBe(true);
    r.stop();
  });

  it("does not show the lock for a ready host", async () => {
    const r = rig(st());
    await r.flush();
    expect(showsLock(protection.value)).toBe(false);
    r.stop();
  });

  it("locks after the idle period with no input, and input moves the clock", async () => {
    const r = rig(st({ autoLock: { idleMinutes: 5, onSleep: false, custom: true } }));
    await r.flush();
    r.advance(4 * 60_000);
    r.target.fire("pointermove");
    for (let i = 0; i < 3; i++) { r.advance(TICK_MS); await r.tick(); }
    expect(r.calls.lock).toEqual([]);
    r.advance(5 * 60_000);
    await r.tick();
    expect(r.calls.lock).toEqual(["idle"]);
    expect(showsLock(protection.value)).toBe(true);
    r.stop();
  });

  it("a click into an app frame and a message from a frame both count as being here", async () => {
    const r = rig(st({ autoLock: { idleMinutes: 5, onSleep: false, custom: true } }));
    await r.flush();
    r.advance(4.5 * 60_000);
    r.doc.activeElement = { tagName: "IFRAME" };
    r.target.fire("blur");
    r.advance(1 * 60_000);
    await r.tick();
    expect(r.calls.lock).toEqual([]);
    r.advance(3.5 * 60_000);
    r.target.fire("message");
    r.advance(1 * 60_000);
    await r.tick();
    expect(r.calls.lock).toEqual([]);
    r.stop();
  });

  it("locks when the timer gap shows the computer slept, if lock on sleep is on", async () => {
    const r = rig(st({ autoLock: { idleMinutes: 0, onSleep: true, custom: true } }));
    await r.flush();
    r.advance(TICK_MS);
    await r.tick();
    expect(r.calls.lock).toEqual([]);
    r.advance(20 * 60_000);
    await r.tick();
    expect(r.calls.lock).toEqual(["sleep"]);
    r.stop();
  });

  it("with both off (the default for an OS slot) nothing is ever locked", async () => {
    const r = rig(st());
    await r.flush();
    r.advance(48 * 3600_000);
    await r.tick();
    expect(r.calls.lock).toEqual([]);
    r.stop();
  });

  it("a pop-out window only watches: it never decides the person is away", async () => {
    const r = rig(st({ autoLock: { idleMinutes: 1, onSleep: true, custom: true } }), { autoLock: false });
    await r.flush();
    r.advance(3600_000);
    await r.tick();
    expect(r.calls.lock).toEqual([]);
    r.stop();
  });

  it("notices a lock that happened elsewhere, on focus, when the window is shown, and when a call finds Mini locked", async () => {
    const r = rig(st());
    await r.flush();
    expect(showsLock(protection.value)).toBe(false);
    r.set(st({ state: "locked", reason: "user_locked" }));
    r.target.fire(SEALED_LOCKED_EVENT);
    await r.flush();
    expect(showsLock(protection.value)).toBe(true);
    r.set(st());
    r.target.fire("focus");
    await r.flush();
    expect(showsLock(protection.value)).toBe(false);
    r.set(st({ state: "locked", reason: "user_locked" }));
    r.doc.fire("visibilitychange");
    await r.flush();
    expect(showsLock(protection.value)).toBe(true);
    r.stop();
  });

  it("removes every listener and the timer when stopped", async () => {
    const r = rig(st());
    await r.flush();
    r.stop();
    expect(r.target.count() + r.doc.count()).toBe(0);
    expect(r.stopTimer).toHaveBeenCalled();
    expect(r.unsubscribe).toHaveBeenCalled();
  });

  it("uses live changes with a slow safety check while retaining local lock ticks", async () => {
    const r = rig(st(), { online: true });
    await r.flush();
    for (let i = 0; i < 5; i++) { r.advance(TICK_MS); await r.tick(); }
    expect(r.calls.status).toBe(1);
    r.set(st({ state: "locked", reason: "user_locked" }));
    r.changed();
    await r.flush();
    expect(showsLock(protection.value)).toBe(true);
    expect(r.calls.status).toBe(2);
    r.advance(60_000);
    await r.tick();
    expect(r.calls.status).toBe(3);
    r.stop();
  });

  it("skips background polling and reconciles immediately on return", async () => {
    const r = rig(st());
    await r.flush();
    r.doc.visibilityState = "hidden";
    r.advance(60_000);
    await r.tick();
    expect(r.calls.status).toBe(1);
    r.doc.visibilityState = "visible";
    r.doc.fire("visibilitychange");
    await r.flush();
    expect(r.calls.status).toBe(2);
    r.stop();
  });
});
