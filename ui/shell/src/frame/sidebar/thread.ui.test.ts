// @vitest-environment happy-dom
// The Thread layout (Thread.tsx): the lens control and its per-app memory, the app header, the pane map, pane marks and the
// dimming of apps that are not on screen. Model: state/threadModel.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, sidebarWidth, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, lensByApp, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { labGravity } from "../../state/labs";
import { tabsSortPref } from "../../state/gravity";
import { Sidebar } from "../Sidebar";
import { sidebarCommand } from "./commands";
import { sbDragAll } from "./dnd";
import { ThreadHeader, ThreadList, tabTools } from "./Thread";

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
  tabTools.from = 0; // these tests are about the filter and sort themselves, on short lists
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
afterEach(() => { tabTools.from = 8; act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

const radios = () => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const radio = (label: string) => radios().find((r) => r.textContent?.startsWith(label));
const rowOf = (title: string) => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.querySelector(".sb-r .t")?.textContent === title);

it("while a tab is dragged, the sidebar shows where to pin it only when nothing is pinned yet", () => {
  sidebarLayout.value = "thread";
  const pinnable = { actions: [{ id: "pin", label: "Pin tab" }] };
  sidebarEntries.value = [tab("Docs", { order: 1, ...pinnable }), tab("Notes", { order: 2, ...pinnable })];
  act(() => render(h(Sidebar, { sheet: true }), root));
  const spot = () => root.querySelector(".sb-top > .sb-pinfirst");
  expect(spot()).toBeNull();
  try {
    act(() => { sbDragAll.value = sidebarEntries.value.slice(0, 1); });
    expect(spot()).toBeTruthy();
    act(() => { sidebarEntries.value = [tab("Pin", { order: 0, pinned: true }), ...sidebarEntries.value]; });
    expect(spot()).toBeNull();
    expect(root.querySelector('.sb-pin[aria-label="Pin"]')).toBeTruthy();
  } finally { sbDragAll.value = []; }
});

it("keeps ordered tabs ahead of split workspace items through activation and respects an explicit lens", () => {
  layout.value = { mode: 2, items: [...two] };
  const publish = (active: string) => {
    sidebarEntries.value = [
      tab("Chat", { appId: "terminal", kind: "chat", lastActiveAt: at(15) }),
      tab("Second", { order: 1, state: { active: active === "Second" } }),
      tab("First", { order: 0, lastActiveAt: at(7), state: { active: active === "First" } }),
      tab("Later", { order: 2, snoozedUntil: at(18) }),
    ];
  };
  publish("Second");
  act(() => render(h(Both, {}), root));
  const titles = () => [...root.querySelectorAll(".sb-item[data-entry] .sb-r .t")].map(el => el.textContent);
  expect(radio("Tabs")?.getAttribute("aria-checked")).toBe("true");
  expect(titles()).toEqual(["First", "Second", "Chat"]);
  const first = rowOf("First")?.querySelector(".sb-r");
  if (!first) throw new Error("Missing first tab");
  const reveal = vi.spyOn(first, "scrollIntoView");
  act(() => publish("First"));
  expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  expect(document.activeElement).not.toBe(first);
  expect(titles()).toEqual(["First", "Second", "Chat"]);
  act(() => { lensByApp.value = { browser: "day" }; });
  expect(radio("Day")?.getAttribute("aria-checked")).toBe("true");
});

it("falls back from a broken favicon and middle-closes a background tab without activating it", () => {
  const icon = "data:image/x-icon;base64,AAABAA==";
  sidebarEntries.value = [tab("First", { order: 0, state: { active: true } }), tab("Second", { order: 1, icon })];
  act(() => render(h(Both, {}), root));
  const row = rowOf("Second");
  const image = row?.querySelector("img");
  expect(image?.getAttribute("src")).toBe(icon);
  act(() => { image?.dispatchEvent(new Event("error")); });
  expect(row?.querySelector(".sb-fw svg")).toBeTruthy();
  act(() => { row?.querySelector(".sb-r")?.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true })); });
  expect(sidebarCommand).toHaveBeenCalledTimes(1);
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Second" }), "close");
});

