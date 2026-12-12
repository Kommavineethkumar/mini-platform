// @vitest-environment happy-dom
// The Thread layout (Thread.tsx): the lens control and its per-app memory, the app header, the pane map, pane marks and the
// dimming of apps that are not on screen. Model: state/threadModel.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, sidebarSheet } from "../../state/store";
import { DEFAULT_LAYOUT, folded, lensByApp, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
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
  const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Filter tabs"]'), "The filter field");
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
