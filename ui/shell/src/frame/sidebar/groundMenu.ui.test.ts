// @vitest-environment happy-dom
// A right press on the sidebar's empty ground opens the sidebar's own menu under the pointer; on what has a menu of its own, or in
// the title bar, it does not.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { must } from "../../testSupport";
import { Sidebar } from "../Sidebar";

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "notes", enabled: true, scope: { kind: "local" }, manifest: { id: "notes", name: "Notes", capabilities: [], views: [{ id: "main", title: "Notes", slots: ["pane"], default: "pane" }] } }] as never;
  layout.value = { mode: 1, items: [] }; focusedId.value = null; winW.value = 1200; folded.value = new Set();
  sidebarLayout.value = "browser";
  sidebarEntries.value = [{ appId: "notes", id: "a", kind: "item", title: "Groceries" }];
});
afterEach(() => { act(() => render(null, root)); root.remove(); sidebarEntries.value = []; sidebarLayout.value = DEFAULT_LAYOUT; vi.unstubAllGlobals(); });

const right = (sel: string) => {
  const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 300 });
  act(() => { must(root.querySelector(sel), sel).dispatchEvent(ev); });
  return ev;
};
const menu = () => document.querySelector('[role=menu][aria-label="Sidebar"]');

it("opens on the empty room of the list and of the footer", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  expect(right("nav.sb-scroll").defaultPrevented).toBe(true);
  expect(menu()?.textContent).toContain("Layout:");
  act(() => render(null, root)); act(() => render(h(Sidebar, { sheet: false }), root));
  right(".sb-foot-room");
  expect(menu()).not.toBeNull();
});

it("leaves rows, buttons, the title bar and a sidebar that is still being set up alone", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  for (const sel of [".sb-item[data-entry]", ".search-pill", ".drag", ".sb-sechead"]) { right(sel); expect(menu(), sel).toBeNull(); }
  act(() => render(null, root)); act(() => render(h(Sidebar, { sheet: false, locked: true }), root));
  right(".sb-foot-room");
  expect(menu()).toBeNull();
});
