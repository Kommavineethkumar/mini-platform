// The shell store reacting to host events (CONTRACT § 7): Activity and Requests update live, Sessions follow terminals.
// The store touches `window`/`document`/`localStorage` when it loads, so give it a tiny fake DOM first.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let responses: Record<string, unknown> = {};

beforeAll(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } });
  vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {} }, addEventListener() {}, visibilityState: "visible" });
});

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const body = responses[path.split("?")[0]!] ?? [];
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(body) };
  });
});
afterEach(() => { vi.useRealTimers(); });

const ev = (type: string, extra: Record<string, unknown> = {}) => ({ type, at: Date.now(), ...extra }) as any;

describe("host events in the shell store", () => {
  it("activity.appended bumps the tick that live pages watch", async () => {
    const s = await import("./store");
    const before = s.activityTick.value;
    s.handleEvent(ev("activity.appended", { activity: { id: "act_1" } }));
    s.handleEvent(ev("activity.appended", { activity: { id: "act_2" } }));
    expect(s.activityTick.value).toBe(before + 2);
  });

  it("request.created and request.decided refetch the pending requests (debounced)", async () => {
    const s = await import("./store");
    responses["/api/v1/requests"] = [{ id: "req_1", status: "pending" }];
    s.handleEvent(ev("request.created", { request: { id: "req_1" } }));
    s.handleEvent(ev("request.decided", { request: { id: "req_0" } }));
    await vi.advanceTimersByTimeAsync(200);
    expect(calls.filter((c) => c.startsWith("GET /api/v1/requests"))).toHaveLength(1);
    expect(s.pendingRequests.value.map((r) => r.id)).toEqual(["req_1"]);
    responses["/api/v1/requests"] = [];
    s.handleEvent(ev("request.decided", { request: { id: "req_1" } }));
    await vi.advanceTimersByTimeAsync(200);
    expect(s.pendingRequests.value).toEqual([]);
  });

  it("sessions.changed refreshes the running sessions", async () => {
    const s = await import("./store");
    responses["/api/v1/sessions"] = [{ appId: "dev.mini.terminal", id: "pty_1", title: "zsh · mini", status: "running", startedAt: 1 }];
    s.handleEvent(ev("sessions.changed"));
    s.handleEvent(ev("sessions.changed"));
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.filter((c) => c.startsWith("GET /api/v1/sessions"))).toHaveLength(1);
    expect(s.sessions.value.map((x) => x.id)).toEqual(["pty_1"]);
    responses["/api/v1/sessions"] = [];
    s.handleEvent(ev("sessions.changed"));
    await vi.advanceTimersByTimeAsync(400);
    expect(s.sessions.value).toEqual([]);
  });
  it("models.changed, rules.changed, mcp.changed and vault.status bump the ticks Settings pages watch (PL-19)", async () => {
    const s = await import("./store");
    const t0 = [s.modelsTick.value, s.rulesTick.value, s.mcpTick.value, s.vaultTick.value];
    s.handleEvent(ev("models.changed"));
    s.handleEvent(ev("rules.changed"));
    s.handleEvent(ev("rules.changed"));
    s.handleEvent(ev("mcp.changed"));
    s.handleEvent(ev("vault.status", { locked: true }));
    expect([s.modelsTick.value, s.rulesTick.value, s.mcpTick.value, s.vaultTick.value]).toEqual([t0[0]! + 1, t0[1]! + 2, t0[2]! + 1, t0[3]! + 1]);
    expect(s.vaultLocked.value).toBe(true);
    s.handleEvent(ev("vault.status", { locked: false }));
    expect(s.vaultLocked.value).toBe(false);
    s.handleEvent(ev("vault.status", {})); // no lock state: keep what we know
    expect(s.vaultLocked.value).toBe(false);
  });

  it("an install.review nobody here started is offered after a moment, and answered when the app is installed", async () => {
    const s = await import("./store");
    const review = (id: string) => ({ review: { id, appId: "dev.cli.tool", name: "CLI Tool", version: "1.2.0", capabilities: [] } });
    s.handleEvent(ev("install.review", review("rev_cli")));
    expect(s.incomingReviews.value).toEqual([]); // not before the grace period
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.incomingReviews.value.map((r) => r.id)).toEqual(["rev_cli"]);
    expect(s.toasts.value.some((t) => t.action === "Review" && t.text.includes("CLI Tool"))).toBe(true);
    s.toasts.value.find((t) => t.action === "Review")!.onAction!();
    expect(s.incomingReviewId.value).toBe("rev_cli");
    s.handleEvent(ev("apps.changed", { appId: "dev.cli.tool", change: "installed" }));
    expect(s.incomingReviews.value).toEqual([]);
    expect(s.incomingReviewId.value).toBeNull();
  });

  it("a review this window claimed (its own install) is not offered again", async () => {
    const s = await import("./store");
    s.claimInstallReview("rev_own");
    s.handleEvent(ev("install.review", { review: { id: "rev_own", appId: "dev.own", name: "Own", version: "1", capabilities: [] } }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.incomingReviews.value.map((r) => r.id)).not.toContain("rev_own");
  });

  it("api.install is wrapped once and claims the review it returns", async () => {
    const s = await import("./store");
    const fake = { install: async () => ({ status: "review", review: { reviewId: "rev_w" } }) };
    s.trackOwnInstalls(fake);
    const wrapped = fake.install;
    s.trackOwnInstalls(fake);
    expect(fake.install).toBe(wrapped); // idempotent
    await fake.install();
    s.handleEvent(ev("install.review", { review: { id: "rev_w", appId: "dev.w", name: "W", version: "1", capabilities: [] } }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.incomingReviews.value.map((r) => r.id)).not.toContain("rev_w");
  });

  it("the sidebar is 252 px by default and is shown only as a full sidebar or an open sheet", async () => {
    const s = await import("./store");
    expect(s.SIDEBAR_WIDTH_DEFAULT).toBe(252);
    expect(s.sidebarWidth.value).toBe(252);
    expect(s.sidebarShown.value).toBe(s.sidebarMode.value === "full" || s.sidebarSheet.value);
  });
});
