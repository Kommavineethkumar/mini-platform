import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { DEFAULTS, LINE_HEIGHT, clampFont, fontStack, osOf, platformFonts, quoteFamily, readSettings, splitFamilies, xtermOptions, zoomFont } from "../src/settings";

describe("platform defaults", () => {
  it("detects the OS from navigator strings", () => {
    expect(osOf("MacIntel", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("mac");
    expect(osOf("Win32", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("win");
    expect(osOf("Linux x86_64", "Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(osOf("", "Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0")).not.toBe("win");
    expect(osOf("", "")).toBe("linux");
  });
  it("macOS prefers SF Mono then Menlo, Windows Cascadia then Consolas, Linux DejaVu then Ubuntu Mono", () => {
    expect(platformFonts("mac").slice(0, 4)).toEqual(["ui-monospace", "SF Mono", "SFMono-Regular", "Menlo"]);
    expect(platformFonts("win").slice(0, 3)).toEqual(["Cascadia Mono", "Cascadia Code", "Consolas"]);
    expect(platformFonts("linux").slice(0, 2)).toEqual(["DejaVu Sans Mono", "Ubuntu Mono"]);
  });
  it("every stack ends in the generic monospace family", () => {
    for (const os of ["mac", "win", "linux"] as const) expect(fontStack("", os).endsWith("monospace")).toBe(true);
  });
});

describe("font stack", () => {
  it("quotes names with spaces, leaves generic keywords alone, and does not double-quote", () => {
    expect(quoteFamily("SF Mono")).toBe('"SF Mono"');
    expect(quoteFamily("monospace")).toBe("monospace");
    expect(quoteFamily("ui-monospace")).toBe("ui-monospace");
    expect(quoteFamily('"Fira Code"')).toBe('"Fira Code"');
    expect(quoteFamily('Evil"; } body { x')).not.toContain('"; }');
  });
  it("puts the user's fonts first and drops duplicates", () => {
    const s = fontStack("JetBrains Mono, 'Fira Code', Menlo", "mac");
    expect(s.startsWith('"JetBrains Mono", "Fira Code", "Menlo"')).toBe(true);
    expect(s.match(/Menlo/g)).toHaveLength(1);
    expect(s).toMatch(/ui-monospace/);
  });
  it("splits lists with quoted names", () => {
    expect(splitFamilies('"A B", C ,  \'D E\'')).toEqual(["A B", "C", "D E"]);
    expect(splitFamilies("")).toEqual([]);
    expect(splitFamilies(" , ,")).toEqual([]);
  });
});

describe("readSettings", () => {
  it("returns the defaults for nothing", () => {
    expect(readSettings(undefined)).toEqual(DEFAULTS);
    expect(readSettings({})).toEqual(DEFAULTS);
  });
  it("keeps valid values and clamps numbers to whole, sane values", () => {
    const s = readSettings({ fontSize: 15.6, scrollback: 10, minContrast: 99, cursorStyle: "bar", renderer: "dom", smoothScroll: true });
    expect(s.fontSize).toBe(16);
    expect(s.scrollback).toBe(500);
    expect(s.minContrast).toBe(21);
    expect(s.cursorStyle).toBe("bar");
    expect(s.renderer).toBe("dom");
    expect(s.smoothScroll).toBe(true);
    expect(readSettings({ fontSize: 1 }).fontSize).toBe(9);
    expect(readSettings({ fontSize: 500 }).fontSize).toBe(32);
    expect(readSettings({ scrollback: 1e9 }).scrollback).toBe(100_000);
  });
  it("ignores values of the wrong type or outside an enum", () => {
    const s = readSettings({ fontSize: "big", cursorStyle: "blob", renderer: "canvas", cursorBlink: "yes", fontFamily: 7, minContrast: NaN });
    expect(s).toEqual(DEFAULTS);
  });
});

describe("zoom", () => {
  it("steps by whole pixels inside the limits and resets to the default", () => {
    expect(zoomFont(13, 1)).toBe(14);
    expect(zoomFont(13, -1)).toBe(12);
    expect(zoomFont(9, -1)).toBe(9);
    expect(zoomFont(32, 1)).toBe(32);
    expect(zoomFont(20, 0)).toBe(DEFAULTS.fontSize);
    expect(clampFont(12.5)).toBe(13);
  });
});

describe("xterm options", () => {
  it("uses a 1.2 line height, no letter spacing, integer font size and custom glyphs", () => {
    const o = xtermOptions(DEFAULTS, "mac");
    expect(o.lineHeight).toBe(1.2);
    expect(LINE_HEIGHT).toBe(1.2);
    expect(o.letterSpacing).toBe(0);
    expect(Number.isInteger(o.fontSize)).toBe(true);
    expect(o.customGlyphs).toBe(true);
    expect(o.minimumContrastRatio).toBe(4.5);
    expect(o.smoothScrollDuration).toBe(0);
  });
  it("follows Mini's text size, in whole pixels and inside the limits", () => {
    const root = { style: { getPropertyValue: () => scale } };
    let scale = "1.3";
    vi.stubGlobal("document", { documentElement: root });
    try {
      expect(xtermOptions(DEFAULTS, "mac").fontSize).toBe(17);
      expect(xtermOptions({ ...DEFAULTS, fontSize: 32 }, "mac").fontSize).toBe(32);
      scale = "0.9";
      expect(xtermOptions(DEFAULTS, "mac").fontSize).toBe(12);
      for (const none of ["", "big", "0", "40"]) { scale = none; expect(xtermOptions(DEFAULTS, "mac").fontSize).toBe(13); }
    } finally { vi.unstubAllGlobals(); }
  });
  it("turns smooth scrolling and the cursor into xterm options", () => {
    const o = xtermOptions(readSettings({ smoothScroll: true, cursorStyle: "underline", cursorBlink: false, scrollback: 20000 }), "linux");
    expect(o.smoothScrollDuration).toBeGreaterThan(0);
    expect(o.cursorStyle).toBe("underline");
    expect(o.cursorBlink).toBe(false);
    expect(o.scrollback).toBe(20000);
  });
});

describe("manifest settings", () => {
  const defs = (manifest as { settings: { key: string; type: string; default: unknown; options?: string[] }[] }).settings;
  it("every setting the app reads is declared, with the same default", () => {
    expect(defs.map((d) => d.key).sort()).toEqual(Object.keys(DEFAULTS).sort());
    for (const d of defs) expect(d.default, d.key).toEqual((DEFAULTS as unknown as Record<string, unknown>)[d.key]);
  });
  it("types and enum options match what readSettings accepts", () => {
    for (const d of defs) {
      const v = (DEFAULTS as unknown as Record<string, unknown>)[d.key];
      if (d.type === "number") expect(typeof v).toBe("number");
      if (d.type === "boolean") expect(typeof v).toBe("boolean");
      if (d.type === "string") expect(typeof v).toBe("string");
      if (d.type === "enum") { expect(d.options).toContain(v); for (const o of d.options!) expect(readSettings({ [d.key]: o })[d.key as keyof typeof DEFAULTS]).toBe(o); }
    }
  });
  it("the first six settings are the daily ones", () => {
    expect(defs.slice(0, 6).map((d) => d.key)).toEqual(["fontSize", "scheme", "copyOnSelect", "pasteGuard", "persistHistory", "keepShells"]);
  });
  it("the top bar has one action, Clear, and terminal.start.v1 is still declared as an action", () => {
    const m = manifest as { actions: { id: string }[]; topbar: { actions: { id: string; title: string; action: string }[] } };
    expect(m.topbar.actions.map((a) => [a.title, a.action])).toEqual([["Clear", "terminal.clear.v1"]]);
    expect(m.actions.map((a) => a.id)).toContain("terminal.start.v1");
  });
});
