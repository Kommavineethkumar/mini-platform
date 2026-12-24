// @vitest-environment happy-dom
// Which apps are open (state/openApps.ts): being replaced keeps an app on the list, closing takes it off, and there is always a way
// back to the one before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goToLastApp, closeOpenApp, canSwitch, openList, openRows, resetOpenAppsForTest, showApp, stepOpenApp, wireOpenApps } from "./openApps";
import { apps, badges, boot, closeView, contexts, focusedId, layout, openView, titles, toasts } from "./store";
import type { ViewItem } from "./layout";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas", BUILDER = "dev.mini.builder";
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const pane = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const ids = () => openRows.value.map((r) => r.appId);
const front = () => openRows.value.find((r) => r.front)?.appId;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetOpenAppsForTest();
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app(NOTES, "Notes"), app(CANVAS, "Canvas"), app(BUILDER, "Builder")];
  badges.value = {}; titles.value = {};
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  wireOpenApps();
});
afterEach(() => { resetOpenAppsForTest(); contexts.value = null; vi.unstubAllGlobals(); layout.value = { mode: 1, items: [] }; toasts.value = []; });

describe("the open apps", () => {
  it("keeps an app that another one replaced, in the order they were opened", () => {
    openView({ appId: NOTES });
    expect(canSwitch.value).toBe(false); // nowhere to go yet
    openView({ appId: CANVAS });
    openView({ appId: BUILDER });
    expect(ids()).toEqual([NOTES, CANVAS, BUILDER]);
    expect(front()).toBe(BUILDER);
    expect(canSwitch.value).toBe(true);
    showApp(NOTES);
    expect(front()).toBe(NOTES);
    expect(ids()).toEqual([NOTES, CANVAS, BUILDER]); // going back moves no row
  });

  it("goes back and forth between the last two, and round all of them in order", () => {
    for (const appId of [NOTES, CANVAS, BUILDER]) openView({ appId });
    expect(goToLastApp()).toBe(true);
    expect(front()).toBe(CANVAS);
    goToLastApp();
    expect(front()).toBe(BUILDER);
    stepOpenApp(1);
    expect(front()).toBe(NOTES);
    stepOpenApp(-1);
    expect(front()).toBe(BUILDER);
  });

  it("closing the app in front shows the one before it, and Undo puts it back in its place", () => {
    for (const appId of [NOTES, CANVAS, BUILDER]) openView({ appId });
    showApp(CANVAS);
    closeOpenApp(CANVAS);
    expect(ids()).toEqual([NOTES, BUILDER]);
    expect(front()).toBe(BUILDER);
    const t = toasts.value.find((x) => x.text === "Closed Canvas.");
    t?.onAction?.();
    expect(ids()).toEqual([NOTES, CANVAS, BUILDER]);
    expect(front()).toBe(CANVAS);
  });

  it("closing an app that is hidden leaves the one in front alone", () => {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    closeOpenApp(NOTES);
    expect(ids()).toEqual([CANVAS]);
    expect(front()).toBe(CANVAS);
  });

  it("closing a pane the usual way takes its app off the list, unless it has another view", () => {
    layout.value = { mode: 2, items: [pane("n1", NOTES), pane("c1", CANVAS), pane("c2", CANVAS)] };
    focusedId.value = "c1";
    closeView("c1");
    expect(ids()).toContain(CANVAS);
    closeView("c2");
    expect(ids()).toEqual([NOTES]);
  });

  it("does not count a side panel or a page of Mini's own", () => {
    layout.value = { mode: 1, items: [pane("s", NOTES, "sidebar-panel"), pane("d", CANVAS, "dock")] };
    expect(ids()).toEqual([CANVAS]);
  });

  it("is there again after a restart, and leaves out an app that is turned off until it is back", () => {
    for (const appId of [NOTES, CANVAS]) openView({ appId });
    resetOpenAppsForTest();
    layout.value = { mode: 1, items: [] };
    expect(openList.value).toEqual([]);
    wireOpenApps();
    expect(ids()).toEqual([NOTES, CANVAS]);
    apps.value = [app(NOTES, "Notes", false), app(CANVAS, "Canvas")];
    expect(ids()).toEqual([CANVAS]);
    apps.value = [app(NOTES, "Notes"), app(CANVAS, "Canvas")];
    expect(ids()).toEqual([NOTES, CANVAS]);
  });

  it("says what each is showing, on screen or not, and never its own name twice", () => {
    openView({ appId: NOTES });
    const id = layout.value.items[0]?.id;
    titles.value = { [id]: { title: "Trip plan" } };
    expect(openRows.value[0]?.title).toBe("Trip plan");
    titles.value = { [id]: { title: "Notes" } };
    expect(openRows.value[0]?.title).toBe("");
  });
});
