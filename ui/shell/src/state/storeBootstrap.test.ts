// The first load: one `GET /api/v1/bootstrap` on a host that has it, and each endpoint on its own on a host that does not
// (an older host answers 404; a dev host or a test double may answer with something that is not a bootstrap).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The New tab start page asks the Browser's frame for a blank tab, as ⌘T does (flow ACC-22).
const notifyView = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../frame/appCommand", () => ({ notifyView, appCommand: vi.fn(async () => null) }));

type Answer = { status: number; body: unknown };
const calls: string[] = [];
let responses: Record<string, unknown> = {};
let answers: Record<string, Answer> = {};
const mem = new Map<string, string>();
const win: Record<string, unknown> = { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } };

/** What a module needs to find as it loads. */
function stubBrowser(): void {
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {} }, addEventListener() {}, visibilityState: "visible" });
}

// The first load of the shell's modules is slow on a busy computer. It happens here, once, so that it does not count
// against the first test's five seconds; each test still loads them afresh.
beforeAll(async () => {
  stubBrowser();
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", text: async () => "[]" }));
  await import("./store");
  await import("./sidebar");
}, 60_000);

beforeEach(() => {
  stubBrowser();
  vi.useFakeTimers();
  vi.resetModules();
  calls.length = 0;
  mem.clear();
  responses = {};
  answers = {};
  win.__MINI__ = { token: "t", hostUrl: "http://x" };
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const name = path.split("?")[0] ?? "";
    const a = answers[name] ?? { status: 200, body: responses[name] ?? [] };
    return { ok: a.status < 400, status: a.status, statusText: a.status < 400 ? "OK" : "Not Found", text: async () => JSON.stringify(a.body) };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete win.__MINI__;
});

