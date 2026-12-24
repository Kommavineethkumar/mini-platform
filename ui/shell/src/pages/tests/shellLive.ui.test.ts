// @vitest-environment happy-dom
// The shell keeps itself live and fits every platform: motion chosen on another device shows in Settings › General
// (PL-20), schedule / background / restore events reach the pages that show them (PL-19), shortcuts are written the
// platform's way, and the frame CSS knows about safe areas, fingers and the macOS-only traffic lights.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { formatShortcut, isApplePlatform } from "@mini/kit";
import type { Context, ContextsTree, InstalledApp, Layout } from "@mini/types";
import { api } from "../../api/client";
import * as client from "../../api/client";
import * as events from "../../state/events";
import * as shell from "../../state/store";
import { mountedFrames, parked, startFrameLifecycle } from "../../state/frames";
import { toLayout } from "../../state/layout";
import { openApp } from "../../state/launcher";
import { AppFrame, frameSrc } from "../../frame/AppFrame";
import { frameById } from "../../frame/bridge";
import { parseAppMessage } from "../../state/bridgeMsg";
import { answerLaunch } from "../../../../../apps/portal/src/answerLaunch";
import { activityTick, catalogVersion, handleEvent, mcpTick, modelsTick, motionPref, rulesTick, runningTick, scheduleTick, vaultTick } from "../../state/store";
import { Appearance } from "../settings/Appearance";
import { SHORTCUTS, ShortcutsSheet, findShortcuts } from "../../frame/Overlays";
import { shortcutLabel } from "../../frame/TopbarActions";
import { labA11yPreview } from "../../state/labSignals";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
beforeEach(() => {
  labA11yPreview.value = false; // the plain rows are what shows with the previewing lab (on by default) turned off
  root = document.createElement("div"); document.body.appendChild(root);
  // Sections of General this file does not look at still ask the host for things: answer with nothing.
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const ev = (type: string, extra: Record<string, unknown> = {}) => ({ type, at: Date.now(), ...extra }) as never;

describe("motion follows the profile (PL-20)", () => {
  it("a choice saved elsewhere arrives with settings.changed and Settings › Appearance shows it without a reload", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    const selected = () => root.querySelector('[role="radiogroup"][aria-label="Motion"] [aria-checked="true"]')?.textContent;
    expect(selected()).toBe("System"); // nothing chosen yet: Motion follows the system (D-05)
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "general.motion": "reduced" });
    handleEvent(ev("settings.changed"));
    await settle(250); // the store debounces settings reads
    expect(motionPref.value).toBe("reduced");
    expect(document.documentElement.getAttribute("data-motion")).toBe("reduced");
    expect(selected()).toBe("Reduced");
  });
});

describe("host events the shell used to drop (PL-19)", () => {
  it("schedule and background events bump the ticks their pages reload on", () => {
    const s0 = scheduleTick.value, r0 = runningTick.value;
    handleEvent(ev("schedule.fired", { id: "r1", status: "ok", at: 1 }));
    handleEvent(ev("schedule.paused", { id: "r1", reason: "failures", failures: 3 }));
    handleEvent(ev("running.changed", { appId: "dev.mini.recipes" }));
    handleEvent(ev("service.exited", { appId: "dev.mini.recipes", id: "svc", code: 0, signal: null, expected: true }));
    expect([scheduleTick.value - s0, runningTick.value - r0]).toEqual([2, 2]);
  });
  it.each(["data.restored", "events.lagged"])("%s refreshes the window and tells every live page to reload", async (type) => {
    const fetchApps = stubAppLists(() => []);
    const spies = [vi.spyOn(api, "requests").mockResolvedValue([]), vi.spyOn(api, "contexts").mockResolvedValue(workspaceTree(personal)), vi.spyOn(api, "sessions").mockResolvedValue([]), vi.spyOn(api, "coreSettings").mockResolvedValue({})];
    const ticks = [modelsTick, rulesTick, mcpTick, vaultTick, activityTick, catalogVersion, scheduleTick, runningTick];
    const before = ticks.map((t) => t.value);
    handleEvent(ev(type));
    await settle(60);
    for (const s of spies) expect(s).toHaveBeenCalled();
    expect(fetchApps).toHaveBeenCalledExactlyOnceWith(new URLSearchParams({ workspace: personal.workspace }));
    expect(ticks.map((t, i) => t.value - before[i]!)).toEqual(ticks.map(() => 1));
  });
});

