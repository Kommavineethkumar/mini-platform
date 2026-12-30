import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyActivityEvent, emptyActivities } from "@mini/sdk/activities";
import type { PresentedActivity } from "@mini/sdk/island";
import type { MiniEvent, AudienceContext } from "@mini/types";
import { REMOTE_APP_ID, type ShellRemoteCommand } from "../../../../apps/remote/src/protocol";
import { CORE, type ViewItem } from "./layout";
import { buildRemoteState, lastActiveNonRemoteAppId, parseShellRemoteCommand, remoteStateSignature, sharedOnShow, type RemoteSyncInput } from "./remoteSyncModel";
import { buildPresented } from "./islandActivities";

const effectDisposers = vi.hoisted(() => new Set<() => void>());
const transport = vi.hoisted(() => ({
  req: vi.fn<typeof import("../api/client").req>(),
  HostError: class HostError extends Error { constructor(public status: number) { super(`HTTP ${status}`); } },
}));
vi.mock("@preact/signals", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@preact/signals")>();
  return { ...actual, effect: (fn: Parameters<typeof actual.effect>[0]) => {
    const dispose = actual.effect(fn);
    effectDisposers.add(dispose);
    return dispose;
  } };
});

const view = (appId: string, id = appId, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const calm: AudienceContext = { locked: false, presenting: false, widgetsWhenLocked: "redact", policy: {} };
const input = (patch: Partial<RemoteSyncInput> = {}): RemoteSyncInput => ({
  items: [view("editor"), view(REMOTE_APP_ID, "remote", "dock")],
  focused: view("editor"), focusedItemId: "editor", titles: {},
  activities: [], statusItems: [], nameOf: (id) => id.toUpperCase(),
  locked: false, widgetsWhenLocked: "redact", presenting: false, ...patch,
});

describe("the team's items on show", () => {
  const at = (itemId: string, project?: string) => ({ itemId, appId: "dev.mini.canvas", viewId: "board", key: `k_${itemId}`, title: `Board ${itemId}`,
    scope: { kind: "project", key: "j", account: "acc", orgId: "o1", workspaceId: "acc/w1", ...(project ? { projectId: project } : {}) } }) as unknown as import("./sharedItems").SharedView;
  it("keeps the item in front while a pane that shows none has the focus, and moves on with the next item", () => {
    const views = [at("a", "p1"), at("b", "p1")];
    const first = sharedOnShow(views, "b", null);
    expect(first.shared).toEqual([
      { app: "dev.mini.canvas", view: "board", key: "k_b", title: "Board b", front: true, account: "acc", org: "o1", workspace: "acc/w1", project: "p1" },
      { app: "dev.mini.canvas", view: "board", key: "k_a", title: "Board a", account: "acc", org: "o1", workspace: "acc/w1", project: "p1" },
    ]);
    expect(sharedOnShow(views, "agent", first.last).shared[0]).toMatchObject({ key: "k_b", front: true });
    expect(sharedOnShow(views, "a", first.last).shared[0]).toMatchObject({ key: "k_a", front: true });
    // The one that was in front is closed: nothing is "this" until the person is in one again.
    expect(sharedOnShow([views[0]], "agent", first.last)).toEqual({ shared: [expect.not.objectContaining({ front: true })], last: null });
  });
  it("says nothing of them on a locked screen", () => {
    const { shared } = sharedOnShow([at("a")], "a", null);
    expect(buildRemoteState(input({ shared }), null).shared).toEqual(shared);
    expect(buildRemoteState(input({ shared, locked: true }), null)).not.toHaveProperty("shared");
    expect(buildRemoteState(input({ shared: [] }), null)).not.toHaveProperty("shared");
  });
});

describe("Touch Bar follow target", () => {
  it("remembers the real app while Remote or core takes focus", () => {
    const views = [view(CORE), view("editor"), view(REMOTE_APP_ID), view("terminal")];
    let active = lastActiveNonRemoteAppId(null, view("terminal"), views);
    expect(active).toBe("terminal");
    active = lastActiveNonRemoteAppId(active, view(REMOTE_APP_ID), views);
    expect(active).toBe("terminal");
    expect(lastActiveNonRemoteAppId(active, view(CORE), views)).toBe("terminal");
    expect(lastActiveNonRemoteAppId(active, null, views)).toBe("terminal");
    expect(lastActiveNonRemoteAppId(active, view("editor"), views)).toBe("editor");
  });
  it("falls back in layout order after closure, including dock and sidebar views", () => {
    const views = [view(CORE), view(REMOTE_APP_ID), view("dock", "d", "dock"), view("side", "s", "sidebar-panel")];
    expect(lastActiveNonRemoteAppId("closed", view(REMOTE_APP_ID), views)).toBe("dock");
    expect(lastActiveNonRemoteAppId("dock", null, views.slice(3))).toBe("side");
    expect(lastActiveNonRemoteAppId("side", null, views.slice(0, 2))).toBeNull();
    expect(lastActiveNonRemoteAppId(null, null, [])).toBeNull();
  });
  it("retains an app while another instance is still open", () => {
    expect(lastActiveNonRemoteAppId("editor", view(REMOTE_APP_ID), [view("editor", "second")])).toBe("editor");
  });
});

describe("wire snapshots", () => {
  it("exports all app slots with live titles and actual focus, omitting core", () => {
    const state = buildRemoteState(input({
      items: [view(CORE), view("editor"), view(REMOTE_APP_ID, "remote", "dock"), view("files", "side", "sidebar-panel")],
      focused: view(REMOTE_APP_ID), focusedItemId: "remote",
      titles: { editor: { title: "main.ts", subtitle: "Project" } },
    }), "editor");
    expect(state.activeAppId).toBe("editor");
    expect(state.focusedItemId).toBe("remote");
    expect(state.openViews).toEqual([
      { ...view("editor"), title: "main.ts", subtitle: "Project", focused: false },
      { ...view(REMOTE_APP_ID, "remote", "dock"), focused: true },
      { ...view("files", "side", "sidebar-panel"), focused: false },
    ]);
  });
  it("maps every activity field and strips routing metadata", () => {
    const activity: PresentedActivity & { interactive: boolean } = {
      key: "editor/job", appId: "editor", appName: "Editor", id: "job", kind: "download",
      title: "Downloading", subtitle: "Package", progress: 0.5, startedAt: 10, endsAt: 100,
      stale: true, priority: "urgent", icon: "download", tint: "accent",
      compact: { icon: "box", text: "50%", tint: "ok" },
      expanded: { body: "Details", rows: [{ label: "Size", value: "10MB" }] },
      actions: [{ id: "stop", label: "Stop", action: "secret.action", input: { secret: true } }],
      proactive: { activity: "job", trigger: "host", privacy: "private" }, interactive: false,
    };
    const result = buildRemoteState(input({ activities: [activity] }), null).activities[0];
    expect(result).toEqual({ ...activity, proactive: true, actions: [{ id: "stop", label: "Stop" }] });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("includes status metadata and menus without internal timestamps", () => {
    const state = buildRemoteState(input({ statusItems: [{
      appId: "editor", at: 123, icon: "box", text: "Ready", tooltip: "Open", progress: 0.2, tint: "ok",
      menu: [{ id: "stop", label: "Stop" }],
    }] }), null);
    expect(state.statusItems).toEqual([{
      appId: "editor", appName: "EDITOR", icon: "box", text: "Ready", tooltip: "Open", progress: 0.2,
      tint: "ok", menu: [{ id: "stop", label: "Stop" }],
    }]);
  });
  it.each(["locked", "presenting"] as const)("uses audience-redacted proactive activities when %s", (mode) => {
    let st = emptyActivities();
    for (const privacy of ["private", "secret"] as const) st = applyActivityEvent(st, "editor", {
      v: 1, op: "start", id: privacy,
      activity: { id: privacy, kind: "generic", title: "Confidential", subtitle: "Hidden subtitle", priority: "normal",
        expanded: { body: "Sensitive body" }, proactive: { activity: privacy, trigger: "host", privacy },
        actions: [{ id: "go", label: "Go", action: "editor.go" }] },
    }, 1);
    const audience = { ...calm, [mode]: true };
    const state = buildRemoteState(input({
      activities: buildPresented(st, [], (id) => id, 2, audience),
      locked: audience.locked, presenting: audience.presenting,
    }), null);
    expect(state.activities).toHaveLength(2);
    for (const activity of state.activities) expect(activity).toMatchObject({ title: "Details hidden", proactive: true, interactive: false });
    expect(JSON.stringify(state)).not.toMatch(/Confidential|Hidden subtitle|Sensitive body/);
  });
  it("hides activities under lock/hide and all status items while locked", () => {
    const activities = buildPresented(emptyActivities(), [{ appId: "editor", kind: "working", at: 1, text: "Work" }], (id) => id, 2);
    const base = input({ activities, locked: true, statusItems: [{ appId: "editor", at: 1, icon: "box" }] });
    expect(buildRemoteState(base, null).activities).toHaveLength(1);
    expect(buildRemoteState(base, null).statusItems).toEqual([]);
    const hidden = buildRemoteState({ ...base, widgetsWhenLocked: "hide" }, null);
    expect(hidden.activities).toEqual([]);
    expect(hidden.statusItems).toEqual([]);
  });
  it("keeps open-view titles home while locked and still lists the views", () => {
    const base = input({ titles: { editor: { title: "Salary review", subtitle: "Private" } }, locked: true });
    const locked = buildRemoteState(base, null);
    expect(locked.openViews[0]).toEqual({ ...view("editor"), title: undefined, subtitle: undefined, focused: true });
    expect(JSON.stringify(locked)).not.toContain("Salary");
    expect(buildRemoteState({ ...base, locked: false }, null).openViews[0]).toMatchObject({ title: "Salary review", subtitle: "Private" });
    expect(remoteStateSignature(buildRemoteState(base, null))).not.toBe(remoteStateSignature(buildRemoteState({ ...base, locked: false }, null)));
  });
  it("ignores updatedAt for equality but detects content changes", () => {
    const state = buildRemoteState(input(), null);
    expect(remoteStateSignature({ ...state, updatedAt: 1 })).toBe(remoteStateSignature({ ...state, updatedAt: 2 }));
    for (const changed of [
      { ...state, activeAppId: null }, { ...state, presenting: true }, { ...state, focusedItemId: null },
      { ...state, openViews: [] },
    ]) expect(remoteStateSignature(changed)).not.toBe(remoteStateSignature(state));
  });
});

describe("command parser", () => {
  const commands: ShellRemoteCommand[] = [
    { op: "focus_app", appId: "editor", viewId: "main", slot: "dock", params: null, openIfClosed: false },
    { op: "focus_app", appId: "editor", targetRelaySession: "mrs_1" },
    { op: "focus_app", appId: "editor" }, { op: "open_view", appId: "editor", params: { file: "main.ts" } },
    { op: "open_view", appId: "editor", targetRelaySession: "mrs_1" },
    { op: "set_relay_follow", relaySession: "mrs_1", enabled: true, activeAppId: "editor" },
    { op: "set_relay_follow", relaySession: "mrs_1", enabled: false },
    { op: "activity_action", key: "editor/job", action: "stop" }, { op: "activity_open", key: "editor/job" },
    { op: "activity_dismiss", key: "editor/job" }, { op: "status_act", appId: "editor", menuId: "stop" },
    { op: "set_presenting", presenting: false }, { op: "set_presenting", presenting: true },
  ];
  it.each(commands)("accepts $op", (cmd) => {
    expect(parseShellRemoteCommand({ type: "remote.command", at: 1, ...cmd })).toEqual(cmd);
  });
  it("reads the host's null for an absent view, slot or menu as absent, so a phone's command is not dropped", () => {
    // What the host really emits for a capture from the phone (remote.rs writes `"slot": null`).
    const say = { sayland: 1, kind: "capture", id: "sl_1", line: "Review the contrast", room: "rm_1", roomName: "Notes", to: "notes", at: 1 };
    expect(parseShellRemoteCommand({ type: "remote.command", at: 1, op: "focus_app", appId: "core", viewId: "sayland", slot: null, params: say, openIfClosed: false }))
      .toEqual({ op: "focus_app", appId: "core", viewId: "sayland", slot: undefined, params: say, openIfClosed: false });
    expect(parseShellRemoteCommand({ type: "remote.command", op: "open_view", appId: "editor", viewId: null, slot: null, params: null }))
      .toEqual({ op: "open_view", appId: "editor", viewId: undefined, slot: undefined, params: null });
    expect(parseShellRemoteCommand({ type: "remote.command", op: "status_act", appId: "editor", menuId: null })).toEqual({ op: "status_act", appId: "editor", menuId: undefined });
  });
  it("keeps the host's word for who sent a focus_app, and drops any other word", () => {
    const base = { type: "remote.command", op: "focus_app", appId: "core", viewId: "remotehand" };
    expect(parseShellRemoteCommand({ ...base, via: "paired" })).toMatchObject({ via: "paired" });
    expect(parseShellRemoteCommand({ ...base, via: "host" })).toMatchObject({ via: "host" });
    for (const via of ["phone", "PAIRED", true, 1, null, { paired: true }]) {
      expect(parseShellRemoteCommand({ ...base, via })).not.toHaveProperty("via");
    }
    expect(parseShellRemoteCommand({ ...base, op: "open_view", via: "paired" })).not.toHaveProperty("via");
  });
  it.each([
    null, [], "bad", {}, { op: "open_view", appId: "editor" },
    { type: "other", op: "open_view", appId: "editor" },
    ...[
      { op: "unknown" }, { op: "focus_app", appId: "" }, { op: "open_view", appId: 1 },
      { op: "open_view", appId: "editor", viewId: 3 }, { op: "open_view", appId: "editor", slot: 2 },
      { op: "open_view", appId: "editor", targetRelaySession: "" },
      { op: "focus_app", appId: "editor", openIfClosed: "false" },
      { op: "set_relay_follow", relaySession: "", enabled: true },
      { op: "set_relay_follow", relaySession: "mrs_1", enabled: "yes" },
      { op: "activity_action", key: "job" },
      { op: "activity_open", key: "" }, { op: "activity_dismiss", key: false },
      { op: "status_act", appId: "editor", menuId: 1 }, { op: "set_presenting", presenting: "true" },
    ].map((cmd) => ({ type: "remote.command", ...cmd })),
  ])("rejects malformed input %#", (ev) => { expect(parseShellRemoteCommand(ev)).toBeNull(); });
});

const windowFlags = vi.hoisted(() => ({ isRuntimeWindow: false, popMode: null as null | { appId: string; viewId: string } }));

vi.mock("./store", async () => {
  const { signal, computed } = await import("@preact/signals");
  const layout = signal({ mode: 1, items: [view("editor"), view(REMOTE_APP_ID, "remote", "dock")] });
  const focusedId = signal<string | null>("editor");
  const relaySessionId = signal<string | null>(null);
  const relayFollowHostApps = signal<boolean>(false);
  return {
    layout, focusedId, focused: computed(() => layout.value.items.find((v) => v.id === focusedId.value) ?? null),
    titles: signal({}), islands: signal({}), appById: signal(new Map()),
    relaySessionId, relayFollowHostApps,
    setRelayFollowHostApps: vi.fn((_sid: string, enabled: boolean) => { relayFollowHostApps.value = enabled; }),
    eventTaps: new Set(), get isRuntimeWindow() { return windowFlags.isRuntimeWindow; }, get popMode() { return windowFlags.popMode; },
    openView: vi.fn(), focusView: vi.fn(),
  };
});
vi.mock("./audience", async () => {
  const { signal, computed } = await import("@preact/signals");
  const presenting = signal(false), lockedNow = signal(false);
  return { presenting, lockedNow, setPresenting: vi.fn(),
    audienceContext: computed(() => ({ ...calm, presenting: presenting.value, locked: lockedNow.value })) };
});
vi.mock("./status", async () => {
  const { signal } = await import("@preact/signals");
  return { wireStatus: vi.fn(), statusView: signal({ shown: [], more: [] }) };
});
// Say it, land it (labs.sayland) is its own store (saylandStore.ui.test.ts); here only what remoteSync hands it and publishes.
vi.mock("./saylandStore", async () => {
  const { signal } = await import("@preact/signals");
  return { sayDigest: signal(null), takeFromPhone: vi.fn(), wireSayLand: vi.fn() };
});
// Phone as a remote hand (labs.remotehand) is its own store (remoteHandStore.ui.test.ts); here only what remoteSync hands it and publishes.
vi.mock("./remoteHandStore", async () => {
  const { signal } = await import("@preact/signals");
  return { handDigest: signal(null), takeHandFromPhone: vi.fn(), endHand: vi.fn(), wireRemoteHand: vi.fn() };
});
// The run on the phone (labs.runcard) is its own store (runCardStore.ui.test.ts); here only what remoteSync hands it and publishes.
vi.mock("./runCardStore", async () => {
  const { signal } = await import("@preact/signals");
  return { runCardDigest: signal(null), takeRunCardFromPhone: vi.fn(async () => {}), wireRunCard: vi.fn() };
});
// Today on your phone is its own store (phoneTodayStore.ui.test.ts); here only what remoteSync hands it and publishes.
vi.mock("./phoneTodayStore", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneTodayDigest: signal(null), takeTodayFromPhone: vi.fn(), wirePhoneToday: vi.fn() };
});
// Send to my phone is its own store (toPhoneStore.ui.test.ts); here only what remoteSync hands it and publishes.
vi.mock("./toPhoneStore", async () => {
  const { signal } = await import("@preact/signals");
  return { toPhoneDigest: signal(null), takeToPhone: vi.fn(), wireToPhone: vi.fn() };
});
// The pad an app puts on the phone is its own store (phonePadStore.ui.test.ts); here only what remoteSync hands it and publishes.
vi.mock("./phonePadStore", async () => {
  const { signal } = await import("@preact/signals");
  return { phonePadDigest: signal(null), takePadFromPhone: vi.fn() };
});
// "From your team" on the phone is its own store too (phoneTeam.ui.test.ts).
vi.mock("./phoneTeam", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneTeamDigest: signal(null), takeTeamFromPhone: vi.fn(async () => {}) };
});
// So is "Your status" on the phone (phoneStatus.ui.test.ts).
vi.mock("./phoneStatus", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneStatusDigest: signal(null), takeStatusFromPhone: vi.fn(async () => {}) };
});
vi.mock("./phoneCheckin", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneCheckinDigest: signal(null), takeCheckinFromPhone: vi.fn(async () => {}) };
});
vi.mock("./phoneChanges", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneChangesDigest: signal(null), takeChangesFromPhone: vi.fn() };
});
vi.mock("./phoneUpdates", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneUpdatesDigest: signal(null), takeUpdatesFromPhone: vi.fn(), wirePhoneUpdates: vi.fn() };
});
vi.mock("./phoneShelf", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneShelfDigest: signal(null), takeShelfFromPhone: vi.fn() };
});
vi.mock("./phoneMates", async () => {
  const { signal } = await import("@preact/signals");
  return { phoneMatesDigest: signal(null), takeMatesFromPhone: vi.fn(async () => {}) };
});
vi.mock("../api/client", () => ({ req: transport.req, HostError: transport.HostError }));
vi.mock("../frame/appCommand", () => ({ appCommand: vi.fn(async () => null) }));
vi.mock("../frame/voice/routeEnv", () => ({ routeEnv: {
  command: vi.fn(async () => null), openRequest: vi.fn(), openRequests: vi.fn(), openApp: vi.fn(),
  dropLegacy: vi.fn(), toast: vi.fn(),
} }));

