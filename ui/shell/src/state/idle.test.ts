// Background wiring waits for a quiet moment (state/idle.ts): once, cancellable, and with a short delay where the
// browser has no `requestIdleCallback`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_FALLBACK_MS, IDLE_TIMEOUT_MS, whenIdle } from "./idle";

type Idle = { requestIdleCallback?: unknown; cancelIdleCallback?: unknown };
const g = globalThis as unknown as Idle;
const had = { request: g.requestIdleCallback, cancel: g.cancelIdleCallback };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  g.requestIdleCallback = had.request;
  g.cancelIdleCallback = had.cancel;
});

describe("whenIdle", () => {
  it("without requestIdleCallback, runs once after the fallback delay", () => {
    g.requestIdleCallback = undefined;
    const fn = vi.fn();
    whenIdle(fn);
    vi.advanceTimersByTime(IDLE_FALLBACK_MS - 1);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(IDLE_TIMEOUT_MS);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("without requestIdleCallback, a cancel before the delay means it never runs", () => {
    g.requestIdleCallback = undefined;
    const fn = vi.fn();
    const cancel = whenIdle(fn);
    cancel();
    vi.advanceTimersByTime(IDLE_FALLBACK_MS * 10);
    expect(fn).not.toHaveBeenCalled();
  });
  it("asks the browser for an idle moment, with a limit on how long it may be starved", () => {
    const pending = new Map<number, () => void>();
    const request = vi.fn((cb: () => void, _o?: { timeout: number }) => { pending.set(7, cb); return 7; });
    const cancelIdle = vi.fn((id: number) => { pending.delete(id); });
    g.requestIdleCallback = request;
    g.cancelIdleCallback = cancelIdle;
    const fn = vi.fn();
    whenIdle(fn);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[1]).toEqual({ timeout: IDLE_TIMEOUT_MS });
    expect(fn).not.toHaveBeenCalled();
    pending.get(7)?.();
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("a cancel withdraws the idle request, and a callback that still arrives does nothing", () => {
    let held: (() => void) | undefined;
    const cancelIdle = vi.fn();
    g.requestIdleCallback = (cb: () => void) => { held = cb; return 3; };
    g.cancelIdleCallback = cancelIdle;
    const fn = vi.fn();
    whenIdle(fn)();
    expect(cancelIdle).toHaveBeenCalledWith(3);
    held?.();
    expect(fn).not.toHaveBeenCalled();
  });
});
