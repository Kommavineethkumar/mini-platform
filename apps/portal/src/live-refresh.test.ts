import { afterEach, describe, expect, it, vi } from "vitest";
import { createPortalRefresh } from "./live-refresh";

afterEach(() => vi.useRealTimers());

describe("portal invalidation refresh", () => {
  it("coalesces matching org events into one authoritative refresh", () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    const live = createPortalRefresh(refresh, "acct_1", "org_1");
    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_2", orgId: "org_1" });
    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_2" });
    vi.advanceTimersByTime(200);
    expect(refresh).not.toHaveBeenCalled();

    const first = { type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_1", scopes: ["tree"] };
    const second = { ...first, seq: 2, scopes: ["tasks"] };
    live.invalidate(first);
    vi.advanceTimersByTime(100);
    live.invalidate(second);
    vi.advanceTimersByTime(149);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith({ ...second, scopes: ["tree", "tasks"] });
  });

  it("coalesces a resync with invalidations for the same org", () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    const live = createPortalRefresh(refresh, "acct_1", "org_1");
    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_1" });
    const resync = { type: "portal.resync", at: 2, account: "acct_1", orgId: "org_1" };
    live.resync(resync);
    vi.advanceTimersByTime(150);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith({
      ...resync,
      scopes: ["tasks", "snapshots", "members", "catalog", "tree", "policy"],
    });
  });
});
