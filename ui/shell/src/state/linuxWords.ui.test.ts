// @vitest-environment happy-dom
// What the Linux desktop app calls things: keys without Mac glyphs, a system tray, a keyring, and none of the rows only a
// Mac can use. The same modules loaded as a Mac keep every word they had.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type W = Window & { __MINI__?: unknown };
const as = (platform: "linux" | "macos") => {
  vi.resetModules();
  vi.stubGlobal("navigator", { platform: platform === "linux" ? "Linux x86_64" : "MacIntel", userAgent: "", maxTouchPoints: 0 });
  (window as W).__MINI__ = { desktop: true, platform };
};
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); });
afterEach(() => { vi.unstubAllGlobals(); delete (window as W).__MINI__; vi.resetModules(); });

// Each case loads the shell's modules afresh, which a busy machine does slowly.
vi.setConfig({ testTimeout: 30_000 });

const MAC_ONLY = /[⌘⌥⇧⌃⌫⌦]|\bOption\b|\bReturn\b|\bDock\b|o(n|ff) a Mac\b|elsewhere\)/;

const LABS_WITH_KEYS = ["bar", "copycall", "glide", "reel", "zoomout", "xray", "findnote", "pickseveral", "materials", "chromeond", "circleit", "desktab", "commons", "cuesheet", "fledge", "unfold", "widgetglance"];

describe("on a Linux desktop", () => {
  beforeEach(() => as("linux"));

  it("Labs names keys and places Linux has", async () => {
    const { LABS } = await import("./labs"), { labTold } = await import("./labsTold");
    // The labs whose words name a key. A new one writes its keys with labs.ts's `key()` and joins this list.
    for (const id of LABS_WITH_KEYS) { const l = LABS.find((x) => x.id === id); if (l) expect(`${labTold(l).where} ${labTold(l).sentence}`, id).not.toMatch(MAC_ONLY); }
    const where = (id: string) => labTold(LABS.find((l) => l.id === id)!).where;
    expect(where("bar")).toBe("Command bar (Ctrl+K)");
    expect(where("glide")).toBe('Ctrl+Tab, or the command bar: "Glide between apps"');
    expect(where("zoomout")).toBe('Command bar: "Zoom out to the desk", or Ctrl+Shift+D');
    expect(where("reel")).toBe("Command bar (Ctrl+K): Alt+↑ or Alt+↓, or roll the word");
  });

  it("calls the menu bar the system tray", async () => {
    const { sectionPath } = await import("../pages/settings/nav");
    expect(sectionPath("menubar")).toBe("Appearance › System tray");
    const { TARGET_LABEL } = await import("./widgetsModel");
    expect(TARGET_LABEL.menubar).toBe("Add to tray panel");
  });

  it("calls the key store a keyring", async () => {
    const { levelNote } = await import("../pages/settings/privacyModel");
    expect(levelNote("Weak", { backend: "key-file" } as Parameters<typeof levelNote>[1])).toMatch(/a passphrase or a keyring\.$/);
    const { lockText } = await import("../pages/onboarding/recoveryModel");
    expect(lockText("os_access_denied").title).toBe("The keyring is locked");
    expect(lockText("os_key_lost").sub).toContain("this computer's keyring");
  });

  it("search and pointing lead to no row Linux never shows", async () => {
    const { ROW_IDS, searchSettings } = await import("../pages/settings/search");
    const rows = new Set(Object.values(ROW_IDS).flatMap((r) => Object.values(r)));
    for (const row of ["look", "glass-here", "island-notch", "lock-touch-id"]) expect(rows.has(row), row).toBe(false);
    expect(rows.has("theme")).toBe(true);
    const list = [{ value: "appearance", label: "Look", icon: "eye" }, { value: "privacy", label: "Privacy and data", icon: "lock" }];
    expect(searchSettings(list, "liquid glass")).toEqual([]);
    expect(searchSettings(list, "touch id")).toEqual([]);
    const { allPartSettings } = await import("../frame/layoutEdit/partRegistry");
    const { rowResolves } = await import("../frame/layoutEdit/partRows");
    for (const { region, setting } of allPartSettings()) expect(rowResolves(setting.section, setting.row), `${region} ${setting.row}`).toBe(true);
  });
});

describe("on a Mac", () => {
  beforeEach(() => as("macos"));

  it("keeps the words it had", async () => {
    const { LABS } = await import("./labs"), { labTold } = await import("./labsTold");
    const lab = (id: string) => LABS.find((l) => l.id === id);
    expect(labTold(lab("bar")!).where).toBe("Command bar (⌘K)");
    expect(labTold(lab("glide")!).where).toBe('Control-Tab (Ctrl+Tab off a Mac), or the command bar: "Glide between apps"');
    expect(labTold(lab("zoomout")!).where).toBe('Command bar: "Zoom out to the desk", or ⌘⇧D (Ctrl+Shift+D)');
    expect(labTold(lab("reel")!).where).toBe("Command bar (⌘K): ⌥↑ or ⌥↓, or roll the word");
    expect(labTold(lab("materials")!).where).toContain("(⌘⇧L, Ctrl+Shift+L elsewhere)");
    expect(labTold(lab("hyper")!).sentence).toContain("(⌃⌥⇧⌘ held together, or Caps Lock)");
    const { sectionPath } = await import("../pages/settings/nav");
    expect(sectionPath("menubar")).toBe("Appearance › Menu bar");
    const { ROW_IDS } = await import("../pages/settings/search");
    expect(ROW_IDS.appearance?.["liquid glass"]).toBe("look");
    const { lockText } = await import("../pages/onboarding/recoveryModel");
    expect(lockText("os_access_denied")).toEqual({ title: "The keychain said no", sub: "Mini needs the keychain to open your data. Try again and choose Allow, or enter your recovery key." });
  });
});