const personal = { workspace: "local:personal" };
const project = { workspace: "acct/team", account: "acct", org: "org", project: "p1" };
const workspaceTree = (active: Context): ContextsTree => ({
  active,
  local: [{ id: personal.workspace, name: "Personal" }],
  accounts: [{ id: "acct", portalUrl: "https://portal.example", user: { id: "user", email: "user@example.com", name: "User" }, orgs: [{
    id: "org", name: "Org", role: "editor", workspaces: [{
      id: project.workspace, name: "Team", role: "editor", projects: [{ id: project.project, name: "Project One", role: "editor" }],
    }],
  }] }],
});

function installed(id: string): InstalledApp {
  return {
    id, version: "1.0.0", scope: { kind: "user" }, sha256: "a".repeat(64), installedAt: 1,
    enabled: true, required: false, source: "local", dir: "",
    manifest: {
      schema: "mini.app/v1", id, version: "1.0.0", name: id, publisher: { id: "test", name: "Test" },
      entry: { ui: "ui/index.html" }, actions: [], capabilities: [], views: [{ id: "main", title: id, slots: ["pane"] }],
    },
  };
}
function stubAppLists(list: (query: URLSearchParams) => InstalledApp[] | Promise<InstalledApp[]>) {
  const read = vi.fn(list);
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, "http://localhost");
    const query = new URLSearchParams(url.searchParams);
    // The shell's app list is always slim rows: `read` sees only the context part of the query.
    const slim = query.get("view") === "slim";
    query.delete("view");
    if (url.pathname === "/api/v1/apps" && !slim) return { ok: false, status: 400, statusText: "Bad Request", text: async () => "{}" };
    const payload = url.pathname === "/api/v1/apps" ? await read(query) : {};
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(payload) };
  });
  return read;
}

