// Shortcuts read the way each platform writes them (⌘K on Apple devices, Ctrl+K elsewhere) and the platform is detected
// from what the browser reports, iPadOS pretending to be a Mac included.
import { afterEach, describe, expect, it } from "vitest";
import { applyPlatform, formatShortcut, inShell, isApplePlatform, modKey, modPressed, platformKind, shortcutTitle } from "./platform";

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
    expect(shortcutTitle("Command palette", "Mod+K", "mac")).toBe("Command palette (⌘K)");
    expect(shortcutTitle("Command palette", "Mod+K", "linux")).toBe("Command palette (Ctrl+K)");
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
