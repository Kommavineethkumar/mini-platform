// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, sidebarSheet } from "../../state/store";
import { chosenPile, folded, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { Sidebar } from "../Sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { DayList } from "./Day";
import { ArcList } from "./Arc";
import { StacksList } from "./Stacks";
import { EntryRow } from "./rows";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const entry = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } } as never];
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = []; chosenPile.value = null; folded.value = new Set();
  now.value = new Date(2026, 10, 10, 15, 0).getTime();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

it("keeps search above each layout and opens the palette from the sheet", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  try {
    act(() => render(h(Sidebar, { sheet: true }), root));
    for (const layout of ["rooms", "browser", "day", "stacks", "zero", "sites"] as const) {
      act(() => { sidebarLayout.value = layout; paletteOpen.value = false; sidebarSheet.value = true; });
      const search = root.querySelector<HTMLButtonElement>(".sb-top .search-pill")!;
      expect(search).not.toBeNull();
      expect(search.parentElement?.firstElementChild).toBe(search);
      if (layout === "day") expect(root.querySelector(".sb-dayh")).not.toBeNull();
      act(() => search.click());
      expect(paletteOpen.value).toBe(true);
      expect(sidebarSheet.value).toBe(false);
    }
  } finally {
    sidebarLayout.value = "browser"; paletteOpen.value = false; sidebarSheet.value = false; vi.unstubAllGlobals();
  }
});

it("keeps a pinned tab in sight in every layout that leaves it out of its list, once", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  sidebarEntries.value = [entry("Kept", { pinned: true, order: 0 }), entry("Other", { order: 1 })];
  act(() => render(h(Sidebar, { sheet: true }), root));
  for (const variant of ["thread", "browser", "day", "stacks", "sites"] as const) {
    act(() => { sidebarLayout.value = variant; });
    expect([...root.querySelectorAll('.sb-pin[aria-label="Kept"], .sb-r[aria-label="Kept"]')], variant).toHaveLength(1);
  }
  act(() => { sidebarLayout.value = "day"; sidebarEntries.value = [entry("Other", { order: 1 })]; });
  expect(root.querySelector(".sb-pins")).toBeNull();
  sidebarLayout.value = "browser"; vi.unstubAllGlobals();
});

it("only marks the focused view's row current across every layout, Rooms included", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = ["browser", "terminal"].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name: id, capabilities: [] } })) as never;
  sidebarEntries.value = [entry("Google", { state: { active: true } }), entry("Shell", { appId: "terminal", state: { active: true } })];
  layout.value = { mode: 2, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }, { id: "terminal-view", appId: "terminal", viewId: "main", slot: "pane" }] };
  act(() => render(h(Sidebar, { sheet: true }), root));
  for (const variant of ["rooms", "browser", "day", "stacks", "zero", "sites"] as const) {
    act(() => { sidebarLayout.value = variant; focusedId.value = "terminal-view"; });
    expect([...root.querySelectorAll('[aria-current="true"]')].map((e) => e.getAttribute("aria-label"))).toEqual(["Shell"]);
    act(() => { focusedId.value = "browser-view"; });
    expect([...root.querySelectorAll('[aria-current="true"]')].map((e) => e.getAttribute("aria-label"))).toEqual(["Google"]);
  }
  sidebarLayout.value = "browser"; vi.unstubAllGlobals();
});

it("folds earlier Source tabs and activates them after reopening", () => {
  sidebarEntries.value = [entry("Earlier tab", { lastActiveAt: new Date(2026, 10, 10, 9).getTime() })];
  act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
  // Its app is open, so the tabs are under the app's row and not in a section of their own.
  expect(root.querySelector(".sb-openapp .t")?.textContent).toBe("Browser");
  const fold = root.querySelector<HTMLButtonElement>('[aria-label="Earlier today, 1 tab"]')!;
  expect(fold.getAttribute("aria-expanded")).toBe("true");
  act(() => fold.click());
  expect(root.querySelector('[aria-label="Earlier tab"]')).toBeNull();
  act(() => fold.click());
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="Earlier tab"]')!.click());
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Earlier tab" }), "activate");
});

