// @vitest-environment happy-dom
// The Thread layout (Thread.tsx): the lens control and its per-app memory, the app header, the pane map, pane marks and the
// dimming of apps that are not on screen. Model: state/threadModel.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, sidebarSheet } from "../../state/store";
import { DEFAULT_LAYOUT, folded, lensByApp, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
import { ThreadHeader, ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const at = (hour: number, minute = 0) => new Date(2026, 10, 10, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, lastActiveAt: at(14, 30), ...extra });
const ACTIONS = ["New tab", "New window", "Reopen tab", "Bookmark"].map((title, i) => ({ id: `a${i}`, title, icon: "plus", action: `act${i}` }));

/** Both halves of the layout, as the sidebar mounts them: the header under the search pill and the list. */
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));
const one = [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] as const;
const two = [...one, { id: "terminal-view", appId: "terminal", viewId: "main", slot: "pane" }] as const;

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [
    { id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], topbar: { actions: ACTIONS } } },
    { id: "terminal", enabled: true, scope: { kind: "local" }, manifest: { name: "Terminal", capabilities: [] } },
  ] as never;
  layout.value = { mode: 1, items: [...one] }; focusedId.value = "browser-view";
  sidebarEntries.value = [
    tab("Docs", { group: { id: "g", title: "Project" }, state: { active: true } }),
    tab("Spec", { group: { id: "g", title: "Project" } }),
    tab("Mail"),
    { appId: "terminal", id: "shell", kind: "session", title: "Shell", openedAt: at(14, 0), state: { active: false } },
  ];
  lensByApp.value = {}; folded.value = new Set();
  now.value = at(15, 0);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

const radios = () => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const radio = (label: string) => radios().find((r) => r.textContent?.startsWith(label));
const rowOf = (title: string) => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.querySelector(".sb-r .t")?.textContent === title);