const STATUS = { version: "1.0.0", role: "desktop", profile: "default", uptimeMs: 1, relaySession: null, portals: [] };
const TREE = { active: { workspace: "ws_1" }, local: [{ id: "ws_1", name: "Main" }], accounts: [] };
const appEntry = (id: string) => ({
  id, version: "1.0.0", enabled: true,
  manifest: { id, name: id, version: "1.0.0", views: [{ id: "main", title: id, slots: ["pane"] }], entry: { ui: "index.html" } },
});
const wireLayout = (appId: string) => ({ mode: "1", panes: [{ id: "v_x", appId, viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null });
const REQUEST = { id: "req_1", appId: "dev.mini.notes", status: "pending" };
const SESSION = { appId: "dev.mini.notes", id: "s_1", title: "One", status: "running", startedAt: 1 };
const ENTRY = { id: "e_1", appId: "dev.mini.notes", kind: "item", title: "A note" };
const BOOTSTRAP = {
  status: STATUS,
  settings: { "general.startPage": "restore", "sidebar.layout": "sections" },
  contexts: TREE,
  apps: [appEntry("dev.mini.notes")],
  layout: wireLayout("dev.mini.notes"),
  requests: [REQUEST],
  sessions: [SESSION],
  sidebar: { entries: [ENTRY] },
};
/** The eight reads the first load makes when it has no bootstrap. */
const PARTS = ["status", "settings", "contexts", "apps", "layout", "requests", "sessions", "sidebar"];
const reads = (part: string) => calls.filter((c) => c.split("?")[0] === `GET /api/v1/${part}`).length;
const eachEndpoint = () => {
  responses["/api/v1/status"] = STATUS;
  responses["/api/v1/settings"] = BOOTSTRAP.settings;
  responses["/api/v1/contexts"] = TREE;
  responses["/api/v1/apps"] = BOOTSTRAP.apps;
  responses["/api/v1/layout"] = BOOTSTRAP.layout;
  responses["/api/v1/requests"] = [REQUEST];
  responses["/api/v1/sessions"] = [SESSION];
  responses["/api/v1/sidebar"] = BOOTSTRAP.sidebar;
};

async function boot() {
  const s = await import("./store");
  const sidebar = await import("./sidebar");
  await s.init();
  // The sidebar starts listening once the shell is up: its first read follows on a timer.
  sidebar.wireSidebar();
  await vi.advanceTimersByTimeAsync(500);
  return { s, sidebar };
}
const loaded = ({ s, sidebar }: Awaited<ReturnType<typeof boot>>) => ({
  boot: s.boot.value.state,
  version: s.status.value?.version,
  workspace: s.contexts.value?.active?.workspace,
  apps: s.apps.value.map((a) => a.id),
  panes: s.layout.value.items.map((i) => `${i.appId}/${i.viewId}`),
  requests: s.pendingRequests.value.map((r) => r.id),
  sessions: s.sessions.value.map((x) => x.id),
  sidebar: sidebar.sidebarEntries.value.map((e) => e.id),
});
const LOADED = {
  boot: "ready", version: "1.0.0", workspace: "ws_1", apps: ["dev.mini.notes"], panes: ["dev.mini.notes/main"],
  requests: ["req_1"], sessions: ["s_1"], sidebar: ["e_1"],
};

describe("first load", () => {
  it("reads everything from one GET /api/v1/bootstrap", async () => {
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const r = await boot();
    expect(loaded(r)).toEqual(LOADED);
    expect(reads("bootstrap")).toBe(1);
    for (const part of PARTS) expect(`${part}: ${reads(part)}`).toBe(`${part}: 0`);
  }, 30_000); // The first import reads the whole shell from disk, several seconds on a busy computer.

  it("has everything that listens read again after the connection was lost", async () => {
    const sockets: { onopen?: () => void; onclose?: () => void }[] = [];
    vi.stubGlobal("WebSocket", class { onopen?: () => void; onclose?: () => void; constructor() { sockets.push(this); } send() {} close() {} });
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const { s } = await boot();
    const heard: string[] = [];
    s.eventTaps.add((e) => heard.push(e.type));
    sockets[0]?.onopen?.();
    expect(heard).toEqual([]);
    sockets[0]?.onclose?.();
    await vi.advanceTimersByTimeAsync(20_000);
    sockets.at(-1)?.onopen?.();
    expect(heard).toEqual(["events.lagged"]);
  }, 30_000);

  it("saves an arrangement made while the host was away once it is back", async () => {
    const sockets: { onopen?: () => void; onclose?: () => void }[] = [];
    vi.stubGlobal("WebSocket", class { onopen?: () => void; onclose?: () => void; constructor() { sockets.push(this); } send() {} close() {} });
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const { s } = await boot();
    sockets[0]?.onopen?.();
    sockets[0]?.onclose?.();
    answers["/api/v1/layout"] = { status: 503, body: {} };
    s.openCore("settings");
    await vi.advanceTimersByTimeAsync(1000);
    const saves = () => calls.filter((c) => c.startsWith("PUT /api/v1/layout")).length;
    expect(saves()).toBe(1);
    delete answers["/api/v1/layout"];
    responses["/api/v1/contexts"] = TREE;
    responses["/api/v1/apps"] = BOOTSTRAP.apps;
    await vi.advanceTimersByTimeAsync(20_000);
    sockets.at(-1)?.onopen?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(saves()).toBe(2);
  }, 30_000);

  it("shows what was installed and asked between the first read and the first connection", async () => {
    const sockets: { onopen?: () => void }[] = [];
    vi.stubGlobal("WebSocket", class { onopen?: () => void; constructor() { sockets.push(this); } send() {} close() {} });
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, apps: [], layout: null, requests: [] };
    const { s } = await boot();
    expect(s.apps.value).toEqual([]);
    responses["/api/v1/apps"] = BOOTSTRAP.apps;
    responses["/api/v1/requests"] = [REQUEST];
    sockets[0]?.onopen?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.apps.value.map((a) => a.id)).toEqual(["dev.mini.notes"]);
    expect(s.pendingRequests.value.map((r) => r.id)).toEqual(["req_1"]);
  });

  const tab = { appId: "dev.mini.browser", kind: "tab" as const, id: "t1", title: "Docs", openedAt: 10 };

  it("shows a newly closed tab without waiting for the next clock tick, never a future one", async () => {
    vi.setSystemTime(new Date(2026, 10, 10, 14));
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, apps: [appEntry(tab.appId)], sessions: [], sidebar: { entries: [tab] } };
    const { s, sidebar } = await boot();
    const { labClosedTabs } = await import("./labSignals");
    const { closedToday } = await import("./sidebarHistory");
    labClosedTabs.value = true;
    const start = sidebar.now.peek();
    await vi.advanceTimersByTimeAsync(1200);
    const closedAt = Date.now();
    expect(closedAt).toBeGreaterThan(start);
    const closed = { ...tab, id: "closed:docs", lastActiveAt: closedAt };
    const future = { ...tab, id: "closed:later", lastActiveAt: closedAt + 60_000 };
    s.handleEvent({ type: "sidebar.changed", workspace: "ws_1", appId: tab.appId, op: "set", entries: [closed, future], at: closedAt });
    expect(closedToday(sidebar.closedRows.value, sidebar.now.value).map((e) => e.id)).toEqual(["closed:docs"]);
    expect(sidebar.now.value).toBeLessThanOrEqual(Date.now());
    expect(reads("sidebar")).toBe(0);
  });

  it("keeps a closing tab hidden until a newer opening arrives in a replacement", async () => {
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, apps: [appEntry(tab.appId)], sessions: [], sidebar: { entries: [tab] } };
    const { s, sidebar } = await boot();
    sidebar.hideOptimistically(tab);
    const publish = (openedAt: number) => s.handleEvent({
      type: "sidebar.changed", workspace: "ws_1", appId: tab.appId, op: "set", entries: [{ ...tab, openedAt }], at: Date.now(),
    });
    publish(10);
    expect(sidebar.entries.value.some(e => e.id === tab.id)).toBe(false);
    publish(20);
    expect(sidebar.entries.value.some(e => e.id === tab.id)).toBe(true);
    expect(reads("sidebar")).toBe(0);
  });

  it("clears the previous workspace and retries a failed snapshot before accepting deltas", async () => {
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const { s, sidebar } = await boot();
    answers["/api/v1/sidebar"] = { status: 503, body: {} };
    s.contexts.value = { ...TREE, active: { workspace: "ws_2" } } as never;
    expect(sidebar.sidebarEntries.value).toEqual([]);
    await vi.advanceTimersByTimeAsync(10);
    delete answers["/api/v1/sidebar"];
    const note = { ...ENTRY, title: "New workspace" };
    responses["/api/v1/sidebar"] = { entries: [note, tab] };
    s.handleEvent({ type: "sidebar.changed", workspace: "ws_2", appId: tab.appId, op: "upsert", entries: [tab], at: Date.now() });
    await vi.advanceTimersByTimeAsync(10);
    expect(reads("sidebar")).toBe(2);
    expect(sidebar.sidebarEntries.value).toEqual([note, tab]);
  });

  it("refreshes a burst of sidebar changes on the next turn with one read", async () => {
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const { s, sidebar } = await boot();
    responses["/api/v1/sidebar"] = { entries: [] };
    const changed = (workspace: string) => s.handleEvent({ type: "sidebar.changed", appId: "dev.mini.browser", workspace, at: Date.now() });
    changed("ws_2");
    await vi.advanceTimersByTimeAsync(1);
    expect(reads("sidebar")).toBe(0);
    for (let i = 0; i < 30; i++) changed("ws_1");
    await vi.advanceTimersByTimeAsync(1);
    expect(reads("sidebar")).toBe(1);
    expect(sidebar.sidebarEntries.value).toEqual([]);
  });

  it("fills the core settings cache from the bootstrap", async () => {
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    await boot();
    const { api } = await import("../api/client");
    expect(await api.coreSettings()).toEqual(BOOTSTRAP.settings);
    expect(reads("settings")).toBe(0);
  });

  it("reads a part the bootstrap left out from that part's endpoint", async () => {
    const { layout: _layout, sidebar: _sidebar, ...partial } = BOOTSTRAP;
    responses["/api/v1/bootstrap"] = partial;
    eachEndpoint();
    const r = await boot();
    expect(loaded(r)).toEqual(LOADED);
    expect(reads("layout")).toBe(1);
    expect(reads("sidebar")).toBe(1);
    for (const part of ["status", "settings", "contexts", "apps", "requests", "sessions"]) expect(`${part}: ${reads(part)}`).toBe(`${part}: 0`);
  });

  it("reads each endpoint on a host without the route (404)", async () => {
    answers["/api/v1/bootstrap"] = { status: 404, body: { error: { code: "not_found", message: "No such route." } } };
    eachEndpoint();
    const r = await boot();
    expect(loaded(r)).toEqual(LOADED);
    expect(reads("bootstrap")).toBe(1);
    for (const part of PARTS) expect(`${part}: ${reads(part)}`).toBe(`${part}: 1`);
  });

  it("reads each endpoint when the answer is not a bootstrap (a double that answers every path alike)", async () => {
    eachEndpoint(); // `/api/v1/bootstrap` answers `[]`, like any path this double does not know
    const r = await boot();
    expect(loaded(r)).toEqual(LOADED);
    for (const part of PARTS) expect(`${part}: ${reads(part)}`).toBe(`${part}: 1`);
  });

  it("reads the sidebar again when the workspace changes after a bootstrap", async () => {
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const { s } = await boot();
    expect(reads("sidebar")).toBe(0);
    s.contexts.value = { ...TREE, active: { workspace: "ws_2" } } as never;
    await vi.advanceTimersByTimeAsync(500);
    expect(reads("sidebar")).toBe(1);
  });
});

