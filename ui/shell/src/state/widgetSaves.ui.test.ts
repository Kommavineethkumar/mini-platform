// @vitest-environment happy-dom
// What a person placed is never lost on the way to the settings: two changes in quick succession, a change before the list was read, a
// save that is refused, and a second window or a hidden one telling the host what is on screen.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import { api, bootstrap } from "../api/client";
import { must } from "../testSupport";
import { addMenubarWidget, EMPTY_MENUBAR, menubarPrefs, MENUBAR_KEY, saveMenubar } from "./menubarPrefs";
import { NO_SETS } from "./mySets";
import { apps, contexts, eventTaps, toasts } from "./store";
import {
  addToSidebar, addToTopbar, keptWidgets, loadSidebarWidgets, mySets, removeFromSidebar, removeFromTopbar, saveKept, setSidebarStack, sidebarLoaded, sidebarStack, sidebarWidgets, topbarWidgets,
  unwatchWidgets, watchWidgets, wireWidgets,
} from "./widgets";

const app = (id: string) => ({ id, version: "1.0.0", enabled: true, manifest: { id, name: id, version: "1.0.0", views: [], capabilities: [], actions: [], widgets: [] } }) as unknown as InstalledApp;
const deferred = <T,>() => { let done: (v: T) => void = () => undefined, fail: (e: Error) => void = () => undefined; const promise = new Promise<T>((a, b) => { done = a; fail = b; }); return { promise, done, fail }; };
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 2)); };
/** The settings as the host keeps them. */
let host: Record<string, unknown>;
const names = (v: unknown) => ((v as { items?: { widget: string }[] } | undefined)?.items ?? []).map((w) => w.widget);

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
beforeEach(async () => {
  await settle();
  host = {};
  apps.value = [app("a"), app("b")];
  sidebarWidgets.value = []; topbarWidgets.value = []; keptWidgets.value = []; mySets.value = NO_SETS; sidebarStack.value = false; sidebarLoaded.value = true; toasts.value = [];
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...host }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { Object.assign(host, s); return {}; }) as never);
  vi.spyOn(api, "widgetRead").mockRejectedValue(new Error("not here"));
});
afterEach(async () => { await settle(); vi.restoreAllMocks(); apps.value = []; });

describe("two changes in quick succession", () => {
  it("a read that was on its way does not take back a widget just put in the top bar", async () => {
    const late = deferred<Record<string, unknown>>();
    vi.mocked(api.coreSettings).mockReturnValueOnce(late.promise as never);
    const read = loadSidebarWidgets();
    addToTopbar({ app: "a", widget: "one" });
    late.done({});
    await read;
    addToTopbar({ app: "a", widget: "two" });
    await settle();
    expect(names(host["topbar.widgets"])).toEqual(["one", "two"]);
    expect(topbarWidgets.value.map((w) => w.widget)).toEqual(["one", "two"]);
  });

  it("the top bar and one at a time are saved in the order they were pressed, however slow the first save is", async () => {
    const slow = deferred<void>();
    vi.mocked(api.saveCoreSettings).mockImplementationOnce((async (s: Record<string, unknown>) => { await slow.promise; Object.assign(host, s); return {}; }) as never);
    addToTopbar({ app: "a", widget: "one" });
    removeFromTopbar(must(topbarWidgets.value[0]).id);
    setSidebarStack(true); setSidebarStack(false);
    await settle();
    slow.done();
    await settle();
    expect(names(host["topbar.widgets"])).toEqual([]);
    expect(host["sidebar.widgetsOneAtATime"]).toBe(false);
  });

  it("two saves that are both refused put back what is stored, not the first of them", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("Mini's disk is full."));
    const card = (id: string) => ({ id, app: "a", widget: id, size: "m" as const, place: { h: "right" as const, v: "bottom" as const, x: 0, y: 0 } });
    saveKept([card("k1")]); saveKept([card("k1"), card("k2")]);
    addToTopbar({ app: "a", widget: "one" }); addToTopbar({ app: "a", widget: "two" });
    await settle();
    expect(keptWidgets.value).toEqual([]);
    expect(topbarWidgets.value).toEqual([]);
  });
});