it("has a lens control with Day selected for an app that publishes tabs, marked as chosen by the app", () => {
  act(() => render(h(Both, {}), root));
  const group = root.querySelector('[role="radiogroup"]');
  expect(group?.getAttribute("aria-label")).toBe("Sidebar view");
  expect(radios().map((r) => r.textContent)).toEqual(["Day", "Stacks", "Tabs"]);
  expect(radios().map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  expect(radio("Day")?.getAttribute("aria-label")).toBe("Day, chosen for this app");
  expect(root.querySelector(".th-auto")).not.toBeNull();
  expect(root.querySelector(".th-day .th-now")).not.toBeNull();
});

it("switches to Stacks, keeps the choice for the app and moves with the arrow keys", () => {
  act(() => render(h(Both, {}), root));
  act(() => radio("Stacks")?.click());
  expect(radio("Stacks")?.getAttribute("aria-checked")).toBe("true");
  expect(lensByApp.value).toEqual({ browser: "stacks" });
  expect(root.querySelector(".th-auto")).toBeNull();
  expect(root.querySelector(".th-day")).toBeNull();
  expect(root.querySelector(".th-group .th-ghead")?.getAttribute("aria-label")).toContain("Project");
  // The group holding the open tab is open; loose tabs come last.
  expect(rowOf("Docs")).toBeDefined();
  act(() => { root.querySelector('[role="radiogroup"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  expect(radio("Tabs")?.getAttribute("aria-checked")).toBe("true");
  expect([...root.querySelectorAll(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent)).toEqual(expect.arrayContaining(["Docs", "Mail", "Shell"]));
  act(() => root.querySelector<HTMLButtonElement>(".th-reset")?.click());
  expect(lensByApp.value).toEqual({});
  expect(radio("Day")?.getAttribute("aria-checked")).toBe("true");
});

it("names the focused app with up to three of its quick actions", () => {
  act(() => render(h(Both, {}), root));
  expect(root.querySelector(".th-app .nm")?.textContent).toBe("Browser");
  expect([...root.querySelectorAll(".th-app .sb-ib")].map((b) => b.getAttribute("aria-label"))).toEqual(["New tab", "New window", "Reopen tab"]);
  // A core page names itself in the same row, with no app actions, so the list below does not jump; the lens control stays.
  act(() => { layout.value = { mode: 1, items: [{ id: "settings", appId: "core", viewId: "settings", slot: "pane" }] }; focusedId.value = "settings"; });
  expect(root.querySelector(".th-app .nm")?.textContent).toBe("Settings");
  expect(root.querySelectorAll(".th-app .sb-ib")).toHaveLength(0);
  // Nothing focused yet: an empty row of the same height, hidden from assistive tech.
  act(() => { layout.value = { mode: 1, items: [] }; });
  expect(root.querySelector(".th-app")?.getAttribute("aria-hidden")).toBe("true");
  expect(radios()).toHaveLength(3);
});

it("draws the pane map only with two or more panes, and a cell focuses its pane", () => {
  act(() => render(h(Both, {}), root));
  expect(root.querySelector(".th-map")).toBeNull();
  act(() => { layout.value = { mode: 2, items: [...two] }; });
  expect(root.querySelector(".th-map")).not.toBeNull();
  const cells = [...root.querySelectorAll<HTMLButtonElement>(".th-cell")];
  expect(cells.map((c) => c.textContent)).toEqual(["Browser", "Terminal"]);
  expect(cells.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  act(() => cells[1]?.click());
  expect(focusedId.value).toBe("terminal-view");
  expect(root.querySelector(".th-cell[aria-pressed='true']")?.textContent).toBe("Terminal");
  act(() => { layout.value = { mode: 1, items: [...one] }; focusedId.value = "browser-view"; });
  expect(root.querySelector(".th-map")).toBeNull();
});

it("shows the map for a column and dock, then hides it when the dock closes", () => {
  act(() => render(h(Both, {}), root));
  act(() => { layout.value = { mode: 1, items: [...one, { id: "terminal-view", appId: "terminal", viewId: "main", slot: "dock" }] }; });
  expect([...root.querySelectorAll(".th-cell")].map((c) => c.textContent)).toEqual(["Browser", "Dock"]);
  expect(root.querySelector(".th-cell[data-dock]")).not.toBeNull();
  act(() => { layout.value = { mode: 1, items: [...one] }; });
  expect(root.querySelector(".th-map")).toBeNull();
});

it("marks a row that is on screen with its pane, and only when two or more panes are open", () => {
  sidebarEntries.value = [tab("Docs", { group: { id: "g", title: "Project" }, state: { active: true }, ownerInstance: "browser-view" }), tab("Spec", { group: { id: "g", title: "Project" }, ownerInstance: "browser-view" })];
  act(() => render(h(Both, {}), root));
  expect(root.querySelector(".th-pane")).toBeNull();
  act(() => { layout.value = { mode: 2, items: [...two] }; });
  const mark = rowOf("Docs")?.querySelector(".th-pane");
  expect(mark?.getAttribute("aria-label")).toBe("In left pane");
  expect(rowOf("Docs")?.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("in left pane");
  // A row that is not showing carries no mark.
  expect(rowOf("Spec")?.querySelector(".th-pane")).toBeNull();
});

it("steps back rows of an app that is not on screen, and brings them forward when its pane opens", () => {
  act(() => render(h(Both, {}), root));
  act(() => radio("Tabs")?.click());
  expect(rowOf("Docs")?.hasAttribute("data-back")).toBe(false);
  expect(rowOf("Mail")?.hasAttribute("data-back")).toBe(false);
  expect(rowOf("Shell")?.hasAttribute("data-back")).toBe(true);
  // Never hidden: the row is still there, in order.
  expect(rowOf("Shell")).toBeDefined();
  act(() => { layout.value = { mode: 2, items: [...two] }; });
  expect(rowOf("Shell")?.hasAttribute("data-back")).toBe(false);
});

it("sits under the search pill in the sidebar, which labels its list Thread", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  try {
    act(() => render(h(Sidebar, { sheet: true }), root));
    act(() => { sidebarLayout.value = "thread"; paletteOpen.value = false; sidebarSheet.value = true; });
    const top = root.querySelector(".sb-top");
    expect(top?.firstElementChild?.classList.contains("search-pill")).toBe(true);
    expect(top?.querySelector(".th-head [role='radiogroup']")).not.toBeNull();
    expect(root.querySelector(".sb-scroll")?.getAttribute("aria-label")).toBe("Thread");
    expect(root.querySelector(".sb-scroll .th-list")).not.toBeNull();
    // The apps row under the list is not drawn: favourites and "All apps" sit in the top block, as in Browser.
    expect(root.querySelector(".sb-apps")).toBeNull();
  } finally {
    sidebarLayout.value = DEFAULT_LAYOUT; paletteOpen.value = false; sidebarSheet.value = false; vi.unstubAllGlobals();
  }
});

it("filters the Tabs lens by typing, keeping recency order and counting the matches", () => {
  lensByApp.value = { browser: "tabs" };
  act(() => render(h(Both, {}), root));
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Filter tabs"]')!;
  expect(input.placeholder).toBe("Filter tabs");
  // The kit's search field (the same box as Library and Settings search), not a bare browser input.
  expect(input.type).toBe("search");
  expect(input.classList.contains("inp")).toBe(true);
  expect(input.closest(".sb-filter")?.querySelector("svg")).not.toBeNull();
  act(() => { input.value = "s"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(rowOf("Mail")).toBeUndefined();
  expect(rowOf("Docs")).toBeDefined();
  expect(root.querySelector('[role="status"]')?.textContent).toMatch(/^\d+ of \d+ tabs match$/);
});
