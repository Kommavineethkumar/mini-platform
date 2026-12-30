// Shortcuts read the way each platform writes them (⌘K on Apple devices, Ctrl+K elsewhere) and the platform is detected
// from what the browser reports, iPadOS pretending to be a Mac included.
import { afterEach, describe, expect, it } from "vitest";
import { applyPlatform, ariaKeyShortcuts, fileManagerName, formatShortcut, inShell, isApplePlatform, keyClick, keyWord, modKey, modPressed, platformKind, shortcutTitle, systemName, trackpadName, enterWord, localKeys } from "./platform";

const g = globalThis as any;
afterEach(() => { delete g.__stubDoc; });

describe("platformKind", () => {
  it("reads client hints, navigator.platform and the user agent", () => {
    expect(platformKind({ userAgentData: { platform: "macOS" } })).toBe("mac");
    expect(platformKind({ platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)" })).toBe("mac");
    expect(platformKind({ platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("windows");
    expect(platformKind({ platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe("linux");
    expect(platformKind({ platform: "iPhone", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" })).toBe("ios");
    expect(platformKind({ platform: "Linux armv8l", userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)" })).toBe("android");
    expect(platformKind({ userAgentData: { platform: "Android" }, platform: "Linux aarch64" })).toBe("android");
    expect(platformKind({})).toBe("other"); // nothing reported
  });
  it("an iPad that says it is a Mac is told apart by its touch screen", () => {
    expect(platformKind({ platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 })).toBe("ios");
  });
});

describe("localKeys", () => {
  it("rewrites the keys in an app's own words off Apple devices, and leaves other words alone", () => {
    expect(localKeys("⌘/Ctrl+Shift+Space", "linux")).toBe("Ctrl+Shift+Space");
    expect(localKeys("Record any chord with a modifier (⇧⌘Space by default)", "linux")).toBe("Record any chord with a modifier (Ctrl+Shift+Space by default)");
    expect(localKeys("⌘+Shift+K", "linux")).toBe("Super+Shift+K");
    expect(localKeys("⌘/Ctrl+Shift+Space", "mac")).toBe("⌘/Ctrl+Shift+Space");
    expect(localKeys("Hold Alt and press K", "linux")).toBe("Hold Alt and press K");
  });
});

describe("enterWord", () => {
  it("is Return on Apple devices and Enter elsewhere", () => {
    expect(["mac", "ios", "windows", "linux", "android"].map((p) => enterWord(p as Parameters<typeof enterWord>[0]))).toEqual(["Return", "Return", "Enter", "Enter", "Enter"]);
  });
});

describe("formatShortcut", () => {
  it("writes ⌘ glyphs without separators on Apple devices", () => {
    expect(formatShortcut("Mod+K", "mac")).toBe("⌘K");
    expect(formatShortcut("Mod+K", "ios")).toBe("⌘K");
    expect(formatShortcut("Mod+Shift+A", "mac")).toBe("⇧⌘A");
    expect(formatShortcut("Shift+Mod+a", "mac")).toBe("⇧⌘A"); // Apple's order whatever the input order
    expect(formatShortcut("Ctrl+Alt+Space", "mac")).toBe("⌃⌥Space");
    expect(formatShortcut("Mod+Enter", "mac")).toBe("⌘↵");
    expect(formatShortcut("Mod+\\", "mac")).toBe("⌘\\");
    expect(formatShortcut("Mod+,", "mac")).toBe("⌘,");
    expect(formatShortcut("Mod++", "mac")).toBe("⌘+");
  });
  it("writes Ctrl+ with plus signs on Windows, Linux and Android", () => {
    expect(formatShortcut("Mod+K", "windows")).toBe("Ctrl+K");
    expect(formatShortcut("Mod+K", "linux")).toBe("Ctrl+K");
    expect(formatShortcut("Mod+K", "android")).toBe("Ctrl+K");
    expect(formatShortcut("Mod+Shift+A", "windows")).toBe("Ctrl+Shift+A");
    expect(formatShortcut("Mod+Enter", "linux")).toBe("Ctrl+Enter");
    expect(formatShortcut("Mod+Ctrl+X", "windows")).toBe("Ctrl+X"); // the same key, once
    expect(formatShortcut("Super+Shift+S", "windows")).toBe("Win+Shift+S");
    expect(formatShortcut("Super+L", "linux")).toBe("Super+L");
    expect(formatShortcut("Esc", "windows")).toBe("Esc");
  });
  it("names the modifier, titles a control and checks the right key", () => {
    expect(modKey("mac")).toBe("⌘");
    expect(modKey("windows")).toBe("Ctrl");
    expect(isApplePlatform("ios")).toBe(true);
    expect(isApplePlatform("android")).toBe(false);
    expect(shortcutTitle("Command bar", "Mod+K", "mac")).toBe("Command bar (⌘K)");
    expect(shortcutTitle("Command bar", "Mod+K", "linux")).toBe("Command bar (Ctrl+K)");
    expect(modPressed({ metaKey: true }, "mac")).toBe(true);
    expect(modPressed({ ctrlKey: true }, "mac")).toBe(false);
    expect(modPressed({ ctrlKey: true }, "windows")).toBe(true);
  });
});

describe("applyPlatform", () => {
  it("marks the document and never throws on a stubbed DOM", () => {
    const attrs = new Map<string, string>();
    applyPlatform({ documentElement: { setAttribute: (k: string, v: string) => void attrs.set(k, v) } } as never);
    expect(["mac", "ios", "windows", "linux", "android", "other"]).toContain(attrs.get("data-platform"));
    expect(["fine", "coarse"]).toContain(attrs.get("data-pointer"));
    expect(() => applyPlatform({ documentElement: {} } as never)).not.toThrow();
    expect(() => applyPlatform(undefined)).not.toThrow();
  });

  it("detects whether a view runs inside Mini's shell iframe", () => {
    const selfWin: any = {};
    selfWin.parent = selfWin;
    expect(inShell(selfWin)).toBe(false);
    expect(inShell({ parent: {} } as never)).toBe(true);
    expect(inShell(undefined)).toBe(false);
  });
});

describe("ariaKeyShortcuts", () => {
  it("writes a shortcut as people read it in aria-keyshortcuts' words, on every platform's way of writing it", () => {
    expect(ariaKeyShortcuts("⌘K", "mac")).toBe("Meta+K");
    expect(ariaKeyShortcuts("⇧⌘C", "mac")).toBe("Shift+Meta+C");
    expect(ariaKeyShortcuts("⌘⇧D", "mac")).toBe("Shift+Meta+D"); // the Terminal's order reads the same
    expect(ariaKeyShortcuts("⌥⌘I", "mac")).toBe("Alt+Meta+I");
    expect(ariaKeyShortcuts("⌘,", "mac")).toBe("Meta+,");
    expect(ariaKeyShortcuts("⌘\\", "mac")).toBe("Meta+\\");
    expect(ariaKeyShortcuts("⌘↑", "mac")).toBe("Meta+ArrowUp");
    expect(ariaKeyShortcuts("Ctrl+Shift+P", "windows")).toBe("Control+Shift+P");
    expect(ariaKeyShortcuts("Ctrl+W", "linux")).toBe("Control+W");
    expect(ariaKeyShortcuts("Ctrl+Alt+R", "mac")).toBe("Control+Alt+R");
    expect(ariaKeyShortcuts("Ctrl+PgDn", "windows")).toBe("Control+PageDown");
    expect(ariaKeyShortcuts("Ctrl+Shift+↑", "linux")).toBe("Control+Shift+ArrowUp");
    expect(ariaKeyShortcuts("Ctrl++", "windows")).toBe("Control+Plus");
    expect(ariaKeyShortcuts("Win+Shift+S", "windows")).toBe("Shift+Meta+S");
    expect(ariaKeyShortcuts("Hyper 3", "mac")).toBe("Control+Alt+Shift+Meta+3");
    expect(ariaKeyShortcuts("Hyper+3", "linux")).toBe("Control+Alt+Shift+Meta+3");
  });
  it("names one key alone the way the browser does", () => {
    expect(ariaKeyShortcuts("K")).toBe("K");
    expect(ariaKeyShortcuts("k")).toBe("K");
    expect(ariaKeyShortcuts("F2")).toBe("F2");
    expect(ariaKeyShortcuts("Esc")).toBe("Escape");
    expect(ariaKeyShortcuts("↵")).toBe("Enter");
    expect(ariaKeyShortcuts("⌫")).toBe("Backspace");
    expect(ariaKeyShortcuts("/")).toBe("/");
    expect(ariaKeyShortcuts("Space")).toBe("Space");
  });
  it("Mod follows the platform", () => {
    expect(ariaKeyShortcuts("Mod+K", "mac")).toBe("Meta+K");
    expect(ariaKeyShortcuts("Mod+K", "ios")).toBe("Meta+K");
    expect(ariaKeyShortcuts("Mod+Shift+A", "windows")).toBe("Control+Shift+A");
  });
  it("does not turn inherited object names into shortcut keys", () => {
    for (const word of ["constructor", "Constructor", "__proto__"]) {
      expect(ariaKeyShortcuts(word, "mac"), word).toBeUndefined();
      expect(ariaKeyShortcuts(`Ctrl+${word}`, "windows"), word).toBeUndefined();
      expect(ariaKeyShortcuts(`Hyper ${word}`, "linux"), word).toBeUndefined();
    }
  });
  it("leaves words that are not a key chord alone: a time, a day, a count, a share, a click", () => {
    for (const words of ["8 PM", "Sat", "Tomorrow", "50%", "3", "12", "⌥-click", "Alt-click", "", "  ", "Shift+", "⌘⇧", "Foo+K"]) {
      expect(ariaKeyShortcuts(words, "mac"), words).toBeUndefined();
    }
    expect(ariaKeyShortcuts(undefined)).toBeUndefined();
    expect(ariaKeyShortcuts(null)).toBeUndefined();
  });
});

describe("words for a sentence, by platform", () => {
  it("names keys as the keyboard prints them", () => {
    expect(["Enter", "Alt", "Mod", "Backspace", "Space"].map((k) => keyWord(k, "windows"))).toEqual(["Enter", "Alt", "Ctrl", "Backspace", "Space"]);
    expect(["Enter", "Alt", "Mod", "Backspace", "Space"].map((k) => keyWord(k, "mac"))).toEqual(["Return", "Option", "Command", "Delete", "Space"]);
    expect([keyClick("Mod", "windows"), keyClick("Alt", "windows"), keyClick("Mod", "mac"), keyClick("Alt", "mac")]).toEqual(["Ctrl-click", "Alt-click", "⌘-click", "Option-click"]);
  });
  it("names the file manager, the system and the pad", () => {
    expect([fileManagerName("windows"), fileManagerName("mac"), fileManagerName("linux")]).toEqual(["File Explorer", "Finder", "your file manager"]);
    expect([systemName("windows"), systemName("mac"), systemName("linux")]).toEqual(["Windows", "macOS", "your system"]);
    expect([trackpadName("windows"), trackpadName("mac")]).toEqual(["touchpad", "trackpad"]);
  });
});
