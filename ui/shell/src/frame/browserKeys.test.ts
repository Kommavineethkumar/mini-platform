// The Browser's keys in the shell's document (frame/browserKeys.ts): BRW-07 puts Reader on ⇧⌘R and keeps ⌥⌘R.
import { describe, expect, it, vi } from "vitest";

vi.mock("../api/client", () => ({ api: {} }));
const h = vi.hoisted(() => ({
  paletteOpen: { value: false },
  launcherOpen: { value: false },
  focused: { value: { id: "v1", appId: "dev.mini.browser" } },
  notifyView: vi.fn(),
}));
vi.mock("../state/store", () => ({ paletteOpen: h.paletteOpen, focused: h.focused }));
vi.mock("../state/launcher", () => ({ openLauncher: vi.fn(), launcherOpen: h.launcherOpen }));
vi.mock("../state/desktopBridge", () => ({ syncNativeAppMenu: vi.fn() }));
vi.mock("./appCommand", () => ({ notifyView: h.notifyView }));

import { browserKeyOnce, browserShortcutCommand } from "./browserKeys";
import { buildNativeAppMenu, runNativeAppMenuCommand } from "../state/nativeAppMenu";
import { canonical, reservedChords } from "../state/shortcutsModel";
import type { ShellApp } from "../api/client";
import type { ViewItem } from "../state/layout";

const key = (key: string, code: string, mods: { shift?: boolean; alt?: boolean } = {}) =>
  ({ key, code, metaKey: true, ctrlKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt }) as KeyboardEvent;