describe("restored panes", () => {
  it.each([undefined, "true", "false"])("restores silently with legacy banner preference %s", async (legacy) => {
    if (legacy) mem.set("mini.resumeStrip", legacy);
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const { s } = await boot();
    expect(s.layout.value.items.map(item => item.id)).toEqual(["v_x"]);
    expect(s.resumeInfo.value?.paneNames).toHaveLength(1);
    expect(s.resumeStripEnabled.value).toBe(false);
    s.resumeStripEnabled.value = true;
    expect(mem.get("mini.resumeStrip.optIn")).toBe("true");
  });

  it("honors an explicit summary choice without calling a fallback pane restored", async () => {
    mem.set("mini.resumeStrip.optIn", "true");
    mem.set("mini.firstRunSeen", "true");
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, layout: null };
    const { s } = await boot();
    expect(s.resumeStripEnabled.value).toBe(true);
    expect(s.layout.value.items[0]?.appId).toBe("dev.mini.notes");
    expect(s.resumeInfo.value).toBeNull();
  });

  it("knows that a pane from before Mini was closed had what it was opened with", async () => {
    const params = { url: "https://one.example/" };
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, layout: { mode: "1", panes: [{ id: "v_b", appId: "dev.mini.notes", viewId: "main", slot: "pane", params }], dock: null, sidebarPanel: null } };
    const { s } = await boot(), { wasHad } = await import("./handoffQueue");
    expect(s.layout.value.items[0]?.params).toEqual(params);
    expect([wasHad(s.layout.value.items[0]?.params), wasHad({ ...params })]).toEqual([true, false]);
  });
  it("name a core page by its title, not \"core\"", async () => {
    const layout = { mode: "2", panes: [{ id: "v_a", appId: "core", viewId: "settings", slot: "pane" }, { id: "v_b", appId: "dev.mini.notes", viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null };
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, layout };
    const { s } = await boot();
    expect(s.layout.value.items.map((i) => `${i.appId}/${i.viewId}`)).toEqual(["core/settings", "dev.mini.notes/main"]);
    expect(s.resumeInfo.value?.paneNames).toEqual(["Settings", "dev.mini.notes"]);
  });
});

