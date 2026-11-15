// @vitest-environment happy-dom
// AK15: "Build one" opens the Builder app when it is installed and on; the stand-in dialog only when it is not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, layout } from "./store";
import { BUILDER_APP, builderInstalled, builderRequest, closeBuilder, openBuilder, type BuilderPrefill } from "./builderHook";

const app = (id: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name: "Builder", category: "developer", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Builder", slots: ["pane"] }] } }) as never;
const PREFILL: BuilderPrefill = { app: "dev.mini.notes", appName: "Notes", action: "notes.search.v1", actionTitle: "Search notes", from: "suggestion" };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = { mode: 1, items: [] }; closeBuilder();
});
afterEach(() => { apps.value = []; layout.value = { mode: 1, items: [] }; closeBuilder(); vi.unstubAllGlobals(); });

describe("openBuilder", () => {
  it("opens dev.mini.builder with the prefill as view params when it is installed", () => {
    apps.value = [app(BUILDER_APP)];
    expect(builderInstalled()).toBe(true);
    expect(openBuilder(PREFILL)).toBe("app");
    expect(builderRequest.value).toBeNull();
    const item = layout.value.items.find((i) => i.appId === BUILDER_APP);
    expect(item).toBeDefined();
    expect(item!.params).toEqual({ ...PREFILL, name: "notes-search-widget", kind: "app", surfaces: ["widget"], source: "shell" });
  });
  it("replaces a dialog that was showing once the app is there", () => {
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
    apps.value = [app(BUILDER_APP)];
    expect(openBuilder(PREFILL)).toBe("app");
    expect(builderRequest.value).toBeNull();
  });
  it("falls back to the dialog when the Builder is not installed", () => {
    expect(builderInstalled()).toBe(false);
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
    expect(layout.value.items).toEqual([]);
  });
  it("falls back to the dialog when the Builder is switched off", () => {
    apps.value = [app(BUILDER_APP, false)];
    expect(builderInstalled()).toBe(false);
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
    expect(layout.value.items).toEqual([]);
  });
  it("falls back to the dialog when the Builder has nothing to show", () => {
    apps.value = [{ id: BUILDER_APP, enabled: true, scope: { kind: "local" }, manifest: { name: "Builder", capabilities: [], views: [] } } as never];
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
  });
});
