// @vitest-environment happy-dom
// A Browser key pressed while a web page has the keyboard (the macOS menu, or a page's own script elsewhere) reaches the Browser in
// front by name; the two that open a find field also bring the keyboard into its view, and Read page later leaves it with the page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const notifyView = vi.fn(async (_id: string, _command: string) => {});
const focusFrontView = vi.fn();
const noteKeyInPage = vi.fn();
vi.mock("../frame/appCommand", () => ({ notifyView: (id: string, command: string) => notifyView(id, command) }));
vi.mock("../frame/focusReturn", () => ({ focusFrontView: () => { focusFrontView(); } }));
vi.mock("../frame/pressFocus", () => ({ noteKeyInPage: (id: string) => { noteKeyInPage(id); } }));

import { runNativeAppMenuCommand } from "./nativeAppMenu";
import { focusedId, layout } from "./store";

const front = (appId: string) => {
  layout.value = { mode: 1, items: [{ id: "v1", appId, viewId: "main", slot: "pane" }] };
  focusedId.value = "v1";
};
beforeEach(() => { notifyView.mockClear(); focusFrontView.mockClear(); noteKeyInPage.mockClear(); });
afterEach(() => { layout.value = { mode: 1, items: [] }; focusedId.value = null; });

it("opens a find field in the Browser in front, with the keyboard in it", async () => {
  front("dev.mini.browser");
  for (const command of ["browser.findInTabs", "browser.find"]) await runNativeAppMenuCommand(command, []);
  expect(notifyView.mock.calls).toEqual([["v1", "browser.findInTabs"], ["v1", "browser.find"]]);
  expect(focusFrontView).toHaveBeenCalledTimes(2);
  // The panel closes back to the page the key was pressed in; the find bar has its own way back.
  expect(noteKeyInPage.mock.calls).toEqual([["v1"]]);
});

it("keeps a page for later and leaves the keyboard where it is", async () => {
  front("dev.mini.browser");
  await runNativeAppMenuCommand("browser.readLater", []);
  expect(notifyView).toHaveBeenCalledExactlyOnceWith("v1", "browser.readLater");
  expect(focusFrontView).not.toHaveBeenCalled();
  expect(noteKeyInPage).not.toHaveBeenCalled();
});

it("does nothing when another app is in front", async () => {
  front("dev.mini.notes");
  await runNativeAppMenuCommand("browser.findInTabs", []);
  expect(notifyView).not.toHaveBeenCalled();
  expect(focusFrontView).not.toHaveBeenCalled();
});
