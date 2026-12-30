// @vitest-environment happy-dom
// The live half of Settings › Shortcuts: the frame's key dispatch, Caps Lock as Hyper, the Hyper map's switches, saving.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ran: string[] = [];
vi.mock("../frame/commandsLoader", () => ({ runCommandSoon: (n: string) => { ran.push(n); return true; }, loadCommands: async () => ({ PALETTE_COMMANDS: [], COMMANDS: {} }) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

import { api } from "../api/client";
import { labHyper } from "./labs";
import {
  capsDown, capsIsHyper, hyperHeldLit, hyperMapLit, loadShortcutPrefs, mapButtonHeld, mapKeepLit, onHyperKey, recordingChord, resetShortcutsForTest,
  runForwardedHyper, saveShortcutPrefs, shellKeyStillBound, shortcutKey, shortcutOs, shortcutPrefs,
} from "./shortcuts";

// happy-dom reports AltGraph whenever Alt is held; a real keyboard does only for the AltGr key, so tests say so (`altGr`).
const key = (code: string, key: string, m: KeyboardEventInit = {}, type = "keydown", altGr = false) => {
  const e = new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true, ...m });
  Object.defineProperty(e, "getModifierState", { value: (name: string) => name === "AltGraph" && altGr });
  return e;
};
// happy-dom is neither a Mac nor Windows: Ctrl is the main modifier.
const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
const hyper = { ctrlKey: true, altKey: true, shiftKey: true, metaKey: true };

beforeEach(() => { ran.length = 0; resetShortcutsForTest(); labHyper.value = false; });
afterEach(() => { vi.useRealTimers(); vi.mocked(api.saveCoreSettings).mockReset().mockResolvedValue({}); vi.mocked(api.coreSettings).mockReset().mockResolvedValue({}); });

describe("key dispatch", () => {
  it("leaves the shell's default keys to its own handler", () => {
    const e = key("KeyK", "k", mod);
    expect(shortcutKey(e)).toBe("default");
    expect(e.defaultPrevented).toBe(false);
    expect(ran).toEqual([]);
  });

  it("never runs a chord for AltGr, which types a character on many keyboards (Windows reports it as Ctrl+Alt)", () => {
    shortcutPrefs.value = { overrides: { togglePalette: { key: "Mod+Alt+Q" } }, capsHyper: false };
    const altGr = (on: boolean) => key("KeyQ", "@", { ctrlKey: true, altKey: true }, "keydown", on);
    const typed = altGr(true);
    expect(shortcutKey(typed)).toBe("default");
    expect(typed.defaultPrevented).toBe(false);
    expect(ran).toEqual([]);
    // The same chord on a keyboard without AltGr is still a chord.
    expect(shortcutKey(altGr(false))).toBe("run");
  });

  it("runs a moved key once, and passes the old key on to the page", () => {
    shortcutPrefs.value = { overrides: { togglePalette: { key: "Mod+J" } }, capsHyper: false };
    const e = key("KeyJ", "j", mod);
    expect(shortcutKey(e)).toBe("run");
    expect(e.defaultPrevented).toBe(true);
    expect(shortcutKey(key("KeyJ", "j", { ...mod, repeat: true }))).toBe("run");
    expect(ran).toEqual(["togglePalette"]);
    expect(shortcutKey(key("KeyK", "k", mod))).toBe("pass");
    // An app frame forwarding ⌘K no longer opens the bar; ⇧⌘A still opens All apps.
    expect(shellKeyStillBound("Mod+K")).toBe(false);
    expect(shellKeyStillBound("Mod+Shift+A")).toBe(true);
  });

  it("runs nothing while a chord is being recorded, or for a lone modifier or a composed key", () => {
    shortcutPrefs.value = { overrides: { togglePalette: { key: "Mod+J" } }, capsHyper: false };
    recordingChord.value = true;
    expect(shortcutKey(key("KeyJ", "j", mod))).toBe("default");
    recordingChord.value = false;
    expect(shortcutKey(key("ControlLeft", "Control", mod))).toBe("default");
    expect(shortcutKey(key("KeyJ", "j", { ...mod, isComposing: true }))).toBe("default");
    expect(ran).toEqual([]);
  });

  it("runs the Hyper layer only with the lab on", () => {
    expect(shortcutKey(key("Digit2", "2", hyper))).toBe("default");
    labHyper.value = true;
    expect(shortcutKey(key("Digit2", "2", hyper))).toBe("run");
    expect(ran).toEqual(["pane.focus.2"]);
  });

  it("runs a Hyper shortcut an app frame forwarded, by its physical key, only with the lab on", () => {
    expect(runForwardedHyper("Digit2")).toBe(false);
    labHyper.value = true;
    expect(runForwardedHyper("Digit2")).toBe(true);
    expect(runForwardedHyper("KeyQ")).toBe(false);
    recordingChord.value = true;
    expect(runForwardedHyper("Digit2")).toBe(false);
    expect(ran).toEqual(["pane.focus.2"]);
  });

  it("opens an app from its own key", async () => {
    const store = await import("./store");
    const open = vi.spyOn(store, "openView").mockReturnValue(null);
    shortcutPrefs.value = { overrides: { "open:dev.mini.notes": { key: "Mod+Shift+O" } }, capsHyper: false };
    expect(shortcutKey(key("KeyO", "O", { ...mod, shiftKey: true }))).toBe("run");
    expect(open).toHaveBeenCalledWith({ appId: "dev.mini.notes" });
    open.mockRestore();
  });
});

describe("Caps Lock as Hyper", () => {
  it("a key pressed while Caps Lock is down is a Hyper shortcut, once the switch and the lab are on", () => {
    shortcutPrefs.value = { overrides: {}, capsHyper: true };
    onHyperKey(key("CapsLock", "CapsLock"));
    expect(capsDown.value).toBe(true);
    expect(shortcutKey(key("KeyS", "S"))).toBe("default"); // lab off: Caps Lock is Caps Lock
    labHyper.value = true;
    expect(capsIsHyper.value).toBe(true);
    expect(shortcutKey(key("KeyS", "S"))).toBe("run");
    expect(ran).toEqual(["toggleSidebar"]);
    onHyperKey(key("CapsLock", "CapsLock", {}, "keyup"));
    expect(capsDown.value).toBe(false);
    expect(shortcutKey(key("KeyS", "s"))).toBe("default");
  });
});

describe("the Hyper map", () => {
  it("lights after Hyper is held a moment, and goes out on release", () => {
    vi.useFakeTimers();
    labHyper.value = true;
    onHyperKey(key("MetaLeft", "Meta", hyper));
    expect(hyperHeldLit.value).toBe(false);
    vi.advanceTimersByTime(400);
    expect(hyperMapLit.value).toBe(true);
    onHyperKey(key("ShiftLeft", "Shift", { ctrlKey: true, altKey: true, metaKey: true }, "keyup"));
    expect(hyperMapLit.value).toBe(false);
  });

  it.each([100, 400])("retires a physical Hyper hold across lab Off and On after %s ms", (ms) => {
    vi.useFakeTimers();
    labHyper.value = true;
    onHyperKey(key("MetaLeft", "Meta", hyper));
    vi.advanceTimersByTime(ms);
    expect(hyperMapLit.value).toBe(ms >= 350);
    labHyper.value = false;
    expect(hyperMapLit.value).toBe(false);
    labHyper.value = true;
    // Neither a pending old timer nor an already lit map belongs to the new enabled visit.
    vi.advanceTimersByTime(400);
    expect(hyperHeldLit.value).toBe(false);
    expect(hyperMapLit.value).toBe(false);
    onHyperKey(key("MetaLeft", "Meta", hyper));
    vi.advanceTimersByTime(400);
    expect(hyperMapLit.value).toBe(true);
    onHyperKey(key("ShiftLeft", "Shift", { ctrlKey: true, altKey: true, metaKey: true }, "keyup"));
    expect(hyperMapLit.value).toBe(false);
    expect(ran).toEqual([]);
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
  });

  it("never lights for ⌥ alone, nor with the lab off", () => {
    vi.useFakeTimers();
    labHyper.value = true;
    onHyperKey(key("AltLeft", "Alt", { altKey: true }));
    vi.advanceTimersByTime(1000);
    expect(hyperMapLit.value).toBe(false);
    labHyper.value = false;
    onHyperKey(key("MetaLeft", "Meta", hyper));
    vi.advanceTimersByTime(1000);
    expect(hyperMapLit.value).toBe(false);
    mapButtonHeld.value = true;
    expect(hyperMapLit.value).toBe(false);
  });

  it("the page's button and Keep the map lit light it too", () => {
    labHyper.value = true;
    mapButtonHeld.value = true;
    expect(hyperMapLit.value).toBe(true);
    mapButtonHeld.value = false;
    mapKeepLit.value = true;
    expect(hyperMapLit.value).toBe(true);
  });
});

describe("saving", () => {
  it("stores the keys under their own setting and reads them back", async () => {
    const p = { overrides: { closeView: { key: "Mod+Shift+K" } }, capsHyper: true };
    expect(await saveShortcutPrefs(p)).toBe(true);
    expect(vi.mocked(api.saveCoreSettings).mock.calls[0]?.[0]).toEqual({ shortcuts: { bindings: p.overrides, capsHyper: true } });
    shortcutPrefs.value = { overrides: {}, capsHyper: false };
    vi.mocked(api.coreSettings).mockResolvedValue({ shortcuts: { bindings: p.overrides, capsHyper: true } });
    await loadShortcutPrefs();
    expect(shortcutPrefs.value).toEqual(p);
  });

  it("puts the earlier keys back when saving fails", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("offline"));
    expect(await saveShortcutPrefs({ overrides: { closeView: { key: null } }, capsHyper: false })).toBe(false);
    expect(shortcutPrefs.value.overrides).toEqual({});
  });
});
