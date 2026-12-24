// @vitest-environment happy-dom
// Tide, one window tells (command.html#tide; LABS-BUILT.md Tide, "Not built: each window raising its own notice"). With
// several Mini windows open, a request that lapsed or was answered on the phone leaves its notice once, in the window the
// person used last. Another window tells only when no window said it did within a moment, so the notice is never lost.
// Requests themselves are untouched, and with Tide off nothing listens or waits.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest, MiniEvent } from "@mini/types";

const peers = new Set<FakeChannel>();
class FakeChannel {
  private ls = new Set<(e: { data: unknown }) => void>();
  constructor(readonly name: string) { peers.add(this); }
  addEventListener(_t: string, f: (e: { data: unknown }) => void) { this.ls.add(f); }
  removeEventListener(_t: string, f: (e: { data: unknown }) => void) { this.ls.delete(f); }
  postMessage(data: unknown) {
    const copy = structuredClone(data);
    for (const p of [...peers]) if (p !== this && p.name === this.name) for (const f of [...p.ls]) f({ data: copy });
  }
  close() { peers.delete(this); }
}

const MIN = 60_000;
const T0 = Date.parse("2026-12-10T10:00:00Z");
const req = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "app", appId: "dev.release.bot" }, summary: "git push to harbour/api", risk: "medium",
  status: "pending", limits: {}, createdAt: T0 - 12 * MIN, expiresAt: T0, routedTo: "user", detail: {}, ...over,
} as ApprovalRequest);
const lapsed = (): MiniEvent => ({ type: "request.decided", at: T0, request: req({ status: "expired" }) });
const phone = (): MiniEvent => ({
  type: "request.decided", at: T0,
  request: req({ id: "req_2", status: "allowed", decision: "allow_once", decidedBy: "user", decidedAt: T0, detail: { decidedVia: "phone" } }),
});

/** One Mini window: its own copy of the shell's state, as a separate window would have. */
async function openWindow() {
  vi.resetModules();
  const store = await import("./store");
  const one = await import("./tideOneWindow");
  const lapse = await import("./requestLapsed");
  const answered = await import("./requestAnswered");
  store.pendingRequests.value = [req(), req({ id: "req_2" })];
  const stops = [lapse.watchLapsedRequests(), answered.watchAnsweredRequests()];
  return {
    store, one,
    fire: (ev: MiniEvent) => { for (const tap of [...store.eventTaps]) tap(ev); },
    texts: () => store.toasts.value.map((t) => t.text),
    close: () => { for (const s of stops) s(); },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
  vi.stubGlobal("BroadcastChannel", FakeChannel);
});
afterEach(() => {
  peers.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the messages windows send", () => {
  it("only well-formed ones are heard", async () => {
    const { isTideWindowMsg } = await import("./tideOneWindow");
    expect(isTideWindowMsg({ kind: "used", id: "a", at: 1 })).toBe(true);
    expect(isTideWindowMsg({ kind: "told", id: "a", req: "r" })).toBe(true);
    expect(isTideWindowMsg({ kind: "hello", id: "a" })).toBe(true);
    for (const bad of [null, "hello", { kind: "used", id: "a", at: Number.NaN }, { kind: "told", id: "a" }, { kind: "used", at: 1 }, { kind: "send", id: "a" }]) {
      expect(isTideWindowMsg(bad)).toBe(false);
    }
  });

  it("with no watch running, a notice is told at once, as before", async () => {
    vi.resetModules();
    const { tellFromOneWindow } = await import("./tideOneWindow");
    const tell = vi.fn();
    tellFromOneWindow("r", tell);
    expect(tell).toHaveBeenCalledTimes(1);
  });
});

describe("two windows", () => {
  it("only the window used last tells a lapse and an answer on the phone, and the other never does", async () => {
    const a = await openWindow();
    const b = await openWindow();
    a.one.claimTideWindow(T0 + 5_000);
    expect(a.one.isLastUsed()).toBe(true);
    expect(b.one.isLastUsed()).toBe(false);
    b.fire(lapsed()); // the other window may hear it first
    a.fire(lapsed());
    b.fire(phone());
    a.fire(phone());
    expect(a.texts()).toEqual([
      "A request from Bot (not from Mini) expired: git push to harbour/api. Nobody answered in time, so it was not allowed.",
      "You allowed a request from Bot (not from Mini) on your phone: git push to harbour/api.",
    ]);
    expect(b.texts()).toEqual([]);
    vi.advanceTimersByTime(a.one.TIDE_FALLBACK_MS * 2);
    expect(b.texts()).toEqual([]);
    // nothing here touches the requests themselves
    expect(b.store.pendingRequests.value.map((r) => r.id)).toEqual(["req_1", "req_2"]);
    a.close(); b.close();
  });

  it("using the other window moves the telling there", async () => {
    const a = await openWindow();
    const b = await openWindow();
    a.one.claimTideWindow(T0 + 5_000);
    b.one.claimTideWindow(T0 + 9_000);
    a.fire(phone());
    b.fire(phone());
    expect(b.texts()).toHaveLength(1);
    expect(a.texts()).toEqual([]);
    vi.advanceTimersByTime(10_000);
    expect(a.texts()).toEqual([]);
    a.close(); b.close();
  });

  it("when the window used last was not showing the request, another tells after a moment", async () => {
    const a = await openWindow();
    const b = await openWindow();
    a.one.claimTideWindow(T0 + 5_000);
    a.store.pendingRequests.value = []; // a never showed it as waiting
    a.fire(lapsed());
    b.fire(lapsed());
    expect(b.texts()).toEqual([]);
    vi.advanceTimersByTime(a.one.TIDE_FALLBACK_MS - 1);
    expect(b.texts()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(b.texts()).toHaveLength(1);
    expect(a.texts()).toEqual([]);
    a.close(); b.close();
  });

  it("a window whose Requests page is open counts as having told", async () => {
    const a = await openWindow();
    const b = await openWindow();
    a.one.claimTideWindow(T0 + 5_000);
    a.store.layout.value = { ...a.store.layout.value, items: [{ id: "p1", appId: "core", viewId: "requests" }] } as typeof a.store.layout.value;
    a.fire(lapsed());
    b.fire(lapsed());
    vi.advanceTimersByTime(10_000);
    expect(a.texts()).toEqual([]);
    expect(b.texts()).toEqual([]);
    a.close(); b.close();
  });

  it("a window opened later hears which window was used last", async () => {
    const a = await openWindow();
    a.one.claimTideWindow(T0 + 5_000);
    const b = await openWindow();
    expect(b.one.isLastUsed()).toBe(false);
    a.close(); b.close();
  });

  it("with Tide off, a notice held back is dropped and nothing listens", async () => {
    const a = await openWindow();
    const b = await openWindow();
    a.one.claimTideWindow(T0 + 5_000);
    b.fire(lapsed());
    b.close();
    vi.advanceTimersByTime(10_000);
    expect(b.texts()).toEqual([]);
    expect([...peers].length).toBe(1); // only a's channel is open
    a.close();
    expect(peers.size).toBe(0);
  });
});
