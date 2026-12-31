// A remote-environment window keeps its device-local layout and follow-host-apps choice under the stable environment id,
// not under the Relay session id (which changes on every launch). A browser over Relay keeps the session id.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let responses: Record<string, unknown> = {};
const mem = new Map<string, string>();
const win: Record<string, unknown> = { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } };
const doc = { documentElement: { classList: { toggle() {} }, style: {}, dataset: {} }, addEventListener() {}, visibilityState: "visible" };

// Reading the store and all it brings takes seconds on a busy computer the first time, which is no part of what is timed here.
// It has the page's globals too: without one, reading stops at the first module that asks for it, and the first test reads the rest.
beforeAll(async () => {
  vi.stubGlobal("window", win); vi.stubGlobal("document", doc); vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  await import("./store");
  vi.unstubAllGlobals();
}, 60_000);
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.useFakeTimers();
  vi.resetModules();
  calls.length = 0;
  mem.clear();
  responses = {};
  delete win.__MINI__;
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const body = responses[path.split("?")[0] ?? ""] ?? [];
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(body) };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete win.__MINI__;
});

const status = (relaySession: string | null) =>
  ({ version: "1.0.0", role: "desktop", profile: "default", uptimeMs: 1, relaySession, portals: [] }) as never;
const layoutOf = (appId: string) => ({ mode: 1, items: [{ id: "v_1", appId, viewId: "main", slot: "pane" }] });
const appEntry = (id: string) => ({
  id, version: "1.0.0", enabled: true,
  manifest: { id, name: id, version: "1.0.0", views: [{ id: "main", title: id, slots: ["pane"] }], entry: { ui: "index.html" } },
});
const wireLayout = (appId: string) => ({ mode: "1", panes: [{ id: "v_x", appId, viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null });
const remoteWindow = () => { win.__MINI__ = { token: "t", hostUrl: "http://x", environment: { id: "env_abc", name: "Studio", kind: "remote" } }; };

async function loadedStore(session: string) {
  const s = await import("./store");
  s.status.value = status(session);
  s.contexts.value = { active: { workspace: "ws_1" }, local: [{ id: "ws_1", name: "Main" }], accounts: [] } as never;
  return s;
}

describe("device-local layout scope", () => {
  it("a remote window writes its layout and follow choice under the environment id, not the session id", async () => {
    remoteWindow();
    const s = await loadedStore("mrs_1");
    await s.writeWorkspaceLayout("ws_2", layoutOf("dev.mini.notes") as never);
    expect(mem.get("mini.relay.layout.env_abc.ws_2")).toContain("dev.mini.notes");
    expect(mem.has("mini.relay.layout.mrs_1.ws_2")).toBe(false);
    s.setRelayFollowHostApps("mrs_1", true);
    expect(mem.get("mini.relay.follow.env_abc")).toBe("true");
    expect(mem.has("mini.relay.follow.mrs_1")).toBe(false);
    expect(calls.some((c) => c.startsWith("PUT /api/v1/layout"))).toBe(false);
  });

  it("a relaunch (a new session id) restores the layout and the follow choice saved before", async () => {
    remoteWindow();
    mem.set("mini.relay.layout.env_abc.ws_1", JSON.stringify(wireLayout("dev.mini.notes")));
    mem.set("mini.relay.follow.env_abc", "true");
    responses["/api/v1/apps"] = [appEntry("dev.mini.notes"), appEntry("dev.mini.editor")];
    responses["/api/v1/layout"] = wireLayout("dev.mini.editor"); // the server's layout differs from the saved one
    responses["/api/v1/contexts"] = { active: { workspace: "ws_1" }, local: [{ id: "ws_1", name: "Main" }], accounts: [] };
    responses["/api/v1/status"] = status("mrs_2");
    const s = await import("./store");
    await s.init().catch(() => undefined);
    expect(s.status.value?.relaySession).toBe("mrs_2");
    expect(s.relayFollowHostApps.value).toBe(true);
    expect(s.layout.value.items.map((i) => `${i.appId}/${i.viewId}`)).toEqual(["dev.mini.notes/main"]);
  });

  it("a remote window's debounced layout save goes to the environment's key, not the host", async () => {
    remoteWindow();
    const s = await loadedStore("mrs_1");
    s.apps.value = [appEntry("dev.mini.editor")] as never;
    s.layout.value = { mode: 1, items: [] };
    calls.length = 0;
    s.openView({ appId: "dev.mini.editor" });
    await vi.advanceTimersByTimeAsync(700);
    expect(mem.get("mini.relay.layout.env_abc.ws_1")).toContain("dev.mini.editor");
    expect(mem.has("mini.relay.layout.mrs_1.ws_1")).toBe(false);
    expect(calls.some((c) => c.startsWith("PUT /api/v1/layout"))).toBe(false);
  });

  it("an environment id with other characters falls back to the session id", async () => {
    for (const id of ["env.abc", "env/abc", ""]) {
      mem.clear();
      vi.resetModules();
      win.__MINI__ = { token: "t", hostUrl: "http://x", environment: { id, name: "Studio", kind: "remote" } };
      const s = await loadedStore("mrs_1");
      await s.writeWorkspaceLayout("ws_2", layoutOf("dev.mini.notes") as never);
      expect(mem.get("mini.relay.layout.mrs_1.ws_2")).toContain("dev.mini.notes");
      s.setRelayFollowHostApps("mrs_1", true);
      expect(mem.get("mini.relay.follow.mrs_1")).toBe("true");
    }
  });

  it("writing another workspace's layout in a remote window uses the environment's key", async () => {
    remoteWindow();
    const s = await loadedStore("mrs_1");
    calls.length = 0;
    await s.writeWorkspaceLayout("ws_other", layoutOf("dev.mini.editor") as never);
    expect(mem.get("mini.relay.layout.env_abc.ws_other")).toContain("dev.mini.editor");
    expect(calls.some((c) => c.startsWith("PUT /api/v1/layout"))).toBe(false);
  });

  it("moving a view to another workspace reads the target from the environment's key", async () => {
    remoteWindow();
    mem.set("mini.relay.layout.env_abc.ws_2", JSON.stringify({ mode: "1", panes: [{ id: "v_ed", appId: "dev.mini.editor", viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null }));
    // A Relay move holds a Web Lock on the destination key while it reads and writes it; Node has no navigator.locks.
    const request = vi.fn(async (_key: string, work: () => Promise<void>) => work());
    vi.stubGlobal("navigator", { userAgent: "vitest", locks: { request } });
    const s = await loadedStore("mrs_1");
    s.layout.value = { mode: 1, items: [{ id: "v_notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    calls.length = 0;
    await s.moveToWorkspace("v_notes", "ws_2", "Second");
    expect(request).toHaveBeenCalledWith("mini.relay.layout.env_abc.ws_2", expect.any(Function));
    const saved = mem.get("mini.relay.layout.env_abc.ws_2") ?? "";
    expect(saved).toContain("dev.mini.editor");
    expect(saved).toContain("dev.mini.notes");
    expect(calls.some((c) => c.startsWith("GET /api/v1/layout"))).toBe(false);
    expect(calls.some((c) => c.startsWith("PUT /api/v1/layout"))).toBe(false);
  });

  it("a browser over Relay still uses the session id", async () => {
    const s = await loadedStore("mrs_1");
    await s.writeWorkspaceLayout("ws_2", layoutOf("dev.mini.notes") as never);
    expect(mem.get("mini.relay.layout.mrs_1.ws_2")).toContain("dev.mini.notes");
    s.setRelayFollowHostApps("mrs_1", true);
    expect(mem.get("mini.relay.follow.mrs_1")).toBe("true");
  });

  it("a local window (no relay session) still saves to the host", async () => {
    const s = await import("./store");
    s.status.value = status(null);
    await s.writeWorkspaceLayout("ws_2", layoutOf("dev.mini.notes") as never);
    expect(calls).toContain("PUT /api/v1/layout?workspace=ws_2");
    expect([...mem.keys()].some((k) => k.startsWith("mini.relay.layout"))).toBe(false);
  });
});