describe("the start page", () => {
  it("New tab opens the Browser and asks it for a blank tab (flow ACC-22)", async () => {
    notifyView.mockClear();
    const settings = { ...BOOTSTRAP.settings, "general.startPage": "newtab" };
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, settings, apps: [appEntry("dev.mini.notes"), appEntry("dev.mini.browser")] };
    const { s } = await boot();
    const browser = s.layout.value.items.find((i) => i.appId === "dev.mini.browser");
    expect(browser?.viewId).toBe("main");
    expect(notifyView).toHaveBeenCalledWith(browser?.id, "browser.newTab");
  });

  it("leaves apps that were side by side as they were", async () => {
    const layout = { mode: "2", panes: [{ id: "v_a", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, { id: "v_b", appId: "dev.mini.browser", viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null };
    const apps = [appEntry("dev.mini.notes"), appEntry("dev.mini.browser"), appEntry("dev.mini.dashboard")];
    const settings = { ...BOOTSTRAP.settings, "general.startPage": "app:dev.mini.dashboard" };
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, layout, apps, settings };
    expect(loaded(await boot()).panes).toEqual(["dev.mini.notes/main", "dev.mini.browser/main"]);
  });

  it("opens in place of the one app that was open", async () => {
    const settings = { ...BOOTSTRAP.settings, "general.startPage": "app:dev.mini.dashboard" };
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, apps: [appEntry("dev.mini.notes"), appEntry("dev.mini.dashboard")], settings };
    expect(loaded(await boot()).panes).toEqual(["dev.mini.dashboard/main"]);
  });

  it("set by the organisation opens all the same", async () => {
    const layout = { mode: "2", panes: [{ id: "v_a", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, { id: "v_b", appId: "dev.mini.browser", viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null };
    const apps = [appEntry("dev.mini.notes"), appEntry("dev.mini.browser"), appEntry("dev.mini.dashboard")];
    const settings = { ...BOOTSTRAP.settings, "general.startPage": "app:dev.mini.dashboard", "general.startPageLocked": true };
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, layout, apps, settings };
    expect(loaded(await boot()).panes).toContain("dev.mini.dashboard/main");
  });

  it("is the welcome on Home while someone is new to the team in front, unless the organisation set the page", async () => {
    const contexts = { active: { account: "acc", org: "org", workspace: "ws" }, local: TREE.local, accounts: [{ id: "acc", portalUrl: "http://p", status: "online", user: { id: "me", name: "Me", email: "me@x.test" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "ws", name: "Design", role: "member", projects: [] }] }] }] };
    const settings = { ...BOOTSTRAP.settings, "general.startPage": "app:dev.mini.dashboard" }, team = { ...BOOTSTRAP, contexts, apps: [appEntry("dev.mini.notes"), appEntry("dev.mini.dashboard")], settings };
    const open = async (body: object) => { vi.resetModules(); mem.set("mini.newhere.v1", JSON.stringify({ "acc|me": { known: [], since: { "w:acc/org/ws": Date.now() - 1000 } } })); responses["/api/v1/bootstrap"] = body; return loaded(await boot()).panes; };
    expect(await open(team)).toEqual([]);
    expect(await open({ ...team, settings: { ...settings, "general.startPageLocked": true } })).toEqual(["dev.mini.dashboard/main"]);
    expect(await open({ ...team, settings: { ...settings, "general.startPage": "app:dev.mini.notes" } })).toEqual(["dev.mini.notes/main"]);
    expect(await open({ ...team, contexts: TREE })).toEqual(["dev.mini.dashboard/main"]);
  });

  it("New tab with no Browser opens nothing extra", async () => {
    notifyView.mockClear();
    responses["/api/v1/bootstrap"] = { ...BOOTSTRAP, settings: { ...BOOTSTRAP.settings, "general.startPage": "newtab" } };
    const r = await boot();
    expect(loaded(r).panes).toEqual(["dev.mini.notes/main"]);
    expect(notifyView).not.toHaveBeenCalled();
  });
});

