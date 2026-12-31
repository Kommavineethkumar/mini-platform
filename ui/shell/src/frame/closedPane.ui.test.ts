// @vitest-environment happy-dom
// A pane closed by mistake comes back (Reopen closed pane), and an empty pane beside others can be closed from its own corner.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { COMMANDS, PALETTE_COMMANDS } from "./commands";
import { columnSlots, type ShellLayout, type ViewItem } from "../state/layout";
import { apps, closedPane, closedPanes, closeView, contexts, focusedId, layout, openView, reopenPane, setMode, winW } from "../state/store";
import { shortcutKey, shortcutOs } from "../state/shortcuts";
import { REOPEN_PANE } from "../state/shortcutsModel";
import { politeText, resetAnnouncements } from "../state/announce";

const app = (id: string) => ({ id, enabled: true, manifest: { name: id.toUpperCase(), views: [{ id: "main", title: id.toUpperCase(), slots: ["pane", "dock"] }] } }) as never;
const item = (appId: string, over: Partial<ViewItem> = {}): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot: "pane", ...over }) as ViewItem;
const shown = () => columnSlots(layout.value).map((c) => c?.appId ?? null);
const inWorkspace = (workspace: string) => { contexts.value = { local: [{ id: "w1", name: "One" }, { id: "w2", name: "Two" }], accounts: [], active: { workspace } } as never; };
const root = document.createElement("div");
document.body.appendChild(root);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1600;
  inWorkspace("w1");
  apps.value = [app("a"), app("b"), app("c")];
  closedPanes.value = [];
  resetAnnouncements();
  layout.value = { mode: 3, items: [item("a"), item("b", { params: { note: "n1" } }), item("c")] } as ShellLayout;
});
afterEach(() => { act(() => render(null, root)); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; closedPanes.value = []; contexts.value = null; vi.unstubAllGlobals(); });

it("brings back the pane closed last, in its column and with what it showed, then the one before it", async () => {
  closeView("b1");
  closeView("c1");
  expect(shown()).toEqual(["a"]);
  expect(reopenPane()).toBe("C");
  expect(shown()).toEqual(["a", "c"]);
  COMMANDS[REOPEN_PANE]?.();
  await Promise.resolve();
  expect(politeText.value).toBe("B is back.");
  expect(shown()).toEqual(["a", "b", "c"]);
  expect(layout.value.items.find((i) => i.appId === "b")?.params).toEqual({ note: "n1" });
  expect(reopenPane()).toBeNull();
});

it("panes that went with fewer columns come back too, and one opened again meanwhile is passed over", () => {
  setMode(1);
  expect(shown()).toEqual(["a"]);
  openView({ appId: "c", slot: "pane", placement: "beside" });
  expect(reopenPane()).toBe("B");
  expect(closedPane.value).toBeNull();
});

it("offers only what this workspace closed and still has", () => {
  const row = PALETTE_COMMANDS.find((c) => c.name === REOPEN_PANE);
  expect(row?.available()).toBe(false);
  closeView("b1");
  expect(row?.available()).toBe(true);
  expect(row?.sub).toBe("Bring back B");
  inWorkspace("w2");
  expect(row?.available()).toBe(false);
  inWorkspace("w1");
  apps.value = [app("a"), app("c")];
  expect(row?.available()).toBe(false);
});

it("in front of the Browser the key stays its tabs'", () => {
  const mac = shortcutOs === "mac";
  const press = () => new KeyboardEvent("keydown", { key: "T", code: "KeyT", shiftKey: true, ctrlKey: !mac, metaKey: mac, cancelable: true });
  expect(shortcutKey(press(), undefined, true)).toBe("default");
  expect(shortcutKey(press())).toBe("run");
});

it("an empty pane closes from its corner, and the only one has nothing to close", () => {
  layout.value = { mode: 3, items: [item("a"), item("c", { col: 2 })] } as ShellLayout;
  act(() => render(h(Panes, {}), root));
  const close = () => root.querySelector<HTMLButtonElement>('.slot-empty [aria-label="Close this pane"]');
  expect(shown()).toEqual(["a", null, "c"]);
  act(() => close()?.click());
  expect(shown()).toEqual(["a", "c"]);
  expect(root.querySelector(".slot-empty")).toBeNull();
  act(() => { layout.value = { mode: 1, items: [] }; });
  expect(root.querySelector(".slot-empty")).not.toBeNull();
  expect(close()).toBeNull();
});

it("closing the pane in front puts the one beside it in front, not the first", () => {
  focusedId.value = "c1";
  closeView("c1");
  expect(focusedId.value).toBe("b1");
  layout.value = { mode: 3, items: [item("a"), item("b"), item("c")] } as ShellLayout;
  focusedId.value = "a1";
  closeView("a1");
  expect(focusedId.value).toBe("b1");
});

it("a pane comes back as wide as it was", () => {
  layout.value = { mode: 2, items: [item("a", { size: 900 }), item("b", { size: 300 })] } as ShellLayout;
  closeView("b1");
  reopenPane();
  expect(layout.value.items.map((i) => [i.appId, i.size])).toEqual([["a", 900], ["b", 300]]);
  // The row was dragged to other widths meanwhile: it takes the share it had.
  closeView(layout.value.items[1]?.id ?? "");
  layout.value = { ...layout.value, items: layout.value.items.map((i) => ({ ...i, size: 600 })) };
  reopenPane();
  expect(layout.value.items.map((i) => i.size)).toEqual([600, 200]);
});

it("the dock comes back as tall as it was, and equal panes stay equal", () => {
  layout.value = { mode: 2, items: [item("a"), item("b"), item("c", { slot: "dock", size: 340 })] } as ShellLayout;
  closeView("c1");
  reopenPane();
  expect(layout.value.items.find((i) => i.slot === "dock")?.size).toBe(340);
  closeView("b1");
  expect(shown()).toEqual(["a"]);
  reopenPane();
  expect(layout.value.items.filter((i) => i.slot === "pane").map((i) => i.size)).toEqual([undefined, undefined]);
});
