// @vitest-environment happy-dom
// "Home" in the command bar: the panes and the dock leave the screen, nothing is closed, Undo brings them back,
// and it is offered only when there is something in the way.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { apps, focusedId, layout } from "../state/store";
import { paletteCommands, runCommand } from "./commands";

const items: ShellLayout["items"] = [
  { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane", col: 0 }, { id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane", col: 1 },
  { id: "t1", appId: "dev.mini.terminal", viewId: "main", slot: "dock" }, { id: "s1", appId: "dev.mini.files", viewId: "main", slot: "sidebar-panel" },
];
const offered = () => paletteCommands().find((c) => c.name === "home.show")?.available();

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); apps.value = items.map((i) => ({ id: i.appId, enabled: true, scope: { kind: "local" }, manifest: { id: i.appId, name: i.appId, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Main", slots: ["pane"] }] } }) as never);
  layout.value = { ...emptyLayout(), mode: 2, items } as ShellLayout; focusedId.value = "b1"; });
afterEach(() => { apps.value = []; layout.value = emptyLayout(); vi.unstubAllGlobals(); });

it("clears the stage, and Undo puts it back", () => {
  expect(offered()).toBe(true);
  runCommand("home.show");
  expect(layout.value.items.map((i) => i.id)).toEqual(["s1"]);
  expect(layout.value.mode).toBe(1);
  expect(focusedId.value).toBeNull();
  expect(offered()).toBe(false);
  runCommand("layout.undo");
  expect(layout.value.items.map((i) => i.id)).toEqual(["n1", "b1", "t1", "s1"]);
  expect(layout.value.mode).toBe(2);
});
