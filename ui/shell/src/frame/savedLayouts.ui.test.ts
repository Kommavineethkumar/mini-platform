// @vitest-environment happy-dom
// Arrange and saved layouts in the frame: the band's picker next to the pane-count switch, layouts pinned to the sidebar
// (full and rail), the palette's commands, and the band and sidebar details that came with the zero-redundancy frame.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, contexts, islandOpen, layout, hideSidebarOnCollapse, sidebarCollapsed, toasts, winW } from "../state/store";
import { columns, dockOf, emptyLayout, type ShellLayout, type ViewItem } from "../state/layout";
import { MAX_SAVED_LAYOUTS, SAVED_LAYOUTS_KEY, pinnedLayouts, recipeNameProblem, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { paletteCommands, runCommand } from "./commands";
import { layoutsOpen } from "./sidebar/PinnedLayouts";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const src = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const term: ViewItem = { id: "t1", appId: "dev.mini.terminal", viewId: "main", slot: "pane" };
const notes: ViewItem = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" };

let root: HTMLElement;
const show = (l: ShellLayout) => act(() => { layout.value = l; });
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => (root.querySelector<T>(sel) ?? document.querySelector<T>(sel))!;
const click = (el: Element | null) => act(() => { (el as HTMLElement).click(); });
const picker = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Arrange and saved layouts"]');
const openPicker = () => click($('.tb-layouts [aria-label="Arrange and saved layouts"]'));
/** A row of the open picker, by what it says. */
const row = (text: string) => click([...(picker()?.querySelectorAll<HTMLElement>('[role="menuitem"].mi') ?? [])].find((x) => x.textContent?.includes(text)) ?? null);
/** The arrangements, the editor and layout files wait behind More…. */
const openAll = () => { openPicker(); row("More…"); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.removeItem(SAVED_LAYOUTS_KEY);
  savedLayouts.value = [];
  apps.value = [app(term.appId, "Terminal"), app(notes.appId, "Notes")];
  contexts.value = { local: [{ id: "local:home", name: "Home" }], accounts: [], active: { workspace: "local:home" } } as never;
  hideSidebarOnCollapse.value = true; winW.value = 1400; sidebarCollapsed.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  layout.value = emptyLayout(); apps.value = []; contexts.value = null; savedLayouts.value = []; islandOpen.value = false; layoutsOpen.value = false;
  localStorage.removeItem(SAVED_LAYOUTS_KEY); sessionStorage.clear();
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the band's arrange picker", () => {
  it("sits with one split button, and holds the 1, 2, 3 pane choice itself", () => {
    // Simple first: the band shows one button that splits (or goes back to one pane) and the menu; the menu has the rest.
    const group = $('.tb-layouts[aria-label="Layout"]');
    const labels = [...group.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toHaveLength(2);
    expect(labels[0]).toBe(layout.value.mode === 1 ? "2 panes" : "1 pane");
    expect(labels[1]).toBe("Arrange and saved layouts");
    const btn = $('[aria-label="Arrange and saved layouts"]');
    expect(btn.getAttribute("aria-haspopup")).toBe("menu");
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    openPicker();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const panes = picker()?.querySelector(".lp-panes");
    expect([...(panes?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["1 pane", "2 panes", "3 panes"]);
    expect(panes?.querySelector(`[aria-checked="true"]`)?.getAttribute("aria-label")).toBe(layout.value.mode === 1 ? "1 pane" : `${layout.value.mode} panes`);
  });

  it("marks the retained arrangement rather than an action that would close hidden panes", () => {
    const third: ViewItem = { id: "r1", appId: notes.appId, viewId: "main", slot: "pane" };
    const retained: ShellLayout = { mode: 3, items: [term, notes, third] };
    show(retained);
    const choices = () => picker()?.querySelector(".lp-panes");
    const currentChoice = (attr: string) => choices()?.querySelector(attr)?.getAttribute("aria-label");
    const widthNote = () => picker()?.querySelector(".lp-panes + .lp-note");
    for (const [width, fits] of [[390, "1 pane"], [1150, "2 panes"]] as const) {
      act(() => { winW.value = width; });
      openPicker();
      expect(currentChoice('[data-on="1"]')).toBe("3 panes");
      expect(currentChoice('[aria-checked="true"]')).toBe("3 panes");
      expect(choices()?.querySelector<HTMLButtonElement>('[aria-label="3 panes"]')?.disabled).toBe(true);
      expect(choices()?.querySelector<HTMLButtonElement>(`[aria-label="${fits}"]`)?.disabled).toBe(false);
      expect(widthNote()?.textContent).toBe(`Your 3-pane layout is kept. You can choose up to ${fits} at this width.`);
      expect(layout.value).toEqual(retained);
      openPicker(); // toggle closed before another width
    }
    act(() => { winW.value = 1400; });
    openPicker();
    expect(currentChoice('[data-on="1"]')).toBe("3 panes");
    expect(currentChoice('[aria-checked="true"]')).toBe("3 panes");
    expect(choices()?.querySelector<HTMLButtonElement>('[aria-label="3 panes"]')?.disabled).toBe(false);
    expect(widthNote()).toBeNull();
    expect(layout.value).toEqual(retained);
  });

  it("changes how many panes show from the menu, and the band's split button follows", () => {
    show({ mode: 1, items: [term, notes] });
    openPicker();
    click(picker()?.querySelector('.lp-panes [aria-label="3 panes"]') ?? null);
    expect(layout.value.mode).toBe(3);
    expect($('.tb-layouts[aria-label="Layout"] .ib').getAttribute("aria-label")).toBe("1 pane");
  });

  it("starts with the pane count, saved layouts and saving; the arrangements are one press away", () => {
    openPicker();
    expect(picker()!.querySelectorAll(".lp-preset")).toHaveLength(0);
    expect(picker()!.querySelector("form")).toBeNull();
    row("More…");
    expect(picker()!.querySelectorAll(".lp-preset")).toHaveLength(8);
    expect(picker()!.textContent).toContain("Edit layout");
  });

  it("previews every arrangement and applies one in a click", () => {
    show({ mode: 2, items: [term, notes] });
    openAll();
    const presets = [...picker()!.querySelectorAll<HTMLButtonElement>(".lp-preset")];
    expect(presets.map((b) => b.querySelector(".lp-cap")!.textContent)).toEqual(["One", "Halves", "Wide left", "Wide right", "Thirds", "Wide middle", "One + below", "Two + below"]);
    expect(presets.every((b) => b.querySelector("svg.lp-glyph"))).toBe(true);
    // The current arrangement is marked.
    expect(picker()!.querySelector('.lp-preset[aria-current="true"]')!.getAttribute("aria-label")).toBe("Two equal halves (50 / 50)");
    click(picker()!.querySelector('[aria-label="Wide left (67 / 33)"]'));
    expect(columns(layout.value).map((c) => c.size)).toEqual([2, 1]);
    expect(picker()).toBeNull();
  });

  it("offers a swap and the dock's span when they apply, and turns a column into the dock", () => {
    show({ mode: 2, items: [term, notes] });
    openPicker();
    click([...picker()!.querySelectorAll<HTMLElement>(".lp-chip")].find((b) => b.textContent === "Swap panes")!);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["n1", "t1"]);
    openAll();
    click(picker()!.querySelector('[aria-label="One view and one below"]'));
    expect(layout.value.mode).toBe(1);
    expect(dockOf(layout.value)?.id).toBe("t1");
  });

  it("disables arrangements the window is too narrow for", () => {
    act(() => { winW.value = 1150; });
    openAll();
    const triple = [...picker()!.querySelectorAll<HTMLButtonElement>(".lp-preset")].filter((b) => b.disabled).map((b) => b.querySelector(".lp-cap")!.textContent);
    expect(triple).toEqual(["Thirds", "Wide middle"]);
  });

  it("saves the layout on screen with its apps, pinned to the sidebar", () => {
    show({ mode: 2, items: [term, notes] });
    openPicker();
    row("Save this layout…");
    const input = picker()!.querySelector<HTMLInputElement>('input[aria-label="Layout name"]')!;
    expect(document.activeElement).toBe(input);
    expect(input.placeholder).toBe("Terminal + Notes");
    const [withApps, pin] = [...picker()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(withApps.checked).toBe(true);
    expect(pin.checked).toBe(false);
    act(() => { input.value = "Shell work"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { pin.click(); });
    act(() => { picker()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(savedLayouts.value).toHaveLength(1);
    expect(savedLayouts.value[0]).toMatchObject({ name: "Shell work", kind: "bundle", pinned: true });
    expect(JSON.parse(localStorage.getItem(SAVED_LAYOUTS_KEY)!)[0].name).toBe("Shell work");
  });

  it("with the list full, a new layout is refused with the reason and none of the kept ones goes", () => {
    show({ mode: 1, items: [term] });
    const one = saveCurrentLayout({ name: "Oldest" });
    act(() => { savedLayouts.value = [...Array.from({ length: MAX_SAVED_LAYOUTS - 1 }, (_, i) => ({ ...one, id: `lay_${i}`, name: `Kept ${i}` })), one]; });
    openPicker();
    row("Save this layout…");
    const input = picker()!.querySelector<HTMLInputElement>('input[aria-label="Layout name"]')!;
    act(() => { input.value = "One more"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { picker()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(savedLayouts.value.at(-1)?.name).toBe("Oldest");
    expect(toasts.value.at(-1)?.text).toBe("You have 40 saved layouts, the most Mini keeps. Delete one to save this one.");
    // The name typed is still there, for when one was deleted.
    expect(picker()!.querySelector<HTMLInputElement>('input[aria-label="Layout name"]')!.value).toBe("One more");
    expect(recipeNameProblem(savedLayouts.value, "Morning")).toBe("You have 40 saved layouts, the most Mini keeps. Delete one to save this one.");
  });

  it("retains the saved-layout rename draft when typing and tabbing in both directions", async () => {
    show({ mode: 1, items: [term] });
    const first = saveCurrentLayout({name: "Review layout"});
    const other = saveCurrentLayout({name: "Another layout"});
    const before = localStorage.getItem(SAVED_LAYOUTS_KEY);
    openPicker();
    const rename = () => picker()!.querySelector<HTMLButtonElement>('[aria-label="Rename Review layout"]')!;
    click(rename());
    const edit = () => picker()!.querySelector<HTMLInputElement>('[aria-label="New name for Review layout"]')!;
    const input = edit();
    const commit = picker()!.querySelector<HTMLButtonElement>('.lp-rename .lp-savebtn')!;
    act(() => {
      input.focus();
      input.value = "Weekly review";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const key = (target: Element, k: string, shiftKey = false) => act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true }));
    });
    key(input, "Tab");
    expect(document.activeElement).toBe(commit);
    key(commit, "Tab", true);
    expect(picker()).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Weekly review");
    expect(localStorage.getItem(SAVED_LAYOUTS_KEY)).toBe(before);
    key(input, "Escape");
    expect(picker()).toBeTruthy();
    expect(localStorage.getItem(SAVED_LAYOUTS_KEY)).toBe(before);
    await vi.waitFor(() => expect(document.activeElement).toBe(rename()));
    click(rename());
    const again = edit();
    act(() => { again.value = "Weekly review"; again.dispatchEvent(new Event("input", { bubbles: true })); });
    key(again, "Enter");
    expect(savedLayouts.value.find(s => s.id === first.id)?.name).toBe("Weekly review");
    expect(savedLayouts.value.find(s => s.id === other.id)?.name).toBe("Another layout");
    await vi.waitFor(() => expect(document.activeElement).toBe(picker()!.querySelector('[aria-label="Rename Weekly review"]')));
  });

  it("lists saved layouts with their kind, the one on screen marked, and pins, updates and deletes them", () => {
    show({ mode: 2, items: [term, notes] });
    const bundle = saveCurrentLayout({ name: "Both" });
    saveCurrentLayout({ name: "Halves", includeApps: false });
    openPicker();
    const rows = () => [...picker()!.querySelectorAll<HTMLElement>(".lp-row")];
    expect(rows().map((r) => [r.querySelector(".lp-name")!.textContent, r.querySelector(".lp-badge")!.textContent])).toEqual([["Halves", "Layout"], ["Both", "Apps"]]);
    expect(rows().every((r) => r.classList.contains("on"))).toBe(true);
    click(picker()!.querySelector('[aria-label="Pin Both to sidebar"]'));
    expect(pinnedLayouts.value.map((s) => s.id)).toEqual([bundle.id]);
    expect(picker()!.querySelector('[aria-label="Unpin Both from sidebar"]')).not.toBeNull();
    click(picker()!.querySelector('[aria-label="Delete Halves"]'));
    expect(savedLayouts.value.map((s) => s.id)).toEqual([bundle.id]);
    // Apply from the list: back to both views after one was closed.
    act(() => { layout.value = { mode: 1, items: [term] }; });
    if (!picker()) openPicker(); // the shell's menus end when the layout changes under them
    expect(picker()!.querySelector(".lp-row.on")).toBeNull();
    click(picker()!.querySelector('[aria-label="Apply Both"]'));
    expect(columns(layout.value).map((c) => c.id)).toEqual(["t1", expect.any(String)]);
    expect(columns(layout.value)[1].appId).toBe(notes.appId);
  });
});

describe("layouts pinned to the sidebar", () => {
  it("folds them into one row under the favourites, opens it for this session, and applies one in a click", () => {
    expect(root.querySelector(".sb-lays")).toBeNull();
    show({ mode: 2, items: [term, notes] });
    act(() => { saveCurrentLayout({ name: "Pair", pinned: true }); });
    const head = $<HTMLButtonElement>(".sb-lays [aria-expanded]");
    expect(head.textContent).toBe("Layouts · 1");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".sb-lays .sb-lay-go")).toBeNull();
    click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(sessionStorage.getItem("mini.sidebar.layoutsOpen")).toBe("1");
    const row = $<HTMLButtonElement>(".sb-lays .sb-lay-go");
    expect(row.textContent).toContain("Pair");
    expect(row.textContent).toContain("2 apps");
    expect(row.getAttribute("aria-current")).toBe("true");
    show({ mode: 1, items: [term] });
    expect(row.getAttribute("aria-current")).toBeNull();
    click(row);
    expect(columns(layout.value)).toHaveLength(2);
    expect($(".sb-lays .sb-lay").classList.contains("sel")).toBe(true);
  });

  it("has a menu to apply, update, rename, unpin and delete", () => {
    show({ mode: 2, items: [term, notes] });
    act(() => { saveCurrentLayout({ name: "Pair", pinned: true }); });
    click($(".sb-lays [aria-expanded]"));
    click($('.sb-lays [aria-label="More for Pair"]'));
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Layout Pair"]')!;
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((m) => m.querySelector(".t")!.firstChild!.textContent)).toEqual(["Apply", "Update with current views", "Rename…", "Unpin from sidebar", "Delete"]);
    click([...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')][3]);
    expect(pinnedLayouts.value).toEqual([]);
    expect(root.querySelector(".sb-lays")).toBeNull();
  });

  it("keeps them one click away in the rail", () => {
    show({ mode: 1, items: [term] });
    act(() => { saveCurrentLayout({ name: "Solo", pinned: true, includeApps: false }); hideSidebarOnCollapse.value = false; winW.value = 1050; });
    const btn = $<HTMLButtonElement>('.sidebar.rail .sb-lays-rail [aria-label="Layout: Solo"]');
    expect(btn.title).toBe("Solo · Layout · One view");
    expect(btn.getAttribute("aria-current")).toBe("true");
  });
});

describe("the palette", () => {
  it("finds the arrangements, saving the current layout, and each saved layout", () => {
    show({ mode: 2, items: [term, notes] });
    const s = saveCurrentLayout({ name: "Pair" });
    const names = paletteCommands().filter((c) => c.available()).map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["arrange.solo", "arrange.split-even", "arrange.triple-center", "saveLayout", `savedLayout:${s.id}`]));
    expect(paletteCommands().find((c) => c.name === `savedLayout:${s.id}`)!.title).toBe("Apply layout: Pair");
    act(() => { expect(runCommand("arrange.split-focus-right")).toBe(true); });
    expect(columns(layout.value).map((c) => c.size)).toEqual([1, 2]);
    act(() => { layout.value = { mode: 1, items: [term] }; });
    act(() => { expect(runCommand(`savedLayout:${s.id}`)).toBe(true); });
    expect(columns(layout.value)).toHaveLength(2);
    expect(runCommand("savedLayout:gone")).toBe(false);
    // In a window with room for one column, the three-column arrangements are not offered.
    act(() => { winW.value = 1050; });
    expect(paletteCommands().filter((c) => c.available()).map((c) => c.name)).not.toContain("arrange.triple-even");
  });
});

describe("band and sidebar details", () => {
  it("lets an idle island rest quietly until reached, and brings it back when it has something", () => {
    expect($(".tb-center").classList.contains("idle")).toBe(true);
    act(() => { islandOpen.value = true; });
    expect($(".tb-center").classList.contains("idle")).toBe(false);
    const css = readFileSync(join(src, "styles.css"), "utf8");
    expect(css).toMatch(/\.tb-center\.idle:not\(:focus-within\):not\(:hover\)\s*\{\s*opacity:\s*\.\d+;/); // a quiet resting pill, never gone
  });

  it("badges the workspace with its mosaic and names the person, not a second 'Personal'", () => {
    const ctx = $(".sidebar .ctx-btn");
    expect(ctx.querySelector(".ws-mosaic")).not.toBeNull();
    expect(ctx.textContent).toContain("Home");
    // With no organisation the avatar alone stands for the person: no name text, the tooltip says "You".
    expect(document.querySelector(".sidebar .acct-btn .t")).toBeNull();
    expect($(".sidebar .acct-btn").getAttribute("title")).toBe("You");
    click(ctx);
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Switch workspace"]')!;
    const item = menu.querySelector<HTMLElement>(".ws-mi")!;
    expect(item.querySelector(".t")?.textContent).toBe("Home");
    expect(item.getAttribute("aria-current")).toBe("true");
    expect(item.querySelector(".mi-ic .ws-mosaic")).not.toBeNull();
  });

  it("draws the seams as hairlines with wide grips that glide only when not dragged", () => {
    const css = readFileSync(join(src, "styles.css"), "utf8");
    expect(css).toMatch(/\.grip\.v \{[^}]*margin: 0 -5px/);
    expect(css).toMatch(/\.grip\.h \{[^}]*margin: -5px 0/);
    expect(css).toMatch(/\.grip\.v::before \{[^}]*width: 1px/);
    expect(css).toMatch(/\.shell:not\(\.is-resizing\) \.panes \{\s*transition: grid-template-columns[^;]*, grid-template-rows/);
    expect(css).toMatch(/\.shell\.is-resizing \.panes \{\s*transition: none !important/);
    // A drop zone filling a slot wears the same corners as the pane under it.
    expect(css).toMatch(/:is\(\.pane, \.zone\)\[data-pos="first"\] \{ border-radius: var\(--pane-r\) 0 0 var\(--pane-r\); \}/);
    expect(css).not.toMatch(/--pane-seam-r/);
  });
});
