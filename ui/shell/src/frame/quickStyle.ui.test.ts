// @vitest-environment happy-dom
// The Look panel in the frame (frame/QuickStyle.tsx): ⌘⇧L opens it lazily as a labelled dialog that takes focus and holds
// occlusion; Escape, a press outside and the shortcut again close it and give focus back; the palette and the shortcuts sheet
// list it; every section's control writes the signal Settings › Appearance uses; Looks apply, save and delete; the footer
// starts the layout editor (which closes the panel) and resets the appearance.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Popover, setMotion, setTextSize } from "@mini/kit";
import { textSizePref } from "../state/looks";
import { Frame } from "./Frame";
import { COMMANDS, PALETTE_COMMANDS, runCommand } from "./commands";
import { api } from "../api/client";
import { apps, contexts, layout, motionPref, openView, paletteOpen, resolvedTheme, setTheme, shortcutsOpen, sidebarCollapsed, sidebarHidden, sidebarTint, themePref, winW } from "../state/store";
import { phase, resetLayoutEditForTests } from "../state/layoutEdit";
import { protection } from "../state/lock";
import { occlusionReasons } from "../state/occlusion";
import { quickStyleOpen } from "../state/quickStyle";
import { accentPref, contrastPref, densityPref, setAppearanceDepsForTests, transparencyPref, userLooks } from "../state/appearance";
import { sidebarLayout } from "../state/sidebar";
import { emptyLayout } from "../state/layout";
import { themePackPref } from "../state/themePack";
import { must } from "../testSupport";
import { labMaterials } from "../state/labSignals";
import { resetMaterialsForTests } from "../state/materialsStore";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const key = (k: string, o: KeyboardEventInit = {}, target: EventTarget = window) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const modShiftL = () => key("L", { code: "KeyL", shiftKey: true, metaKey: isMac, ctrlKey: !isMac });
const settle = async () => { await act(async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 0)); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Appearance and layout"]');
const inPanel = <T extends HTMLElement = HTMLButtonElement>(s: string) => must(panel()).querySelector<T>(s)!;
const buttons = (s: string) => [...must(panel()).querySelectorAll<HTMLButtonElement>(s)];
const byText = (s: string, text: string) => buttons(s).find((b) => b.textContent?.includes(text))!;
async function open() { modShiftL(); await settle(); expect(panel()).not.toBeNull(); }

let root: HTMLElement;
let opener: HTMLButtonElement;
const save = vi.fn(async () => ({}));
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  setAppearanceDepsForTests({ save });
  apps.value = [];
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  opener = document.createElement("button"); opener.textContent = "opener"; document.body.appendChild(opener); opener.focus();
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => { quickStyleOpen.value = false; paletteOpen.value = false; resetLayoutEditForTests(); protection.value = null; });
  act(() => render(null, root)); root.remove(); opener.remove();
  accentPref.value = "system"; densityPref.value = "comfortable"; transparencyPref.value = "system"; contrastPref.value = "system"; userLooks.value = [];
  document.documentElement.removeAttribute("data-contrast"); document.documentElement.removeAttribute("data-transparency");
  setTextSize("default"); setMotion("system"); sidebarTint.value = "clear"; themePackPref.value = null; layout.value = emptyLayout(); shortcutsOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks(); save.mockClear();
});

