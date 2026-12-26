// @vitest-environment happy-dom
// The macOS `<App>` menu lists the focused app's actions. It reads them from the slim app rows the shell already holds
// (id, title, `input.required`), so the desktop frame never downloads `GET /actions` (every action's whole input and
// output schema) for it: not at startup, not on a quiet window, not when the catalog changes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import type { ShellApp } from "../api/client";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

const slimApp = (id: string, name: string, enabled: boolean, actions: { id: string; title: string; required?: string[] }[]) => ({
  id, enabled, name, scope: { kind: "user" }, version: "1.0.0",
  manifest: {
    id, name, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [],
    actions: actions.map((a) => ({ id: a.id, title: a.title, sideEffect: "none", handler: "worker", ...(a.required ? { input: { required: a.required } } : {}) })),
  },
  manifestView: "slim",
}) as unknown as ShellApp;

const NOTES_ACTIONS = Array.from({ length: 10 }, (_, i) => ({ id: `dev.mini.notes.a${i}`, title: `Notes ${i}`, ...(i === 1 ? { required: ["text"] } : {}) }));
const APPS = [
  slimApp("dev.mini.files", "Files", true, [{ id: "dev.mini.files.open", title: "Open" }]),
  slimApp("dev.mini.notes", "Notes", true, NOTES_ACTIONS),
  slimApp("dev.mini.off", "Off", false, [{ id: "dev.mini.off.x", title: "Hidden" }]),
];
/** What the host's `GET /actions` answers for APPS: each enabled app's actions in order, then MCP tools (`appId: "mcp"`). */
const HOST_ACTIONS: ActionInfo[] = [
  ...APPS.filter((a) => a.enabled).flatMap((a) => a.manifest.actions.map((d) => ({ ...d, description: "long", output: { type: "object" }, appId: a.id, appName: a.manifest.name }))),
  { id: "mcp.srv.tool", title: "Tool", sideEffect: "none", handler: "worker", appId: "mcp", appName: "MCP · srv" } as ActionInfo,
];

let root: HTMLElement | undefined;
afterEach(() => {
  const mounted = root;
  if (mounted) { act(() => render(null, mounted)); mounted.remove(); root = undefined; }
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Mount the macOS desktop frame with Notes focused; idle callbacks run only when the test says the window went quiet. */
async function mountDesktopFrame() {
  const actionRequests: string[] = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    if (String(url).includes("/api/v1/actions?")) {
      actionRequests.push(String(url));
      return Promise.resolve(new Response(JSON.stringify(HOST_ACTIONS), { status: 200 }));
    }
    return new Promise(() => {});
  }));
  const posted: { type?: string; title?: string; items?: { id?: string; label?: string; separator?: boolean }[] }[] = [];
  vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", desktop: true, platform: "macos", windowId: "main" });
  vi.stubGlobal("ipc", { postMessage: (m: string) => posted.push(JSON.parse(m)) });
  const idle = new Map<number, () => void>();
  let nextIdle = 1;
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => { idle.set(nextIdle, cb); return nextIdle++; });
  vi.stubGlobal("cancelIdleCallback", (id: number) => { idle.delete(id); });
  const { Frame } = await import("./Frame");
  const store = await import("../state/store");
  store.winW.value = 1400;
  store.apps.value = APPS;
  store.layout.value = { mode: 1, items: [{ id: "v1", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
  store.focusedId.value = "v1";
  const host = document.createElement("div");
  root = host;
  document.body.appendChild(host);
  act(() => render(h(Frame, {}), host));
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };
  const goIdle = async () => { const due = [...idle.values()]; idle.clear(); act(() => { for (const cb of due) cb(); }); await settle(); };
  const lastMenu = () => posted.filter((m) => m.type === "menu.app").at(-1);
  return { store, actionRequests, goIdle, settle, lastMenu };
}

describe("native <App> menu actions (W5-A)", () => {
  it("never downloads GET /actions: startup plus ten quiet periods", async () => {
    const { actionRequests, goIdle } = await mountDesktopFrame();
    for (let i = 0; i < 10; i++) await goIdle();
    expect(actionRequests).toEqual([]);
    // The first mount loads the whole desktop frame: six seconds when nothing else runs, far longer beside a full test run.
  }, 60_000);

  it("never downloads GET /actions when the catalog changes before each of ten quiet periods", async () => {
    const { store, actionRequests, goIdle } = await mountDesktopFrame();
    await goIdle();
    for (let i = 0; i < 10; i++) {
      act(() => { store.catalogVersion.value++; });
      await goIdle();
    }
    expect(actionRequests).toEqual([]);
  });

  it("shows the focused app's first eight actions in manifest order, on the first frame", async () => {
    const { lastMenu } = await mountDesktopFrame();
    const menu = lastMenu();
    expect(menu?.title).toBe("Notes");
    expect(menu?.items?.map((i) => i.id)).toEqual([
      ...NOTES_ACTIONS.slice(0, 8).map((a) => `action:${a.id}`), undefined, "view.detach", "view.reload", "view.close",
    ]);
    expect(menu?.items?.[0]?.label).toBe("Notes 0");
    // Notes 1 needs text, so choosing it opens the palette to ask: the item says so with an ellipsis.
    expect(menu?.items?.[1]).toMatchObject({ id: "action:dev.mini.notes.a1", label: "Notes 1…" });
  });

  it("follows the apps list: a switched-off app lists no actions, a newly installed one does", async () => {
    const { store, lastMenu, settle } = await mountDesktopFrame();
    act(() => { store.apps.value = APPS.map((a) => (a.id === "dev.mini.notes" ? { ...a, enabled: false } : a)); });
    await settle();
    expect(lastMenu()?.items?.map((i) => i.id)).toEqual(["view.detach", "view.reload", "view.close"]);
    act(() => { store.apps.value = APPS; });
    await settle();
    expect(lastMenu()?.items?.[0]?.id).toBe("action:dev.mini.notes.a0");
  });

  it("matches the menu the full GET /actions list builds", async () => {
    const { buildNativeAppMenu, shellAppActions } = await import("../state/nativeAppMenu");
    const store = await import("../state/store");
    store.apps.value = APPS;
    const view = { id: "v1", appId: "dev.mini.notes", viewId: "main", slot: "pane" } as const;
    const notes = APPS[1];
    expect(buildNativeAppMenu(view, notes, shellAppActions.value)).toEqual(buildNativeAppMenu(view, notes, HOST_ACTIONS));
    expect(shellAppActions.value.map((a) => [a.appId, a.id])).toEqual(HOST_ACTIONS.filter((a) => a.appId !== "mcp").map((a) => [a.appId, a.id]));
  });

  it("lists an app's actions once when an older host sends a row per install scope", async () => {
    const { shellAppActions } = await import("../state/nativeAppMenu");
    const store = await import("../state/store");
    const files = APPS[0];
    store.apps.value = [files, { ...files, scope: { kind: "workspace", id: "w1" } } as ShellApp];
    expect(shellAppActions.value.map((a) => a.id)).toEqual(["dev.mini.files.open"]);
  });

  it("runs a menu action from the slim rows: one with required input opens the palette seeded with its title", async () => {
    const { store } = await mountDesktopFrame();
    const { receiveAppMenuCommand } = await import("../state/desktopBridge");
    store.paletteOpen.value = false;
    expect(receiveAppMenuCommand("action:dev.mini.notes.a1")).toBe(true);
    await act(async () => { await Promise.resolve(); });
    expect(store.paletteSeed.value).toBe("Notes 1");
    expect(store.paletteOpen.value).toBe(true);
  });
});
