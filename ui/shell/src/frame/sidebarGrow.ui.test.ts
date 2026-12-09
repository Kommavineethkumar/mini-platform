// @vitest-environment happy-dom
// Apps that grow (labs.grow) in the sidebar: an app button carries a tiny size mark and says the tile's sentence in its tooltip while
// the lab is on, and is exactly as before while it is off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, focusedId, layout, sidebarCollapsed, sidebarSheet, winW } from "../state/store";
import { labGrow } from "../state/labs";
import { __resetGrowForTests } from "../state/growStore";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  apps.value = [{ id: "dev.test.notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } } as never];
  winW.value = 1400; sidebarCollapsed.value = false; sidebarSheet.value = false;
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  labGrow.value = false;
  __resetGrowForTests();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); labGrow.value = false; __resetGrowForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const notesButton = () => root.querySelector<HTMLButtonElement>('.app-btn[aria-label="Notes"]');

it("shows no size mark with the lab off, and a size mark with its reason with the lab on", () => {
  act(() => render(h(Frame, {}), root));
  expect(notesButton()).not.toBeNull();
  expect(notesButton()?.closest(".app-wrap")?.hasAttribute("data-grow")).toBe(false);
  expect(notesButton()?.title).toBe("Notes");
  act(() => { labGrow.value = true; });
  const wrap = notesButton()?.closest<HTMLElement>(".app-wrap");
  expect(wrap?.dataset.grow).toBe("1");
  expect(notesButton()?.title).toBe("Notes: Small because you haven't opened it since Mini started watching today; it grows as you use it.");
  // The accessible name stays the app's name.
  expect(notesButton()?.getAttribute("aria-label")).toBe("Notes");
});
