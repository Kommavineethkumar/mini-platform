// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { mini } from "@mini/sdk";
import { useLiveSync, type LiveEvent } from "../src/live";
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

it("refreshes a live Team Board even when collaborators keep sending changes inside one debounce window", async () => {
  const listeners = new Map<string, (event: LiveEvent) => void>();
  const on = vi.spyOn(mini, "on").mockImplementation(((type: string, cb: (event: LiveEvent) => void) => {
    listeners.set(type, cb); return () => { listeners.delete(type); };
  }) as typeof mini.on);
  const refresh = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const scope = { account: "acct_1", orgId: "org_1", workspaceId: "ws_1" };
  const View = () => { useLiveSync({ enabled: true, scope, onChange: refresh }); return null; };
  vi.useFakeTimers();
  try {
    await act(() => render(h(View, {}), root));
    const change = listeners.get("portal.invalidate");
    if (!change) throw new Error("Missing live listener");
    const event = { type: "portal.invalidate", account: scope.account, orgId: scope.orgId, workspaceIds: [scope.workspaceId], scopes: ["tasks"] };
    for (let i = 0; i < 10; i++) {
      change(event);
      vi.advanceTimersByTime(100);
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    change(event);
    vi.advanceTimersByTime(199);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally { await act(() => render(null, root)); root.remove(); on.mockRestore(); vi.useRealTimers(); }
});
