// @vitest-environment happy-dom
// The app button's menu offers "Open beside" only where a pane can go beside, and names the click that does the same.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";
import { AppSurfaceMenu } from "./AppSurfaceMenu";
import { apps, layout, maxPanes, winW } from "../state/store";
import { isPinned, togglePin } from "../state/launcher";
import { emptyLayout, type ViewItem } from "../state/layout";

vi.mock("../state/surfaces", () => ({ menuRows: () => [], setSurface: vi.fn(), surfaces: { value: [] }, wireSurfaces: vi.fn() }));

const notes = { id: "dev.mini.notes", enabled: true, scope: { kind: "user" }, manifest: { id: "dev.mini.notes", name: "Notes", entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [] } } as unknown as ShellApp;
const item = (id: string): ViewItem => ({ id, appId: "dev.mini.terminal", viewId: "main", slot: "pane" });
let root: HTMLElement;
const open = () => act(() => { render(h(AppSurfaceMenu, { a: notes, x: 10, y: 10, onClose: () => {} }), root); });
const entry = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => /Open beside|focused pane/.test(b.textContent ?? ""));

beforeEach(() => { root = document.createElement("div"); document.body.append(root); apps.value = [notes]; winW.value = 1600; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); layout.value = emptyLayout(); apps.value = []; });

it("names the modifier click for the platform and offers Open beside with a pane open", () => {
  layout.value = { mode: 1, items: [item("t1")] };
  open();
  const e = entry();
  expect(e).toBeDefined();
  expect(e?.textContent).toMatch(/Alt-click|⌥-click/);
});

it("offers nothing beside when there is no pane at all", () => {
  layout.value = emptyLayout();
  open();
  expect(entry()).toBeUndefined();
});

it("with the window full the entry says it replaces the focused pane, and still works", () => {
  winW.value = 900;
  const full = maxPanes.value;
  layout.value = { mode: 2, items: Array.from({ length: full }, (_, i) => item(`t${i}`)) };
  open();
  const e = entry();
  expect(e?.textContent).toContain("Open in the focused pane");
  expect(e?.hasAttribute("disabled")).toBe(false);
});

it("pins the app to the sidebar, and says Unpin once it is there", () => {
  const pin = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => /the sidebar$/.test(b.textContent ?? ""));
  if (isPinned(notes.id)) togglePin(notes);
  open();
  expect(pin()?.textContent).toBe("Pin to the sidebar");
  act(() => { pin()?.click(); });
  expect(isPinned(notes.id)).toBe(true);
  open();
  expect(pin()?.textContent).toBe("Unpin from the sidebar");
  act(() => { pin()?.click(); });
  expect(isPinned(notes.id)).toBe(false);
});
