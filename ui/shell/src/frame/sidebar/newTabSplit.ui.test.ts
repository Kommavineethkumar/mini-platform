// @vitest-environment happy-dom
// The sidebar's New tab button: Option-click (Alt) adds a web page beside instead of a tab in place. The shell handles it, so it
// can say when there is no room; a plain click is the Browser's own New tab, unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const split = vi.hoisted(() => ({ add: vi.fn(() => true) }));
vi.mock("../../state/splitAdd", async (orig) => ({ ...(await orig<typeof import("../../state/splitAdd")>()), addToSplit: split.add }));
const call = vi.hoisted(() => ({ fn: vi.fn(async () => undefined) }));
vi.mock("../../state/toolbar", async (orig) => ({ ...(await orig<typeof import("../../state/toolbar")>()), toolbarCall: call.fn }));

import { apps, focusedId, layout, sidebarSheet } from "../../state/store";
import { toolbarStates } from "../../state/toolbar";
import { ThreadHeader } from "./Thread";

const BROWSER = "dev.mini.browser";
let root: HTMLElement;
const button = () => { const b = root.querySelector<HTMLButtonElement>(".sb-allapps"); if (!b) throw new Error("no New tab button"); return b; };
const click = (init: MouseEventInit = {}) => act(() => { button().dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "bv", appId: BROWSER, viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "bv";
  toolbarStates.value = { bv: { items: [{ id: "menu:newTab", title: "New tab", icon: "plus", shortcut: "Mod+T" }], menu: [] } } as never;
  sidebarSheet.value = true;
  act(() => render(h(ThreadHeader, { compact: true }), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); toolbarStates.value = {}; sidebarSheet.value = false; });

describe("New tab button in the sidebar", () => {
  it("a plain click asks the Browser for a new tab and adds no pane", () => {
    click();
    expect(call.fn).toHaveBeenCalledWith("bv", "toolbar.item", { id: "menu:newTab" });
    expect(split.add).not.toHaveBeenCalled();
  });
  it("an Alt-click adds a web page beside, handled by the shell, and does not ask the Browser", () => {
    click({ altKey: true });
    expect(split.add).toHaveBeenCalledWith("page");
    expect(call.fn).not.toHaveBeenCalled();
    expect(sidebarSheet.value).toBe(false);
  });
  it("a Shift-click is a plain click", () => {
    click({ shiftKey: true });
    expect(call.fn).toHaveBeenCalled();
    expect(split.add).not.toHaveBeenCalled();
  });
  it("the title carries the shortcut and the hint", () => {
    expect(button().title).toMatch(/^New tab \(.+\) · (⌥|Alt)-click: in a split$/);
  });
  it("stays beside Day, Groups and Tabs when the person chose one of them", () => {
    act(() => render(h(ThreadHeader, {}), root));
    const plus = root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]');
    expect(root.querySelector('[role="radio"]')).not.toBeNull();
    act(() => { plus?.click(); });
    expect(call.fn).toHaveBeenCalledWith("bv", "toolbar.item", { id: "menu:newTab" });
  });
});

it("the keyboard goes along to what History, Bookmarks and Downloads open, so Escape closes it and / searches it", async () => {
  toolbarStates.value = { bv: { items: [{ id: "menu:newTab", title: "New tab", icon: "plus" }, { id: "downloads", title: "Downloads", icon: "download" }],
    menu: [{ id: "menu:history", label: "History" }, { id: "menu:bookmarks", label: "Bookmarks" }] } } as never;
  act(() => render(h(ThreadHeader, { compact: true }), root));
  const frame = document.createElement("iframe"); frame.dataset.item = "bv"; document.body.appendChild(frame);
  try {
    for (const [name, id] of [["History", "menu:history"], ["Bookmarks", "menu:bookmarks"], ["Downloads", "downloads"]]) {
      const b = root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
      b?.focus();
      act(() => { b?.click(); });
      expect(call.fn).toHaveBeenLastCalledWith("bv", "toolbar.item", { id });
      await vi.waitFor(() => expect(document.activeElement).toBe(frame));
    }
  } finally { frame.remove(); }
});