it("keeps chats ordered on activation, but reorders when activity changes", () => {
  const t = now.value;
  sidebarEntries.value = [
    entry("Newer", { kind: "chat", lastActiveAt: t + 30, state: { active: true } }),
    entry("Older", { kind: "chat", lastActiveAt: t + 10 }),
    entry("Run", { kind: "run", parentId: "Older", lastActiveAt: t + 10 }),
    entry("Middle", { kind: "chat", lastActiveAt: t + 20 }),
  ];
  vi.mocked(sidebarCommand).mockImplementation(async (e, cmd) => {
    if (cmd === "activate") sidebarEntries.value = sidebarEntries.value.map((item) => ({ ...item, state: { ...item.state, active: item.id === (e.parentId ?? e.id) } }));
  });
  act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
  const order = () => [...root.querySelectorAll(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
  expect(order()).toEqual(["Newer", "Middle", "Older", "Run"]);
  act(() => root.querySelector<HTMLButtonElement>('[aria-label="Run"]')!.click());
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Run" }), "activate");
  expect(order()).toEqual(["Newer", "Middle", "Older", "Run"]);
  expect(root.querySelector('[aria-label="Older"]')?.getAttribute("aria-current")).toBe("true");
  act(() => { sidebarEntries.value = sidebarEntries.value.map((e) => e.id === "Older" ? { ...e, lastActiveAt: t + 40 } : e); });
  expect(order()).toEqual(["Older", "Run", "Newer", "Middle"]);
});

it("shows snoozed state accessibly without claiming automatic history filing", () => {
  sidebarEntries.value = [entry("Later tab", { snoozedUntil: now.value + 3600000 })];
  act(() => render(h(DayList, { onMenu: vi.fn() }), root));
  expect(root.textContent).not.toContain("2 AM");
  expect(root.querySelector('[aria-label*="Snoozed until"]')).not.toBeNull();
});

it("shows loose tabs and returns to the selected stack", () => {
  sidebarEntries.value = [entry("Grouped", { group: { id: "g", title: "Project" }, state: { active: true } }), entry("Loose")];
  act(() => render(h(StacksList, { onMenu: vi.fn() }), root));
  expect(root.querySelector(".sb-stackh .nm")?.textContent).toBe("Project");
  act(() => root.querySelector<HTMLButtonElement>('[title="Show the loose tabs"]')!.click());
  expect(root.querySelector(".sb-stackh .nm")?.textContent).toBe("Tabs");
  expect(root.querySelector(".sb-onscreen")?.textContent).toContain("Loose");
  act(() => root.querySelector<HTMLButtonElement>(".sb-pilerow")!.click());
  expect(root.querySelector(".sb-stackh .nm")?.textContent).toBe("Project");
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Grouped" }), "activate");
});

it("exposes row state and opens its menu from the keyboard", () => {
  const onMenu = vi.fn();
  const e = entry("Audio", { state: { audible: true, unread: true, loading: true } });
  act(() => render(h(EntryRow, { node: { entry: e, children: [] }, onMenu }), root));
  const button = root.querySelector<HTMLButtonElement>(".sb-r")!;
  expect(button.getAttribute("aria-label")).toContain("playing audio, loading, unread");
  act(() => { button.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true })); });
  expect(onMenu).toHaveBeenCalledWith(expect.objectContaining({ e }));
});

it("lists the Journal layout only while its lab is on, and falls back to the default while it is off", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const { labJournal } = await import("../../state/labs");
  try {
    act(() => { sidebarLayout.value = "journal"; });
    act(() => render(h(Sidebar, { sheet: true }), root));
    expect(root.querySelector(".jr-body")).toBeNull();
    expect(root.querySelector(".sb-scroll")?.getAttribute("aria-label")).toBe("Thread");
    // The layouts wait behind the menu's "Layout: …" row, which shows them in place.
    // In a browser the menu's backdrop takes the click that closes it; here the click reaches the button and keeps the same
    // menu open, so the row is only there the first time.
    const menu = () => {
      act(() => root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!.click());
      act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Layout: "))?.click());
      return [...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')].map((m) => m.textContent ?? "");
    };
    const off = menu();
    expect(off.some((t) => t.startsWith("Rooms"))).toBe(true);
    expect(off.some((t) => t.startsWith("Journal"))).toBe(false);
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!.click());
    act(() => { labJournal.value = true; });
    expect(menu().some((t) => t.startsWith("Journal"))).toBe(true);
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')!.click());
    expect(root.querySelector(".jr-body")).not.toBeNull();
    expect(root.querySelector(".sb-scroll")?.getAttribute("aria-label")).toBe("Journal");
  } finally {
    labJournal.value = false; sidebarLayout.value = "browser"; vi.unstubAllGlobals();
  }
});