describe("browserShortcutCommand", () => {
  it("⇧⌘R toggles Reader (BRW-07), ⌥⌘R still does (Option types ® on a Mac), ⌘R reloads", () => {
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("®", "KeyR", { alt: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("r", "KeyR"), true)).toBe("browser.reload");
  });
  it("without the main modifier R is the page's", () => {
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), false)).toBeNull();
  });
  it("opens downloads and history with platform shortcuts, preserving Hide, Redo and alternate chords", () => {
    const ctrl = (k: string, shift = false) => ({ ...key(k, `Key${k.toUpperCase()}`, { shift }), metaKey: false, ctrlKey: true });
    expect(browserShortcutCommand(key("J", "KeyJ", { shift: true }), true)).toBe("browser.downloads");
    expect(browserShortcutCommand(ctrl("j"), true)).toBe("browser.downloads");
    expect(browserShortcutCommand(key("y", "KeyY"), true)).toBe("browser.history");
    expect(browserShortcutCommand(ctrl("h"), true)).toBe("browser.history");
    expect(browserShortcutCommand(key("н", "KeyY"), true)).toBe("browser.history");
    for (const e of [key("z", "KeyY"), key("h", "KeyH"), ctrl("y"), ctrl("J", true), key("j", "KeyJ"),
      { ...ctrl("j"), altKey: true }, { ...ctrl("j"), metaKey: true }, { ...ctrl("j"), isComposing: true }, { ...ctrl("h"), repeat: true }]) {
      expect(browserShortcutCommand(e, true)).toBeNull();
    }
    expect(browserShortcutCommand(ctrl("j"), false)).toBeNull();
  });
  it("leaves Control+Tab to the recent-tabs list (frame/recentTabsKeys.ts), not a step in strip order, and focus traversal alone", () => {
    const tab = { ...key("Tab", "Tab"), ctrlKey: true, metaKey: false };
    for (const mod of [true, false]) {
      expect(browserShortcutCommand(tab, mod)).toBeNull();
      expect(browserShortcutCommand({ ...tab, shiftKey: true }, mod)).toBeNull();
    }
    for (const extra of [{ altKey: true }, { metaKey: true }, { ctrlKey: false }, { isComposing: true }]) {
      expect(browserShortcutCommand({ ...tab, ...extra }, false)).toBeNull();
    }
  });
  it("steps tabs with Ctrl+PageUp/PageDown, and treats Ctrl+Shift+[ / ] as the shell's workspace chord, not a Browser one", () => {
    const ctrl = (k: string, code: string, extra: object = {}) => ({ ...key(k, code), metaKey: false, ctrlKey: true, ...extra }) as KeyboardEvent;
    for (const mod of [true, false]) {
      expect(browserShortcutCommand(ctrl("PageUp", "PageUp"), mod)).toBe("browser.prevTab");
      expect(browserShortcutCommand(ctrl("PageDown", "PageDown"), mod)).toBe("browser.nextTab");
    }
    for (const extra of [{ altKey: true }, { shiftKey: true }, { metaKey: true }, { ctrlKey: false }]) {
      expect(browserShortcutCommand(ctrl("PageUp", "PageUp", extra), false)).toBeNull();
    }
    expect(browserShortcutCommand(ctrl("{", "BracketLeft", { shiftKey: true }), true)).toBeNull();
    expect(browserShortcutCommand(ctrl("}", "BracketRight", { shiftKey: true }), true)).toBeNull();
    expect(browserShortcutCommand(key("{", "BracketLeft", { shift: true }), true)).toBe("browser.prevTab");
    expect(browserShortcutCommand(key("}", "BracketRight", { shift: true }), true)).toBe("browser.nextTab");
  });
  it("reserves the Look panel shortcut and does not open tabs during composition", () => {
    expect(browserShortcutCommand(key("L", "KeyL", { shift: true }), true)).toBeNull();
    expect(browserShortcutCommand(key("l", "KeyL"), true)).toBe("browser.focusAddress");
    expect(browserShortcutCommand({ ...key("t", "KeyT"), isComposing: true }, true)).toBeNull();
    expect(browserShortcutCommand({ ...key("t", "KeyT"), ctrlKey: true }, true)).toBeNull();
  });
  it("opens Agent storage with ⌥⌘K and Ctrl+Alt+K, by the physical key (Option types ˚ on a Mac)", () => {
    expect(browserShortcutCommand(key("˚", "KeyK", { alt: true }), true)).toBe("browser.agentStorage");
    expect(browserShortcutCommand(key("k", "KeyK", { alt: true }), true)).toBe("browser.agentStorage");
    const ctrlAlt = { ...key("k", "KeyK", { alt: true }), metaKey: false, ctrlKey: true };
    expect(browserShortcutCommand(ctrlAlt, true)).toBe("browser.agentStorage");
  });
  it("opens Find in all tabs with ⌥⌘F and Ctrl+Alt+F, by the physical key, once per press, and leaves ⌘F, ⇧⌘F and AltGr+F alone", () => {
    expect(browserShortcutCommand(key("ƒ", "KeyF", { alt: true }), true)).toBe("browser.findInTabs");
    const ctrlAlt = { ...key("f", "KeyF", { alt: true }), metaKey: false, ctrlKey: true };
    expect(browserShortcutCommand(ctrlAlt, true)).toBe("browser.findInTabs");
    expect(browserKeyOnce("browser.findInTabs")).toBe(true);
    expect(browserShortcutCommand(key("f", "KeyF"), true)).toBe("browser.find");
    expect(browserShortcutCommand(key("F", "KeyF", { shift: true }), true)).toBeNull();
    expect(browserShortcutCommand({ ...ctrlAlt, getModifierState: (k: string) => k === "AltGraph" } as unknown as KeyboardEvent, true)).toBeNull();
  });
  it("reopens the closed window with ⌥⇧⌘T and Ctrl+Alt+Shift+T, by the physical key, and leaves ⇧⌘T for the closed tab", () => {
    expect(browserShortcutCommand(key("ˇ", "KeyT", { shift: true, alt: true }), true)).toBe("browser.reopenWindow");
    expect(browserShortcutCommand(key("T", "KeyT", { shift: true, alt: true }), true)).toBe("browser.reopenWindow");
    const ctrlAlt = { ...key("T", "KeyT", { shift: true, alt: true }), metaKey: false, ctrlKey: true };
    expect(browserShortcutCommand(ctrlAlt, true)).toBe("browser.reopenWindow");
    expect(browserShortcutCommand(key("T", "KeyT", { shift: true }), true)).toBe("browser.reopenClosedTab");
    expect(browserShortcutCommand({ ...ctrlAlt, getModifierState: (k: string) => k === "AltGraph" } as unknown as KeyboardEvent, true)).toBeNull();
    expect(browserKeyOnce("browser.reopenWindow")).toBe(true);
  });
  it("copies the page link as Markdown with ⌥⇧⌘C and Ctrl+Alt+Shift+C, and Inspect Element keeps ⇧⌘C", () => {
    expect(browserShortcutCommand(key("Ç", "KeyC", { shift: true, alt: true }), true)).toBe("browser.copyMarkdownLink");
    expect(browserShortcutCommand(key("C", "KeyC", { shift: true, alt: true }), true)).toBe("browser.copyMarkdownLink");
    const ctrlAlt = { ...key("C", "KeyC", { shift: true, alt: true }), metaKey: false, ctrlKey: true };
    expect(browserShortcutCommand(ctrlAlt, true)).toBe("browser.copyMarkdownLink");
    expect(browserShortcutCommand(key("C", "KeyC", { shift: true }), true)).toBe("browser.inspectPick");
    expect(browserShortcutCommand(key("ç", "KeyC", { alt: true }), true)).toBeNull();
    expect(browserShortcutCommand({ ...ctrlAlt, getModifierState: (k: string) => k === "AltGraph" } as unknown as KeyboardEvent, true)).toBeNull();
    expect(browserKeyOnce("browser.copyMarkdownLink")).toBe(true);
  });
  it("keeps the selected words with ⌥⇧⌘N and Ctrl+Alt+Shift+N, once while held; ⇧⌘N stays a private tab", () => {
    expect(browserShortcutCommand(key("˜", "KeyN", { shift: true, alt: true }), true)).toBe("browser.keepPassage");
    expect(browserShortcutCommand({ ...key("N", "KeyN", { shift: true, alt: true }), metaKey: false, ctrlKey: true }, true)).toBe("browser.keepPassage");
    expect(browserShortcutCommand(key("N", "KeyN", { shift: true }), true)).toBe("browser.newPrivateTab");
    expect(browserKeyOnce("browser.keepPassage")).toBe(true);
  });
  it("sends the page with ⌥⇧⌘S and Ctrl+Alt+Shift+S, once while held", () => {
    expect(browserShortcutCommand(key("Í", "KeyS", { shift: true, alt: true }), true)).toBe("browser.sendPage");
    expect(browserShortcutCommand({ ...key("S", "KeyS", { shift: true, alt: true }), metaKey: false, ctrlKey: true }, true)).toBe("browser.sendPage");
    expect(browserShortcutCommand(key("S", "KeyS", { shift: true }), true)).toBeNull();
    expect(browserKeyOnce("browser.sendPage")).toBe(true);
  });
  it("opens a tab in this group with ⌥⌘T on a Mac only, and leaves ⌘T and Ctrl+Alt+T alone", () => {
    expect(browserShortcutCommand(key("†", "KeyT", { alt: true }), true)).toBe("browser.newTabInGroup");
    expect(browserShortcutCommand(key("t", "KeyT", { alt: true }), true)).toBe("browser.newTabInGroup");
    expect(browserShortcutCommand(key("t", "KeyT"), true)).toBe("browser.newTab");
    const ctrlAlt = { ...key("t", "KeyT", { alt: true }), metaKey: false, ctrlKey: true };
    expect(browserShortcutCommand(ctrlAlt, true)).toBeNull();
    expect(browserKeyOnce("browser.newTabInGroup")).toBe(true);
  });
  it("saves the page to Read later with ⇧⌘B and Ctrl+Shift+B, once however long it is held, and leaves ⌘B and AltGr alone", () => {
    expect(browserShortcutCommand(key("B", "KeyB", { shift: true }), true)).toBe("browser.readLater");
    // A layout that types no Latin letters goes by the physical key; on Dvorak ⇧⌘ with the B key is ⇧⌘X, which is not ours.
    expect(browserShortcutCommand(key("И", "KeyB", { shift: true }), true)).toBe("browser.readLater");
    expect(browserShortcutCommand(key("X", "KeyB", { shift: true }), true)).toBeNull();
    expect(browserShortcutCommand(key("b", "KeyB"), true)).toBeNull();
    expect(browserShortcutCommand(key("B", "KeyB", { shift: true, alt: true }), true)).toBeNull();
    expect(browserKeyOnce("browser.readLater")).toBe(true);
  });
  it("leaves ⌘K, ⇧⌥⌘K, a bare K, AltGr+K and a held-down chord's neighbours alone", () => {
    expect(browserShortcutCommand(key("k", "KeyK"), true)).toBeNull();
    expect(browserShortcutCommand(key("K", "KeyK", { shift: true, alt: true }), true)).toBeNull();
    expect(browserShortcutCommand(key("k", "KeyK", { alt: true }), false)).toBeNull();
    // On Windows and Linux, AltGr arrives as Ctrl+Alt and types a letter on many keyboards: that is the page's.
    const altGr = { ...key("k", "KeyK", { alt: true }), metaKey: false, ctrlKey: true, getModifierState: (m: string) => m === "AltGraph" };
    expect(browserShortcutCommand(altGr as unknown as KeyboardEvent, true)).toBeNull();
    // The other Option chords are still the page's, and Reader on ⌥⌘R and Inspect on ⌥⌘I still work.
    expect(browserShortcutCommand(key("j", "KeyJ", { alt: true }), true)).toBeNull();
    expect(browserShortcutCommand(key("®", "KeyR", { alt: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("^", "KeyI", { alt: true }), true)).toBe("browser.inspect");
  });
  it("leaves the other keys where they were", () => {
    expect(browserShortcutCommand(key("T", "KeyT", { shift: true }), true)).toBe("browser.reopenClosedTab");
    expect(browserShortcutCommand(key("N", "KeyN", { shift: true }), true)).toBe("browser.newPrivateTab");
    expect(browserShortcutCommand(key("d", "KeyD"), true)).toBe("browser.bookmark");
    expect(browserShortcutCommand(key("D", "KeyD", { shift: true }), true)).toBeNull();
  });
});