describe("the window's size at start", () => {
  const saved = { ...win };
  afterEach(() => { Object.assign(win, saved); });

  // The desktop window is built small and hidden, and takes its saved size while the shell loads.
  it("takes a size that changed before the shell listened, so a wide window keeps its sidebar", async () => {
    Object.assign(win, { innerWidth: 200, innerHeight: 200 });
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const s = await import("./store");
    expect(s.sidebarMode.value).toBe("hidden");
    Object.assign(win, { innerWidth: 1400, innerHeight: 900 });
    await s.init();
    expect([s.winW.value, s.winH.value, s.sidebarMode.value]).toEqual([1400, 900, "full"]);
  });

  it("hears a resize that comes while the first load is still waiting for the host", async () => {
    Object.assign(win, { innerWidth: 200, innerHeight: 200 });
    let resized: (() => void) | undefined;
    win.addEventListener = (type: string, f: () => void) => { if (type === "resize") resized ??= f; };
    vi.stubGlobal("document", { ...document, querySelector: () => null });
    responses["/api/v1/bootstrap"] = BOOTSTRAP;
    const s = await import("./store");
    const loading = s.init();
    Object.assign(win, { innerWidth: 1400, innerHeight: 900 });
    resized?.();
    await vi.advanceTimersByTimeAsync(20);
    expect(s.winW.value).toBe(1400);
    await loading;
    expect(s.sidebarMode.value).toBe("full");
  });
});
