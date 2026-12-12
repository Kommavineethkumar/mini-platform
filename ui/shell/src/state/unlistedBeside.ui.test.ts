// @vitest-environment happy-dom
// A view an app opens with what it was sent (`unlisted` in its manifest: a save sheet) opens beside what is in front,
// never in its place, so closing the sheet gives the space back to the app the person was in. The apps are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, closeView, contexts, layout, openView } from "./store";
import { columns, emptyLayout } from "./layout";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], iconUrl: () => "" } };
});

const app = (id: string, name: string, views: Record<string, unknown>[]) =>
  ({ id, kind: "app", enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views } }) as never;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  contexts.value = null;
  layout.value = emptyLayout();
  apps.value = [
    app("dev.test.read", "Read", [{ id: "main", title: "Read" }]),
    app("dev.test.jot", "Jot", [{ id: "main", title: "Jot" }, { id: "sheet", title: "Save to Jot", unlisted: true }]),
  ];
});
afterEach(() => { vi.unstubAllGlobals(); apps.value = []; layout.value = emptyLayout(); });

const shown = () => columns(layout.value).map((i) => `${i.appId}/${i.viewId}`);

describe("an unlisted view", () => {
  it("opens beside the app in front, and closing it leaves that app where it was", () => {
    openView({ appId: "dev.test.read" });
    const sheet = openView({ appId: "dev.test.jot", viewId: "sheet", params: { text: "kept" } });
    expect(shown()).toEqual(["dev.test.read/main", "dev.test.jot/sheet"]);
    closeView(sheet!);
    expect(shown()).toEqual(["dev.test.read/main"]);
    expect(layout.value.mode).toBe(1);
  });

  it("a listed view still takes the place of the app in front", () => {
    openView({ appId: "dev.test.read" });
    openView({ appId: "dev.test.jot", viewId: "main" });
    expect(shown()).toEqual(["dev.test.jot/main"]);
  });
});