it("has a lens control with Day selected for an app that publishes tabs, marked as chosen by the app", () => {
  act(() => render(h(Both, {}), root));
  const group = root.querySelector('[role="radiogroup"]');
  expect(group?.getAttribute("aria-label")).toBe("Sidebar view");
  expect(radios().map((r) => r.textContent)).toEqual(["Day", "Groups", "Tabs"]);
  expect(radios().map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  expect(radio("Day")?.getAttribute("aria-label")).toBe("Day, chosen for this app");
  expect(root.querySelector(".th-auto")).not.toBeNull();
  expect(root.querySelector(".th-day .th-now")).not.toBeNull();
});

it("switches to Groups (the stacks lens), keeps the choice for the app and moves with the arrow keys", () => {
  act(() => render(h(Both, {}), root));
  act(() => radio("Groups")?.click());
  expect(radio("Groups")?.getAttribute("aria-checked")).toBe("true");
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

it("puts what the top bar keeps under its More beside the lens, three at most, shown on hover or focus; the app's name is in the top bar", () => {
  act(() => render(h(Both, {}), root));
  const line = () => root.querySelector('.th-head [data-rest-scope]');
  const acts = () => [...(line()?.querySelectorAll(".sb-ib") ?? [])];
  expect(root.querySelector(".th-app")).toBeNull();
  expect(line()?.querySelector('[role="radiogroup"]')).not.toBeNull();
  expect(acts().map((b) => b.getAttribute("aria-label"))).toEqual(["New window", "Reopen tab", "Bookmark"]);
  expect(acts().every((b) => b.getAttribute("data-rest") === "hover")).toBe(true);
  // The three words always show, so the switch reads as one; only its dot waits for hover or focus.
  expect(radios().map((r) => r.getAttribute("data-rest"))).toEqual(radios().map(() => null));
  // A core page has no app actions; nothing focused yet, the same. The lens control stays.
  act(() => { layout.value = { mode: 1, items: [{ id: "settings", appId: "core", viewId: "settings", slot: "pane" }] }; focusedId.value = "settings"; });
  expect(acts()).toHaveLength(0);
  expect(root.querySelector(".th-app")).toBeNull();
  act(() => { layout.value = { mode: 1, items: [] }; });
  expect(acts()).toHaveLength(0);
  expect(radios()).toHaveLength(3);
});

it("keeps room for the views: a narrow sidebar leaves quick actions to the top bar, and the chosen view's name is never cut", () => {
  const was = sidebarWidth.value, css = document.head.appendChild(document.createElement("style"));
  css.textContent = readFileSync("src/frame/sidebar/thread.css", "utf8");
  try {
    act(() => render(h(Both, {}), root));
    const shown = (width: number) => { act(() => { sidebarWidth.value = width; }); return root.querySelectorAll(".th-head [data-rest-scope] > .sb-ib").length; };
    expect([200, 212, 248, 274, 320].map(shown)).toEqual([0, 1, 2, 3, 3]);
    expect(radios().map((r) => getComputedStyle(r).flexShrink)).toEqual(radios().map((r) => (r.getAttribute("aria-checked") === "true" ? "0" : "1")));
  } finally { css.remove(); act(() => { sidebarWidth.value = was; }); }
});

it("marks a page of Mini in the pane map with the page's own icon", () => {
  act(() => render(h(Both, {}), root));
  const pageMark = (viewId: string) => { act(() => { layout.value = { mode: 2, items: [{ ...two[0], id: "page", appId: "core", viewId }, two[1]] }; }); return root.querySelector(".th-cell svg")?.innerHTML; };
  const bell = pageMark("reminders"), gear = pageMark("settings");
  expect(bell).toBeTruthy();
  expect(gear).not.toBe(bell);
  act(() => { layout.value = { mode: 1, items: [...one] }; });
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

it("gives ordered tabs the sidebar and keeps workspace rows and explicit lenses accessible", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const icon = "data:image/x-icon;base64,AAABAA==";
  const previousSort = tabsSortPref.peek(), previousGravity = labGravity.peek();
  try {
    labGravity.value = true;
    tabsSortPref.value = "weight";
    sidebarLayout.value = "thread";
    sidebarEntries.value = [
      tab("Notes", { order: 2 }),
      tab("Docs", { order: 1, icon, state: { active: true } }),
      tab("Pin", { order: 0, pinned: true }),
      { appId: "terminal", id: "chat", kind: "chat", title: "Chat" },
    ];
    apps.value = apps.value.map((a) => ({ ...a, manifest: { ...a.manifest, entry: { ui: "ui/index.html" }, views: [{ id: "main", title: a.manifest.name, slots: ["pane"], default: "pane" }] } })) as never;
    act(() => render(h(Sidebar, { sheet: true }), root));
    expect(rowOf("Docs")?.querySelector("img")?.getAttribute("src")).toBe(icon);
    expect(root.querySelector('.sb-pin[aria-label="Pin"]')).toBeTruthy();
    expect(root.querySelector(".th-lens")).toBeNull();
    // The search, the pins and the app icons are the ones the whole sidebar has, in the same order, so nothing moves under the pointer.
    const top = () => [...root.querySelectorAll(".sb-top > .search-pill, .sb-top > .sb-pins button")].map((el) => el.getAttribute("aria-label"));
    const focusedTop = top();
    expect(focusedTop[0]).toContain("Search, open or ask");
    expect(focusedTop).toContain("Pin");
    expect(focusedTop.some((name) => name?.startsWith("All apps"))).toBe(true);
    expect(root.querySelector(".sb-top > .search-pill + .th-head + .sb-pins")).toBeTruthy();
    expect(root.querySelectorAll(".th-workspace button").length).toBe(1);
    const titles = () => [...root.querySelectorAll(".th-list .sb-r .t")].map((el) => el.textContent);
    expect(titles()).toEqual(["Docs", "Notes"]);
    act(() => { sidebarEntries.value = sidebarEntries.value.map((e) => ({ ...e, state: { active: e.title === "Notes" } })); });
    expect(titles()).toEqual(["Docs", "Notes"]);
    expect(rowOf("Chat")).toBeUndefined();
    const toggle = () => root.querySelector<HTMLButtonElement>(".th-workspace button");
    act(() => toggle()?.click());
    expect(rowOf("Chat")).toBeTruthy();
    expect(top()).toEqual(focusedTop);
    expect(root.querySelector(".th-sort")).toBeTruthy();
    expect(radio("Tabs")?.getAttribute("aria-checked")).toBe("true");
    act(() => toggle()?.click());
    expect(rowOf("Chat")).toBeUndefined();
    act(() => { lensByApp.value = { browser: "day" }; });
    expect(radio("Day")?.getAttribute("aria-checked")).toBe("true");
    expect(toggle()).toBeNull();
  } finally {
    tabsSortPref.value = previousSort;
    labGravity.value = previousGravity;
    sidebarLayout.value = DEFAULT_LAYOUT;
    vi.unstubAllGlobals();
  }
});

it("sits under the search pill in the sidebar, which labels its list Thread", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  try {
    act(() => render(h(Sidebar, { sheet: true }), root));
    act(() => { sidebarLayout.value = "thread"; paletteOpen.value = false; sidebarSheet.value = true; });
    const top = root.querySelector(".sb-top");
    expect(top?.firstElementChild?.classList.contains("search-pill")).toBe(true);
    expect(top?.querySelector(".th-head [role='radiogroup']")).not.toBeNull();
    expect(root.querySelector(".sb-scroll")?.getAttribute("aria-label")).toBe("Tabs and items");
    expect(root.querySelector(".sb-scroll .th-list")).not.toBeNull();
    // The apps row under the list is not drawn: favourites and "All apps" sit in the top block, as in Browser.
    expect(root.querySelector(".sb-apps")).toBeNull();
  } finally {
    sidebarLayout.value = DEFAULT_LAYOUT; paletteOpen.value = false; sidebarSheet.value = false; vi.unstubAllGlobals();
  }
});

it("keeps a short Tabs list plain: the filter and sort show only once the list is long (Simple first)", () => {
  tabTools.from = 8;
  lensByApp.value = { browser: "tabs" };
  act(() => render(h(Both, {}), root));
  expect(root.querySelector('input[aria-label="Filter tabs"]')).toBeNull();
  expect(root.querySelector('[aria-label="Sort tabs"]')).toBeNull();
  sidebarEntries.value = [...sidebarEntries.value, ...["A", "B", "C", "D", "E"].map((t) => tab(t))];
  act(() => render(h(Both, {}), root));
  expect(root.querySelector('input[aria-label="Filter tabs"]')).not.toBeNull();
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

// ---------------------------------------------------------------- TAB-14: filter by typing (state/tabFilter.ts)

describe("the Tabs lens filter (TAB-14)", () => {
  const must = <T,>(x: T | null | undefined, what: string): T => { if (x == null) throw new Error(`${what} is not there`); return x; };
  const field = () => must(root.querySelector<HTMLInputElement>(".sb-filter input"), "The filter field");
  const type = (v: string) => act(() => { const i = field(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
  const key = (el: Element, k: string, extra: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra })); });
  const status = () => root.querySelector<HTMLElement>('.sb-filter + [role="status"]');
  const shown = () => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
  const button = (title: string) => must(rowOf(title)?.querySelector<HTMLElement>(".sb-r"), title);

  beforeEach(() => {
    lensByApp.value = { browser: "tabs" };
    sidebarEntries.value = [
      tab("Docs", { url: "https://docs.example.com/a", group: { id: "g", title: "Project" }, state: { active: true } }),
      tab("Pull requests", { url: "https://www.github.com/mini/pulls" }),
      tab("Mail", { url: "https://mail.example.com" }),
      tab("Café notes", { url: "https://notes.example.org", lastActiveAt: at(9, 0) }),
    ];
  });

  it.each([false, true])("opens Browser tab search on demand, restores focus and switches results (sheet %s)", (sheet) => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const appId = "dev.mini.browser";
    const width = winW.peek();
    try {
      winW.value = sheet ? 800 : 1440;
      apps.value = apps.value.map((app) => app.id === "browser" ? { ...app, id: appId } : app);
      layout.value = { mode: 1, items: [{ ...one[0], appId }] };
      sidebarLayout.value = "thread";
      sidebarSheet.value = sheet;
      sidebarEntries.value = sidebarEntries.value.map((e, order) => ({ ...e, appId, order }));
      act(() => render(h(Sidebar, { sheet }), root));
      const trigger = must(root.querySelector<HTMLButtonElement>('button[aria-label="Search tabs"]'), "Search tabs");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(root.querySelector(".sb-filter input")).toBeNull();
      act(() => trigger.click());
      expect(document.activeElement).toBe(field());
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(field().getAttribute("aria-label")).toBe("Search tabs");
      type("example.com");
      expect(shown()).toEqual(["Docs", "Mail"]);
      key(field(), "ArrowDown");
      expect(document.activeElement).toBe(button("Docs"));
      key(button("Docs"), "Escape");
      expect(document.activeElement).toBe(trigger);
      expect(sidebarSheet.value).toBe(sheet);
      expect(root.querySelector(".sb-filter input")).toBeNull();
      expect(shown()).toHaveLength(4);
      key(button("Mail"), "/");
      expect(document.activeElement).toBe(field());
      expect(field().value).toBe("");
      type("github");
      key(field(), "Escape", { isComposing: true });
      expect(document.activeElement).toBe(field());
      key(field(), "Escape");
      expect(document.activeElement).toBe(trigger);
      expect(root.querySelector(".sb-filter input")).toBeNull();
      act(() => trigger.click());
      expect(field().value).toBe("");
      type("github");
      key(field(), "Enter");
      expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Pull requests" }), "activate");
      expect(root.querySelector(".sb-filter input")).toBeNull();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      act(() => trigger.click());
      type("github");
      act(() => { sidebarEntries.value = sidebarEntries.value.map(e => ({ ...e, title: e.id === "Docs" ? "Docs updated" : e.title })); });
      expect(field().value).toBe("github");
      act(() => { sidebarEntries.value = sidebarEntries.value.map(e => ({ ...e, state: { active: e.id === "Mail" } })); });
      expect(root.querySelector(".sb-filter input")).toBeNull();
      expect(shown()).toHaveLength(4);
      expect(rowOf("Mail")?.classList.contains("sel")).toBe(true);
      act(() => { sidebarEntries.value = sidebarEntries.value.map(e => e.id === "Docs" ? { ...e, title: "Mail archive" } : e); });
      act(() => trigger.click());
      type("mail");
      expect(shown()).toEqual(["Mail", "Mail archive"]);
      key(field(), "Enter");
      expect(sidebarCommand).toHaveBeenLastCalledWith(expect.objectContaining({ id: "Mail" }), "activate");
      act(() => trigger.click());
      type("github");
      act(() => render(null, root));
      act(() => render(h(Sidebar, { sheet }), root));
      expect(root.querySelector(".sb-filter input")).toBeNull();
      expect(shown()).toHaveLength(4);
    } finally {
      winW.value = width;
      sidebarSheet.value = false;
      vi.unstubAllGlobals();
    }
  });

  describe.each([false, true])("Browser sidebar Search tabs Enter (sheet %s)", (sheet) => {
    const cases: [string, KeyboardEventInit, boolean][] = [
      ["Shift", { shiftKey: true }, false],
      ["Alt", { altKey: true }, false],
      ["Control", { ctrlKey: true }, false],
      ["Command", { metaKey: true }, false],
      ["composition", { isComposing: true }, false],
      ["repeat", { repeat: true }, true],
    ];
    it.each(cases)("leaves %s Enter out of tab selection", (_name, init, consumed) => {
      vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
      const appId = "dev.mini.browser";
      const width = winW.peek();
      try {
        winW.value = sheet ? 800 : 1440;
        apps.value = apps.value.map((app) => app.id === "browser" ? { ...app, id: appId } : app);
        layout.value = { mode: 1, items: [{ ...one[0], appId }] };
        sidebarLayout.value = "thread";
        sidebarSheet.value = sheet;
        sidebarEntries.value = sidebarEntries.value.map((entry, order) => ({ ...entry, appId, order }));
        act(() => render(h(Sidebar, { sheet }), root));
        const trigger = must(root.querySelector<HTMLButtonElement>('button[aria-label="Search tabs"]'), "Search tabs");
        act(() => trigger.click());
        const input = field();
        type("github");
        expect(shown()).toEqual(["Pull requests"]);
        const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
        act(() => { input.dispatchEvent(event); });
        expect(event.defaultPrevented).toBe(consumed);
        expect(sidebarCommand).not.toHaveBeenCalled();
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        expect(field()).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("github");
        key(input, "Enter");
        expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "Pull requests" }), "activate");
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
      } finally {
        winW.value = width;
        sidebarSheet.value = false;
        vi.unstubAllGlobals();
      }
    });
  });

  it("finds rows by title or site, ignoring case and accents, and keeps their order", () => {
    act(() => render(h(Both, {}), root));
    expect(shown()).toEqual(["Docs", "Pull requests", "Mail"]);
    type("EXAMPLE.COM");
    expect(shown()).toEqual(["Docs", "Mail"]);
    type("github");
    expect(shown()).toEqual(["Pull requests"]);
    // An older row folded into Earlier is searched too, and the Earlier fold steps aside while filtering.
    type("cafe");
    expect(shown()).toEqual(["Café notes"]);
    expect(rowOf("Café notes")?.classList.contains("dim")).toBe(true);
    expect(root.querySelector('[aria-label^="Earlier"]')).toBeNull();
    expect(status()?.textContent).toBe("1 of 4 tabs match");
  });

  it("says the count politely, and says plainly when nothing matches", () => {
    act(() => render(h(Both, {}), root));
    // The live region is there before any typing (so the first count is heard), empty and unseen.
    expect(status()?.getAttribute("aria-live")).toBe("polite");
    expect(status()?.getAttribute("aria-atomic")).toBe("true");
    expect(status()?.textContent).toBe("");
    expect(status()?.classList.contains("sr-only")).toBe(true);
    type("mail");
    expect(status()?.textContent).toBe("1 of 4 tabs match");
    expect(status()?.classList.contains("sr-only")).toBe(false);
    type("nothing like this");
    expect(shown()).toEqual([]);
    expect(status()?.textContent).toBe("No tabs match");
    expect(root.querySelector(".sb-empty")).toBeNull();
  });

  it("Escape clears the field first, then leaves it for the row in front", () => {
    act(() => render(h(Both, {}), root));
    // The field keeps its Escapes: nothing further up (a sheet, the layout editor) takes them too.
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    field().focus();
    type("mail");
    key(field(), "Escape");
    expect(field().value).toBe("");
    expect(shown()).toEqual(["Docs", "Pull requests", "Mail"]);
    expect(document.activeElement).toBe(field());
    key(field(), "Escape");
    expect(document.activeElement).toBe(button("Docs"));
    document.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
  });

  it("clears when the person leaves the Tabs lens", () => {
    act(() => render(h(Both, {}), root));
    type("mail");
    act(() => radio("Day")?.click());
    expect(root.querySelector('input[aria-label="Filter tabs"]')).toBeNull();
    act(() => radio("Tabs")?.click());
    expect(field().value).toBe("");
    expect(shown()).toEqual(["Docs", "Pull requests", "Mail"]);
  });

  it("the clear button empties the field and keeps the keyboard there", () => {
    act(() => render(h(Both, {}), root));
    expect(root.querySelector('[aria-label="Clear filter"]')).toBeNull();
    type("doc");
    act(() => must(root.querySelector<HTMLButtonElement>('[aria-label="Clear filter"]'), "Clear filter").click());
    expect(field().value).toBe("");
    expect(document.activeElement).toBe(field());
    expect(root.querySelector('[aria-label="Clear filter"]')).toBeNull();
  });

  it("arrow keys move from the field into the matches and back, and Escape on a match returns to the field", () => {
    act(() => render(h(Both, {}), root));
    field().focus();
    type("example.com");
    key(field(), "ArrowDown");
    expect(document.activeElement).toBe(button("Docs"));
    key(button("Docs"), "ArrowDown");
    expect(document.activeElement).toBe(button("Mail"));
    key(button("Mail"), "ArrowDown");
    expect(document.activeElement).toBe(button("Mail"));
    key(button("Mail"), "ArrowUp");
    expect(document.activeElement).toBe(button("Docs"));
    key(button("Docs"), "ArrowUp");
    expect(document.activeElement).toBe(field());
    key(field(), "ArrowDown");
    key(button("Docs"), "Escape");
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("example.com");
  });

  it("jumps to either end of the compact matches without activating a tab or taking text-editing keys", () => {
    sidebarEntries.value = [
      tab("Docs 1", { order: 1 }), tab("Docs 2", { order: 2 }), tab("Docs 3", { order: 3 }),
      tab("Mail", { order: 4 }), tab("Later", { order: 5, snoozedUntil: at(18) }),
    ];
    act(() => render(h(ThreadList, { onMenu: vi.fn(), tabScope: "browser" }), root));
    act(() => root.querySelector<HTMLButtonElement>(".th-later button")?.click());
    field().focus();
    type("docs");
    key(field(), "End");
    key(field(), "ArrowUp", { isComposing: true });
    key(field(), "ArrowUp", { shiftKey: true });
    expect(document.activeElement).toBe(field());
    key(field(), "ArrowUp");
    expect(document.activeElement).toBe(button("Docs 3"));
    key(button("Docs 3"), "Home");
    expect(document.activeElement).toBe(button("Docs 1"));
    key(button("Docs 1"), "End");
    expect(document.activeElement).toBe(button("Docs 3"));
    key(button("Docs 3"), "Escape");
    type("no match");
    key(field(), "ArrowUp");
    expect(document.activeElement).toBe(field());
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("keeps an app's new rows over its tabs while only its tabs are shown, and lets go of them for a search or once they are seen", () => {
    const item = (id: string, over: Partial<SbEntry> = {}) => tab(id, { kind: "item", private: true, group: { id: "updates", title: "Page updates" }, state: { unread: true }, ...over });
    sidebarEntries.value = [tab("Docs", { order: 1 }), item("Timetable", { order: 1 }), item("Concert", { order: 0 }), item("Old note", { state: {} })];
    act(() => render(h(ThreadList, { onMenu: vi.fn(), tabScope: "browser" }), root));
    const rows = () => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].map((el) => el.dataset.entry?.split("\u001f").pop());
    expect(rows()).toEqual(["Concert", "Timetable", "Docs"]);
    // Nothing there to put away until later: the row offers its own actions, a tab still offers Snooze.
    expect([...root.querySelectorAll('[aria-label^="Snooze"]')].map((el) => el.getAttribute("aria-label"))).toEqual(["Snooze Docs"]);
    expect([...root.querySelectorAll(".sb-sechead")].map((el) => el.textContent)).toEqual(expect.arrayContaining(["Page updates", "Tabs"]));
    act(() => { sidebarEntries.value = sidebarEntries.value.filter((e) => e.kind === "tab"); });
    expect(rows()).toEqual(["Docs"]);
    expect(root.textContent).not.toContain("Page updates");
  });

  it("moves between adjacent tab buttons without collecting the whole list on every keypress", () => {
    sidebarEntries.value = Array.from({ length: 100 }, (_, order) => tab(`Tab ${order}`, { order }));
    act(() => render(h(ThreadList, { onMenu: vi.fn(), tabScope: "browser" }), root));
    field().focus();
    type("tab");
    const list = must(root.querySelector(".th-list"), "Tab list");
    const scan = vi.spyOn(list, "querySelectorAll");
    const first = button("Tab 49"), next = button("Tab 50");
    key(field(), "ArrowDown");
    expect(document.activeElement).toBe(button("Tab 0"));
    first.focus();
    key(first, "ArrowDown");
    expect(document.activeElement).toBe(next);
    key(next, "ArrowUp");
    expect(document.activeElement).toBe(first);
    field().focus();
    key(field(), "Enter");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Tab 0" }), "activate");
    expect(scan).not.toHaveBeenCalled();
  });

  it("a row lifted with Space keeps the arrows and Escape for its own move (TAB-31)", async () => {
    const { sidebarCommand } = await import("./commands");
    act(() => render(h(Both, {}), root));
    field().focus();
    type("example.com");
    button("Mail").focus();
    key(button("Mail"), " ");
    expect(rowOf("Mail")?.classList.contains("kb-lifted")).toBe(true);
    key(button("Mail"), "ArrowUp");
    // The placeholder moved; focus did not step to the row above.
    expect(document.activeElement).toBe(button("Mail"));
    expect(root.querySelector<HTMLElement>(".sb-item[data-drop]")).not.toBeNull();
    key(button("Mail"), "Escape");
    // Escape put the row back; it did not go on to the filter field.
    expect(document.activeElement).toBe(button("Mail"));
    expect(rowOf("Mail")?.classList.contains("kb-lifted")).toBe(false);
    expect(root.querySelector<HTMLElement>(".sb-item[data-drop]")).toBeNull();
    expect(sidebarCommand).not.toHaveBeenCalled();
    // Not lifted, the lens's own keys are back.
    key(button("Mail"), "ArrowUp");
    expect(document.activeElement).not.toBe(button("Mail"));
  });

  it("Enter in the field opens the first match; Enter on a match opens that one", async () => {
    const { sidebarCommand } = await import("./commands");
    act(() => render(h(Both, {}), root));
    field().focus();
    type("example");
    key(field(), "Enter");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Docs" }), "activate");
    vi.mocked(sidebarCommand).mockClear();
    // With nothing matching, Enter does nothing.
    type("zzz");
    key(field(), "Enter");
    expect(sidebarCommand).not.toHaveBeenCalled();
    // A match is a button: Enter presses it, which opens the tab.
    type("mail");
    act(() => button("Mail").click());
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Mail" }), "activate");
  });

  it("only the Tabs lens has the field, and typing in it leaves the search pill and palette alone (TAB-28)", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    try {
      lensByApp.value = { browser: "day" };
      act(() => render(h(Sidebar, { sheet: true }), root));
      act(() => { sidebarLayout.value = "thread"; paletteOpen.value = false; sidebarSheet.value = true; });
      expect(root.querySelector('input[aria-label="Filter tabs"]')).toBeNull();
      act(() => { lensByApp.value = { browser: "tabs" }; });
      type("mail");
      key(field(), "m");
      expect(paletteOpen.value).toBe(false);
      // The pill still opens the palette, as before.
      act(() => must(root.querySelector<HTMLButtonElement>(".search-pill"), "The search pill").click());
      expect(paletteOpen.value).toBe(true);
    } finally {
      sidebarLayout.value = DEFAULT_LAYOUT; paletteOpen.value = false; sidebarSheet.value = false; vi.unstubAllGlobals();
    }
  });
});

it("keeps a tab with something new in sight while the ungrouped tabs are folded, and lists an app's items under the name they share", () => {
  sidebarEntries.value = [
    tab("Docs", { group: { id: "g", title: "Project" }, state: { active: true } }), tab("Mail"), tab("Library", { state: { unread: true } }),
    tab("Ferry", { id: "update:f", kind: "item", private: true, group: { id: "updates", title: "Page updates" }, state: { unread: true } }),
  ];
  act(() => render(h(Both, {}), root));
  expect(rowOf("Library")).toBeDefined();
  expect(rowOf("Mail")).toBeUndefined();
  expect(root.textContent).toContain("Page updates");
  act(() => { sidebarEntries.value = sidebarEntries.value.map((e) => ({ ...e, state: undefined })); });
  expect(rowOf("Library")).toBeUndefined();
});
