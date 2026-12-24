// @vitest-environment happy-dom
// AK15: "Build one" opens the Builder app when it is installed and on; the stand-in dialog only when it is not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, layout } from "./store";
import { BUILDER_APP, builderInstalled, builderRequest, canNameApp, closeBuilder, nameAppInBuilder, openBuilder, type BuilderPrefill } from "./builderHook";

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

describe("openBuilder with a sentence (an app to build)", () => {
  const SENTENCE: BuilderPrefill = { app: BUILDER_APP, appName: "Builder", sentence: "A small app with a button for each of these: Search notes (Notes) and New event (Schedule)", from: "suggestion" };
  it("opens the Builder with the sentence as `prefill`, and none of the widget's fields", () => {
    apps.value = [app(BUILDER_APP)];
    expect(openBuilder(SENTENCE)).toBe("app");
    expect(builderRequest.value).toBeNull();
    expect(layout.value.items.find((i) => i.appId === BUILDER_APP)?.params).toEqual({ prefill: SENTENCE.sentence, from: "suggestion", source: "suggestion" });
  });
  it("keeps the sentence for the dialog when the Builder cannot be opened", () => {
    expect(openBuilder(SENTENCE)).toBe("dialog");
    expect(builderRequest.value).toEqual(SENTENCE);
    expect(layout.value.items).toEqual([]);
  });
});

describe("name and icon", () => {
  const built = (o: object = {}) => ({ id: "com.acme.officeequipment-b836bf", source: "file", manifest: { publisher: { id: "acme" } }, ...o });
  it("is offered for an app the Builder made, while the Builder is here", () => {
    expect(canNameApp(built())).toBe(false);
    apps.value = [app(BUILDER_APP)];
    expect(canNameApp(built())).toBe(true);
    expect(canNameApp(built({ id: "dev.mini.notes" }))).toBe(false);
    expect(canNameApp(built({ source: "portal" }))).toBe(false);
    expect(canNameApp(built({ manifest: { publisher: { id: "someone" } } }))).toBe(false);
  });
  it("opens the Builder on that app", () => {
    expect(nameAppInBuilder("com.acme.x-b836bf")).toBe(false);
    apps.value = [app(BUILDER_APP)];
    expect(nameAppInBuilder("com.acme.x-b836bf")).toBe(true);
    expect(layout.value.items.find((i) => i.appId === BUILDER_APP)?.params).toEqual({ nameApp: "com.acme.x-b836bf" });
  });
});