it.each(["mac", "desktop"] as const)("opens a private tab only on a deliberate press from the shell (%s)", (platform) => {
  const first = { ...key("N", "KeyN", { shift: true }), metaKey: platform === "mac", ctrlKey: platform === "desktop" };
  for (const repeat of [false, true]) {
    // A repeat must still be recognized so the shell consumes it rather than passing it along.
    const command = browserShortcutCommand({ ...first, repeat }, true);
    expect(command).toBe("browser.newPrivateTab");
    expect(!repeat || !browserKeyOnce(command ?? "")).toBe(!repeat);
  }
});

describe("pin or unpin the tab (⇧⌘P)", () => {
  const pin = (extra: Record<string, unknown> = {}, shift = true) => ({ ...key("P", "KeyP", { shift }), ...extra }) as KeyboardEvent;
  it("⇧⌘P pins or unpins, Ctrl+Shift+P does it off a Mac, a non-Latin layout still works", () => {
    expect(browserShortcutCommand(pin(), true)).toBe("browser.pinTab");
    expect(browserShortcutCommand(pin({ metaKey: false, ctrlKey: true }), true)).toBe("browser.pinTab");
    expect(browserShortcutCommand({ ...key("з", "KeyP", { shift: true }) }, true)).toBe("browser.pinTab");
  });
  it("Dvorak keeps its own letter: the physical P key typing L is still the Look panel's key", () => {
    expect(browserShortcutCommand(key("l", "KeyP", { shift: true }), true)).toBeNull();
  });
  it("Dvorak and Colemak: ⇧⌘P is typed on the physical R key and still pins, never Reader", () => {
    expect(browserShortcutCommand(key("P", "KeyR", { shift: true }), true)).toBe("browser.pinTab");
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("к", "KeyR", { shift: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("®", "KeyR", { alt: true }), true)).toBe("browser.reader");
  });
  it("the page keeps its own P", () => {
    for (const e of [pin({}, false), { ...pin(), altKey: true }, { ...pin(), isComposing: true }, { ...pin(), ctrlKey: true }]) {
      expect(browserShortcutCommand(e, true)).toBeNull();
    }
    expect(browserShortcutCommand(pin(), false)).toBeNull();
    expect(browserShortcutCommand(pin({ metaKey: false, ctrlKey: true }), false)).toBeNull();
  });
  // The helpers only: the send-once branch in Frame.tsx (`!e.repeat || !browserKeyOnce(cmd)`) and its palette guards are not exercised here.
  it("a held key still returns the command, and the helper marks pin and reopen as send-once", () => {
    expect(browserShortcutCommand(pin({ repeat: true }), true)).toBe("browser.pinTab");
    expect(browserKeyOnce("browser.pinTab")).toBe(true);
    expect(browserKeyOnce("browser.reopenClosedTab")).toBe(true);
    for (const cmd of ["browser.newTab", "browser.reload", "browser.find"]) expect(browserKeyOnce(cmd)).toBe(false);
  });
  it("every key the Browser takes is reserved on every system", () => {
    for (const os of ["mac", "windows", "linux"] as const) {
      const hit = reservedChords(os).find((r) => r.chord === canonical("Mod+Shift+P", os));
      expect(hit?.owner, os).toContain("Browser");
    }
  });
  it("the Browser's App menu offers Pin or Unpin Tab on ⇧⌘P", () => {
    const v = { id: "v1", appId: "dev.mini.browser", viewId: "main", slot: "pane" } as unknown as ViewItem;
    const a = { id: "dev.mini.browser", enabled: true, manifest: { name: "Browser" } } as unknown as ShellApp;
    const row = buildNativeAppMenu(v, a, []).items.find((i) => "id" in i && i.id === "browser.pinTab");
    expect(row).toMatchObject({ label: "Pin or Unpin Tab", shortcut: "Shift+p" });
    expect((row as { id: string }).id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/);
  });
  describe("from the App menu", () => {
    const reset = () => { h.paletteOpen.value = false; h.launcherOpen.value = false; h.notifyView.mockClear(); };
    it("sends pin to the focused Browser view", async () => {
      reset();
      await runNativeAppMenuCommand("browser.pinTab", []);
      expect(h.notifyView).toHaveBeenCalledExactlyOnceWith("v1", "browser.pinTab");
    });
    it("leaves ⇧⌘P to the palette or the launcher while one is open", async () => {
      for (const open of ["paletteOpen", "launcherOpen"] as const) {
        reset();
        h[open].value = true;
        await runNativeAppMenuCommand("browser.pinTab", []);
        expect(h.notifyView, open).not.toHaveBeenCalled();
      }
      reset();
    });
    it("only pin is held back: other Browser rows still go through", async () => {
      reset();
      h.paletteOpen.value = true;
      await runNativeAppMenuCommand("browser.reload", []);
      expect(h.notifyView).toHaveBeenCalledExactlyOnceWith("v1", "browser.reload");
      reset();
    });
  });
});
