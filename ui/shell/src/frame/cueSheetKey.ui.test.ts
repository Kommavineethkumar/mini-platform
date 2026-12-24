// @vitest-environment happy-dom
// The cue sheet's own key (labs.cuesheet): ⌘⇧G on a Mac, Ctrl+Shift+G elsewhere. It is nobody else's key (the shell's
// defaults, the Hyper layer, the keys app frames forward, the palette, the ⌘/ sheet, the Browser and text editing, the
// system), the frame runs the cue sheet's command on it only while the lab is on, and the ⌘/ sheet lists it with the lab on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SHELL_KEYS } from "@mini/types";
import { labCueSheet } from "../state/labs";
import { apps, layout, sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { DEFAULT_KEYS, HYPER_DEFAULTS, canonical, reservedChords, type Os } from "../state/shortcutsModel";
import type { ShellLayout } from "../state/layout";
import { CUE_GO, CUE_SHORTCUT } from "./cueSheetCommands";
import { CUE_SHEET_ROWS, SHORTCUTS, findShortcuts } from "./Overlays";
import { PALETTE_COMMANDS } from "./commands";
import { Frame } from "./Frame";

const run = vi.hoisted(() => vi.fn((_name: string) => true));
vi.mock("./commandsLoader", async (orig) => ({ ...(await orig<Record<string, unknown>>()), runCommandSoon: run }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

describe("the key is the plan's alone", () => {
  it("is ⌘⇧G (Ctrl+Shift+G), a default key, and clashes with nothing listed", () => {
    expect(DEFAULT_KEYS[CUE_GO]).toBe(CUE_SHORTCUT);
    expect(CUE_SHORTCUT).toBe("Mod+Shift+G");
    for (const os of ["mac", "windows", "linux"] as Os[]) {
      const mine = canonical(CUE_SHORTCUT, os);
      const taken = [
        ...Object.entries(DEFAULT_KEYS).filter(([cmd]) => cmd !== CUE_GO).map(([, k]) => k), ...Object.values(HYPER_DEFAULTS), ...SHELL_KEYS,
        ...PALETTE_COMMANDS.filter((c) => c.name !== CUE_GO).flatMap((c) => (c.shortcut ? [c.shortcut] : [])),
        ...SHORTCUTS.flatMap(([, rows]) => rows.flatMap(([, k]) => (typeof k === "object" && !Array.isArray(k) ? [k.sc] : []))),
        ...reservedChords(os).map((r) => r.chord),
        // The palette's own keys, the Voice island's end key, Copy as call's show-calls key.
        "Mod+Enter", ...Array.from({ length: 9 }, (_, i) => `Mod+${i + 1}`), "Mod+.", "Alt+C", "Mod+Shift+.",
      ].map((k) => canonical(k, os));
      expect(taken).not.toContain(mine);
    }
  });

  it("the ⌘/ sheet lists it with the plan's rows", () => {
    expect(CUE_SHEET_ROWS[0]?.[1]).toEqual({ sc: CUE_SHORTCUT });
    const palette = findShortcuts("meeting plan", CUE_SHEET_ROWS).find(([g]) => g === "Palette")?.[1].map(([n]) => n);
    expect(palette).toEqual(["Meeting plan: open, then next step (in a Room)"]);
    expect(findShortcuts("meeting plan")).toEqual([]); // without the lab's rows, nothing
  });
});

describe("in the frame", () => {
  let root: HTMLElement;
  const press = (o: KeyboardEventInit = {}) => act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "G", code: "KeyG", shiftKey: true, metaKey: true, ctrlKey: true, bubbles: true, cancelable: true, ...o }));
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    apps.value = [];
    winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarSheet.value = false; layoutMode.value = "shell";
    layout.value = { mode: 1, items: [] } as ShellLayout;
    labCueSheet.value = false;
    run.mockClear();
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(Frame, {}), root));
  });
  afterEach(() => {
    act(() => render(null, root)); root.remove();
    labCueSheet.value = false;
    vi.unstubAllGlobals();
  });

  it("runs the plan's command only while the lab is on", () => {
    press();
    expect(run).not.toHaveBeenCalledWith(CUE_GO);
    act(() => { labCueSheet.value = true; });
    press();
    expect(run).toHaveBeenCalledWith(CUE_GO);
  });

  it("leaves G alone without Shift, with Alt, and on a held repeat", () => {
    labCueSheet.value = true;
    press({ shiftKey: false, key: "g" });
    press({ altKey: true });
    press({ repeat: true });
    expect(run).not.toHaveBeenCalledWith(CUE_GO);
  });
});
