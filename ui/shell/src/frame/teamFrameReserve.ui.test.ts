// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextsTree, Layout, MiniEvent, ViewDef } from "@mini/types";
import type { ShellApp } from "../api/client";
import { absorb, emptyLayout, fromLayout, openView as reduceOpen, type ViewItem } from "../state/layout";
import { apps, contexts, focusedId, handleEvent, layout, loadContext, openView, popOut, replaceLayout } from "../state/store";
import { AppFrame } from "./AppFrame";
import { buildItems } from "./Palette";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", PRIVATE = "team-frame";
const host = vi.hoisted(() => ({ setActive: vi.fn(), saveLayout: vi.fn(), shellApps: vi.fn(), appToken: vi.fn(), popup: vi.fn() }));
vi.mock("../api/client", async load => {
  const original = await load<typeof import("../api/client")>();
  return { ...original, api: { ...original.api, ...host } };
});

const main = (title: string): ViewDef => ({ id: "main", title, slots: ["pane"] });
const internal: ViewDef = { id: PRIVATE, title: "Team-frame fixture", slots: ["pane"] };
function app(id: string, title: string, views = [main(title), internal]): ShellApp {
  // Static future-response fixture; no product manifest or installed bytes.
  return { id, enabled: true, required: false, version: "2.0.0", sha256: "a".repeat(64), source: "local", installedAt: 14,
    dir: "/fixture", scope: { kind: "user" },
    manifest: { name: title, id, version: "2.0.0", publisher: { id: "mini", name: "Mini" }, entry: { ui: "ui/index.html" },
      capabilities: [], actions: [], views } };
}
const canvas = app(CANVAS, "Canvas"), notes = app(NOTES, "Notes");
const seed: ContextsTree = { active: { workspace: "local:open" }, local: [
  { id: "local:open", name: "Open" },
  { id: "local:other", name: "Other" },
], accounts: [] };
const reservedItem: ViewItem = { id: "reader", appId: CANVAS, viewId: PRIVATE, slot: "pane", params: { marker: "never restore this" } };
const mainItem: ViewItem = { id: "main-canvas", appId: CANVAS, viewId: "main", slot: "pane", params: { go: "peer:1" } };
const ordinaryItem: ViewItem = { id: "same-view-other-app", appId: NOTES, viewId: PRIVATE, slot: "pane" };
const sandbox = vi.fn(async () => ({ ok: true, text: async () => "{}" }));
let root: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", sandbox);
  vi.stubGlobal("open", host.popup);
  host.saveLayout.mockResolvedValue(undefined);
  apps.value = [canvas, notes]; contexts.value = seed;
  layout.value = emptyLayout(); focusedId.value = null;
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("Canvas team-frame is unavailable to ordinary routes even when installed", () => {
  it("does not list or rank the reserved view; the main app row and other app's identically named view stay", () => {
    const rows = buildItems([]).map(i => i.id);
    expect(rows).not.toContain(`view:${CANVAS}/${PRIVATE}`);
    expect(rows).not.toContain(`view:${CANVAS}/main`); // a one-visible-view app keeps its single row
    expect(rows).toContain(`app:${CANVAS}`);
    expect(rows).toContain(`view:${NOTES}/${PRIVATE}`);
  });

  it("blocks generic cross-context, window, and event opens before their side effects", async () => {
    expect(openView({ appId: CANVAS, viewId: PRIVATE, context: { workspace: "local:other" }, slot: "window" })).toBeNull();
    handleEvent({ type: "view.open", appId: CANVAS, view: PRIVATE, context: { workspace: "local:other" }, at: 1 } as MiniEvent);
    handleEvent({ type: "view.open.here", appId: CANVAS, viewId: PRIVATE, context: seed.active, sha256: canvas.sha256, installedAt: canvas.installedAt, at: 2 } as MiniEvent);
    popOut({ appId: CANVAS, viewId: PRIVATE });
    await vi.advanceTimersByTimeAsync(3);
    expect(host.popup).not.toHaveBeenCalled();
    expect(host.setActive).not.toHaveBeenCalled();
    expect(host.shellApps).not.toHaveBeenCalled();
    expect(sandbox).not.toHaveBeenCalled();
    expect(layout.value.items).toEqual([]);
    expect(contexts.value?.active).toEqual(seed.active);
  });

  it("preserves Canvas main, including its params, and another app's same literal view id", () => {
    apps.value = [app(CANVAS, "Canvas", [internal, main("Canvas")]), notes];
    expect(openView({ appId: CANVAS, params: mainItem.params })).toBeTruthy();
    expect(layout.value.items[0]).toMatchObject({ appId: CANVAS, viewId: "main", params: mainItem.params });
    layout.value = emptyLayout();
    expect(openView({ appId: NOTES, viewId: PRIVATE })).toBeTruthy();
    expect(layout.value.items[0]).toMatchObject({ appId: NOTES, viewId: PRIVATE });
  });

  it("never lets a reserved saved pane consume one of the restore positions or restore via dock/sidebar", async () => {
    const raw = { mode: "3", panes: [reservedItem, mainItem, ordinaryItem, { ...mainItem, id: "second-canvas" }],
      dock: reservedItem, sidebarPanel: reservedItem } as Layout;
    const restored = fromLayout(raw);
    expect(restored.items.map(i => i.id)).toEqual(["main-canvas", "same-view-other-app", "second-canvas"]);
    await loadContext(false, true, seed, {
      apps: [canvas, notes], layout: { raw }, reqs: Promise.resolve([]), sess: Promise.resolve([]),
    });
    expect(layout.value.items.map(i => i.id)).toEqual(restored.items.map(i => i.id));
    expect(layout.value.items[0].params).toEqual(mainItem.params);
  });

  it("refuses both layout insertion and window transfer of that one exact pair", () => {
    const original = emptyLayout(3);
    expect(reduceOpen(original, reservedItem)).toEqual({ layout: original, id: null, closed: [] });
    const moved = absorb(original, [reservedItem, ordinaryItem], "auto", 3);
    expect(moved.accepted).toEqual([1]);
    expect(moved.layout.items).toMatchObject([{ appId: NOTES, viewId: PRIVATE }]);
    replaceLayout({ ...original, items: [mainItem, reservedItem] }, [], reservedItem.id);
    expect(layout.value.items.map(i => i.id)).toEqual([mainItem.id]);
    expect(focusedId.value).toBe(mainItem.id);
  });

  it("does not mount a generic iframe or request an app token from a direct restored/pop frame", async () => {
    host.appToken.mockImplementation(async () => { throw new Error("No app token should be needed"); });
    await act(async () => render(h(AppFrame, { item: reservedItem, app: canvas, slotOverride: "window" }), root));
    expect(root.querySelector("iframe")).toBeNull();
    expect(host.appToken).not.toHaveBeenCalled();
  });
});