describe("a change before the settings were read", () => {
  const stored = { items: [{ id: "s1", app: "a", widget: "mine" }, { id: "s2", app: "b", widget: "too" }] };
  it("joins what is stored instead of taking its place", async () => {
    host = { "sidebar.widgets": { ...stored, sysmonSummaryMigrated: true }, "topbar.widgets": stored };
    sidebarLoaded.value = false;
    addToSidebar({ app: "a", widget: "new" }); addToTopbar({ app: "a", widget: "new" });
    await settle();
    expect(names(host["sidebar.widgets"])).toEqual(["mine", "too", "new"]);
    expect(names(host["topbar.widgets"])).toEqual(["mine", "too", "new"]);
    expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["mine", "too", "new"]);
    expect(sidebarLoaded.value).toBe(true);
  });

  it("is not kept, and says so, while the settings cannot be read; the stored list is safe", async () => {
    host = { "sidebar.widgets": stored };
    sidebarLoaded.value = false;
    vi.mocked(api.coreSettings).mockRejectedValueOnce(new Error("Mini is starting."));
    addToSidebar({ app: "a", widget: "new" });
    await settle();
    expect(names(host["sidebar.widgets"])).toEqual(["mine", "too"]);
    expect(toasts.value).toHaveLength(1);
    // The list comes as soon as the host is there again.
    wireWidgets();
    for (const tap of [...eventTaps]) tap({ type: "hello", at: 1 } as never);
    await settle();
    expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["mine", "too"]);
    removeFromSidebar("s1");
    await settle();
    expect(names(host["sidebar.widgets"])).toEqual(["too"]);
  });

  it("in the menu bar too, from a page that did not read it", async () => {
    host = { [MENUBAR_KEY]: { widgets: [{ app: "a", widget: "mine" }], actions: [{ appId: "a", id: "x" }], hideActivities: ["b"], hideStatus: [] } };
    menubarPrefs.value = EMPTY_MENUBAR;
    await saveMenubar(addMenubarWidget(menubarPrefs.value, { app: "a", widget: "new" }));
    await settle();
    expect(host[MENUBAR_KEY]).toEqual({ widgets: [{ app: "a", widget: "mine" }, { app: "a", widget: "new" }], actions: [{ appId: "a", id: "x" }], hideActivities: ["b"], hideStatus: [] });
    expect(menubarPrefs.value.widgets).toHaveLength(2);
  });

  it("the menu bar keeps the later of two changes when the first save is slow", async () => {
    const slow = deferred<void>();
    vi.mocked(api.saveCoreSettings).mockImplementationOnce((async (s: Record<string, unknown>) => { await slow.promise; Object.assign(host, s); return {}; }) as never);
    void saveMenubar({ ...EMPTY_MENUBAR, hideStatus: ["a"] });
    const both = saveMenubar({ ...EMPTY_MENUBAR, hideStatus: ["a", "b"] });
    await settle();
    slow.done();
    await both;
    expect((host[MENUBAR_KEY] as { hideStatus: string[] }).hideStatus).toEqual(["a", "b"]);
  });
});

describe("telling the host what is on screen", () => {
  /** What the host has for each holder, answering the calls in the order `answer` lets them through. */
  let watched: Record<string, string[]>;
  beforeEach(() => { watched = {}; });
  const take = (holder: string, keys: { widget: string }[]) => { if (keys.length) watched[holder] = keys.map((k) => k.widget); else delete watched[holder]; return { watching: keys.length }; };

  it("a list that changes is what the host has last, even when the calls overtake each other", async () => {
    const slow = deferred<void>();
    vi.spyOn(api, "widgetWatch").mockImplementation(async (holder, keys) => { if (!keys.length) await slow.promise; return take(holder, keys); });
    void watchWidgets("t", [{ app: "a", widget: "one" }]);
    await settle();
    // What a changed list does: the old one goes and the new one comes.
    void unwatchWidgets("t");
    void watchWidgets("t", [{ app: "a", widget: "one" }, { app: "a", widget: "two" }]);
    await settle();
    slow.done();
    await settle();
    expect(watched.t).toEqual(["one", "two"]);
    await unwatchWidgets("t");
    expect(watched).toEqual({});
  });

  it("is told again in another workspace, and by a new host, or the widgets there would never be refreshed", async () => {
    const watch = vi.spyOn(api, "widgetWatch").mockImplementation(async (holder, keys) => take(holder, keys));
    wireWidgets();
    const was = contexts.peek();
    contexts.value = { local: [], accounts: [], active: { workspace: "home" } };
    await watchWidgets("sidebar", [{ app: "a", widget: "one" }]);
    watch.mockClear();
    contexts.value = { local: [], accounts: [], active: { workspace: "work" } };
    await settle();
    expect(watch).toHaveBeenCalledExactlyOnceWith("sidebar", [{ app: "a", widget: "one" }]);
    watch.mockClear();
    for (const tap of [...eventTaps]) tap({ type: "hello", at: 1 } as never);
    await settle();
    expect(watch).toHaveBeenCalledWith("sidebar", [{ app: "a", widget: "one" }]);
    await unwatchWidgets("sidebar");
    contexts.value = was;
  });

  it("nothing is refreshed for a window nobody sees, but the menu bar's own window is another", async () => {
    vi.spyOn(api, "widgetWatch").mockImplementation(async (holder, keys) => take(holder, keys));
    let shown: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => shown);
    const see = async (v: DocumentVisibilityState) => { shown = v; document.dispatchEvent(new Event("visibilitychange")); await settle(); };
    wireWidgets();
    await watchWidgets("sidebar", [{ app: "a", widget: "one" }]);
    await watchWidgets("menubar", [{ app: "a", widget: "two" }]);
    await see("hidden");
    expect(watched).toEqual({ menubar: ["two"] });
    // A list that changes meanwhile waits too.
    await watchWidgets("sidebar", [{ app: "a", widget: "three" }]);
    expect(watched).toEqual({ menubar: ["two"] });
    vi.mocked(api.widgetRead).mockClear();
    await see("visible");
    expect(watched).toEqual({ menubar: ["two"], sidebar: ["three"] });
    expect(api.widgetRead).toHaveBeenCalledWith("a", "three", undefined, false);
    await unwatchWidgets("sidebar"); await unwatchWidgets("menubar");
  });
});