describe("reactive bridge", () => {
  // Reading the files the first time takes seconds on a busy machine: here, so it doesn't count as the first test's own time.
  beforeAll(async () => { await import("./store"); await import("./remoteSync"); }, 60_000);
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn()); transport.req.mockResolvedValue({}); });
  afterEach(() => { windowFlags.isRuntimeWindow = false; windowFlags.popMode = null; effectDisposers.forEach((dispose) => dispose()); effectDisposers.clear(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
  async function setup() {
    const store = await import("./store");
    store.eventTaps.clear();
    store.focusedId.value = "editor";
    store.layout.value = { mode: 1, items: [view("editor"), view(REMOTE_APP_ID, "remote", "dock")] };
    store.titles.value = {};
    (store.relaySessionId as unknown as { value: string | null }).value = null;
    store.relayFollowHostApps.value = false;
    const { wireRemoteSync } = await import("./remoteSync");
    wireRemoteSync();
    const send = (cmd: ShellRemoteCommand) => {
      const event: MiniEvent = { type: "remote.command", at: Date.now(), ...cmd };
      store.eventTaps.forEach((tap) => tap(event));
    };
    return { store, wireRemoteSync, send };
  }
  it("wires once, debounces updates, retains focus and skips unchanged time ticks", async () => {
    const { store, wireRemoteSync } = await setup();
    wireRemoteSync();
    expect((await import("./status")).wireStatus).toHaveBeenCalledTimes(1);
    expect(store.eventTaps.size).toBe(1);
    store.focusedId.value = "remote";
    store.titles.value = { editor: { title: "Updated" } };
    await vi.advanceTimersByTimeAsync(59);
    expect(transport.req).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.req).toHaveBeenCalledTimes(1);
    const [method, path, body] = transport.req.mock.calls[0];
    expect([method, path]).toEqual(["PUT", "/api/v1/remote/shell-state"]);
    expect(body).toMatchObject({ activeAppId: "editor", focusedItemId: "remote", updatedAt: expect.any(Number) });
    expect(fetch).not.toHaveBeenCalled();
    (await import("./islandActivities")).activityNow.value++;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(1);
  });
  it("serializes writes and sends the latest state after an in-flight request", async () => {
    let finish: (value: unknown) => void = () => {};
    transport.req.mockImplementationOnce(() => new Promise<unknown>((resolve) => { finish = resolve; }));
    const { store } = await setup();
    await vi.advanceTimersByTimeAsync(60);
    store.titles.value = { editor: { title: "Second" } };
    await vi.advanceTimersByTimeAsync(60);
    store.titles.value = { editor: { title: "Latest" } };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(1);
    finish({});
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(2);
    expect(transport.req.mock.calls[1][2]).toMatchObject({ openViews: expect.arrayContaining([expect.objectContaining({ title: "Latest" })]) });
  });
  it.each(["404", "network"])("silently tolerates %s and retries on the next state update", async (failure) => {
    transport.req.mockRejectedValueOnce(new Error(failure === "404" ? "HTTP 404" : "offline"));
    await setup();
    await vi.advanceTimersByTimeAsync(60);
    (await import("./islandActivities")).activityNow.value++;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(2);
  });
  it("retries a failed send with a growing wait and the latest state, and resets after a success", async () => {
    transport.req.mockRejectedValueOnce(new transport.HostError(503)).mockRejectedValueOnce(new transport.HostError(429));
    const { store } = await setup();
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(1);
    store.titles.value = { editor: { title: "Newer" } };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(2);
    expect(transport.req.mock.calls[1][2]).toMatchObject({ openViews: expect.arrayContaining([expect.objectContaining({ title: "Newer" })]) });
    await vi.advanceTimersByTimeAsync(499);
    expect(transport.req).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.req).toHaveBeenCalledTimes(3);
    store.titles.value = { editor: { title: "After" } };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(4);
    transport.req.mockRejectedValueOnce(new transport.HostError(500));
    store.titles.value = { editor: { title: "Again" } };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(250);
    expect(transport.req).toHaveBeenCalledTimes(6);
  });
  it("retries with the state that arrived while the failed send was in flight", async () => {
    let fail: (error: unknown) => void = () => {};
    transport.req.mockImplementationOnce(() => new Promise<unknown>((_, reject) => { fail = reject; }));
    const { store } = await setup();
    await vi.advanceTimersByTimeAsync(60);
    store.titles.value = { editor: { title: "Latest" } };
    await vi.advanceTimersByTimeAsync(60);
    fail(new transport.HostError(503));
    await vi.advanceTimersByTimeAsync(250);
    expect(transport.req).toHaveBeenCalledTimes(2);
    expect(transport.req.mock.calls[1][2]).toMatchObject({ openViews: expect.arrayContaining([expect.objectContaining({ title: "Latest" })]) });
  });
  it("retries a failed idle re-send even though nothing changed", async () => {
    await setup();
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(1);
    transport.req.mockRejectedValueOnce(new transport.HostError(503));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(transport.req).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(250);
    expect(transport.req).toHaveBeenCalledTimes(3);
  });
  it("says nothing more over a view-only connection, which may not send its state, and starts again with another one", async () => {
    const closes: (() => void)[] = [];
    vi.stubGlobal("addEventListener", (type: string, run: () => void) => { if (type === "pagehide") closes.push(run); });
    transport.req.mockRejectedValue(new transport.HostError(403));
    const { store } = await setup(), relay = store.relaySessionId as unknown as { value: string | null };
    relay.value = "view-only";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(1);
    // Neither again by itself, nor with the next change, nor with the idle re-send, nor when the page closes.
    store.titles.value = { editor: { title: "Newer" } };
    await vi.advanceTimersByTimeAsync(65_000);
    for (const close of closes) close();
    expect(closes).toHaveLength(1);
    expect(transport.req).toHaveBeenCalledTimes(1);
    transport.req.mockResolvedValue({});
    relay.value = "may-change";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).toHaveBeenCalledTimes(2);
  });
  it("tries again after a refusal on the computer itself", async () => {
    transport.req.mockRejectedValueOnce(new transport.HostError(403));
    await setup();
    await vi.advanceTimersByTimeAsync(60 + 250);
    expect(transport.req).toHaveBeenCalledTimes(2);
  });
  it.each([404, 405])("does not retry an older host that answers %i", async (status) => {
    transport.req.mockRejectedValueOnce(new transport.HostError(status));
    await setup();
    await vi.advanceTimersByTimeAsync(60);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(transport.req).toHaveBeenCalledTimes(1);
  });
  it("focuses existing views and opens only as requested", async () => {
    const { store, send } = await setup();
    send({ op: "focus_app", appId: "editor", openIfClosed: false });
    expect(store.focusView).toHaveBeenCalledWith("editor");
    send({ op: "focus_app", appId: "closed", openIfClosed: false });
    expect(store.openView).not.toHaveBeenCalled();
    send({ op: "focus_app", appId: "editor", slot: "dock", params: { x: 1 } });
    expect(store.openView).toHaveBeenLastCalledWith({ appId: "editor", slot: "dock", params: { x: 1 } });
    send({ op: "focus_app", appId: "editor", viewId: "second" });
    expect(store.openView).toHaveBeenLastCalledWith({ appId: "editor", viewId: "second" });
    send({ op: "open_view", appId: "files", viewId: "list", params: null });
    expect(store.openView).toHaveBeenLastCalledWith({ appId: "files", viewId: "list", params: null });
  });
  it("hands a capture from the phone (focus_app core/sayland) to Say it, land it on the desktop only, opening nothing, and publishes its digest", async () => {
    const { store, send } = await setup();
    const say = await import("./saylandStore");
    expect(say.wireSayLand).toHaveBeenCalledTimes(1);
    const params = { sayland: 1, kind: "capture", id: "sl_1", line: "Buy milk", room: null, roomName: "", to: "notes", at: 1 };
    send({ op: "focus_app", appId: "core", viewId: "sayland", params, openIfClosed: false });
    expect(say.takeFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.focusView).not.toHaveBeenCalled();
    // A digest rides in the status items of the desktop's state.
    (say.sayDigest as unknown as { value: unknown }).value = { v: 1, rooms: [], current: null, results: [] };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.sayland", sayland: { v: 1 } }] });
    // A Mini Relay shell never takes one and never publishes one.
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    store.relayFollowHostApps.value = true;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    send({ op: "focus_app", appId: "core", viewId: "sayland", params, openIfClosed: false });
    send({ op: "focus_app", appId: "core", viewId: "sayland", params, targetRelaySession: "mrs_1" });
    expect(say.takeFromPhone).toHaveBeenCalledTimes(1);
    expect(store.openView).not.toHaveBeenCalled();
    (say.sayDigest as unknown as { value: unknown }).value = null;
  });
  it("hands Send to my phone's messages (focus_app core/tophone) to its store on the desktop only, with the host's word on who sent them, opening nothing", async () => {
    const { store, send } = await setup();
    const phone = await import("./toPhoneStore");
    expect(phone.wireToPhone).toHaveBeenCalledTimes(1);
    const params = { tophone: 1, kind: "takeback", id: "tp_1" };
    send({ op: "focus_app", appId: "core", viewId: "tophone", params, openIfClosed: false });
    expect(phone.takeToPhone).toHaveBeenLastCalledWith(params, false);
    send({ op: "focus_app", appId: "core", viewId: "tophone", params, openIfClosed: false, via: "paired" });
    expect(phone.takeToPhone).toHaveBeenLastCalledWith(params, true);
    // A word the host never says reads as this computer; the host's own word is nothing anyone sent.
    send({ op: "focus_app", appId: "core", viewId: "tophone", params, openIfClosed: false, via: "host" });
    expect(phone.takeToPhone).toHaveBeenCalledTimes(2);
    (phone.toPhoneDigest as unknown as { value: unknown }).value = { v: 1, items: [], done: [{ id: "tp_1", phone: "iPhone", at: 1 }] };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.tophone", tophone: { v: 1 } }] });
    // A Mini Relay shell never takes one and never publishes one.
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    store.relayFollowHostApps.value = true;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    send({ op: "focus_app", appId: "core", viewId: "tophone", params, openIfClosed: false });
    send({ op: "focus_app", appId: "core", viewId: "tophone", params, targetRelaySession: "mrs_1" });
    expect(phone.takeToPhone).toHaveBeenCalledTimes(2);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.focusView).not.toHaveBeenCalled();
    (phone.toPhoneDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a move or click from the phone (focus_app core/remotehand) to the remote hand on the desktop only, opening nothing, and publishes its state", async () => {
    const { store, send } = await setup();
    const hand = await import("./remoteHandStore");
    expect(hand.wireRemoteHand).toHaveBeenCalledTimes(1);
    const params = { hand: 1, kind: "click", pad: "p1", seq: 2, x: 0.5, y: 0.5, phone: "Your phone" };
    // Only the host's word that a paired phone sent it moves the cursor: the Remote pane on this Mac, or anything else
    // that can post the same command, carries no such word and is ignored.
    send({ op: "focus_app", appId: "core", viewId: "remotehand", params, openIfClosed: false });
    send({ op: "focus_app", appId: "core", viewId: "remotehand", params, openIfClosed: false, via: "phone" } as unknown as ShellRemoteCommand);
    expect(hand.takeHandFromPhone).not.toHaveBeenCalled();
    expect(hand.endHand).not.toHaveBeenCalled();
    send({ op: "focus_app", appId: "core", viewId: "remotehand", params, openIfClosed: false, via: "paired" });
    expect(hand.takeHandFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.focusView).not.toHaveBeenCalled();
    // The host saying the pairing ended takes the cursor away and is never read as a move.
    send({ op: "focus_app", appId: "core", viewId: "remotehand", openIfClosed: false, via: "host" });
    expect(hand.endHand).toHaveBeenCalledTimes(1);
    expect(hand.takeHandFromPhone).toHaveBeenCalledTimes(1);
    expect(store.openView).not.toHaveBeenCalled();
    (hand.handDigest as unknown as { value: unknown }).value = { v: 1, last: { pad: "p1", seq: 2, state: "refused", say: "“Allow once” needs your hand on your computer." } };
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.remotehand", remotehand: { v: 1, last: { state: "refused" } } }] });
    // A Mini Relay shell never takes one and never publishes one.
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    store.relayFollowHostApps.value = true;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    send({ op: "focus_app", appId: "core", viewId: "remotehand", params, openIfClosed: false, via: "paired" });
    send({ op: "focus_app", appId: "core", viewId: "remotehand", params, targetRelaySession: "mrs_1", via: "paired" });
    send({ op: "focus_app", appId: "core", viewId: "remotehand", openIfClosed: false, via: "host" });
    expect(hand.takeHandFromPhone).toHaveBeenCalledTimes(1);
    expect(hand.endHand).toHaveBeenCalledTimes(1);
    expect(store.openView).not.toHaveBeenCalled();
    (hand.handDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a Stop or Steer from the phone's run card (focus_app core/runcard) to the run cards on the desktop only, opening nothing, and publishes them", async () => {
    const { store, send } = await setup();
    const cards = await import("./runCardStore");
    expect(cards.wireRunCard).toHaveBeenCalledTimes(1);
    const params = { runcard: 1, kind: "steer", run: "run_14", chip: "wrap", cmd: "c1" };
    // Only the host's word that a paired phone sent it counts; the Remote pane on this Mac carries no such word.
    send({ op: "focus_app", appId: "core", viewId: "runcard", params, openIfClosed: false });
    send({ op: "focus_app", appId: "core", viewId: "runcard", params, openIfClosed: false, via: "host" });
    expect(cards.takeRunCardFromPhone).not.toHaveBeenCalled();
    send({ op: "focus_app", appId: "core", viewId: "runcard", params, openIfClosed: false, via: "paired" });
    expect(cards.takeRunCardFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.focusView).not.toHaveBeenCalled();
    const digest = { v: 1, runs: [{ id: "run_14", title: "Fix the rail", where: "Notes pane", steps: [], current: -1, done: 0, total: 0, state: "running", steer: true }], last: null };
    (cards.runCardDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.runcard", runcard: digest }] });
    // A Mini Relay shell never takes one and never publishes one.
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    store.relayFollowHostApps.value = true;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    send({ op: "focus_app", appId: "core", viewId: "runcard", params, openIfClosed: false, via: "paired" });
    send({ op: "focus_app", appId: "core", viewId: "runcard", params, targetRelaySession: "mrs_1", via: "paired" });
    expect(cards.takeRunCardFromPhone).toHaveBeenCalledTimes(1);
    expect(store.openView).not.toHaveBeenCalled();
    (cards.runCardDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a press on an app's pad (focus_app core/phonepad) over only from a paired phone, opening nothing, and publishes the pad", async () => {
    const { store, send } = await setup();
    const pads = await import("./phonePadStore");
    const params = { phonepad: 1, pad: "p-1", press: "next", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "phonepad", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(pads.takePadFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(pads.takePadFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.focusView).not.toHaveBeenCalled();
    const digest = { v: 1, id: "p-1", app: "Canvas", pad: { title: "Launch", next: true } };
    (pads.phonePadDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.phonepad", phonepad: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (pads.phonePadDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a check-in from the phone (focus_app core/checkin) over only from a paired phone, opening nothing, and publishes it", async () => {
    const { store, send } = await setup();
    const status = await import("./phoneCheckin");
    const params = { checkin: 1, place: "p-1", press: "draft", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "checkin", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(status.takeCheckinFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(status.takeCheckinFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    const digest = { v: 1, place: "p-1", where: "Design", draft: null, last: null };
    (status.phoneCheckinDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.checkin", checkin: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (status.phoneCheckinDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a thing teammates changed (focus_app core/changes) over only from a paired phone, and publishes the list", async () => {
    const { store, send } = await setup();
    const changes = await import("./phoneChanges");
    const params = { changes: 1, place: "p-1", press: "open", id: "p-2", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "changes", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(changes.takeChangesFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(changes.takeChangesFromPhone).toHaveBeenCalledWith(params);
    const digest = { v: 1, place: "p-1", where: "Design", items: [], more: 0, head: 3, last: null };
    (changes.phoneChangesDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.changes", changes: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (changes.phoneChangesDigest as unknown as { value: unknown }).value = null;
  });
  it("hands what a phone says of page updates (focus_app core/pageupdates) over only from a paired phone, and publishes the list", async () => {
    const { store, send } = await setup();
    const updates = await import("./phoneUpdates");
    const params = { updates: 1, kind: "seen", place: "p1", marks: [{ id: "w_1", upTo: 5 }] };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "pageupdates", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(updates.takeUpdatesFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(updates.takeUpdatesFromPhone).toHaveBeenCalledWith(params);
    const digest = { v: 1, place: "p1", items: [], more: 0, last: null };
    (updates.phoneUpdatesDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.pageupdates", updates: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (updates.phoneUpdatesDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a thing on the team's shelf (focus_app core/shelf) over only from a paired phone, and publishes the shelf", async () => {
    const { store, send } = await setup();
    const shelf = await import("./phoneShelf");
    const params = { shelf: 1, place: "p-1", id: "p-2", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "shelf", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(shelf.takeShelfFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(shelf.takeShelfFromPhone).toHaveBeenCalledWith(params);
    const digest = { v: 1, place: "p-1", where: "Design", items: [], last: null };
    (shelf.phoneShelfDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.shelf", shelf: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (shelf.phoneShelfDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a message to a teammate (focus_app core/mates) over only from a paired phone, opening nothing, and publishes it", async () => {
    const { store, send } = await setup();
    const status = await import("./phoneMates");
    const params = { mates: 1, place: "p-1", press: "look", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "mates", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(status.takeMatesFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(status.takeMatesFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    const digest = { v: 1, place: "p-1", where: "Design", people: [], read: "some", last: null };
    (status.phoneMatesDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.mates", mates: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (status.phoneMatesDigest as unknown as { value: unknown }).value = null;
  });
  it("hands what the person says of themselves (focus_app core/mystatus) over only from a paired phone, opening nothing, and publishes it", async () => {
    const { store, send } = await setup();
    const status = await import("./phoneStatus");
    const params = { mystatus: 1, place: "p-1", press: "clear", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "mystatus", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(status.takeStatusFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(status.takeStatusFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    const digest = { v: 1, place: "p-1", words: "Out today", ready: [], who: "", last: null };
    (status.phoneStatusDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.mystatus", mystatus: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (status.phoneStatusDigest as unknown as { value: unknown }).value = null;
  });
  it("hands an answer to a teammate (focus_app core/team) over only from a paired phone, opening nothing, and publishes what waits", async () => {
    const { store, send } = await setup();
    const team = await import("./phoneTeam");
    const params = { team: 1, item: "t-1", press: "reply", cmd: "c1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "team", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(team.takeTeamFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(team.takeTeamFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.focusView).not.toHaveBeenCalled();
    const digest = { v: 1, items: [], count: 1, locked: true, last: null };
    (team.phoneTeamDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.team", team: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (team.phoneTeamDigest as unknown as { value: unknown }).value = null;
  });
  it("hands a look, a tick or an open (focus_app core/today) over only from a paired phone, opening nothing itself, and publishes the day", async () => {
    const { store, send } = await setup();
    const today = await import("./phoneTodayStore");
    const params = { today: 1, kind: "tick", id: "a1" };
    const cmd = { op: "focus_app" as const, appId: "core", viewId: "today", params, openIfClosed: false };
    send(cmd);
    send({ ...cmd, via: "host" });
    send({ ...cmd, via: "paired", targetRelaySession: "mrs_1" });
    expect(today.takeTodayFromPhone).not.toHaveBeenCalled();
    send({ ...cmd, via: "paired" });
    expect(today.takeTodayFromPhone).toHaveBeenCalledWith(params);
    expect(store.openView).not.toHaveBeenCalled();
    const digest = { v: 1, day: "2026-12-24", events: [], more: 0, due: [], dueMore: 0, silent: [] };
    (today.phoneTodayDigest as unknown as { value: unknown }).value = digest;
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [{ appId: "core.today", today: digest }] });
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ statusItems: [] });
    (today.phoneTodayDigest as unknown as { value: unknown }).value = null;
  });
  it("isolates host and Mini Relay view commands unless Follow App Opens is enabled", async () => {
    const { store, send } = await setup();
    // Host shell ignores commands targeted at a Relay session.
    send({ op: "focus_app", appId: "terminal", targetRelaySession: "mrs_1" });
    send({ op: "open_view", appId: "terminal", targetRelaySession: "mrs_1" });
    expect(store.openView).not.toHaveBeenCalled();

    // Switch this shell into Mini Relay session mrs_1 (followHostApps defaults to false).
    (store.relaySessionId as unknown as { value: string | null }).value = "mrs_1";
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ followHostApps: false });

    // Host-targeted commands are ignored by Relay when followHostApps is false.
    send({ op: "focus_app", appId: "terminal" });
    send({ op: "open_view", appId: "files" });
    send({ op: "focus_app", appId: "terminal", targetRelaySession: "mrs_other" });
    expect(store.openView).not.toHaveBeenCalled();

    // Commands targeted at mrs_1 execute in mrs_1.
    send({ op: "focus_app", appId: "terminal", targetRelaySession: "mrs_1" });
    expect(store.openView).toHaveBeenLastCalledWith({ appId: "terminal", viewId: undefined, slot: undefined, params: undefined });

    // Enabling Follow App Opens via set_relay_follow syncs to the host's active app and allows host focus_app.
    send({ op: "set_relay_follow", relaySession: "mrs_1", enabled: true, activeAppId: "notes" });
    expect(store.setRelayFollowHostApps).toHaveBeenCalledWith("mrs_1", true);
    expect(store.openView).toHaveBeenLastCalledWith({ appId: "notes" });
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req.mock.calls.at(-1)?.[2]).toMatchObject({ followHostApps: true });

    send({ op: "focus_app", appId: "calendar" });
    expect(store.openView).toHaveBeenLastCalledWith({ appId: "calendar", viewId: undefined, slot: undefined, params: undefined });
  });
  it("routes live activity actions, opens and dismissals through the Island environment", async () => {
    const { send } = await setup();
    const { activityState } = await import("./islandActivities");
    activityState.value = applyActivityEvent(emptyActivities(), "editor", { v: 1, op: "start", id: "job",
      activity: { id: "job", title: "Working", kind: "generic", priority: "normal", actions: [{ id: "stop", label: "Stop" }] } }, 1);
    const { routeEnv } = await import("../frame/voice/routeEnv");
    send({ op: "activity_action", key: "editor/job", action: "invented" });
    expect(routeEnv.command).not.toHaveBeenCalled();
    send({ op: "activity_action", key: "editor/job", action: "stop" });
    expect(routeEnv.command).toHaveBeenLastCalledWith("editor", "activity.action", { id: "job", action: "stop" }, { open: true, sayIfUnheard: true });
    send({ op: "activity_open", key: "editor/job" });
    expect(routeEnv.command).toHaveBeenLastCalledWith("editor", "activity.open", { id: "job" }, { open: true });
    send({ op: "activity_dismiss", key: "editor/job" });
    expect(routeEnv.command).toHaveBeenLastCalledWith("editor", "activity.dismissed", { id: "job" }, { open: false });
  });
  it("routes status presses and the Presenting switch", async () => {
    const { send } = await setup();
    const { appCommand } = await import("../frame/appCommand");
    send({ op: "status_act", appId: "editor" });
    expect(appCommand).toHaveBeenLastCalledWith("editor", "status.click", {});
    send({ op: "status_act", appId: "editor", menuId: "stop" });
    expect(appCommand).toHaveBeenLastCalledWith("editor", "status.menu", { id: "stop" });
    send({ op: "set_presenting", presenting: true });
    expect((await import("./audience")).setPresenting).toHaveBeenCalledWith(true);
  });
  it.each(["pop-out", "runtime"] as const)("does not wire a %s window", async (mode) => {
    const store = await import("./store");
    store.eventTaps.clear();
    windowFlags.isRuntimeWindow = mode === "runtime";
    windowFlags.popMode = mode === "pop-out" ? { appId: "editor", viewId: "main" } : null;
    const { wireRemoteSync } = await import("./remoteSync");
    wireRemoteSync();
    await vi.advanceTimersByTimeAsync(60);
    expect(transport.req).not.toHaveBeenCalled();
    expect(store.eventTaps.size).toBe(0);
    expect((await import("./status")).wireStatus).not.toHaveBeenCalled();
  });

});
