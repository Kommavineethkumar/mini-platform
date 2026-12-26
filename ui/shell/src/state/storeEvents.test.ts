// The shell store reacting to host events (CONTRACT § 7): Activity and Requests update live, Sessions follow terminals.
// The store touches `window`/`document`/`localStorage` when it loads, so give it a tiny fake DOM first.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const responses: Record<string, unknown> = {};

beforeAll(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } });
  vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {} }, addEventListener() {}, visibilityState: "visible" });
});

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const body = responses[path.split("?")[0]] ?? [];
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(body) };
  });
});
afterEach(() => { vi.useRealTimers(); });

const ev = (type: string, extra: Record<string, unknown> = {}) => ({ type, at: Date.now(), ...extra }) as any;

describe("host events in the shell store", () => {
  // The first test here loads the whole store, about 4 s alone.
  it("activity.appended bumps the tick that live pages watch", async () => {
    const s = await import("./store");
    const before = s.activityTick.value;
    s.handleEvent(ev("activity.appended", { activity: { id: "act_1" } }));
    s.handleEvent(ev("activity.appended", { activity: { id: "act_2" } }));
    expect(s.activityTick.value).toBe(before + 2);
  }, 60_000);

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

  it("settings.changed syncs sidebar tint and resets missing values", async () => {
    const s = await import("./store");
    responses["/api/v1/settings"] = { appearance: { theme: "dark", sidebarTint: "blue" } };
    s.handleEvent(ev("settings.changed"));
    await vi.advanceTimersByTimeAsync(200);
    expect(s.sidebarTint.value).toBe("blue");
    responses["/api/v1/settings"] = { appearance: "light" };
    s.handleEvent(ev("settings.changed"));
    await vi.advanceTimersByTimeAsync(200);
    expect(s.sidebarTint.value).toBe("clear");
  });

  it("theme and tint writes never echo each other's settings", async () => {
    const s = await import("./store");
    const { api } = await import("../api/client");
    const writes: Record<string, unknown>[] = [];
    const core = vi.spyOn(api, "coreSettings").mockResolvedValue({ appearance: "dark", "appearance.sidebarTint": "blue" });
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { writes.push(patch); return {} as never; });
    s.setTheme("light");
    s.setSidebarTint("green");
    await vi.waitFor(() => expect(writes).toHaveLength(2));
    expect(writes).toContainEqual({ appearance: "light" });
    expect(writes).toContainEqual({ "appearance.sidebarTint": "green" });
    core.mockRestore(); save.mockRestore();
  });

  it("reconciles an event received during a pending save", async () => {
    const s = await import("./store");
    const { api } = await import("../api/client");
    let finish!: () => void;
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(() => new Promise((resolve) => { finish = () => resolve({} as never); }));
    const core = vi.spyOn(api, "coreSettings").mockResolvedValue({ "appearance.sidebarTint": "blue" });
    s.setSidebarTint("orange");
    await Promise.resolve();
    s.handleEvent(ev("settings.changed"));
    await vi.advanceTimersByTimeAsync(200);
    expect(s.sidebarTint.value).toBe("orange");
    finish();
    await vi.waitFor(() => expect(s.sidebarTint.value).toBe("blue"));
    core.mockRestore(); save.mockRestore();
  });

  it("a late failure recovery cannot overwrite a newer choice", async () => {
    const s = await import("./store");
    const { api } = await import("../api/client");
    let recover!: (v: Record<string, unknown>) => void;
    const core = vi.spyOn(api, "coreSettings").mockImplementationOnce(() => new Promise((resolve) => { recover = resolve; })).mockResolvedValue({ "appearance.sidebarTint": "green" });
    const save = vi.spyOn(api, "saveCoreSettings").mockRejectedValueOnce(new Error("failed")).mockResolvedValue({} as never);
    s.setSidebarTint("orange");
    await vi.waitFor(() => expect(core).toHaveBeenCalledTimes(1));
    s.setSidebarTint("green");
    recover({ "appearance.sidebarTint": "blue" });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(s.sidebarTint.value).toBe("green");
    core.mockRestore(); save.mockRestore();
  });

  it("serializes transparency writes and ignores stale event reads", async () => {
    const s = await import("./store");
    const { api } = await import("../api/client");
    let finish!: () => void;
    let stored = 20;
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementationOnce((patch) => new Promise((resolve) => { finish = () => { stored = patch["appearance.sidebarTransparency"] as number; resolve({} as never); }; })).mockImplementation(async (patch) => { stored = patch["appearance.sidebarTransparency"] as number; return {} as never; });
    const core = vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ "appearance.sidebarTransparency": stored, appearance: "dark", "appearance.sidebarTint": "blue" }));
    s.setSidebarTransparency(25);
    await Promise.resolve();
    s.setSidebarTransparency(35);
    s.setSidebarTransparency(55);
    s.setSidebarTransparency(75);
    expect(save).toHaveBeenCalledTimes(1);
    s.handleEvent(ev("settings.changed"));
    await vi.advanceTimersByTimeAsync(200);
    expect(s.sidebarTransparency.value).toBe(75);
    finish();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(stored).toBe(75));
    expect(save.mock.calls.map(([patch]) => patch)).toEqual([{ "appearance.sidebarTransparency": 25 }, { "appearance.sidebarTransparency": 75 }]);
    expect(s.sidebarTransparency.value).toBe(75);
    core.mockRestore(); save.mockRestore();
  });

  it("saves the latest value after an in-flight write fails", async () => {
    const s = await import("./store");
    const { api } = await import("../api/client");
    let fail!: () => void;
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error("failed")); })).mockResolvedValue({} as never);
    const core = vi.spyOn(api, "coreSettings").mockResolvedValue({ "appearance.sidebarTransparency": 80 });
    s.setSidebarTransparency(10);
    s.setSidebarTransparency(40);
    s.setSidebarTransparency(80);
    fail();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls.map(([patch]) => patch["appearance.sidebarTransparency"])).toEqual([10, 80]);
    await vi.waitFor(() => expect(core).toHaveBeenCalled());
    expect(s.sidebarTransparency.value).toBe(80);
    core.mockRestore(); save.mockRestore();
  });

  it("does not let failed-save recovery overwrite a newer transparency selection", async () => {
    const s = await import("./store");
    const { api } = await import("../api/client");
    let recover!: (v: Record<string, unknown>) => void;
    const core = vi.spyOn(api, "coreSettings").mockImplementationOnce(() => new Promise((resolve) => { recover = resolve; })).mockResolvedValue({ "appearance.sidebarTransparency": 90 });
    const save = vi.spyOn(api, "saveCoreSettings").mockRejectedValueOnce(new Error("failed")).mockResolvedValue({} as never);
    s.setSidebarTransparency(10);
    await vi.waitFor(() => expect(core).toHaveBeenCalledTimes(1));
    s.setSidebarTransparency(90);
    recover({ "appearance.sidebarTransparency": 30 });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(s.sidebarTransparency.value).toBe(90));
    core.mockRestore(); save.mockRestore();
  });

  it("accepts external changes and resets invalid or missing transparency", async () => {
    const s = await import("./store");
    for (const [value, expected] of [[42, 42], [101, null], [undefined, null]] as const) {
      responses["/api/v1/settings"] = { "appearance.sidebarTransparency": value };
      s.handleEvent(ev("settings.changed"));
      await vi.advanceTimersByTimeAsync(200);
      expect(s.sidebarTransparency.value).toBe(expected);
    }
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
    expect([s.modelsTick.value, s.rulesTick.value, s.mcpTick.value, s.vaultTick.value]).toEqual([t0[0] + 1, t0[1] + 2, t0[2] + 1, t0[3] + 1]);
    expect(s.vaultLocked.value).toBe(true);
    s.handleEvent(ev("vault.status", { locked: false }));
    expect(s.vaultLocked.value).toBe(false);
    s.handleEvent(ev("vault.status", {})); // no lock state: keep what we know
    expect(s.vaultLocked.value).toBe(false);
  });
  it("trust.changed bumps the rules tick the Trust ledger watches (TRUST-SPEC 6.3)", async () => {
    const s = await import("./store");
    const t0 = s.rulesTick.value;
    s.handleEvent(ev("trust.changed", { line: "rule:r1" }));
    expect(s.rulesTick.value).toBe(t0 + 1);
  });

  it("a reminder that comes waits a minute to be read and offers to come again", async () => {
    const s = await import("./store"), { api } = await import("../api/client");
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok" } as never);
    s.toasts.value = [];
    s.handleEvent(ev("toast", { appId: "dev.mini.platform", text: "Reminder: 5-minute timer is up", deliver: true }));
    s.handleEvent(ev("toast", { appId: "dev.t", text: "Reminder: not one of Mini's" }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(s.toasts.value.map((t) => [t.text, t.action, t.private, t.source])).toEqual([["Reminder: 5-minute timer is up", "Again in 10 min", true, { app: "core" }]]);
    s.toasts.value[0].onAction!();
    expect(invoke).toHaveBeenCalledWith({ action: "platform.reminder.set.v1", input: { text: "10-minute timer is up", at: new Date(Date.now() + 600_000).toISOString() } });
    const { second } = s.toasts.value[0];
    expect(second?.label).toBe("In 1 hour");
    second!.run();
    expect(invoke).toHaveBeenLastCalledWith({ action: "platform.reminder.set.v1", input: { text: "1-hour timer is up", at: new Date(Date.now() + 3_600_000).toISOString() } });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(s.toasts.value).toEqual([]);
    invoke.mockRestore();
  });

  it("a reminder that ran out unread still knows what it opens", async () => {
    const s = await import("./store"), { wentOff } = await import("./reminderWent");
    s.toasts.value = []; wentOff.value = [];
    const about = { app: "dev.mini.notes", params: { noteId: "n1" } };
    s.handleEvent(ev("toast", { appId: "dev.mini.platform", text: "Reminder: Look at the venue list", view: { appId: "dev.mini.platform", params: { about } } }));
    await vi.advanceTimersByTimeAsync(61_000);
    expect(wentOff.value).toEqual([{ text: "Look at the venue list", at: expect.any(Number), about }]);
    wentOff.value = []; s.toasts.value = [];
  });

  it("a notice an app gives of its own accord waits like a reminder; one with an Undo, or one that answers a press, does not", async () => {
    const s = await import("./store");
    s.toasts.value = [];
    s.handleEvent(ev("toast", { appId: "dev.mini.bills", text: "1 bill is due today", action: "Open", view: { appId: "dev.mini.bills", viewId: "main" }, deliver: true }));
    s.handleEvent(ev("toast", { appId: "dev.t", text: "Tidied up", action: "Undo", undo: { action: "t.undo.v1" }, deliver: true }));
    s.handleEvent(ev("toast", { appId: "dev.t", text: "Saved" }));
    expect(s.toasts.peek().map((t) => [t.icon, t.ttl])).toEqual([["bell", 60_000], [undefined, 7000], [undefined, 4500]]);
  });
  it("a toast with tone error is drawn with the failure icon, and one without is not", async () => {
    const s = await import("./store");
    s.toasts.value = [];
    s.handleEvent(ev("toast", { appId: "dev.t", text: "Couldn't sync", action: "Retry", tone: "error" }));
    s.handleEvent(ev("toast", { appId: "dev.t", text: "Synced" }));
    const by = (text: string) => s.toasts.value.find((t) => t.text === text);
    expect(by("Couldn't sync")).toMatchObject({ icon: "warn", action: "Retry" });
    expect(by("Synced")?.icon).not.toBe("warn");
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

  it("the sidebar is 274 px by default and is shown only as a full sidebar or an open sheet", async () => {
    const s = await import("./store");
    expect(s.SIDEBAR_WIDTH_DEFAULT).toBe(274);
    expect(s.sidebarWidth.value).toBe(274);
    expect(s.sidebarShown.value).toBe(s.sidebarMode.value === "full" || s.sidebarSheet.value);
  });

  it("opens an exact check pane only for its current context and installation", async () => {
    const s = await import("./store");
    s.status.value = { version: "1", role: "desktop", profile: "fixture", uptimeMs: 1, relaySession: null, portals: [] };
    const atlas = { account: "acct_fixture", org: "org_fixture", workspace: "acct_fixture/ws_fixture", project: "atlas" };
    const other = { ...atlas, project: "orion" };
    const appId = "dev.mini.browser", viewId = "packet-send-checks";
    const identity = { sha256: "a".repeat(64), installedAt: 7 };
    const app = {
      id: appId, version: "1.0.0", enabled: true, ...identity,
      manifest: { id: appId, name: "Browser", version: "1.0.0", entry: { ui: "index.html" },
        views: [{ id: "main", title: "Browser main", slots: ["pane"] }, { id: viewId, title: "Send checks", slots: ["pane"] }] },
    };
    const set = (active: typeof atlas, installed: typeof app) => {
      s.contexts.value = { active, local: [], accounts: [] };
      s.apps.value = [installed] as never;
      s.layout.value = { mode: 1, items: [] };
    };
    const deliver = (extra: Record<string, unknown> = {}) =>
      s.handleEvent(ev("view.open.here", { appId, viewId, context: atlas, ...identity, ...extra }));
    set(other, app);
    deliver();
    expect(s.activeContext.value).toEqual(other);
    expect(s.layout.value.items).toEqual([]);
    expect(calls).toEqual([]);

    for (const rejected of [
      { ...app, enabled: false },
      { ...app, installedAt: 8 },
      { ...app, sha256: "b".repeat(64) },
      { ...app, manifest: { ...app.manifest, views: app.manifest.views.slice(0, 1) } },
    ]) {
      set(atlas, rejected);
      deliver();
      expect(s.layout.value.items).toEqual([]);
    }
    set(atlas, app);
    deliver({ context: { ...atlas, account: "acct_other" } });
    deliver({ context: { ...atlas, project: undefined } });
    deliver({ context: undefined });
    expect(s.layout.value.items).toEqual([]);
    deliver();
    expect(s.layout.value.items.map(i => i.viewId)).toEqual([viewId]);
  });

  it("launcher.open shows the launcher at a row or with text, for this computer only, and forgets the row when it closes", async () => {
    const s = await import("./store");
    s.handleEvent(ev("launcher.open", { row: "own:plan", relaySession: "mrs_1" }));
    expect(s.paletteOpen.value).toBe(false);
    s.handleEvent(ev("launcher.open", { row: "own:plan", query: "plan" }));
    expect([s.paletteOpen.value, s.paletteRow.value, s.paletteSeed.value]).toEqual([true, "own:plan", "plan"]);
    s.handleEvent(ev("launcher.open", { query: "notes" }));
    expect([s.paletteOpen.value, s.paletteRow.value, s.paletteSeed.value]).toEqual([true, null, "notes"]);
    s.handleEvent(ev("launcher.open", { row: "app:dev.mini.notes" }));
    s.paletteOpen.value = false;
    expect(s.paletteRow.value).toBeNull();
    s.paletteOpen.value = true;
    expect(s.paletteRow.value).toBeNull();
    s.paletteOpen.value = false; s.paletteSeed.value = "";
  });

  it("launcher.show brings a list to the launcher, over what it shows, for this computer only, and never while Mini is locked", async () => {
    const s = await import("./store"), { protection } = await import("./lock");
    const list = { title: "Ways", items: [], from: null };
    s.handleEvent(ev("launcher.show", { ...list, relaySession: "mrs_1" }));
    protection.value = { state: "locked" } as never;
    s.handleEvent(ev("launcher.show", list));
    expect([s.paletteOpen.value, s.paletteList.value]).toEqual([false, null]);
    protection.value = null;
    s.paletteOpen.value = true; s.paletteSeed.value = "half a word";
    s.handleEvent(ev("launcher.show", list));
    expect([s.paletteSeed.value, s.paletteList.value]).toEqual(["half a word", expect.objectContaining(list)]);
    s.paletteOpen.value = false; s.paletteSeed.value = "";
    expect(s.paletteList.value).toBeNull();
    s.handleEvent(ev("launcher.show", list));
    expect([s.paletteOpen.value, s.paletteList.value]).toEqual([true, expect.objectContaining(list)]);
    s.paletteOpen.value = false;
  });

  it("decouples view.open and layout saves between Host and Mini Relay unless Follow App Opens is enabled", async () => {
    const s = await import("./store");
    const app = (id: string, name: string) => ({
      id,
      version: "1.0.0",
      enabled: true,
      manifest: { id, name, version: "1.0.0", views: [{ id: "main", title: name, slots: ["pane"] }], entry: { ui: "index.html" } },
    });
    s.apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.terminal", "Terminal"), app("dev.mini.editor", "Editor")] as never;
    s.contexts.value = { active: { workspace: "ws_1" }, local: [{ id: "ws_1", name: "Main" }], accounts: [] } as never;
    s.layout.value = { mode: 1, items: [{ id: "v_notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };

    // On Host (relaySession = null): Relay-originated view.open is ignored; Host-originated view.open opens.
    s.status.value = { version: "1.0.0", role: "desktop", profile: "default", uptimeMs: 1, relaySession: null, portals: [] };
    s.handleEvent(ev("view.open", { appId: "dev.mini.terminal", relaySession: "mrs_1" }));
    expect(s.layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.notes"]);
    s.handleEvent(ev("view.open", { appId: "dev.mini.terminal" }));
    expect(s.layout.value.items.map((i) => i.appId)).toContain("dev.mini.terminal");

    // In Mini Relay (relaySession = "mrs_1", relayFollowHostApps = false):
    // Host-originated view.open does NOT change Relay's open apps, and layout edits never PUT /api/v1/layout.
    calls.length = 0;
    s.status.value = { version: "1.0.0", role: "desktop", profile: "default", uptimeMs: 1, relaySession: "mrs_1", portals: [] };
    s.setRelayFollowHostApps("mrs_1", false);
    s.layout.value = { mode: 1, items: [{ id: "v_notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    s.handleEvent(ev("view.open", { appId: "dev.mini.editor" }));
    expect(s.layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.notes"]);

    // Relay's own view.open opens locally and saves only to localStorage, never PUT /api/v1/layout.
    s.handleEvent(ev("view.open", { appId: "dev.mini.terminal", relaySession: "mrs_1" }));
    expect(s.layout.value.items.map((i) => i.appId)).toContain("dev.mini.terminal");
    await vi.advanceTimersByTimeAsync(800);
    expect(calls.some((c) => c.startsWith("PUT /api/v1/layout"))).toBe(false);
    expect(localStorage.getItem("mini.relay.layout.mrs_1.ws_1")).toContain("dev.mini.terminal");

    // Opt-in Follow App Opens: Host-originated view.open now opens in Relay too.
    s.setRelayFollowHostApps("mrs_1", true);
    s.handleEvent(ev("view.open", { appId: "dev.mini.editor" }));
    expect(s.layout.value.items.map((i) => i.appId)).toContain("dev.mini.editor");

    // Reset back to host state for subsequent tests.
    s.status.value = null;
    s.setRelayFollowHostApps("mrs_1", false);
  });
});
