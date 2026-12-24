import { describe, expect, it } from "vitest";
import { DEFAULT_SHORTCUT, isDown, isUp, judge, nativeAccelerator, parseAccelerator, readShortcut, recordKey, serialize, shortcutLabel } from "../src/shortcut";

const key = (code: string, o: Partial<KeyboardEvent> = {}) => ({ code, key: code === "Space" ? " " : code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o });

describe("accelerators", () => {
  it("the default presses no character: a modifier chord on Space", () => {
    expect(DEFAULT_SHORTCUT).toBe("Mod+Shift+Space");
    expect(parseAccelerator(DEFAULT_SHORTCUT, true)).toEqual({ ctrl: false, alt: false, shift: true, meta: true, code: "Space" });
    expect(parseAccelerator(DEFAULT_SHORTCUT, false)).toEqual({ ctrl: true, alt: false, shift: true, meta: false, code: "Space" });
  });
  it("a name every object carries is not a key or a modifier", () => {
    for (const s of ["Ctrl+constructor", "Ctrl+toString", "Ctrl+valueOf", "constructor+Space", "toString+KeyM", "__proto__+KeyM"]) {
      expect(parseAccelerator(s, false), s).toBeNull();
    }
    expect(readShortcut("Ctrl+constructor", "linux")).toBe(DEFAULT_SHORTCUT);
  });
  it("reads aliases, physical codes and the old enum values", () => {
    expect(parseAccelerator("Cmd+Option+m", true)).toMatchObject({ meta: true, alt: true, code: "KeyM" });
    expect(parseAccelerator("Ctrl+Alt+Shift+Super+KeyM", false)).toMatchObject({ ctrl: true, alt: true, shift: true, meta: true, code: "KeyM" });
    for (const old of ["Alt+Space", "Ctrl+Space", "Ctrl+Alt+Space", "F9"]) expect(parseAccelerator(old)).not.toBeNull();
    for (const bad of ["", "+", "Ctrl+", "Ctrl+Nope", "Hyper+KeyM", "Ctrl+Shift", "x".repeat(80), 5, null]) expect(parseAccelerator(bad as never)).toBeNull();
  });
  it("needs a modifier, except for function keys", () => {
    expect(judge(parseAccelerator("KeyM"))).toMatchObject({ ok: false });
    expect(judge(parseAccelerator("Space"))).toMatchObject({ ok: false });
    expect(judge(parseAccelerator("F9"))).toEqual({ ok: true });
  });
  it("applies the platform rules", () => {
    expect(judge(parseAccelerator("F12"), "windows")).toMatchObject({ ok: false });
    expect(judge(parseAccelerator("F12"), "mac")).toEqual({ ok: true });
    expect(judge(parseAccelerator("Ctrl+Alt+Shift+Super+KeyO"), "windows")).toMatchObject({ ok: false, reason: expect.stringContaining("Microsoft 365") });
    expect(judge(parseAccelerator("Ctrl+Alt+Shift+Super+KeyM", false), "windows")).toMatchObject({ ok: true });
    expect(judge(parseAccelerator("Super+KeyM", false), "windows")).toMatchObject({ ok: true, warn: expect.stringContaining("Windows key") });
    expect(judge(parseAccelerator("Alt+KeyM", true), "mac")).toMatchObject({ ok: true, warn: expect.stringContaining("type a character") });
    expect(judge(parseAccelerator("Shift+KeyM", true), "linux")).toMatchObject({ ok: true, warn: expect.any(String) });
    expect(judge(parseAccelerator("Alt+Space", true), "mac")).toEqual({ ok: true });
  });
  it("falls back to the default for anything it will not register", () => {
    expect(readShortcut("F9", "mac")).toBe("F9");
    expect(readShortcut("Ctrl+Alt+Shift+Super+KeyM", "linux")).toBe("Ctrl+Alt+Shift+Super+KeyM");
    expect(readShortcut("Space", "mac")).toBe(DEFAULT_SHORTCUT);
    expect(readShortcut("Meta+K+K", "mac")).toBe(DEFAULT_SHORTCUT);
    expect(readShortcut("F12", "windows")).toBe(DEFAULT_SHORTCUT);
    expect(readShortcut(undefined, "linux")).toBe(DEFAULT_SHORTCUT);
  });
  it("matches the key down exactly (a bare space is never a shortcut; extra modifiers mean another shortcut)", () => {
    expect(isDown(key("Space", { shiftKey: true, metaKey: true }), DEFAULT_SHORTCUT, true)).toBe(true);
    expect(isDown(key("Space", { shiftKey: true, ctrlKey: true }), DEFAULT_SHORTCUT, false)).toBe(true);
    expect(isDown(key("Space", { shiftKey: true, ctrlKey: true }), DEFAULT_SHORTCUT, true)).toBe(false);
    expect(isDown(key("Space"), DEFAULT_SHORTCUT, true)).toBe(false);
    expect(isDown(key("Space", { shiftKey: true, metaKey: true, altKey: true }), DEFAULT_SHORTCUT, true)).toBe(false);
    expect(isDown(key("F9"), "F9")).toBe(true);
    expect(isDown(key("F9", { shiftKey: true }), "F9")).toBe(false);
  });
  it("sees the release as the main key or any held modifier going up", () => {
    expect(isUp(key("Space"), DEFAULT_SHORTCUT, true)).toBe(true);
    expect(isUp(key("MetaLeft", { key: "Meta" }), DEFAULT_SHORTCUT, true)).toBe(true);
    expect(isUp(key("ShiftRight", { key: "Shift" }), DEFAULT_SHORTCUT, true)).toBe(true);
    expect(isUp(key("AltLeft", { key: "Alt" }), DEFAULT_SHORTCUT, true)).toBe(false);
    expect(isUp(key("Space"), "F9")).toBe(false);
  });
  it("records a chord only once a real key is down, and stores the physical code", () => {
    expect(recordKey(key("ShiftLeft", { key: "Shift", shiftKey: true }))).toBeNull();
    expect(recordKey(key("MetaLeft", { key: "Meta", metaKey: true }))).toBeNull();
    const r = recordKey({ ...key("KeyM", { key: "µ" }), altKey: true, ctrlKey: true, shiftKey: true, metaKey: true })!;
    expect(serialize(r)).toBe("Ctrl+Alt+Shift+Super+KeyM");
    expect(recordKey(key("IntlBackslash"))).toBeNull();
  });
  it("shows ✦ for all four modifiers and platform glyphs otherwise", () => {
    expect(shortcutLabel("Ctrl+Alt+Shift+Super+KeyM", "mac")).toBe("✦M");
    expect(shortcutLabel("Ctrl+Alt+Shift+Super+KeyM", "linux")).toBe("✦ M");
    expect(shortcutLabel(DEFAULT_SHORTCUT, "mac")).toBe("⇧⌘Space");
    expect(shortcutLabel(DEFAULT_SHORTCUT, "windows")).toBe("Ctrl+Shift+Space");
    expect(shortcutLabel("Super+KeyM", "windows")).toBe("Win+M");
    expect(shortcutLabel("Alt+Space", true)).toBe("⌥Space");
    expect(shortcutLabel("F9", false)).toBe("F9");
  });
  it("hands the desktop a string it can parse", () => {
    expect(nativeAccelerator(DEFAULT_SHORTCUT, true)).toBe("Shift+Super+Space");
    expect(nativeAccelerator("Ctrl+Alt+Shift+Super+KeyM", false)).toBe("Control+Alt+Shift+Super+KeyM");
    expect(nativeAccelerator("nope", false)).toBeNull();
  });
});

