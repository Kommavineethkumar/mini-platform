import { afterEach, describe, expect, it, vi } from "vitest";
import { createPortalRefresh } from "../src/live-refresh";

afterEach(() => vi.useRealTimers());

describe("portal invalidation refresh", () => {
  it("refreshes only matching account, org, and scopes", () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    const live = createPortalRefresh(refresh, "acct_1", "org_1", ["tasks"]);
    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_2", orgId: "org_1", scopes: ["tasks"] });
    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_2", scopes: ["tasks"] });
    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_1", scopes: ["members"] });
    vi.advanceTimersByTime(200);
    expect(refresh).not.toHaveBeenCalled();

    live.invalidate({ type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_1", scopes: ["tasks"] });
    vi.advanceTimersByTime(150);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("coalesces rapid changes and refreshes on resync", () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    const live = createPortalRefresh(refresh, "acct_1", "org_1", ["tasks"]);
    const event = { type: "portal.invalidate", at: 1, account: "acct_1", orgId: "org_1", scopes: ["tasks"] };
    live.invalidate(event);
    vi.advanceTimersByTime(100);
    live.invalidate(event);
    vi.advanceTimersByTime(100);
    live.invalidate(event);
    vi.advanceTimersByTime(149);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);

    live.resync({ type: "portal.resync", at: 1, account: "acct_1", orgId: "org_1" });
    vi.advanceTimersByTime(150);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
