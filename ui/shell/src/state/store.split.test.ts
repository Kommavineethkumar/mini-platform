// @vitest-environment happy-dom
// A view whose default slot is the full page must not collapse a split the person chose (state/store.ts `openView`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, closeView, focusedId, handleEvent, layout, openBeside, openView, setMode, slotsOf, winW, withPane } from "./store";
import { columns, type ShellLayout, type ViewItem } from "./layout";
import { appSlotsOf, arrangeOptions } from "./launcherArrange";
import { arrangeApp } from "./launcher";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const app = (id: string, slots: string[], def?: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name: id.toUpperCase(), capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: id, slots, ...(def ? { default: def } : {}) }] } }) as never;
const cols = () => columns(layout.value).map((c) => `${c.appId}:${c.slot}`);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1600;
  apps.value = [app("vault", ["full-page"], "full-page"), app("dash", ["full-page", "pane"], "full-page"), app("notes", ["pane"]), app("term", ["pane", "dock"])];
  layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null;
});
afterEach(() => { for (const i of [...layout.value.items]) closeView(i.id); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; vi.unstubAllGlobals(); });

describe("Open beside", () => {
  it("gives the new Browser pane a fresh tab without replaying a tab transfer", () => {
    const appId = "dev.mini.browser";
    apps.value = [...apps.value, app(appId, ["pane", "full-page"], "full-page")];
    const params = { tabId: "tab", adoptFrom: "other-pane", moveTab: true };
    const id = openView({ appId, params });
    if (!id) throw new Error("Expected an open pane");
    openBeside(id);
    expect(columns(layout.value).map((c) => c.params)).toEqual([params, { fresh: true }]);
    expect(columns(layout.value)[0]?.id).toBe(id);
  });

  it("opens an independent Browser tab from an empty column and respects explicit link requests", () => {
    const appId = "dev.mini.browser";
    apps.value = [...apps.value, app(appId, ["pane", "full-page"], "full-page")];
    openView({ appId });
    setMode(3);
    openView({ appId, slot: "pane", placement: "replace", column: 1, newInstance: true });
    const params = { fresh: true, url: "https://example.org/" };
    openView({ appId, slot: "pane", placement: "replace", column: 2, newInstance: true, params });
    expect(columns(layout.value).map((c) => c.params)).toEqual([undefined, { fresh: true }, params]);
  });

  it("preserves the document when opening other apps beside", () => {
    const params = { document: "one" };
    const id = openView({ appId: "notes", params });
    if (!id) throw new Error("Expected an open pane");
    openBeside(id);
    expect(columns(layout.value).map((c) => c.params)).toEqual([params, params]);
  });
});

describe("withPane", () => {
  it("lets every full-page view be a column, and leaves other slot lists alone", () => {
    expect(withPane(["full-page"])).toEqual(["full-page", "pane"]);
    expect(withPane(["full-page", "pane"])).toEqual(["full-page", "pane"]);
    expect(withPane(["dock"])).toEqual(["dock"]);
    expect(appSlotsOf({ manifest: { views: [{ id: "main", slots: ["full-page"] }] } } as never)).toContain("pane");
  });
  it("offers the pane slot for a full-page-only view that is open", () => {
    const id = openView({ appId: "vault" })!;
    expect(slotsOf(layout.value.items.find((i) => i.id === id) as ViewItem)).toContain("pane");
  });
});

describe("opening a full-page view", () => {
  it("still fills the page in a single-column window", () => {
    openView({ appId: "notes" });
    openView({ appId: "vault" });
    // The layout keeps a full page as the only column of a one-column window (state/layout.ts).
    expect(layout.value.mode).toBe(1);
    expect(cols()).toEqual(["vault:pane"]);
  });
  it("fills a column, not the page, when the window is split in two", () => {
    openView({ appId: "notes" });
    setMode(2);
    openView({ appId: "vault", placement: "beside" });
    expect(layout.value.mode).toBe(2);
    expect(cols()).toEqual(["notes:pane", "vault:pane"]);
  });
  it("keeps a three-column split for a view that lists full-page first", () => {
    openView({ appId: "notes" });
    setMode(3);
    openView({ appId: "term", placement: "beside" });
    openView({ appId: "dash", placement: "beside" });
    expect(layout.value.mode).toBe(3);
    expect(cols()).toEqual(["notes:pane", "term:pane", "dash:pane"]);
  });
  it("opens beside without collapsing even from one column", () => {
    openView({ appId: "notes" });
    openView({ appId: "vault", placement: "beside" });
    expect(layout.value.items.find((i) => i.appId === "vault")?.slot).toBe("pane");
    expect(cols()).toContain("notes:pane");
  });
  it("replaces the focused column in a split and stays split", () => {
    openView({ appId: "notes" });
    setMode(2);
    openView({ appId: "term", placement: "beside" });
    openView({ appId: "vault", placement: "replace" });
    expect(layout.value.mode).toBe(2);
    expect(cols()).toHaveLength(2);
    expect(cols()).toContain("vault:pane");
  });
  it("keeps the split when the host opens it in its own default place, as after Send to…", () => {
    openView({ appId: "notes" });
    setMode(2);
    openView({ appId: "term", placement: "beside" });
    handleEvent({ type: "view.open", at: 0, appId: "dash", viewId: "main", slot: "full-page", params: { intent: "share.text" } } as never);
    expect(layout.value.mode).toBe(2);
    expect(cols()).toEqual(["notes:pane", "dash:pane"]);
  });
  it("honours an explicit full-page request", () => {
    openView({ appId: "notes" });
    setMode(2);
    openView({ appId: "vault", slot: "full-page" });
    expect(layout.value.mode).toBe(1);
    expect(cols()).toEqual(["vault:pane"]);
  });
});

describe("the launcher's Split", () => {
  it("is offered for a full-page-only app and opens it in a two-column split", () => {
    const vault = apps.value.find((a) => a.id === "vault")!;
    expect(arrangeOptions(vault, { paneCount: 1, maxPanes: 3, slots: appSlotsOf(vault), windows: true }).find((o) => o.id === "split")?.enabled).toBe(true);
    openView({ appId: "notes" });
    expect(arrangeApp(vault, "split")).toBe(true);
    expect(layout.value.mode).toBe(2);
    expect(cols()).toEqual(["notes:pane", "vault:pane"]);
  });
});
