// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PaneHeader } from "./Panes";
import { ICONS, IconButton } from "@mini/kit";
import { apps, titles } from "../state/store";

const root = document.createElement("div");
document.body.appendChild(root);
const item = { id: "t1", appId: "dev.mini.terminal", viewId: "main", slot: "pane" } as const;
afterEach(() => { act(() => render(null, root)); apps.value = []; titles.value = {}; vi.restoreAllMocks(); });

it("suppresses only an identical live title, retaining distinct titles and view controls", () => {
  apps.value = [{ id: item.appId, manifest: { name: "Terminal", views: [{ id: "main", title: "Terminal", slots: ["pane", "dock"] }] } } as never];
  titles.value = { t1: { title: "Terminal" } };
  act(() => render(h(PaneHeader, { item }), root));
  expect(root.querySelector(".phead")!.textContent).toBe("Terminal");
  expect(root.querySelector('[aria-label="Pop out"]')).not.toBeNull();
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="View options"]')!.click());
  expect(document.querySelector('[role="menu"][aria-label="View options"]')).not.toBeNull();
  expect(document.body.textContent).toContain("Close view");
  act(() => { titles.value = { t1: { title: "Session" } }; });
  expect(root.querySelector(".phead")!.textContent).toBe("Terminal/Session");
});

it("retains the Settings label and tooltip on its gear button", () => {
  const click = vi.fn();
  act(() => render(h(IconButton, { icon: "gear", label: "Settings", onClick: click }), root));
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!;
  expect(button.title).toBe(""); // only under the pointer, so the name is not read twice
  act(() => { button.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true })); });
  expect(button.title).toBe("Settings");
  expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(button.querySelector("svg")?.innerHTML).toBe(ICONS.gear);
  act(() => button.click());
  expect(click).toHaveBeenCalledOnce();
});
