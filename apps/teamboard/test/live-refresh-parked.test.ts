// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPortalRefresh } from "../src/live-refresh";

const MINUTE = 60_000;
function fakeMini() {
  const cbs = new Set<(v: boolean) => void>();
  return {
    mini: { eventsConnected: false, on: (type: string, cb: (v: boolean) => void) => { if (type === "visibility") cbs.add(cb); return () => { cbs.delete(cb); }; } },
    shell: (visible: boolean) => { for (const cb of [...cbs]) cb(visible); },
  };
}

describe("the 60 s fallback refresh in a frame the shell parks", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    const refresh = vi.fn();
    const live = createPortalRefresh(refresh, "acct_1", "org_1", []);
    const f = fakeMini();
    const off = live.subscribe(f.mini as never);
    return { refresh, f, off };
  };

  it("makes no refresh over 10 minutes while the shell hides the frame (document.hidden stays false)", () => {
    const { refresh, f, off } = setup();
    f.shell(false);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(document.hidden).toBe(false);
    expect(refresh).not.toHaveBeenCalled(); // the old document.visibilityState gate refreshed 10 times here
    off();
  });

  it("refreshes at the same cadence while visible", () => {
    const { refresh, off } = setup();
    vi.advanceTimersByTime(10 * MINUTE);
    expect(refresh).toHaveBeenCalledTimes(10);
    off();
  });

  it("refreshes once when the shell shows the frame again, then resumes the cadence", () => {
    const { refresh, f, off } = setup();
    f.shell(false);
    vi.advanceTimersByTime(5 * MINUTE);
    f.shell(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MINUTE);
    expect(refresh).toHaveBeenCalledTimes(2);
    off();
    vi.advanceTimersByTime(5 * MINUTE);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