describe("opening and closing", () => {
  it("opens on ⌘⇧L as a labelled dialog that takes focus and holds occlusion; Escape closes it and gives focus back", async () => {
    await open();
    expect(occlusionReasons.value).toContain("quick-style");
    expect(must(panel()).closest("#mini-overlay-root")).not.toBeNull(); // the overlay root: never inside a layout-editor region
    expect(must(panel()).closest("[data-mini-region]")).toBeNull();
    expect(must(panel()).contains(document.activeElement)).toBe(true);
    expect(document.activeElement!.getAttribute("aria-checked")).toBe("true"); // the theme in use
    key("Escape", {}, document.activeElement!);
    await settle();
    expect(panel()).toBeNull();
    expect(quickStyleOpen.value).toBe(false);
    expect(occlusionReasons.value).not.toContain("quick-style");
    expect(document.activeElement).toBe(opener);
  });

  it("closes on the shortcut again and on a press outside", async () => {
    await open();
    modShiftL(); await settle();
    expect(panel()).toBeNull();
    await open();
    act(() => { opener.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    await settle();
    expect(panel()).toBeNull();
    act(() => { opener.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); // the press's own click, which the manager swallows
  });

  it("does not open while the layout editor is on or Mini is locked, and closes when edit mode starts", async () => {
    act(() => { phase.value = "scope"; });
    modShiftL(); await settle();
    expect(panel()).toBeNull();
    act(() => { phase.value = "off"; protection.value = { state: "locked" } as never; });
    modShiftL(); await settle();
    expect(panel()).toBeNull();
    act(() => { protection.value = null; });
    await open();
    act(() => { phase.value = "scope"; });
    await settle();
    expect(panel()).toBeNull();
  });

  it("is a palette command with its shortcut, runs by name (the desktop's View menu), and is in the shortcuts sheet", async () => {
    const c = PALETTE_COMMANDS.find((x) => x.name === "quickStyle.toggle")!;
    expect(c).toMatchObject({ title: "Appearance & layout…", shortcut: "Mod+Shift+L" });
    for (const k of ["look", "theme", "accent", "dark", "density", "layout", "customize"]) expect(c.keywords).toContain(k);
    expect(c.available()).toBe(true);
    expect(typeof COMMANDS["quickStyle.toggle"]).toBe("function");
    expect(runCommand("quickStyle.toggle")).toBe(true);
    await settle();
    expect(panel()).not.toBeNull();
    expect(runCommand("quickStyle.toggle")).toBe(true);
    await settle();
    expect(panel()).toBeNull();
    act(() => { phase.value = "scope"; });
    expect(c.available()).toBe(false);
    act(() => { phase.value = "off"; shortcutsOpen.value = true; });
    await settle();
    const sheet = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute("aria-label") === "Keyboard shortcuts")!;
    expect(sheet.textContent).toContain("Appearance & layout");
    expect(sheet.textContent).toMatch(isMac ? /⇧⌘L/ : /Ctrl\+Shift\+L/);
  });
});

describe("the controls", () => {
  it("has the Auto section (frame/AutoLook.ui.test.ts covers it)", async () => {
    await open();
    expect(must(panel()).querySelector('[aria-labelledby="qs-h-auto"]')?.textContent).toContain("Add rule");
  });
  it("theme tiles are a radio group with a wireframe each, and arrows choose", async () => {
    setTheme("system");
    await open();
    const tiles = buttons('.qs-theme [role="radio"]');
    expect(tiles.map((t) => t.getAttribute("aria-label"))).toEqual(["Light", "Dark", "System"]);
    expect(tiles.every((t) => t.querySelector(".qs-wire"))).toBe(true);
    act(() => tiles[1].click());
    expect(themePref.value).toBe("dark");
    key("ArrowRight", {}, tiles[1]);
    expect(themePref.value).toBe("system");
  });

  it("accent swatches, density, text size, motion and the switches write their settings", async () => {
    await open();
    const sw = buttons('[aria-label="Accent colour"] [role="radio"]');
    expect(sw.map((b) => b.getAttribute("aria-label"))).toEqual(["System", "Blue", "Violet", "Pink", "Red", "Orange", "Green", "Graphite"]);
    act(() => sw[2].click());
    expect(accentPref.value).toBe("violet");
    expect(document.documentElement.getAttribute("data-accent")).toBe("violet");
    expect(save).toHaveBeenCalledWith("appearance.accent", "violet");
    act(() => byText('[aria-label="Density"] button', "Compact").click());
    expect(densityPref.value).toBe("compact");
    expect(document.documentElement.getAttribute("data-density")).toBe("compact");
    act(() => byText('[aria-label="Text size"] button', "Larger").click());
    expect(textSizePref.value).toBe("larger");
    act(() => byText('[aria-label="Motion"] button', "Reduced").click());
    expect(motionPref.value).toBe("reduced");
    const reduceMotion = byText(".qs-switch", "Reduce motion");
    expect(reduceMotion.getAttribute("aria-pressed")).toBe("true");
    act(() => byText(".qs-switch", "Reduce transparency").click());
    expect(transparencyPref.value).toBe("reduced");
    expect(document.documentElement.getAttribute("data-transparency")).toBe("reduced");
    const contrast = byText(".qs-switch", "Increase contrast");
    expect(contrast.getAttribute("aria-pressed")).toBe("false");
    act(() => contrast.click());
    expect(contrastPref.value).toBe("more");
    expect(document.documentElement.getAttribute("data-contrast")).toBe("more");
    expect(save).toHaveBeenCalledWith("appearance.contrast", "more");
    expect(byText(".qs-switch", "Increase contrast").getAttribute("aria-pressed")).toBe("true");
    act(() => byText(".qs-switch", "Increase contrast").click());
    expect(document.documentElement.hasAttribute("data-contrast")).toBe(false);
  });

  it("the sidebar's layout, width and tint", async () => {
    await open();
    expect(buttons('[aria-label="Sidebar layout"] button').map((b) => b.textContent)).toEqual(expect.arrayContaining(["Browser", "Day", "Groups"]));
    act(() => byText('[aria-label="Sidebar layout"] button', "Day").click());
    expect(sidebarLayout.value).toBe("day");
    act(() => byText('[aria-label="Sidebar"] button', "Collapsed").click());
    expect(sidebarHidden.value).toBe(true);
    act(() => buttons('[aria-label="Sidebar colour"] [role="radio"]').find((b) => b.getAttribute("aria-label") === "Green")!.click());
    expect(sidebarTint.value).toBe("green");
    expect(must(panel()).querySelector('[aria-label="Sidebar transparency"]')).toBeNull(); // only where Settings shows it (macOS vibrancy)
  });

  it("arrangements apply, the ones too wide are disabled, and panes swap", async () => {
    act(() => { openView({ appId: "core", viewId: "settings" }); openView({ appId: "core", viewId: "library", placement: "beside" } as never); });
    winW.value = 1150; // two columns at most
    await open();
    const presets = buttons(".qs-preset");
    expect(presets).toHaveLength(8);
    expect(presets.find((b) => b.getAttribute("aria-label")?.startsWith("Three equal columns"))!.disabled).toBe(true);
    act(() => presets.find((b) => b.getAttribute("aria-label") === "One view")!.click());
    await settle();
    expect(layout.value.mode).toBe(1);
    act(() => buttons(".qs-preset").find((b) => b.getAttribute("aria-label") === "Two equal halves (50 / 50)")!.click());
    await settle();
    expect(layout.value.mode).toBe(2);
    const before = layout.value.items.map((i) => i.viewId);
    const swap = must(panel()).querySelector<HTMLButtonElement>(".qs-chips button");
    if (swap) { act(() => swap.click()); expect(layout.value.items.map((i) => i.viewId)).not.toEqual(before); }
    expect(panel()).not.toBeNull(); // live: the panel stays open
  });
});

describe("Looks", () => {
  it("applies a built-in in one click and marks the one on screen", async () => {
    await open();
    act(() => byText(".qs-look-b", "Night").click());
    expect(resolvedTheme.value).toBe("dark");
    expect([accentPref.value, sidebarTint.value]).toEqual(["orange", "orange"]);
    // (before the mocked host's empty settings read the tint back as clear)
    expect(byText(".qs-look-b", "Night").getAttribute("aria-pressed")).toBe("true");
    act(() => byText(".qs-look-b", "Presentation").click());
    expect([textSizePref.value, motionPref.value, densityPref.value]).toEqual(["larger", "reduced", "comfortable"]);
    expect(layout.value.items).toEqual([]); // no layout change
  });

  it("leaves Increase contrast and Reduce transparency as they are: a Look is a style, not an access need", async () => {
    contrastPref.value = "more"; transparencyPref.value = "reduced";
    await open();
    for (const name of ["Presentation", "Night", "Default"]) {
      act(() => byText(".qs-look-b", name).click());
      expect([name, contrastPref.value, transparencyPref.value]).toEqual([name, "more", "reduced"]);
    }
    expect(save).not.toHaveBeenCalledWith("appearance.contrast", expect.anything());
  });

  it.each(["Escape", "Cancel", "newer focus"] as const)("returns to the Look controls after inline cancellation: %s", async action => {
    await open();
    act(() => byText(".qs-look-b", "Save current as Look").click());
    await settle();
    const input = inPanel<HTMLInputElement>('input[aria-label="Look name"]');
    const theme = inPanel('.qs-theme [aria-checked="true"]');
    input.focus();
    act(() => {
      if (action === "Cancel") {
        const cancel = byText(".qs-save button", "Cancel");
        cancel.focus();
        cancel.click();
      } else {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        if (action === "newer focus") theme.focus();
      }
    });
    expect(panel()).not.toBeNull();
    expect(input.isConnected).toBe(false);
    expect(document.activeElement).toBe(action === "newer focus" ? theme : byText(".qs-look-b", "Save current as Look"));
    expect(userLooks.value).toEqual([]);
    expect(save).not.toHaveBeenCalledWith("appearance.looks", expect.anything());
    key("Escape", {}, document.activeElement!);
    await settle();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps the name field through an Escape that belongs to IME", async () => {
    await open();
    act(() => byText(".qs-look-b", "Save current as Look").click());
    await settle();
    const input = inPanel<HTMLInputElement>('input[aria-label="Look name"]');
    input.focus();
    key("Escape", { isComposing: true }, input);
    expect(panel()).not.toBeNull();
    expect(input.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it("saves the current look under a name and deletes it; built-ins cannot be deleted", async () => {
    await open();
    act(() => buttons('[aria-label="Accent colour"] [role="radio"]')[4].click()); // red
    act(() => byText(".qs-look-b", "Save current as Look").click());
    await settle();
    const input = inPanel<HTMLInputElement>('input[aria-label="Look name"]');
    act(() => { must(panel()).querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(must(panel()).querySelector('[role="alert"]')!.textContent).toContain("name");
    input.value = "Ruby";
    act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { must(panel()).querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(userLooks.value.map((l) => [l.name, l.accent])).toEqual([["Ruby", "red"]]);
    expect(save).toHaveBeenCalledWith("appearance.looks", userLooks.value);
    expect(byText(".qs-look-b", "Ruby").getAttribute("aria-pressed")).toBe("true");
    expect(buttons(".qs-look-x").map((b) => b.getAttribute("aria-label"))).toEqual(["Delete the Look Ruby"]);
    const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); // happy-dom lays nothing out
    const drop = buttons(".qs-look-x")[0];
    act(() => { drop.focus(); drop.click(); });
    expect(userLooks.value).toEqual([]);
    await settle();
    expect(must(panel()).contains(document.activeElement)).toBe(true);
    boxes.mockRestore();
  });
});

describe("the footer", () => {
  it("Edit layout… closes the panel and starts the editor; Reset appearance goes back to the defaults; All settings… opens Appearance", async () => {
    await open();
    act(() => buttons('[aria-label="Accent colour"] [role="radio"]')[3].click());
    act(() => byText('[aria-label="Density"] button', "Compact").click());
    act(() => byText(".qs-switch", "Increase contrast").click());
    act(() => byText(".qs-switch", "Reduce transparency").click());
    act(() => byText(".qs-foot button", "Reset appearance").click());
    expect([themePref.value, accentPref.value, densityPref.value, textSizePref.value, motionPref.value, sidebarTint.value]).toEqual(["system", "system", "comfortable", "default", "system", "clear"]);
    expect([contrastPref.value, transparencyPref.value]).toEqual(["system", "system"]);
    expect(document.documentElement.hasAttribute("data-contrast")).toBe(false);
    expect(must(panel()).textContent).not.toContain("Revert layout to original"); // only with saved edits switched on
    act(() => byText(".qs-foot button", "All settings").click());
    await settle();
    expect(panel()).toBeNull();
    expect(layout.value.items.some((i) => i.viewId === "settings")).toBe(true);
    await open();
    act(() => byText(".qs-foot button", "Edit layout").click());
    await settle();
    expect(panel()).toBeNull();
    expect(phase.value).toBe("scope");
    expect(vi.mocked(api.saveCoreSettings)).toBeDefined();
  });
});

describe("the sidebar section follows the theme frame (audit D-08)", () => {
  it("offers every sidebar option in Classic, and only what a pack's frame honours, with one line saying why", async () => {
    await open();
    expect(must(panel()).querySelector('[aria-label="Sidebar layout"]')).not.toBeNull();
    expect(must(panel()).querySelector('#qs-h-sidebar')!.parentElement!.querySelector(".qs-note")).toBeNull();
    act(() => { quickStyleOpen.value = false; });
    act(() => { themePackPref.value = "night"; });
    await open();
    const sec = must(panel()).querySelector('#qs-h-sidebar')!.parentElement!;
    expect(sec.querySelector('[aria-label="Sidebar layout"]')).toBeNull();
    expect(sec.querySelector('[aria-label="Sidebar"]')).toBeNull();
    expect(sec.querySelector('[aria-label="Sidebar colour"]')).not.toBeNull();
    expect(sec.querySelector(".qs-note")!.textContent).toContain("Night has its own side surface");
  });
});

describe("never open with the command palette (D-30)", () => {
  it("closes when the palette opens, and the palette stays open", async () => {
    await open();
    act(() => { paletteOpen.value = true; });
    await settle();
    expect(quickStyleOpen.value).toBe(false);
    expect(panel()).toBeNull();
    expect(paletteOpen.value).toBe(true);
  });

  it("opening it (⌘⇧L) closes the palette", async () => {
    act(() => { paletteOpen.value = true; });
    await settle();
    modShiftL(); await settle();
    expect(panel()).not.toBeNull();
    expect(paletteOpen.value).toBe(false);
  });

  it("any menu or popover opening (layout, account, a frame's menu, the inbox) closes the palette", async () => {
    act(() => { paletteOpen.value = true; });
    await settle();
    const host = document.createElement("div"); document.body.appendChild(host);
    const onClose = vi.fn();
    act(() => render(h(Popover, { x: 10, y: 10, label: "Inbox", onClose }, "x"), host));
    await settle();
    expect(paletteOpen.value).toBe(false);
    // ...and the menu that replaced it stays: the palette closing is not navigation that ends it.
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-label="Inbox"]')).not.toBeNull();
    act(() => render(null, host)); host.remove();
  });
});

describe("Materials, not themes (labs.materials)", () => {
  afterEach(() => { labMaterials.value = false; resetMaterialsForTests(); document.documentElement.removeAttribute("data-chrome-material"); });

  it("the Material tray shows only with the lab on, right after Looks, and a press dresses the window", async () => {
    await open();
    const qs = () => panel() ?? document.createElement("div");
    expect(panel()).not.toBeNull();
    expect(qs().querySelector('[aria-label="Material"]')).toBeNull();
    act(() => { labMaterials.value = true; });
    const heads = [...qs().querySelectorAll(".qs-h")].map((x) => x.textContent);
    expect(heads.slice(0, 3)).toEqual(["Looks", "Material", "Theme"]);
    const linen = qs().querySelector<HTMLButtonElement>('[aria-label="Material"] [aria-label="Linen"]');
    expect(linen).not.toBeNull();
    act(() => linen?.click());
    expect(document.documentElement.getAttribute("data-chrome-material")).toBe("linen");
    expect(panel()).not.toBeNull(); // the panel stays open: the whole window is the preview
  });
});