describe("workspace identity", () => {
  const app = installed("dev.test.shared");
  const home = { id: "home", appId: "core", viewId: "settings", slot: "pane" } as const;
  const homeLayout: Layout = { mode: "1", panes: [home], dock: null };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "requests").mockResolvedValue([]);
    vi.spyOn(api, "sessions").mockResolvedValue([]);
    vi.spyOn(api, "saveLayout").mockResolvedValue({});
  });
  afterEach(() => {
    act(() => render(null, root));
    shell.flushSave();
    shell.contexts.value = null;
    shell.apps.value = [];
    shell.layout.value = { mode: 1, items: [] };
    parked.value = [];
    vi.useRealTimers();
  });

  it("parks by canonical context and install generation and keeps every token and collab scope bound", async () => {
    let current = app;
    stubAppLists(() => [current]);
    const contextRead = vi.spyOn(api, "contexts").mockResolvedValue(workspaceTree({ workspace: project.workspace, project: project.project }));
    vi.spyOn(api, "layout").mockResolvedValue(homeLayout);
    vi.spyOn(api, "settings").mockResolvedValue({});
    vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const post = vi.fn();
    const frameWindows = new WeakMap<HTMLIFrameElement, Window>();
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockImplementation(function (this: HTMLIFrameElement) {
      let win = frameWindows.get(this);
      if (!win) {
        const created: Window = Object.create(null, { postMessage: { value: (...args: unknown[]) => post(this.dataset.item, ...args) } });
        frameWindows.set(this, created);
        win = created;
      }
      return win;
    });
    let tokenCount = 0;
    const mint = vi.spyOn(api, "appToken").mockImplementation(async (_id, view) => {
      const requestNo = ++tokenCount;
      return { token: `token-${requestNo}`, context: view?.context, expiresAt: requestNo === 1 ? Date.now() + 3_660_000 : undefined };
    });
    const openAs = vi.spyOn(api, "openViewAs").mockResolvedValue(undefined);
    const Frames = () => h(Fragment, {}, [...mountedFrames.value.values()].map(({ item, kind }) => {
      const appNow = shell.appById.value.get(item.appId);
      return appNow && h(AppFrame, { key: item.id, app: appNow, item, layered: true, hidden: kind === "parked" });
    }));
    const iframe = (id: string) => root.querySelector(`iframe[data-item="${id}"]`);
    const focusedFrameId = () => {
      const id = shell.focusedId.value;
      if (!id) throw new Error("Expected a focused frame");
      return id;
    };
    const hello = async (id: string, doc: string) => { await act(async () => { await frameById(id)?.handler({ type: "hello", doc }); }); };

    startFrameLifecycle();
    await shell.refreshContexts();
    openApp(app);
    const firstId = focusedFrameId();
    await act(async () => render(h(Frames, {}), root));
    const firstFrame = iframe(firstId);
    await hello(firstId, "original");

    contextRead.mockResolvedValue(workspaceTree(personal));
    await act(async () => { await shell.refreshContexts(); openApp(app); });
    const secondId = focusedFrameId();
    expect(secondId).not.toBe(firstId);
    expect(iframe(firstId)).toBe(firstFrame);
    await hello(secondId, "personal");
    expect(firstFrame?.getAttribute("src")).toContain(`/${app.version}~${app.sha256}/ui/index.html`);
    expect(mint).toHaveBeenCalledWith(app.id, expect.objectContaining({ instance: firstId, context: project }));
    expect(post).toHaveBeenCalledWith(firstId, expect.objectContaining({
      type: "init", token: "token-1", context: project,
      collab: expect.objectContaining({ kind: "project", projectId: project.project }),
    }), "*");
    expect(post).toHaveBeenCalledWith(secondId, expect.objectContaining({
      type: "init", token: "token-2", context: personal,
      collab: expect.objectContaining({ kind: "personal", workspaceId: personal.workspace }),
    }), "*");
    expect(post).not.toHaveBeenCalledWith(firstId, expect.objectContaining({ type: "context", context: personal }), "*");
    await frameById(firstId)?.handler({ type: "collab.scope.get", id: "scope" });
    expect(post).toHaveBeenCalledWith(firstId, expect.objectContaining({
      type: "collab.scope", re: "scope", scope: expect.objectContaining({ projectId: project.project }),
    }), "*");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(mint).toHaveBeenLastCalledWith(app.id, expect.objectContaining({ instance: firstId, context: project }));
    await hello(firstId, "reload");
    expect(post).toHaveBeenCalledWith(firstId, expect.objectContaining({ type: "init", token: "token-3", context: project }), "*");
    await frameById(firstId)?.handler({ type: "openView", app: "dev.test.other", view: "main" });
    expect(openAs).toHaveBeenCalledWith("token-3", expect.objectContaining({ appId: "dev.test.other" }));

    // A resumed project frame can request the exact confirmed answer without a context switch.
    openAs.mockClear();
    const answerSnapshot = `snap_${"f".repeat(64)}`;
    const params = { section: "shared", account: project.account, org: project.org, workspace: project.workspace, project: project.project, answerSnapshot };
    const source = firstFrame instanceof HTMLIFrameElement ? firstFrame.contentWindow : null;
    if (!source) throw new Error("Expected original project frame");
    const packet = parseAppMessage({
      source, origin: "http://localhost",
      data: { mini: 1, type: "openView", app: "dev.mini.portal", view: "main", slot: "pane", newInstance: true, params },
    }, source, "http://localhost");
    if (!packet) throw new Error("Portal answer launch was not accepted by the frame bridge");
    await frameById(firstId)?.handler(packet);
    expect(openAs).toHaveBeenCalledExactlyOnceWith("token-3", {
      appId: "dev.mini.portal", viewId: "main", slot: "pane", newInstance: true, instance: undefined, params,
    });
    const forwarded = openAs.mock.calls[0]?.[1];
    expect(answerLaunch(forwarded?.params, project)).toEqual({ id: answerSnapshot, org: project.org });
    expect(answerLaunch(forwarded?.params, personal)).toBeUndefined();
    expect(shell.contexts.value?.active).toEqual(personal);

    contextRead.mockResolvedValue(workspaceTree(project));
    await act(async () => { await shell.refreshContexts(); openApp(app); });
    expect(shell.focusedId.value).toBe(firstId);
    expect(iframe(firstId)).toBe(firstFrame);
    expect(mint).toHaveBeenCalledTimes(3);

    current = { ...app, sha256: "b".repeat(64), installedAt: 2 };
    await act(async () => {
      shell.openView({ appId: "core", viewId: "settings" });
      await shell.refreshApps();
      openApp(app);
    });
    expect(shell.focusedId.value).not.toBe(firstId);
    expect(iframe(focusedFrameId())?.getAttribute("src")).toContain(`/${current.version}~${current.sha256}/ui/index.html`);
    for (const legacy of [{ ...app, source: "dev" }, { ...app, sha256: "" }]) {
      expect(frameSrc(legacy, "main", "instance")).toContain(`/${app.version}/ui/index.html`);
    }

    const reusedId = focusedFrameId();
    const priorFrame = iframe(reusedId);
    vi.mocked(api.layout).mockResolvedValue(toLayout(shell.layout.value));
    contextRead.mockResolvedValue(workspaceTree(personal));
    await act(async () => { await shell.refreshContexts(); });
    expect(shell.focusedId.value).toBe(reusedId);
    expect(iframe(reusedId)).not.toBe(priorFrame);
    expect(mint).toHaveBeenLastCalledWith(app.id, expect.objectContaining({ instance: reusedId, context: personal }));
  });

  it("reconnect reads the host context before apps and discards stale app lists without saving a pruned old layout", async () => {
    vi.spyOn(client, "bootstrap").mockResolvedValue({ hostUrl: "http://localhost", token: "shell" });
    vi.spyOn(api, "status").mockResolvedValue({ version: "1", role: "desktop", profile: "default", uptimeMs: 0, portals: [] });
    const contextRead = vi.spyOn(api, "contexts").mockResolvedValue(workspaceTree(personal));
    const eventClient = vi.spyOn(events, "createEventClient").mockReturnValue({ close() {}, retryNow() {} });
    const nextApp = installed("dev.test.project");
    const pane = { ...home, id: "previous-pane", appId: app.id, viewId: "main" };
    const nextPane = { ...pane, id: "next-pane", appId: nextApp.id };
    vi.spyOn(api, "layout").mockImplementation(async (ws) => ({ ...homeLayout, panes: [ws === personal.workspace ? pane : nextPane] }));
    let hostActive: Context = personal;
    const list = stubAppLists((query) => (query.get("workspace") ?? hostActive.workspace) === personal.workspace ? [app] : [nextApp]);
    await shell.init();
    const onStatus = eventClient.mock.calls[0]?.[0].onStatus;
    expect(onStatus).toBeTypeOf("function");
    expect(shell.layout.value.items).toMatchObject([pane]);

    let finishApps = (_apps: InstalledApp[]) => {};
    list.mockImplementationOnce(() => new Promise((resolve) => { finishApps = resolve; }));
    const stale = shell.refreshApps();
    await vi.advanceTimersByTimeAsync(0);
    let finishContext = (_tree: ContextsTree) => {};
    contextRead.mockImplementationOnce(() => new Promise((resolve) => { finishContext = resolve; }));
    hostActive = project;
    onStatus?.(true, true);
    expect(list).toHaveBeenCalledTimes(2);
    finishApps([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(shell.layout.value.items).toMatchObject([pane]);
    finishContext(workspaceTree(project));
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenLastCalledWith(new URLSearchParams(project));
    expect(shell.layout.value.items).toMatchObject([nextPane]);
    await stale;
    await vi.advanceTimersByTimeAsync(700);
    expect(shell.layout.value.items).toMatchObject([nextPane]);
    expect(shell.apps.value).toEqual([nextApp]);
    expect(api.saveLayout).not.toHaveBeenCalled();

    // Reading workspace metadata must leave a same-context app refresh eligible to commit.
    contextRead.mockResolvedValue(workspaceTree(project));
    list.mockImplementationOnce(() => new Promise((resolve) => { finishApps = resolve; }));
    const sameContextRefresh = shell.refreshApps();
    await shell.refreshContexts();
    const updated = { ...nextApp, installedAt: 2 };
    finishApps([updated]);
    await sameContextRefresh;
    expect(shell.apps.value).toEqual([updated]);

    // A reconnect in the same workspace must still pick up an uninstall and persist the resulting layout.
    list.mockResolvedValueOnce([]);
    onStatus?.(true, true);
    await vi.advanceTimersByTimeAsync(700);
    expect(shell.layout.value.items).toEqual([]);
    expect(api.saveLayout).toHaveBeenCalledExactlyOnceWith(project.workspace, expect.objectContaining({ panes: [] }));
  });
});

