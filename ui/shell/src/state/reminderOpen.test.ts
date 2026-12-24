// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAbout } from "./reminderOpen";
import * as openUrls from "./openUrl";
import { apps, contexts, layout, toasts } from "./store";

const appOf = (id: string, enabled = true) => ({ id, enabled, manifest: { id, name: id, version: "1", views: [{ id: "main", title: id, slots: ["pane"] }], entry: { ui: "index.html" } } });
beforeEach(() => {
  apps.value = [appOf("dev.mini.notes"), appOf("dev.mini.files", false)] as never;
  contexts.value = { active: { workspace: "ws_1" }, local: [], accounts: [] } as never;
  layout.value = { mode: 1, items: [] } as never; toasts.value = [];
});
afterEach(() => vi.restoreAllMocks());

it("opens the thing in its app", () => {
  expect(openAbout({ app: "dev.mini.notes", params: { noteId: "n1" }, workspace: "ws_1" })).toBe(true);
  expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.notes", params: { noteId: "n1" } });
});
it("opens a page by its address", () => {
  const open = vi.spyOn(openUrls, "openUrl").mockReturnValue(true);
  openAbout({ app: "dev.mini.browser", url: "https://example.com" });
  expect(open).toHaveBeenCalledWith("https://example.com", "dev.mini.browser");
});
it("says why when it is in another workspace, or its app is off", () => {
  expect(openAbout({ app: "dev.mini.notes", params: {}, workspace: "ws_2" })).toBe(false);
  expect(toasts.value.at(-1)?.text).toContain("another workspace");
  expect(openAbout({ app: "dev.mini.files", params: {} })).toBe(false);
  expect(toasts.value.at(-1)?.text).toContain("not here any more");
  expect(layout.value.items).toEqual([]);
});
