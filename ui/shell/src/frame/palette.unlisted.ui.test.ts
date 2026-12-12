// @vitest-environment happy-dom
// A view that only makes sense opened by an app with params says `unlisted` in its manifest (CONTRACT § 5): the command
// palette does not offer it as a view of its own. The app and its other views are offered as before. The apps are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, contexts } from "../state/store";
import { buildItems } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], iconUrl: () => "" } };
});

const app = (id: string, name: string, views: Record<string, unknown>[]) =>
  ({ id, kind: "app", enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views } }) as never;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  contexts.value = null;
  apps.value = [app("dev.test.jot", "Jot", [
    { id: "main", title: "Jot" },
    { id: "about", title: "About this", slots: ["sidebar-panel"], unlisted: true },
    { id: "sheet", title: "Save to Jot", unlisted: false },
  ])];
});
afterEach(() => { vi.unstubAllGlobals(); apps.value = []; });

describe("views in the command palette", () => {
  it("leave out a view that says unlisted, and keep the app and its other views", () => {
    const ids = buildItems([]).map((i) => i.id);
    expect(ids).toContain("app:dev.test.jot");
    expect(ids).toContain("view:dev.test.jot/main");
    expect(ids).toContain("view:dev.test.jot/sheet");
    expect(ids).not.toContain("view:dev.test.jot/about");
  });
});