describe("shortcuts are written the platform's way", () => {
  it("the shortcuts sheet and top-bar tooltips use the kit's formatter", async () => {
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    const text = document.body.textContent ?? "";
    expect(text).toContain(formatShortcut("Mod+K"));
    expect(text).toContain(formatShortcut("Mod+Shift+A"));
    if (!isApplePlatform()) expect(text).not.toContain("⌘");
    expect(shortcutLabel("Mod+Shift+N")).toBe(formatShortcut("Mod+Shift+N"));
  });

  it("finds a binding by name and says so when nothing matches", async () => {
    expect(findShortcuts("").length).toBe(SHORTCUTS.length);
    expect(findShortcuts("PANE").map(([g]) => g)).toEqual(["Layout", "Arrange"]);
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Find a binding"]')!;
    expect(input).toBeTruthy();
    await act(() => { input.value = "sidebar"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const grid = document.querySelector(".sc-grid")?.textContent ?? "";
    expect(grid).toContain("Toggle sidebar");
    expect(grid).not.toContain("Command palette");
    await act(() => { input.value = "zzz"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("No binding matches");
  });
});

describe("frame CSS for every platform", () => {
  const styles = readFileSync("src/styles.css", "utf8");
  const sidebar = readFileSync("src/sidebar.css", "utf8");
  const launcher = readFileSync("src/frame/launcher.css", "utf8");
  it("leaves room for traffic lights only on macOS", () => {
    expect(styles).toContain(".shell.traffic.rail .topband, .shell.traffic.nosb .topband { padding-left: 80px; }");
    expect(styles).not.toContain(".shell.desktop.rail .topband");
  });
  it("keeps the band, panes and drawer clear of safe areas and gives fingers bigger targets", () => {
    expect(styles).toMatch(/\.main \{ top: calc\(var\(--band-h\) \+ var\(--safe-top\)\)/);
    expect(styles).toMatch(/@media \(max-width: 720px\)[\s\S]*\.tb-layouts \{ display: none; \}/);
    // Finger-sized rows come from the kit's density tokens (32 px under a mouse, --row's 40 under a finger), not a media query.
    expect(sidebar).toMatch(/\.sb-item \{[^}]*min-height: max\(36px, var\(--row, 28px\)\)/);
    for (const sel of [".sb-loose", ".search-pill"]) expect(sidebar).toMatch(new RegExp(`\\${sel} \\{[^}]*min-height: max\\(36px, var\\(--row, 28px\\)\\)`));
    // the loose-tabs label is a button: it takes the row's height, not its text's (15px at Text size Small)
    expect(sidebar).toMatch(/\.sb-loose button\.t \{[^}]*align-self: stretch/);
    expect(sidebar).not.toMatch(/@media \(pointer: coarse\)/);
    expect(sidebar).toMatch(/\.sidebar\.sheet \{ padding: 0; left: calc\(8px \+ var\(--safe-left\)\)/);
    expect(launcher).toMatch(/@media \(max-width: 720px\)[\s\S]*\.lc-panel \{[^}]*calc\(100 \* var\(--dvh\) - var\(--lc-top\) - 8px - var\(--bottom-inset\)\)/);
  });
});
