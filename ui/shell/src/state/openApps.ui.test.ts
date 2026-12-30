// @vitest-environment happy-dom
// Which apps are open (state/openApps.ts): being replaced keeps an app on the list, closing takes it off, and there is always a way
// back to the one before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goToLastApp, closeOpenApp, canSwitch, openList, openRows, resetOpenAppsForTest, showApp, stepOpenApp, wireOpenApps } from "./openApps";
import { apps, badges, boot, closeView, contexts, focusedId, layout, openView, titles, toasts } from "./store";
import { presenting, shieldFromGlance } from "./audience";
import { protection } from "./lock";
import { entries, putAway, sidebarEntries, sidebarLayoutEntries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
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
  badges.value = {}; titles.value = {}; sidebarEntries.value = [];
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

  it("keeps open app rows but hides their unclassified view titles for a quiet audience", () => {
    openView({ appId: NOTES });
    const id = layout.value.items[0]?.id;
    titles.value = { [id]: { title: "Demo draft", subtitle: "Demo subtitle" } };
    expect(openRows.value[0]?.title).toBe("Demo draft");
    try {
      presenting.value = true;
      expect(openRows.value.map((r) => [r.appId, r.title])).toEqual([[NOTES, ""]]);
      presenting.value = false;
      expect(openRows.value[0]?.title).toBe("Demo draft");

      shieldFromGlance.value = true;
      expect(openRows.value[0]?.title).toBe("");
      shieldFromGlance.value = false;
      expect(openRows.value[0]?.title).toBe("Demo draft");

      protection.value = { state: "locked" } as never;
      expect(openRows.value[0]?.title).toBe("");
      protection.value = null;
      expect(openRows.value[0]?.title).toBe("Demo draft");
    } finally {
      presenting.value = false;
      shieldFromGlance.value = false;
      protection.value = null;
    }
  });
});

describe("what a closed app had open", () => {
  const CLOSE = { id: "close", label: "Close" };
  const row = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "item", title: id, actions: [CLOSE], ...extra });
  const listed = () => sidebarLayoutEntries.value.map((e) => e.id);
  const OPEN = [row(CANVAS, "a"), row(CANVAS, "b")];
  const set = (...rows: SbEntry[]) => { sidebarEntries.value = rows; };

  it("leaves the sidebar with the app, and is there again when the app is", () => {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    set(row(NOTES, "n"), ...OPEN);
    expect(listed()).toEqual(["n", "a", "b"]);
    closeOpenApp(CANVAS);
    expect(listed()).toEqual(["n"]);
    // Still known to the search and to the app itself.
    expect(entries.value).toHaveLength(3);
    openView({ appId: CANVAS });
    expect(listed()).toEqual(["n", "a", "b"]);
  });
  it("comes back with Undo", () => {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    set(...OPEN);
    closeOpenApp(CANVAS);
    toasts.value.find((x) => x.text === "Closed Canvas.")?.onAction?.();
    expect(listed()).toEqual(["a", "b"]);
  });
  it("goes when its last view is closed the usual way, not when an app only steps behind another", () => {
    openView({ appId: CANVAS });
    set(...OPEN);
    const id = layout.value.items[0].id;
    openView({ appId: NOTES });
    expect(listed()).toEqual(["a", "b"]);
    showApp(CANVAS);
    closeView(layout.value.items.find((i) => i.appId === CANVAS)?.id ?? id);
    expect(listed()).toEqual([]);
  });
  it("leaves what is more than open: a list of the app's own, a pinned row, one that waits or works", () => {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    set(row(CANVAS, "kept", { actions: [{ id: "unpin", label: "Unpin" }, CLOSE] }), row(CANVAS, "board", { actions: [] }), row(CANVAS, "news", { state: { unread: true } }), row(CANVAS, "busy", { state: { loading: true } }), { ...row(CANVAS, "tab"), kind: "tab" }, ...OPEN);
    closeOpenApp(CANVAS);
    expect(listed()).toEqual(["kept", "board", "news", "busy", "tab"]);
  });
  it("shows what is opened in the closed app since, by the Agent say", () => {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    set(...OPEN);
    closeOpenApp(CANVAS);
    set(...OPEN, row(CANVAS, "c"));
    expect(listed()).toEqual(["c"]);
  });
  it("is remembered over a restart, for its own workspace", () => {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    set(...OPEN);
    closeOpenApp(CANVAS);
    resetOpenAppsForTest();
    expect(putAway.value.size).toBe(0);
    wireOpenApps();
    expect(listed()).toEqual([]);
    contexts.value = { active: { account: "a", workspace: "a/other" }, accounts: [] } as never;
    expect(listed()).toEqual(["a", "b"]);
  });
});
