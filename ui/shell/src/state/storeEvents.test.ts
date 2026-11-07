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
});