describe("how a new talk shortcut reads on each platform (flow VOI-08)", () => {
  it("lists macOS, Windows and Linux with the same saved keys", async () => {
    const { platformLabels } = await import("../src/shortcut");
    expect(platformLabels("Shift+Super+Space")).toEqual([
      { platform: "mac", name: "macOS", label: "⇧⌘Space" },
      { platform: "windows", name: "Windows", label: "Shift+Win+Space" },
      { platform: "linux", name: "Linux", label: "Shift+Super+Space" },
    ]);
    expect(platformLabels("Ctrl+Alt+KeyM")?.map((p) => p.label)).toEqual(["⌃⌥M", "Ctrl+Alt+M", "Ctrl+Alt+M"]);
    expect(platformLabels("nonsense")).toBeNull();
  });
  it("says it was saved and how to try it", async () => {
    const { savedShortcutLine } = await import("../src/shortcut");
    expect(savedShortcutLine("Shift+Super+Space", "mac")).toBe("Saved. Hold ⇧⌘Space and speak to try it.");
    expect(savedShortcutLine("Ctrl+Shift+Space", "linux")).toBe("Saved. Hold Ctrl+Shift+Space and speak to try it.");
  });
});

describe("Backspace and Delete are two keys", () => {
  it("never shows them with the same name", () => {
    expect(shortcutLabel("Ctrl+Backspace", "windows")).toBe("Ctrl+Backspace");
    expect(shortcutLabel("Ctrl+Delete", "windows")).toBe("Ctrl+Delete");
    expect(shortcutLabel("Ctrl+Backspace", "linux")).toBe("Ctrl+Backspace");
    expect(shortcutLabel("Ctrl+Enter", "linux")).toBe("Ctrl+Enter"); // "Return" is a Mac's word for the key
    expect(shortcutLabel("Ctrl+Enter", "mac")).toBe("⌃Return");
    expect(shortcutLabel("Super+Backspace", "mac")).toBe("⌘Delete");
    expect(shortcutLabel("Super+Delete", "mac")).toBe("⌘⌦");
  });
});
